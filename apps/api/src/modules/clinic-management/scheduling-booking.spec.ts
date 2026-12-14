/**
 * D7: `POST /clinic-management/appointments` (SchedulingService.bookAppointment) follows the same rules as D2: tenant-checked
 * patient and dentist, booking only into an existing free slot (no ad-hoc slots), atomic slot claim, overlap checks, rollback.
 * Unit tests against an in-memory Prisma fake with transaction rollback and atomic updateMany. NOT a database test.
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { SchedulingService } from './scheduling.service';

const DAY = '2026-11-02';
const mkSlot = (id: string, st: string, en: string, o: any = {}) => ({ id, clinicId: 'c1', dentistId: 'd1', slotDate: new Date(DAY), startTime: st, endTime: en, isBooked: false, isBlocked: false, chairId: null, ...o });

function cond(v: any, actual: any): boolean {
  if (v === undefined) return true;
  if (v instanceof Date) return +actual === +v;
  if (v && typeof v === 'object') {
    if ('in' in v) return v.in.includes(actual);
    if ('notIn' in v) return !v.notIn.includes(actual);
    if ('lt' in v) return actual < v.lt;
    if ('gt' in v) return actual > v.gt;
    if ('not' in v) return actual !== v.not;
    return true;
  }
  return actual === v;
}
const matches = (row: any, where: any): boolean => Object.entries(where).every(([k, v]) =>
  k === 'AND' ? (v as any[]).every((w) => matches(row, w)) : cond(v, row[k]));

function makeDb(over: { slots?: any[]; appts?: any[] } = {}) {
  const slots = over.slots ?? [mkSlot('s1', '09:00', '09:30'), mkSlot('s2', '09:30:00', '10:00:00'), mkSlot('s3', '10:00:00', '10:30:00')];
  const appts: any[] = over.appts ?? [];
  const chairs = [{ id: 'ch1', clinicId: 'c1', isActive: true, chairNumber: 1 }, { id: 'chX', clinicId: 'c2', isActive: true, chairNumber: 1 }];
  const make = (): any => ({
    patient: { findFirst: async ({ where }: any) => (where.clinicId === 'c1' && ['p1', 'p2'].includes(where.id) ? { id: where.id } : null) },
    user: { findFirst: async ({ where }: any) => (where.clinicId === 'c1' && where.isActive === true && ['d1', 'd2'].includes(where.id) ? { id: where.id } : null) },
    chair: { findFirst: async ({ where }: any) => chairs.find((c) => matches(c, where)) ?? null },
    appointmentSlot: {
      findFirst: async ({ where }: any) => slots.find((s) => matches(s, where)) ?? null,
      updateMany: async ({ where, data }: any) => { const hit = slots.filter((s) => matches(s, where)); hit.forEach((s) => Object.assign(s, data)); return { count: hit.length }; },
    },
    appointment: {
      findFirst: async ({ where }: any) => appts.find((a) => matches(a, where)) ?? null,
      create: async ({ data }: any) => { const a = { id: 'a' + (appts.length + 1), ...data }; appts.push(a); return a; },
    },
  });
  const api = make();
  // transaction: snapshot, run, restore on failure (rollback)
  api.$transaction = async (fn: any) => {
    const snap = JSON.parse(JSON.stringify({ slots, appts }));
    try { return await fn(make()); } catch (e) {
      slots.forEach((s, i) => Object.assign(s, snap.slots[i], { slotDate: s.slotDate }));
      appts.length = 0; snap.appts.forEach((a: any) => appts.push({ ...a, appointmentDate: new Date(a.appointmentDate) }));
      throw e;
    }
  };
  return { api, slots, appts };
}
const nextFree = jest.fn(async () => 'ch1');
const mk = (db: any, cache: any = { del: jest.fn().mockResolvedValue(undefined) }, emitter: any = { emit: jest.fn() }) =>
  ({ svc: new SchedulingService(db, { nextFreeChair: nextFree } as any, cache, emitter), cache, emitter });
const book = (o: any = {}) => ({ clinicId: 'c1', patientId: 'p1', dentistId: 'd1', appointmentDate: DAY, startTime: '09:00', endTime: '09:30', actor: { id: 'u1', role: 'receptionist' }, ...o });

beforeEach(() => nextFree.mockClear());

describe('available and unavailable slots', () => {
  it('books a free slot: claims it, links slotId, assigns a chair, emits the booked event, clears the slot cache', async () => {
    const { api, slots } = makeDb(); const { svc, cache, emitter } = mk(api);
    const a: any = await svc.bookAppointment(book());
    expect(a).toMatchObject({ clinicId: 'c1', patientId: 'p1', dentistId: 'd1', slotId: 's1', chairId: 'ch1', startTime: '09:00', endTime: '09:30', status: 'scheduled', bookedByUserId: 'u1' });
    expect(slots[0]).toMatchObject({ isBooked: true, chairId: 'ch1' });
    expect(emitter.emit).toHaveBeenCalledWith('appointment.booked', expect.objectContaining({ clinicId: 'c1' }));
    expect(cache.del).toHaveBeenCalledTimes(1);
  });
  it('matches slots stored as HH:MM:SS as well as HH:MM (the two generators differ)', async () => {
    const { api } = makeDb(); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ startTime: '09:30', endTime: '10:00' }))).resolves.toMatchObject({ slotId: 's2' });
  });
  it('no slot at that time (outside the doctor\'s availability) -> 400 and NO slot is created', async () => {
    const { api, slots, appts } = makeDb(); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ startTime: '20:00', endTime: '20:30' }))).rejects.toThrow(BadRequestException);
    expect(slots).toHaveLength(3); expect(appts).toHaveLength(0);
  });
  it('another dentist\'s or another day\'s slot does not satisfy the request', async () => {
    const { api } = makeDb(); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ dentistId: 'd2' }))).rejects.toThrow(BadRequestException);
    await expect(svc.bookAppointment(book({ appointmentDate: '2026-11-03' }))).rejects.toThrow(BadRequestException);
  });
  it('a blocked slot -> 400 and stays blocked and unbooked', async () => {
    const { api, slots } = makeDb({ slots: [mkSlot('s1', '09:00', '09:30', { isBlocked: true })] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book())).rejects.toThrow(/blocked/);
    expect(slots[0]).toMatchObject({ isBlocked: true, isBooked: false });
  });
  it('an already booked slot -> 409', async () => {
    const { api } = makeDb({ slots: [mkSlot('s1', '09:00', '09:30', { isBooked: true })] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book())).rejects.toThrow(ConflictException);
  });
});

describe('duration and working-hour boundaries', () => {
  it('the requested end time must equal the slot end (too long, too short)', async () => {
    const { api, slots } = makeDb(); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ endTime: '10:00' }))).rejects.toThrow(/duration does not match/);
    await expect(svc.bookAppointment(book({ endTime: '09:15' }))).rejects.toThrow(/duration does not match/);
    expect(slots[0].isBooked).toBe(false);
  });
  it('the first and last slots of the day are bookable; the minute after the last slot is not', async () => {
    const { api } = makeDb({ slots: [mkSlot('first', '09:00', '09:30'), mkSlot('last', '17:30', '18:00')] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ patientId: 'p1' }))).resolves.toMatchObject({ slotId: 'first' });
    await expect(svc.bookAppointment(book({ patientId: 'p2', startTime: '17:30', endTime: '18:00' }))).resolves.toMatchObject({ slotId: 'last' });
    await expect(svc.bookAppointment(book({ patientId: 'p2', startTime: '18:00', endTime: '18:30' }))).rejects.toThrow(BadRequestException);
    await expect(svc.bookAppointment(book({ patientId: 'p2', startTime: '08:30', endTime: '09:00' }))).rejects.toThrow(BadRequestException);
  });
});

describe('conflicts with existing appointments', () => {
  const existing = (o: any = {}) => ({ id: 'x1', clinicId: 'c1', patientId: 'p2', dentistId: 'd1', appointmentDate: new Date(DAY), startTime: '09:00', endTime: '09:30', status: 'scheduled', ...o });
  it('a dentist with an overlapping appointment (not tied to this slot) -> 409 and the slot claim is rolled back', async () => {
    const { api, slots, appts } = makeDb({ appts: [existing({ startTime: '09:15', endTime: '09:45' })] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book())).rejects.toThrow(/Dentist already has an appointment/);
    expect(slots[0].isBooked).toBe(false); expect(appts).toHaveLength(1);
  });
  it('the same patient overlapping with ANOTHER dentist -> 409 and rolled back', async () => {
    const { api, slots } = makeDb({ appts: [existing({ dentistId: 'd2', patientId: 'p1' })] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book())).rejects.toThrow(/Patient already has an appointment/);
    expect(slots[0].isBooked).toBe(false);
  });
  it('cancelled and no-show appointments do not block; back-to-back appointments do not overlap', async () => {
    const { api } = makeDb({ appts: [existing({ status: 'cancelled' }), existing({ id: 'x2', status: 'no_show' }), existing({ id: 'x3', startTime: '08:30', endTime: '09:00' })] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book())).resolves.toBeDefined();
  });
});

describe('cross-clinic isolation', () => {
  it('another clinic\'s patient or dentist -> 404, nothing claimed', async () => {
    const { api, slots } = makeDb(); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ clinicId: 'c2' }))).rejects.toThrow(NotFoundException);
    await expect(svc.bookAppointment(book({ patientId: 'pX' }))).rejects.toThrow(/Patient not found/);
    await expect(svc.bookAppointment(book({ dentistId: 'dX' }))).rejects.toThrow(/Dentist not found/);
    expect(slots.every((s) => !s.isBooked)).toBe(true);
  });
  it('a slot of another clinic cannot be claimed even with a matching dentist id', async () => {
    const { api } = makeDb({ slots: [mkSlot('s1', '09:00', '09:30', { clinicId: 'c2' })] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book())).rejects.toThrow(BadRequestException);
  });
  it('a chair of another clinic -> 404', async () => {
    const { api } = makeDb(); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ preferChairId: 'chX' }))).rejects.toThrow(/Chair not found/);
  });
  it('a free preferred chair is used; a busy one falls back to the next free chair', async () => {
    const { api } = makeDb(); const { svc } = mk(api);
    await expect(svc.bookAppointment(book({ preferChairId: 'ch1' }))).resolves.toMatchObject({ chairId: 'ch1' });
    expect(nextFree).not.toHaveBeenCalled();
    const busy = makeDb({ appts: [{ id: 'x', clinicId: 'c1', chairId: 'ch1', patientId: 'p2', dentistId: 'd2', appointmentDate: new Date(DAY), startTime: '09:00', endTime: '09:30', status: 'scheduled' }] });
    nextFree.mockResolvedValueOnce('ch9' as any);
    await expect(mk(busy.api).svc.bookAppointment(book({ preferChairId: 'ch1' }))).resolves.toMatchObject({ chairId: 'ch9' });
  });
});

describe('invalid requests', () => {
  it.each([
    ['end before start', { startTime: '10:00', endTime: '09:30' }],
    ['end equals start', { startTime: '09:00', endTime: '09:00' }],
    ['not a time', { startTime: '9am' }],
    ['hour 24', { startTime: '24:00', endTime: '24:30' }],
    ['not a date', { appointmentDate: 'tomorrow' }],
    ['impossible date', { appointmentDate: '2026-02-31' }],
    ['timestamp instead of a day', { appointmentDate: '2026-11-02T10:00:00Z' }],
  ])('%s -> 400 before any lookup', async (_n, o) => {
    const { api, slots } = makeDb(); const spy = jest.spyOn(api.patient, 'findFirst'); const { svc } = mk(api);
    await expect(svc.bookAppointment(book(o))).rejects.toThrow(BadRequestException);
    expect(spy).not.toHaveBeenCalled(); expect(slots.every((s) => !s.isBooked)).toBe(true);
  });
});

describe('duplicate and concurrent bookings (in-memory atomic claim; NOT a real-database concurrency test)', () => {
  it('two simultaneous bookings of one slot: exactly one succeeds, one appointment exists', async () => {
    const { api, appts } = makeDb(); const { svc } = mk(api);
    const r = await Promise.allSettled([svc.bookAppointment(book({ patientId: 'p1' })), svc.bookAppointment(book({ patientId: 'p2' }))]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.filter((x) => x.status === 'rejected')).toHaveLength(1);
    expect(appts).toHaveLength(1);
  });
  it('a repeated identical request is refused (the slot is already booked)', async () => {
    const { api, appts } = makeDb(); const { svc } = mk(api);
    await svc.bookAppointment(book());
    await expect(svc.bookAppointment(book())).rejects.toThrow(/already booked/);
    expect(appts).toHaveLength(1);
  });
  it('a failed booking never leaves the slot claimed (rollback), so the slot can be booked afterwards', async () => {
    const { api, slots } = makeDb({ appts: [{ id: 'x', clinicId: 'c1', patientId: 'p1', dentistId: 'd2', appointmentDate: new Date(DAY), startTime: '09:00', endTime: '09:30', status: 'scheduled' }] }); const { svc } = mk(api);
    await expect(svc.bookAppointment(book())).rejects.toThrow(ConflictException);
    expect(slots[0].isBooked).toBe(false);
    await expect(svc.bookAppointment(book({ patientId: 'p2' }))).resolves.toBeDefined();
  });
});
