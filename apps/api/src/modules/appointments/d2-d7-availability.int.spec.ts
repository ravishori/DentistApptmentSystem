/**
 * Real-PostgreSQL rehearsal: availability generation -> D2 booking (and D7 booking) against the ACTUAL CHECK constraints.
 * Skipped unless TEST_DATABASE_URL is set. Use a brand-new DISPOSABLE database on the disposable cluster (port 55432) whose
 * schema was created with database/migrations/00000000000000_init/migration.sql. The suite creates its own rows (unique
 * slugs/codes) and never drops or truncates anything.
 *
 * TARGET SAFETY (fails closed, checked BEFORE any Prisma client exists or any statement runs; see `assertDisposableTarget`):
 * host must be localhost / 127.0.0.1 / [::1]; the port must be written explicitly and be 55432 (the disposable cluster; the
 * default port, an omitted port and 5432 are all refused); the database name must say it is disposable (disposable | test |
 * tmp | e2e | rehearsal); only the postgres scheme is accepted. After connecting, the server's own port and database name are
 * re-checked (`inet_server_port()` / `current_database()`) before setup. The guard is unit-tested below WITHOUT a database.
 * Run: TEST_DATABASE_URL=postgresql://...:55432/<disposable db> npx jest d2-d7-availability.int
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(60_000);

import { PrismaClient } from '@prisma/client';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { DoctorAvailabilityService } from '../clinic-management/doctor-availability.service';
import { ChairsService } from '../clinic-management/chairs.service';
import { SchedulingService } from '../clinic-management/scheduling.service';
import { assertTarget, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
if (url) assertTarget(url);                 // shared guard (src/test-support): refuses anything that is not a local 55432 disposable database, before any test runs
describeTargetGuard();

const DISPOSABLE_PORT = '55432';
const DISPOSABLE_NAME = /disposable|test|tmp|e2e|rehearsal/i;
/** Pure: throws unless `u` is a local, explicitly-ported (55432), explicitly disposable PostgreSQL target. Never connects. */
export function assertDisposableTarget(u: string | undefined): void {
  const refuse = (why: string): never => { throw new Error(`TEST_DATABASE_URL is not a safe disposable target (${why}); refusing to run`); };
  if (!u) return refuse('empty');
  let x: URL;
  try { x = new URL(u); } catch { return refuse('not a URL'); }
  if (!['postgresql:', 'postgres:'].includes(x.protocol)) refuse('not a postgres URL');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)) refuse('host is not local');
  if (x.port === '') refuse('port not given explicitly (the default is 5432)');
  if (x.port === '5432') refuse('port 5432');
  if (x.port !== DISPOSABLE_PORT) refuse(`port is not ${DISPOSABLE_PORT}`);
  const name = decodeURIComponent(x.pathname.replace(/^\//, ''));
  if (!name || name.includes('/')) refuse('no single database name');
  if (!DISPOSABLE_NAME.test(name)) refuse('database name does not say it is disposable');
}

describe('target-safety guard (no database is contacted)', () => {
  const ok = 'postgresql://u:p@127.0.0.1:55432/d2d7_rehearsal_20261206_000000';
  it('accepts a local, explicitly-ported (55432), disposable-named target', () => {
    expect(() => assertDisposableTarget(ok)).not.toThrow();
    expect(() => assertDisposableTarget('postgres://u@localhost:55432/dentalease_disposable_dev')).not.toThrow();
    expect(() => assertDisposableTarget('postgresql://u@[::1]:55432/my_test_db?schema=public')).not.toThrow();
  });
  it.each([
    ['port 5432', 'postgresql://u:p@127.0.0.1:5432/d2d7_rehearsal_x'],
    ['no port (defaults to 5432)', 'postgresql://u:p@127.0.0.1/d2d7_rehearsal_x'],
    ['another port', 'postgresql://u:p@127.0.0.1:5433/d2d7_rehearsal_x'],
    ['a remote host', 'postgresql://u:p@db.example.com:55432/d2d7_rehearsal_x'],
    ['a private-network host', 'postgresql://u:p@10.0.0.5:55432/d2d7_rehearsal_x'],
    ['a look-alike host', 'postgresql://u:p@127.0.0.1.evil.test:55432/d2d7_rehearsal_x'],
    ['a production-looking name', 'postgresql://u:p@127.0.0.1:55432/dentalease_db'],
    ['a name without a disposable marker', 'postgresql://u:p@127.0.0.1:55432/dentalease_dev'],
    ['no database name', 'postgresql://u:p@127.0.0.1:55432/'],
    ['a nested path', 'postgresql://u:p@127.0.0.1:55432/a/test'],
    ['a non-postgres scheme', 'mysql://u:p@127.0.0.1:55432/test_db'],
    ['not a URL', 'not a url'],
    ['an empty value', ''],
  ])('refuses %s', (_n, u) => {
    expect(() => assertDisposableTarget(u)).toThrow(/not a safe disposable target/);
  });
  it('refuses a disposable-looking name on port 5432 and a disposable port with a production name (both conditions are required)', () => {
    expect(() => assertDisposableTarget('postgresql://u@localhost:5432/test_db')).toThrow(/5432/);
    expect(() => assertDisposableTarget('postgresql://u@localhost:55432/production')).toThrow(/disposable/);
  });
  it('the guard is a pure function: it needs no database and creates no client', () => {
    expect(typeof assertDisposableTarget).toBe('function');
  });
});

d('D2 / D7 availability and booking on real PostgreSQL', () => {
  // Created in beforeAll, only AFTER the target has been validated (nothing is constructed while Jest merely collects tests).
  let prisma: PrismaClient; let chairs: ChairsService; let avail: DoctorAvailabilityService; let d2: AppointmentsService; let d7: SchedulingService;
  const cache: any = { del: async () => undefined };
  const emitted: any[] = [];
  const emitter: any = { emit: (...a: any[]) => { emitted.push(a); return true; } };
  const tag = Date.now().toString(36);
  const DAY = '2031-04-07';          // a Monday (UTC)
  let c1: string, c2: string, dent1: string, dent2: string, dentC2: string, p1: string, p2: string, p3: string, pC2: string;

  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);   // `prisma` is assigned in beforeAll
  const bookD2 = (o: any = {}) => d2.book(o.clinic ?? c1, { id: dent1, role: 'clinic_admin' }, { patientId: p1, dentistId: dent1, date: DAY, startTime: '09:00', type: 'consultation', ...o } as any);

  beforeAll(async () => {
    assertDisposableTarget(url);                                           // 1. validate the string: no client, no connection yet
    prisma = new PrismaClient({ datasources: { db: { url } } });
    const ident: any[] = await prisma.$queryRawUnsafe('select inet_server_port()::int as port, current_database() as db');   // 2. confirm what we are really connected to
    if (Number(ident[0].port) !== Number(DISPOSABLE_PORT) || !DISPOSABLE_NAME.test(String(ident[0].db))) {
      await prisma.$disconnect();
      throw new Error(`connected server is not the disposable target (port ${ident[0].port}, database ${ident[0].db}); refusing to run`);
    }
    chairs = new ChairsService(prisma as any);
    avail = new DoctorAvailabilityService(prisma as any, chairs);
    d2 = new AppointmentsService(prisma as any, cache, emitter);
    d7 = new SchedulingService(prisma as any, chairs, cache, emitter);
    const mkClinic = (n: string) => prisma.clinic.create({ data: { name: n + tag, slug: n + tag, email: `${n}${tag}@d2d7.test` } as any });
    c1 = (await mkClinic('ca')).id; c2 = (await mkClinic('cb')).id;
    const mkUser = (clinicId: string, n: string) => prisma.user.create({ data: { clinicId, email: `${n}-${tag}@d2d7.test`, passwordHash: 'x', fullName: `Dr ${n}`, role: 'dentist' } as any });
    dent1 = (await mkUser(c1, 'one')).id; dent2 = (await mkUser(c1, 'two')).id; dentC2 = (await mkUser(c2, 'three')).id;
    const mkPat = (clinicId: string, n: string) => prisma.patient.create({ data: { clinicId, patientCode: `D2-${n}-${tag}`, fullName: `P ${n}`, phone: '+9100000' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0') } as any });
    p1 = (await mkPat(c1, '1')).id; p2 = (await mkPat(c1, '2')).id; p3 = (await mkPat(c1, '3')).id; pC2 = (await mkPat(c2, 'x')).id;
    for (const [clinic, dentist] of [[c1, dent1], [c1, dent2], [c2, dentC2]] as const) {
      await avail.createAvailability(clinic, { dentistId: dentist, dayOfWeek: 'monday', startTime: '09:00', endTime: '11:00', slotMins: 30 } as any, { id: 'u-test', role: 'clinic_admin' });
      await avail.generateSlots(clinic, { dentistId: dentist, from: DAY, to: DAY } as any);
    }
  });
  afterAll(async () => { if (prisma) await prisma.$disconnect(); });

  it('the real generator persisted HH:MM:SS and the live CHECK constraints are in force', async () => {
    const s = await rows('select start_time, end_time from appointment_slots where clinic_id=$1::uuid and dentist_id=$2::uuid order by start_time', c1, dent1);
    expect(s.map((r) => [r.start_time, r.end_time])).toEqual([['09:00:00', '09:30:00'], ['09:30:00', '10:00:00'], ['10:00:00', '10:30:00'], ['10:30:00', '11:00:00']]);
    const bad = await rows(`select count(*)::int n from appointment_slots where start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$' or end_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$'`);
    expect(bad[0].n).toBe(0);
    // the constraint itself rejects an HH:MM insert (the pre-fix generator behaviour)
    await expect(prisma.appointmentSlot.create({ data: { clinicId: c1, dentistId: dent1, slotDate: new Date(DAY), startTime: '12:00', endTime: '12:30' } as any })).rejects.toThrow(/slots_start_time_fmt|check constraint/i);
  });

  it('D2: a generated slot is booked from an HH:MM request; the appointment is stored canonically and the slot claimed', async () => {
    const a: any = await bookD2({ startTime: '09:00' });
    const r = await rows('select a.start_time, a.end_time, a.slot_id, s.is_booked, s.id slot from appointments a join appointment_slots s on s.id=a.slot_id where a.id=$1::uuid', a.id);
    expect(r[0]).toMatchObject({ start_time: '09:00:00', end_time: '09:30:00', is_booked: true });
    expect(r[0].slot_id).toBe(r[0].slot);
    expect(emitted.some(([ev]) => ev === 'appointment.booked')).toBe(true);
  });

  it('D2: concurrent bookings of ONE slot: exactly one succeeds, one appointment row exists', async () => {
    const r = await Promise.allSettled([bookD2({ patientId: p1, startTime: '09:30' }), bookD2({ patientId: p2, startTime: '09:30' }), bookD2({ patientId: p3, startTime: '09:30' })]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const lost = r.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
    expect(lost).toHaveLength(2);
    lost.forEach((x) => expect(x.reason).toEqual(expect.any(Error)));
    const n = await rows(`select count(*)::int n from appointments where clinic_id=$1::uuid and dentist_id=$2::uuid and start_time='09:30:00'`, c1, dent1);
    expect(n[0].n).toBe(1);
  });

  it('D2: a booking after the slot is taken is refused (no second appointment)', async () => {
    const err: any = await bookD2({ patientId: p3, startTime: '09:30' }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect([BadRequestException, ConflictException].some((c) => err instanceof c)).toBe(true);
    const n = await rows(`select count(*)::int n from appointments where dentist_id=$1::uuid and start_time='09:30:00'`, dent1);
    expect(n[0].n).toBe(1);
  });

  it('D2: unavailable (outside hours) and blocked slots are refused', async () => {
    await expect(bookD2({ patientId: p2, startTime: '08:30' })).rejects.toThrow(BadRequestException);
    await expect(bookD2({ patientId: p2, startTime: '11:00' })).rejects.toThrow(BadRequestException);
    await prisma.appointmentSlot.updateMany({ where: { clinicId: c1, dentistId: dent1, startTime: '10:00:00' }, data: { isBlocked: true, blockReason: 'rehearsal' } });
    await expect(bookD2({ patientId: p2, startTime: '10:00' })).rejects.toThrow(BadRequestException);
    const s = await rows(`select is_booked from appointment_slots where dentist_id=$1::uuid and start_time='10:00:00'`, dent1);
    expect(s[0].is_booked).toBe(false);
  });

  it('D2: a controlled failure inside the transaction rolls the slot claim back (real transaction)', async () => {
    const failing: any = new Proxy(prisma, {
      get: (t: any, k) => k === '$transaction'
        ? (fn: any) => t.$transaction((tx: any) => fn(new Proxy(tx, { get: (x: any, kk) => kk === 'appointment' ? { ...x.appointment, create: async () => { throw new Error('forced failure after claim'); } } : x[kk] })))
        : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]),
    });
    const svc = new AppointmentsService(failing, cache, emitter);
    await expect(svc.book(c1, { id: dent1, role: 'clinic_admin' }, { patientId: p2, dentistId: dent1, date: DAY, startTime: '10:30', type: 'consultation' } as any)).rejects.toThrow(/forced failure/);
    const s = await rows(`select is_booked from appointment_slots where dentist_id=$1::uuid and start_time='10:30:00'`, dent1);
    expect(s[0].is_booked).toBe(false);
    const n = await rows(`select count(*)::int n from appointments where dentist_id=$1::uuid and start_time='10:30:00'`, dent1);
    expect(n[0].n).toBe(0);
    await expect(bookD2({ patientId: p2, startTime: '10:30' })).resolves.toBeDefined();   // the slot is usable afterwards
  });

  it('D7: books a generated slot (canonical times); an ALREADY-BOOKED slot is refused with 409 and is left exactly as it was', async () => {
    const ok: any = await d7.bookAppointment({ clinicId: c1, patientId: p3, dentistId: dent2, appointmentDate: DAY, startTime: '09:00', endTime: '09:30', actor: { id: dent1, role: 'clinic_admin' } });
    expect(ok.startTime).toBe('09:00:00');
    // dent1 09:00 was booked by the D2 test above, so this is the already-booked rejection (raised before the transaction starts)
    const before = await rows(`select count(*)::int n from appointments where dentist_id=$1::uuid and start_time='09:00:00'`, dent1);
    const err = await d7.bookAppointment({ clinicId: c1, patientId: p2, dentistId: dent1, appointmentDate: DAY, startTime: '09:00', endTime: '09:30', actor: { id: dent1, role: 'clinic_admin' } }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(String(err.message)).toMatch(/already booked/);
    const after = await rows(`select count(*)::int n from appointments where dentist_id=$1::uuid and start_time='09:00:00'`, dent1);
    expect(after[0].n).toBe(before[0].n);
    const s = await rows(`select is_booked from appointment_slots where dentist_id=$1::uuid and start_time='09:00:00'`, dent1);
    expect(s[0].is_booked).toBe(true);
  });

  it('D7: the rollback of a failed claim leaves a previously free slot free', async () => {
    // The slot is FREE and exists, so the claim succeeds; the patient already has the race-winning 09:30 appointment with dent1,
    // so the overlap check fails INSIDE the transaction and the claim must be rolled back.
    const winner = (await rows(`select patient_id from appointments where dentist_id=$1::uuid and start_time='09:30:00'`, dent1))[0].patient_id;
    const err = await d7.bookAppointment({ clinicId: c1, patientId: winner, dentistId: dent2, appointmentDate: DAY, startTime: '09:30', endTime: '10:00', actor: { id: dent1, role: 'clinic_admin' } }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    const s = await rows(`select is_booked from appointment_slots where dentist_id=$1::uuid and start_time='09:30:00'`, dent2);
    expect(s[0].is_booked).toBe(false);
  });

  it('tenant isolation: clinic B cannot book clinic A\'s patient, dentist or slots; clinic B\'s own booking works', async () => {
    await expect(d2.book(c2, { id: dentC2, role: 'clinic_admin' }, { patientId: p1, dentistId: dentC2, date: DAY, startTime: '09:00', type: 'consultation' } as any)).rejects.toThrow(NotFoundException);
    await expect(d2.book(c2, { id: dentC2, role: 'clinic_admin' }, { patientId: pC2, dentistId: dent2, date: DAY, startTime: '10:00', type: 'consultation' } as any)).rejects.toThrow(NotFoundException);
    await expect(d7.bookAppointment({ clinicId: c2, patientId: p1, dentistId: dentC2, appointmentDate: DAY, startTime: '09:00', endTime: '09:30', actor: { id: dent1, role: 'clinic_admin' } })).rejects.toThrow(NotFoundException);
    const mine: any = await d2.book(c2, { id: dentC2, role: 'clinic_admin' }, { patientId: pC2, dentistId: dentC2, date: DAY, startTime: '09:00', type: 'consultation' } as any);
    expect(mine.clinicId).toBe(c2);
    const leaked = await rows(`select count(*)::int n from appointments where clinic_id=$1::uuid and (patient_id=$2::uuid or dentist_id in ($3::uuid,$4::uuid))`, c2, p1, dent1, dent2);
    expect(leaked[0].n).toBe(0);
  });
});
