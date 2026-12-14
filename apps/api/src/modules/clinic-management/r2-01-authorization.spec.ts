/**
 * R2-01: service-level ownership, tenant scope and field-level privacy for scheduling reads/writes.
 * Mocked Prisma (no database): proves the service logic, not database behaviour.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DoctorAvailabilityService } from './doctor-availability.service';
import { ChairsService } from './chairs.service';
import { SchedulingService } from './scheduling.service';

const D1 = 'dent-1', D2 = 'dent-2';
const dentist = (id: string) => ({ id, role: 'dentist' });
const receptionist = { id: 'rec-1', role: 'receptionist' };
const admin = { id: 'adm-1', role: 'clinic_admin' };
const superAdmin = { id: 'sa-1', role: 'super_admin' };

const rules = [
  { id: 'r-d1', clinicId: 'c1', dentistId: D1, dayOfWeek: 'monday', startTime: '09:00', endTime: '12:00', slotMins: 30, isActive: true, validFrom: null, validUntil: null },
  { id: 'r-d2', clinicId: 'c1', dentistId: D2, dayOfWeek: 'monday', startTime: '09:00', endTime: '12:00', slotMins: 30, isActive: true, validFrom: null, validUntil: null },
];

function availability(extra: any = {}) {
  const calls = { findManyUser: [] as any[], scheduleSelect: undefined as any, upserts: 0, updates: 0 };
  const prisma: any = {
    user: {
      findFirst: async ({ where }: any) => (where.clinicId === 'c1' && [D1, D2].includes(where.id) ? { id: where.id } : null),
      findMany: async (args: any) => { calls.findManyUser.push(args); return [{ id: D1, fullName: 'Dr One' }, { id: D2, fullName: 'Dr Two' }]; },
    },
    chair: { findFirst: async () => ({ id: 'ch' }) },
    doctorAvailability: {
      findMany: async ({ where }: any = {}) => rules.filter(r => !where?.id?.not || r.id !== where.id.not).filter(r => !where?.dentistId || r.dentistId === where.dentistId).filter(r => !where?.dayOfWeek || r.dayOfWeek === where.dayOfWeek),
      findFirst: async ({ where }: any) => rules.find(r => r.id === where.id && where.clinicId === 'c1') ?? null,
      create: async ({ data }: any) => data,
      update: async ({ data }: any) => { calls.updates++; return data; },
    },
    doctorSchedule: {
      findMany: async (args: any) => { calls.scheduleSelect = args.select; return []; },
      upsert: async (a: any) => { calls.upserts++; return a.create; },
    },
    appointmentSlot: {
      findMany: async ({ where }: any) => [
        { id: 's1', slotDate: new Date('2026-11-02'), startTime: '09:00:00', endTime: '09:30:00', isBooked: true, isBlocked: false, chairId: null, dentistId: D1,
          appointment: { patient: { id: 'p1', fullName: 'Pat One' } } },
        { id: 's2', slotDate: new Date('2026-11-02'), startTime: '09:00:00', endTime: '09:30:00', isBooked: true, isBlocked: false, chairId: null, dentistId: D2,
          appointment: { patient: { id: 'p2', fullName: 'Pat Two' } } },
      ].filter(s => s.dentistId === where.dentistId),
    },
    ...extra.prisma,
  };
  return { svc: new DoctorAvailabilityService(prisma, {} as any), calls, prisma };
}
const ovr = (o: any = {}) => ({ dentistId: D1, date: '2026-11-02', type: 'leave', reason: 'private medical leave', ...o } as any);

describe('availability-rule ownership (D-6)', () => {
  const c = (o: any = {}) => ({ dentistId: D1, dayOfWeek: 'tuesday', startTime: '09:00', endTime: '12:00', slotMins: 30, ...o } as any);
  it('dentist manages their own rules', async () => {
    const { svc } = availability();
    await expect(svc.createAvailability('c1', c(), dentist(D1))).resolves.toBeDefined();
    await expect(svc.updateAvailability('c1', 'r-d1', { slotMins: 20 }, dentist(D1))).resolves.toBeDefined();
    await expect(svc.deleteAvailability('c1', 'r-d1', dentist(D1))).resolves.toBeDefined();
  });
  it('dentist cannot create/update/delete another dentist\'s rules: 403 and nothing written', async () => {
    const { svc, calls } = availability();
    await expect(svc.createAvailability('c1', c({ dentistId: D2 }), dentist(D1))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.updateAvailability('c1', 'r-d2', { slotMins: 20 }, dentist(D1))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.deleteAvailability('c1', 'r-d2', dentist(D1))).rejects.toBeInstanceOf(ForbiddenException);
    expect(calls.updates).toBe(0);
  });
  it('clinic admin manages any dentist in their clinic', async () => {
    const { svc } = availability();
    await expect(svc.createAvailability('c1', c({ dentistId: D2 }), admin)).resolves.toBeDefined();
    await expect(svc.updateAvailability('c1', 'r-d2', { slotMins: 20 }, admin)).resolves.toBeDefined();
    await expect(svc.deleteAvailability('c1', 'r-d2', admin)).resolves.toBeDefined();
  });
  it('cross-clinic is 404 for every role (including super_admin: clinic-scoped), never 403', async () => {
    const { svc } = availability();
    for (const actor of [dentist(D1), admin, superAdmin]) {
      await expect(svc.createAvailability('c2', c(), actor)).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.updateAvailability('c2', 'r-d1', { slotMins: 20 }, actor)).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.deleteAvailability('c2', 'r-d1', actor)).rejects.toBeInstanceOf(NotFoundException);
    }
  });
});

describe('schedule-override ownership and visibility', () => {
  it('dentist creates/lists own overrides; another dentist\'s is 403 and nothing is written', async () => {
    const { svc, calls } = availability();
    await expect(svc.createOverride('c1', ovr(), dentist(D1))).resolves.toBeDefined();
    expect(calls.upserts).toBe(1);
    await expect(svc.createOverride('c1', ovr({ dentistId: D2 }), dentist(D1))).rejects.toBeInstanceOf(ForbiddenException);
    expect(calls.upserts).toBe(1);
    await expect(svc.listOverrides('c1', D1, '2026-11-01', '2026-11-30', dentist(D1))).resolves.toEqual([]);
    await expect(svc.listOverrides('c1', D2, '2026-11-01', '2026-11-30', dentist(D1))).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('clinic admin manages and lists any dentist in the clinic', async () => {
    const { svc } = availability();
    await expect(svc.createOverride('c1', ovr({ dentistId: D2 }), admin)).resolves.toBeDefined();
    await expect(svc.listOverrides('c1', D2, '2026-11-01', '2026-11-30', admin)).resolves.toEqual([]);
  });
  it('cross-clinic dentist id is 404 on create and list, for admins and super_admin too', async () => {
    const { svc } = availability();
    for (const actor of [dentist(D1), admin, superAdmin]) {
      await expect(svc.createOverride('c2', ovr(), actor)).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.listOverrides('c2', D1, '2026-11-01', '2026-11-30', actor)).rejects.toBeInstanceOf(NotFoundException);
    }
  });
  it('the list query does not select the free-text reason', async () => {
    const { svc, calls } = availability();
    await svc.listOverrides('c1', D1, '2026-11-01', '2026-11-30', admin);
    expect(calls.scheduleSelect).toBeDefined();
    expect(calls.scheduleSelect).not.toHaveProperty('reason');
  });
});

describe('GET doctors: staff contact data', () => {
  it.each([['dentist', dentist(D1)], ['receptionist', receptionist]])('%s: no email or phone selected', async (_n, actor) => {
    const { svc, calls } = availability();
    await svc.getDoctors('c1', actor);
    const sel = calls.findManyUser[0].select;
    expect(sel).not.toHaveProperty('email'); expect(sel).not.toHaveProperty('phone');
    expect(sel).toMatchObject({ id: true, fullName: true, specialization: true, availabilities: expect.anything() });
    expect(calls.findManyUser[0].where.clinicId).toBe('c1');
  });
  it.each([['clinic_admin', admin], ['super_admin', superAdmin]])('%s keeps email and phone', async (_n, actor) => {
    const { svc, calls } = availability();
    await svc.getDoctors('c1', actor);
    expect(calls.findManyUser[0].select).toMatchObject({ email: true, phone: true });
  });
});

describe('GET availability/check: patient identity', () => {
  const q = { from: '2026-11-02', to: '2026-11-02' } as any;
  const patients = (res: any[]) => Object.fromEntries(res.map(r => [r.dentist.id, r.schedule[0].slots.map((s: any) => s.patient)]));
  it('dentist sees patients only on their own bookings; other dentists\' slots show occupancy with patient null', async () => {
    const { svc } = availability();
    const res = await svc.getAvailability('c1', q, dentist(D1));
    const p = patients(res);
    expect(p[D1]).toEqual([{ id: 'p1', fullName: 'Pat One' }]);
    expect(p[D2]).toEqual([null]);
    expect((res[1] as any).schedule[0].slots[0]).toMatchObject({ isBooked: true, startTime: '09:00:00' });   // occupancy preserved
    expect(JSON.stringify(res)).not.toMatch(/Pat Two|p2/);
  });
  it.each([['receptionist', receptionist], ['clinic_admin', admin]])('%s keeps clinic-wide patient visibility', async (_n, actor) => {
    const { svc } = availability();
    const p = patients(await svc.getAvailability('c1', q, actor));
    expect(p[D1]).toEqual([{ id: 'p1', fullName: 'Pat One' }]);
    expect(p[D2]).toEqual([{ id: 'p2', fullName: 'Pat Two' }]);
  });
});

function appt(id: string, dentistId: string, patient: string, chairId = 'ch1') {
  return {
    id, clinicId: 'c1', dentistId, chairId, appointmentDate: new Date('2026-11-02'), startTime: '09:00:00', endTime: '09:30:00', status: 'scheduled',
    notes: `note-${patient}`, reason: `reason-${patient}`, patientId: `pid-${patient}`,
    patient: { id: `pid-${patient}`, fullName: patient, phone: `phone-${patient}` },
    dentist: { id: dentistId, fullName: `Dr ${dentistId}`, avatarUrl: null },
    chair: { id: chairId, name: 'Chair 1' },
  };
}
const appointments = [appt('a1', D1, 'Alice'), appt('a2', D2, 'Bob')];

describe('GET schedule/day', () => {
  function sched() {
    const prisma: any = {
      appointment: { findMany: async () => appointments },
      chair: { findMany: async () => [{ id: 'ch1', name: 'Chair 1', chairNumber: 1 }] },
    };
    return new SchedulingService(prisma, {} as any, {} as any, {} as any);
  }
  const all = (res: any) => [...res.byDentist.flatMap((g: any) => g.appointments), ...res.byChair.flatMap((g: any) => g.appointments)];

  it('dentist: full details for own appointment; no patient name/id/phone/notes of another dentist anywhere in the response', async () => {
    const res = await sched().getDaySchedule('c1', '2026-11-02', dentist(D1));
    const json = JSON.stringify(res);
    expect(json).toContain('Alice');   // phone is no longer selected at all (R2-01b): see appointment-privacy.spec
    for (const leak of ['Bob', 'phone-Bob', 'pid-Bob', 'note-Bob', 'reason-Bob']) expect(json).not.toContain(leak);
    const other = all(res).filter((a: any) => a.id === 'a2');
    expect(other.length).toBe(2);   // still listed (occupancy), in byDentist and byChair
    for (const a of other) expect(a).toMatchObject({ patient: null, startTime: '09:00:00', status: 'scheduled', dentistId: D2 });
    expect(res.totalAppointments).toBe(2);
  });
  it.each([['receptionist', receptionist], ['clinic_admin', admin], ['super_admin', superAdmin]])('%s keeps the clinic-wide response unchanged', async (_n, actor) => {
    const json = JSON.stringify(await sched().getDaySchedule('c1', '2026-11-02', actor));
    expect(json).toContain('Alice'); expect(json).toContain('Bob');
  });
});

describe('GET chairs/utilization', () => {
  function chairs() {
    const prisma: any = {
      chair: { findMany: async () => [{ id: 'ch1', name: 'Chair 1' }] },
      appointment: { findMany: async () => appointments },
    };
    return new ChairsService(prisma);
  }
  it('dentist: another dentist\'s appointment carries no patient identity; utilization count is preserved', async () => {
    const res = await chairs().utilization('c1', '2026-11-02', dentist(D1));
    const json = JSON.stringify(res);
    expect(json).toContain('Alice');
    for (const leak of ['Bob', 'pid-Bob', 'note-Bob']) expect(json).not.toContain(leak);
    expect(res[0].utilization).toBe(2);
    expect(res[0].appointments[1]).toMatchObject({ id: 'a2', patient: null });
  });
  it.each([['receptionist', receptionist], ['clinic_admin', admin]])('%s keeps patient {id, fullName}', async (_n, actor) => {
    const json = JSON.stringify(await chairs().utilization('c1', '2026-11-02', actor));
    expect(json).toContain('Alice'); expect(json).toContain('Bob');
  });
});
