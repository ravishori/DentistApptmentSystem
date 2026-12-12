/**
 * D2 compatibility with the availability workflow. Root cause investigated: `DoctorAvailabilityService.generateSlots`
 * persisted slot times as HH:MM, while the database CHECKs (slots_/appt_*_time_fmt) and every booking path use HH:MM:SS, and
 * D2 looks slots up by `HH:MM:SS`. The generator now persists HH:MM:SS; D2 also still finds a legacy HH:MM row and always
 * stores HH:MM:SS on the appointment. These tests chain the REAL generator into the REAL D2 service over one in-memory store.
 * IN-MEMORY ONLY: no database is involved, so the CHECK constraints themselves are not exercised (see the .int specs).
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { BadRequestException, ConflictException } from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { DoctorAvailabilityService } from '../clinic-management/doctor-availability.service';

const HHMMSS = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;     // the database CHECK expression
function cond(v: any, actual: any): boolean {
  if (v === undefined) return true;
  if (v instanceof Date) return +actual === +v;
  if (v && typeof v === 'object') { if ('in' in v) return v.in.includes(actual); if ('notIn' in v) return !v.notIn.includes(actual); return true; }
  return actual === v;
}
const matches = (row: any, where: any) => Object.entries(where).every(([k, v]) => cond(v, row[k]));

function store(rules: any[], overrides: any[] = []) {
  const slots: any[] = []; const appts: any[] = []; let n = 0;
  const rejectBadFormat = (d: any) => { if (!HHMMSS.test(d.startTime) || !HHMMSS.test(d.endTime)) throw new Error('CHECK slots/appt time format violated'); };
  const build = (): any => ({
    user: { findFirst: async ({ where }: any) => (where.clinicId === 'c1' && ['d1'].includes(where.id) ? { id: where.id } : null) },
    patient: { findFirst: async ({ where }: any) => (where.clinicId === 'c1' && where.id === 'p1' ? { id: 'p1' } : null), update: async () => ({}) },
    doctorAvailability: { findMany: async () => rules },
    doctorSchedule: { findMany: async () => overrides },
    appointmentSlot: {
      findUnique: async ({ where }: any) => { const w = where.clinicId_dentistId_slotDate_startTime; return slots.find((s) => s.clinicId === w.clinicId && s.dentistId === w.dentistId && +s.slotDate === +w.slotDate && s.startTime === w.startTime) ?? null; },
      create: async ({ data }: any) => { rejectBadFormat(data); const s = { id: 's' + (++n), isBooked: false, isBlocked: false, chairId: null, ...data }; slots.push(s); return s; },
      findFirst: async ({ where }: any) => slots.find((s) => matches(s, where)) ?? null,
      updateMany: async ({ where, data }: any) => { const hit = slots.filter((s) => matches(s, where)); hit.forEach((s) => Object.assign(s, data)); return { count: hit.length }; },
    },
    appointment: {
      findFirst: async ({ where }: any) => appts.find((a) => matches(a, where)) ?? null,
      create: async ({ data }: any) => { rejectBadFormat(data); const a = { id: 'a' + (appts.length + 1), status: 'scheduled', ...data }; appts.push(a); return a; },
    },
  });
  const api = build(); api.$transaction = async (fn: any) => fn(build());
  return { api, slots, appts };
}
const rule = (o: any = {}) => ({ id: 'r1', clinicId: 'c1', dentistId: 'd1', dayOfWeek: 'monday', startTime: '09:00', endTime: '10:00', slotMins: 30, isActive: true, validFrom: null, validUntil: null, ...o });
const cache: any = { del: jest.fn().mockResolvedValue(undefined) }; const emitter: any = { emit: jest.fn() };
const chairs: any = { nextFreeChair: async () => null };
const MON = '2026-11-02';
const gen = (db: any, o: any = {}) => new DoctorAvailabilityService(db, chairs).generateSlots('c1', { dentistId: 'd1', from: MON, to: MON, ...o } as any);
const book = (db: any, o: any = {}) => new AppointmentsService(db, cache, emitter).book('c1', { id: 'u1', role: 'clinic_admin' }, { patientId: 'p1', dentistId: 'd1', date: MON, startTime: '09:00', type: 'consultation', ...o } as any);

describe('slots produced by the availability generator are bookable through D2 (in-memory)', () => {
  it('the generator persists HH:MM:SS (the form the database CHECK demands)', async () => {
    const { api, slots } = store([rule()]); await gen(api);
    expect(slots.map((s) => [s.startTime, s.endTime])).toEqual([['09:00:00', '09:30:00'], ['09:30:00', '10:00:00']]);
  });
  it('generate -> book: the HH:MM request finds the slot, claims it and stores canonical HH:MM:SS on the appointment', async () => {
    const { api, slots, appts } = store([rule()]); await gen(api);
    const a: any = await book(api);
    expect(a).toMatchObject({ slotId: slots[0].id, startTime: '09:00:00', endTime: '09:30:00' });
    expect(slots[0].isBooked).toBe(true); expect(appts).toHaveLength(1);
  });
  it('every generated slot can be booked, the last one included; the time after the last is unavailable', async () => {
    const { api, slots } = store([rule()]); await gen(api);
    await book(api); await expect(book(api, { startTime: '09:30' })).resolves.toBeDefined();
    expect(slots.every((s) => s.isBooked)).toBe(true);
    await expect(book(api, { startTime: '10:00' })).rejects.toThrow(BadRequestException);
  });
  it('a legacy slot stored as HH:MM is still found; the appointment is still stored as HH:MM:SS', async () => {
    const { api, slots } = store([]);
    slots.push({ id: 'legacy', clinicId: 'c1', dentistId: 'd1', slotDate: new Date(MON), startTime: '09:00', endTime: '09:30', isBooked: false, isBlocked: false });
    await expect(book(api)).resolves.toMatchObject({ slotId: 'legacy', startTime: '09:00:00', endTime: '09:30:00' });
  });
  it('a slot stored as HH:MM:SS (the slots.service generator) is found', async () => {
    const { api, slots } = store([]);
    slots.push({ id: 'canon', clinicId: 'c1', dentistId: 'd1', slotDate: new Date(MON), startTime: '09:00:00', endTime: '09:30:00', isBooked: false, isBlocked: false });
    await expect(book(api)).resolves.toMatchObject({ slotId: 'canon' });
  });
});

describe('rejections stay in force', () => {
  it('outside working hours / no slot -> 400', async () => {
    const { api } = store([rule()]); await gen(api);
    await expect(book(api, { startTime: '08:30' })).rejects.toThrow(BadRequestException);
    await expect(book(api, { startTime: '20:00' })).rejects.toThrow(BadRequestException);
  });
  it('a blocked generated slot -> 400 and it stays unbooked', async () => {
    const { api, slots } = store([rule()]); await gen(api); slots[0].isBlocked = true;
    await expect(book(api)).rejects.toThrow(BadRequestException);
    expect(slots[0].isBooked).toBe(false);
  });
  it('an already booked slot -> 409; the second request creates nothing', async () => {
    const { api, appts } = store([rule()]); await gen(api); await book(api);
    await expect(book(api)).rejects.toThrow(/already booked|not available|Slot/i);
    expect(appts).toHaveLength(1);
  });
  it('two simultaneous requests for one generated slot: exactly one wins', async () => {
    const { api, appts } = store([rule()]); await gen(api);
    const r = await Promise.allSettled([book(api), book(api)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1); expect(appts).toHaveLength(1);
  });
  it('tenant isolation: another clinic cannot book it; a slot generated for another clinic is invisible to this one', async () => {
    const { api, slots } = store([rule()]); await gen(api);
    await expect(new AppointmentsService(api, cache, emitter).book('c2', { id: 'u', role: 'clinic_admin' }, { patientId: 'p1', dentistId: 'd1', date: MON, startTime: '09:00', type: 'consultation' } as any)).rejects.toThrow(/not found/i);
    slots.forEach((s) => { s.clinicId = 'c2'; });
    await expect(book(api)).rejects.toThrow(BadRequestException);
  });
});

describe('dates and time zones', () => {
  it('a date must be a real YYYY-MM-DD day: impossible days and timestamps are 400 (the service enforces it even without the DTO pipe)', async () => {
    const { api } = store([rule()]); await gen(api);
    await expect(book(api, { date: '2026-02-31' })).rejects.toThrow(/valid YYYY-MM-DD/);
    await expect(book(api, { date: '2026-11-02T23:30:00+05:30' })).rejects.toThrow(/valid YYYY-MM-DD/);
    await expect(book(api, { date: 'tomorrow' })).rejects.toThrow(/valid YYYY-MM-DD/);
  });
  it('the slot date is a UTC-midnight day: the booking resolves the same calendar day the generator wrote', async () => {
    const { api, slots } = store([rule()]); await gen(api);
    expect(slots[0].slotDate.toISOString()).toBe('2026-11-02T00:00:00.000Z');
    await expect(book(api)).resolves.toMatchObject({ appointmentDate: new Date('2026-11-02T00:00:00.000Z') });
  });
  it('the generator picks the rule by the UTC weekday, never the server zone (Date#getDay is not consulted)', async () => {
    const spy = jest.spyOn(Date.prototype, 'getDay').mockReturnValue(3);   // a server zone that would call this Wednesday
    try { const { api, slots } = store([rule()]); await gen(api); expect(slots).toHaveLength(2); } finally { spy.mockRestore(); }
  });
  it('a multi-day range walks UTC days (no skipped or repeated day across a month end)', async () => {
    const { api, slots } = store([rule({ dayOfWeek: 'saturday' }), rule({ id: 'r2', dayOfWeek: 'sunday' })]);
    await gen(api, { from: '2026-10-31', to: '2026-11-01' });
    expect(new Set(slots.map((s) => s.slotDate.toISOString().slice(0, 10)))).toEqual(new Set(['2026-10-31', '2026-11-01']));
    expect(slots).toHaveLength(4);
  });
});
