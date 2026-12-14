/**
 * R2-01b: appointment ownership and privacy, service level. Mocked Prisma (it records the exact `where` it is given, so these
 * tests prove the ownership constraint is IN the query, not applied after fetching). Not a database test: see
 * appointment-privacy.int.spec.ts for the real-PostgreSQL proof.
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { SchedulingService } from '../clinic-management/scheduling.service';
import { DoctorAvailabilityService } from '../clinic-management/doctor-availability.service';
import {
  assertActor, appointmentOwnerScope, assertOwnsDentist, canSeePatient, bookingResponse, redactAppointments,
} from '../clinic-management/scheduling-privacy';
import { redactAppointment } from './appointment-financials';

const D1 = 'dent-1', D2 = 'dent-2';
const dentist = (id = D1) => ({ id, role: 'dentist' });
const reception = { id: 'rec', role: 'receptionist' };
const admin = { id: 'adm', role: 'clinic_admin' };
const superAdmin = { id: 'sa', role: 'super_admin' };
const BAD: any[] = [undefined, null, {}, { id: '', role: 'dentist' }, { id: 'x' }, { id: 'x', role: 'assistant' }, { id: 'x', role: 'intern' }, { id: 'x', role: 'DENTIST' }, { id: 5, role: 'dentist' }];

const rows = [
  { id: 'a1', clinicId: 'c1', dentistId: D1, patient: { id: 'p1', fullName: 'Alice', phone: '111', patientCode: 'PC1', waOptIn: true } },
  { id: 'a2', clinicId: 'c1', dentistId: D2, patient: { id: 'p2', fullName: 'Bob', phone: '222', patientCode: 'PC2', waOptIn: true } },
  { id: 'a3', clinicId: 'c2', dentistId: D1, patient: { id: 'p3', fullName: 'Cara', phone: '333', patientCode: 'PC3', waOptIn: false } },
];
function mk() {
  const seen: any = { findMany: [], count: [], findFirst: [], tx: 0, updateMany: 0 };
  const match = (w: any) => rows.filter(r => (!w.id || r.id === w.id) && (!w.clinicId || r.clinicId === w.clinicId) && (!w.dentistId || r.dentistId === w.dentistId));
  const prisma: any = {
    appointment: {
      findMany: async (a: any) => { seen.findMany.push(a); return match(a.where); },
      count: async (a: any) => { seen.count.push(a); return match(a.where).length; },
      findFirst: async (a: any) => { seen.findFirst.push(a); return match(a.where)[0] ?? null; },
      updateMany: async () => { seen.updateMany++; return { count: 1 }; },
    },
    $transaction: async () => { seen.tx++; throw new Error('must not be reached'); },
    patient: { findFirst: jest.fn() }, user: { findFirst: jest.fn() }, appointmentSlot: { findFirst: jest.fn() },
  };
  return { svc: new AppointmentsService(prisma, { del: async () => undefined } as any, { emit: () => true } as any), prisma, seen };
}

describe('privacy helpers fail closed', () => {
  it.each(BAD.map((a, i) => [i, a]))('assertActor / appointmentOwnerScope / assertOwnsDentist refuse invalid actor #%i', (_i, a) => {
    expect(() => assertActor(a)).toThrow(ForbiddenException);
    expect(() => appointmentOwnerScope(a)).toThrow(ForbiddenException);
    expect(() => assertOwnsDentist(a, D1)).toThrow(ForbiddenException);
    expect(canSeePatient(a, D1)).toBe(false);
    expect(() => bookingResponse(a, { patient: { id: 'p' } })).toThrow(ForbiddenException);
    expect(redactAppointments(a, [{ id: 'x', dentistId: D1, patient: { fullName: 'N' } }])[0]).toMatchObject({ patient: null });
  });
  it('invalid ownership fails closed for a dentist (missing target dentist) and passes for the owner', () => {
    expect(() => assertOwnsDentist(dentist(), undefined)).toThrow(ForbiddenException);
    expect(() => assertOwnsDentist(dentist(), null)).toThrow(ForbiddenException);
    expect(() => assertOwnsDentist(dentist(), D2)).toThrow(ForbiddenException);
    expect(() => assertOwnsDentist(dentist(), D1)).not.toThrow();
    expect(canSeePatient(dentist(), undefined)).toBe(false);
    expect(canSeePatient(dentist(), D1)).toBe(true); expect(canSeePatient(dentist(), D2)).toBe(false);
  });
  it.each([reception, admin, superAdmin])('clinic-wide role %p is allowed; scope is empty (clinicId is added by every caller)', (a) => {
    expect(appointmentOwnerScope(a)).toEqual({}); expect(() => assertOwnsDentist(a, D2)).not.toThrow(); expect(canSeePatient(a, D2)).toBe(true);
  });
  it('a dentist gets a scope pinned to their own id', () => { expect(appointmentOwnerScope(dentist())).toEqual({ dentistId: D1 }); });
});

describe('bookingResponse', () => {
  const appt = { id: 'a', patient: { id: 'p', fullName: 'N', phone: '1', patientCode: 'C', waOptIn: true }, dentist: { id: D1 } };
  it('a dentist gets the patient id and name only', () => {
    const r = bookingResponse(dentist(), appt);
    expect(r.patient).toEqual({ id: 'p', fullName: 'N' }); expect(JSON.stringify(r)).not.toMatch(/phone|patientCode|waOptIn/);
    expect(r).toMatchObject({ id: 'a', dentist: { id: D1 } });
  });
  it.each([reception, admin, superAdmin])('receptionists/admins keep the intake response %p', (a) => { expect(bookingResponse(a, appt)).toBe(appt); });
});

describe('GET /appointments service: ownership is in the query', () => {
  it('a dentist: where carries clinicId AND dentistId = self, even when the client asks for another dentist', async () => {
    const { svc, seen } = mk();
    const r = await svc.findAll('c1', { dentistId: D2, page: 1, limit: 20 } as any, dentist());
    expect(seen.findMany[0].where).toMatchObject({ clinicId: 'c1', dentistId: D1 });
    expect(seen.count[0].where).toMatchObject({ clinicId: 'c1', dentistId: D1 });
    expect(r.items.map((i: any) => i.id)).toEqual(['a1']);
    expect(JSON.stringify(r)).not.toMatch(/Bob|222|Cara/);
  });
  it('a dentist with no dentistId filter is still confined', async () => {
    const { svc, seen } = mk(); await svc.findAll('c1', {} as any, dentist(D2));
    expect(seen.findMany[0].where.dentistId).toBe(D2);
  });
  it.each([reception, admin, superAdmin])('%p keeps clinic-wide access and the client dentist filter', async (a) => {
    const { svc, seen } = mk();
    expect((await svc.findAll('c1', {} as any, a)).items.map((i: any) => i.id)).toEqual(['a1', 'a2']);
    await svc.findAll('c1', { dentistId: D2 } as any, a);
    expect(seen.findMany[1].where).toMatchObject({ clinicId: 'c1', dentistId: D2 });
    expect(seen.findMany[0].where).not.toHaveProperty('dentistId');
  });
  it.each(BAD.map((a, i) => [i, a]))('invalid actor #%i: 403 and the database is never queried', async (_i, a) => {
    const { svc, seen } = mk();
    await expect(svc.findAll('c1', {} as any, a)).rejects.toThrow(ForbiddenException);
    await expect(svc.todaySchedule('c1', undefined, a)).rejects.toThrow(ForbiddenException);
    await expect(svc.findOne('c1', 'a1', a)).rejects.toThrow(ForbiddenException);
    expect(seen.findMany.length + seen.count.length + seen.findFirst.length).toBe(0);
  });
  it('cross-clinic: a clinic-1 query never returns clinic-2 rows', async () => {
    const { svc } = mk();
    expect(JSON.stringify(await svc.findAll('c1', {} as any, admin))).not.toContain('Cara');
  });
});

describe('GET /appointments/today service', () => {
  it('a dentist is pinned to self, overriding a manipulated dentistId', async () => {
    const { svc, seen } = mk(); await svc.todaySchedule('c1', D2, dentist());
    expect(seen.findMany[0].where).toMatchObject({ clinicId: 'c1', dentistId: D1 });
  });
  it('a receptionist may filter by dentist', async () => {
    const { svc, seen } = mk(); await svc.todaySchedule('c1', D2, reception);
    expect(seen.findMany[0].where).toMatchObject({ clinicId: 'c1', dentistId: D2 });
  });
});

describe('GET /appointments/:id service', () => {
  it('own appointment: found, full patient details kept', async () => {
    const { svc, seen } = mk(); const a: any = await svc.findOne('c1', 'a1', dentist());
    expect(seen.findFirst[0].where).toEqual({ id: 'a1', clinicId: 'c1', dentistId: D1 });
    expect(a.patient).toMatchObject({ phone: '111', patientCode: 'PC1', waOptIn: true });
  });
  it("another dentist's appointment: 404 (not 403), indistinguishable from a missing one", async () => {
    const { svc } = mk();
    const err: any = await svc.findOne('c1', 'a2', dentist()).catch(e => e);
    const missing: any = await svc.findOne('c1', 'nope', dentist()).catch(e => e);
    expect(err).toBeInstanceOf(NotFoundException); expect(err.message).toBe(missing.message);
  });
  it('another clinic: 404 for every role', async () => {
    const { svc } = mk();
    for (const a of [dentist(), reception, admin, superAdmin]) await expect(svc.findOne('c2', 'a2', a)).rejects.toThrow(NotFoundException);
  });
  it.each([reception, admin, superAdmin])('%p reads any appointment of the clinic', async (a) => { expect((await mk().svc.findOne('c1', 'a2', a) as any).id).toBe('a2'); });
});

describe('status update and reschedule: ownership is enforced before any mutation', () => {
  it.each(['updateStatus', 'reschedule'] as const)('%s by a non-owning dentist -> 404, lookup scoped, no transaction, no update', async (m) => {
    const { svc, seen } = mk();
    const dto: any = m === 'updateStatus' ? { status: 'confirmed' } : { date: '2031-04-07', startTime: '09:00' };
    await expect((svc as any)[m]('c1', 'a2', dto, dentist())).rejects.toThrow(NotFoundException);
    expect(seen.findFirst[0].where).toEqual({ id: 'a2', clinicId: 'c1', dentistId: D1 });
    expect(seen.tx).toBe(0); expect(seen.updateMany).toBe(0);
  });
  it.each(['updateStatus', 'reschedule'] as const)('%s with an invalid actor -> 403 before any lookup', async (m) => {
    const { svc, seen } = mk();
    for (const a of BAD) await expect((svc as any)[m]('c1', 'a1', { status: 'confirmed', date: '2031-04-07', startTime: '09:00' }, a)).rejects.toThrow(ForbiddenException);
    expect(seen.findFirst.length).toBe(0);
  });
});

describe('booking ownership is checked before any database access', () => {
  it('AppointmentsService.book: a dentist booking another dentist -> 403, nothing read or written', async () => {
    const { svc, prisma } = mk();
    await expect(svc.book('c1', dentist(D1), { dentistId: D2, patientId: 'p', date: '2031-04-07', startTime: '09:00' } as any)).rejects.toThrow(ForbiddenException);
    expect(prisma.patient.findFirst).not.toHaveBeenCalled(); expect(prisma.user.findFirst).not.toHaveBeenCalled(); expect(prisma.appointmentSlot.findFirst).not.toHaveBeenCalled();
  });
  it('AppointmentsService.book: an invalid actor -> 403', async () => {
    const { svc } = mk();
    for (const a of BAD) await expect(svc.book('c1', a, { dentistId: D1 } as any)).rejects.toThrow(ForbiddenException);
  });
  it('SchedulingService.bookAppointment: a dentist booking another dentist -> 403 before any lookup; invalid actor -> 403', async () => {
    const prisma: any = { patient: { findFirst: jest.fn() }, user: { findFirst: jest.fn() } };
    const s = new SchedulingService(prisma, {} as any);
    const base: any = { clinicId: 'c1', patientId: 'p', dentistId: D2, appointmentDate: '2031-04-07', startTime: '09:00', endTime: '09:30' };
    await expect(s.bookAppointment({ ...base, actor: dentist(D1) })).rejects.toThrow(ForbiddenException);
    for (const a of BAD) await expect(s.bookAppointment({ ...base, actor: a })).rejects.toThrow(ForbiddenException);
    expect(prisma.patient.findFirst).not.toHaveBeenCalled(); expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });
});

describe('data minimisation', () => {
  it('GET /doctors never selects registrationNumber for any role; email/phone only for admins', async () => {
    const calls: any[] = [];
    const prisma: any = { user: { findMany: async (a: any) => { calls.push(a.select); return []; } } };
    const svc = new DoctorAvailabilityService(prisma, {} as any);
    for (const a of [dentist(), reception, admin, superAdmin]) await svc.getDoctors('c1', a);
    for (const sel of calls) expect(sel).not.toHaveProperty('registrationNumber');
    expect(calls[0]).not.toHaveProperty('email'); expect(calls[1]).not.toHaveProperty('phone');
    expect(calls[2]).toMatchObject({ email: true, phone: true }); expect(calls[3]).toMatchObject({ email: true, phone: true });
  });
  it('schedule/day selects no patient phone for any role', async () => {
    const seen: any[] = [];
    const prisma: any = { appointment: { findMany: async (a: any) => { seen.push(a); return []; } }, chair: { findMany: async () => [] } };
    const s = new SchedulingService(prisma, {} as any);
    for (const a of [dentist(), reception, admin, superAdmin]) await s.getDaySchedule('c1', '2031-04-07', a);
    for (const a of seen) { expect(a.include.patient.select).toEqual({ id: true, fullName: true }); expect(a.where.clinicId).toBe('c1'); }
  });
  it('schedule/day with an invalid actor reveals no patient identity', async () => {
    const prisma: any = {
      appointment: { findMany: async () => [{ id: 'a', dentistId: D1, patient: { id: 'p', fullName: 'Secret' } }] },
      chair: { findMany: async () => [] },
    };
    const r = await new SchedulingService(prisma, {} as any).getDaySchedule('c1', '2031-04-07', undefined as any);
    expect(JSON.stringify(r)).not.toContain('Secret');
  });
});

describe('financial redaction is unchanged and still composes with the ownership policy', () => {
  it('redactAppointment still removes estimatedCost, invoice and treatment prices', () => {
    const r: any = redactAppointment({ id: 'a', estimatedCost: 5, invoice: { id: 'i' }, treatments: [{ unitPrice: 1, discountPct: 2, name: 'n' }] });
    expect(r).not.toHaveProperty('estimatedCost'); expect(r).not.toHaveProperty('invoice');
    expect(r.treatments[0]).toEqual({ name: 'n' });
  });
});
