/**
 * R2-01b: appointment ownership and privacy on REAL PostgreSQL (the real Prisma `where` clauses, real rows, real FK/CHECK constraints).
 * Skipped unless TEST_DATABASE_URL is set; run through `npm run test:api:db`, which creates a brand-new disposable database on
 * 127.0.0.1:55432 and replays database/migrations. The suite creates its own uniquely tagged rows and never drops or truncates anything.
 * The shared guard (src/test-support/disposable-db.ts) refuses any other target before a client exists.
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(90_000);

import { PrismaClient } from '@prisma/client';
import dayjs from 'dayjs';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { DoctorAvailabilityService } from '../clinic-management/doctor-availability.service';
import { ChairsService } from '../clinic-management/chairs.service';
import { SchedulingService } from '../clinic-management/scheduling.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
if (url) assertTarget(url);
describeTargetGuard();

d('R2-01b appointment ownership and privacy on real PostgreSQL', () => {
  let prisma: PrismaClient; let appts: AppointmentsService; let sched: SchedulingService; let avail: DoctorAvailabilityService; let chairs: ChairsService;
  const tag = Date.now().toString(36);
  const DAY = '2031-04-07';                       // a Monday (UTC)
  const TODAY = dayjs().format('YYYY-MM-DD');     // what todaySchedule() queries
  let c1: string, c2: string, dent1: string, dent2: string, dentC2: string, pA: string, pB: string, pC2: string, pT: string;
  let apptA: string, apptB: string, apptC2: string, apptTodayA: string, apptTodayB: string;
  const phones: Record<string, string> = {};
  const as = (id: string, role: string) => ({ id, role });
  let recId = '', admId = '', supId = '';          // real users (booked_by_user_id is a foreign key)
  const rec = () => as(recId, 'receptionist');
  const adm = () => as(admId, 'clinic_admin');
  const sup = () => as(supId, 'super_admin');
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma as any);
    chairs = new ChairsService(prisma as any);
    avail = new DoctorAvailabilityService(prisma as any, chairs);
    appts = new AppointmentsService(prisma as any, { del: async () => undefined } as any, { emit: () => true } as any);
    sched = new SchedulingService(prisma as any, chairs, { del: async () => undefined } as any, { emit: () => true } as any);
    const mkClinic = (n: string) => prisma.clinic.create({ data: { name: n + tag, slug: n + tag, email: `${n}${tag}@r201b.test` } as any });
    c1 = (await mkClinic('pa')).id; c2 = (await mkClinic('pb')).id;
    const mkUser = (clinicId: string, n: string) => prisma.user.create({ data: { clinicId, email: `${n}-${tag}@r201b.test`, phone: '+9190000' + n.length, passwordHash: 'x', fullName: `Dr ${n}`, role: 'dentist', registrationNumber: `REG-${n}-${tag}` } as any });
    dent1 = (await mkUser(c1, 'one')).id; dent2 = (await mkUser(c1, 'two')).id; dentC2 = (await mkUser(c2, 'three')).id;
    const mkStaff = async (role: string) => (await prisma.user.create({ data: { clinicId: c1, email: `${role}-${tag}@r201b.test`, passwordHash: 'x', fullName: `${role} ${tag}`, role } as any })).id;
    recId = await mkStaff('receptionist'); admId = await mkStaff('clinic_admin'); supId = await mkStaff('super_admin');
    const mkPat = async (clinicId: string, n: string, phone: string) => { phones[n] = phone; return (await prisma.patient.create({ data: { clinicId, patientCode: `R201B-${n}-${tag}`, fullName: `Pat ${n} ${tag}`, phone } as any })).id; };
    pA = await mkPat(c1, 'A', '+919810000001'); pB = await mkPat(c1, 'B', '+919810000002'); pC2 = await mkPat(c2, 'C', '+919810000003'); pT = await mkPat(c1, 'T', '+919810000004');
    for (const [clinic, dentist] of [[c1, dent1], [c1, dent2], [c2, dentC2]] as const) {
      for (const day of [DAY, TODAY]) {
        const dow = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(day).getUTCDay()];
        await avail.createAvailability(clinic, { dentistId: dentist, dayOfWeek: dow, startTime: '09:00', endTime: '11:00', slotMins: 30 } as any, adm()).catch(() => undefined);
        await avail.generateSlots(clinic, { dentistId: dentist, from: day, to: day } as any);
      }
    }
    const book = (clinic: string, dentist: string, patientId: string, date: string, startTime: string) =>
      appts.book(clinic, rec(), { patientId, dentistId: dentist, date, startTime, type: 'consultation' } as any) as Promise<any>;
    apptA = (await book(c1, dent1, pA, DAY, '09:00')).id;
    apptB = (await book(c1, dent2, pB, DAY, '09:00')).id;
    apptC2 = (await book(c2, dentC2, pC2, DAY, '09:00')).id;
    apptTodayA = (await book(c1, dent1, pA, TODAY, '09:30')).id;
    apptTodayB = (await book(c1, dent2, pB, TODAY, '09:30')).id;
  });
  afterAll(async () => { if (prisma) await prisma.$disconnect(); });

  it('detail: a dentist reads their own appointment with the full intake patient fields', async () => {
    const a: any = await appts.findOne(c1, apptA, as(dent1, 'dentist'));
    expect(a.id).toBe(apptA);
    expect(a.patient).toMatchObject({ id: pA, phone: phones.A, waOptIn: expect.any(Boolean), patientCode: expect.stringContaining('R201B-A') });
  });
  it("detail: Dentist A cannot read Dentist B's appointment -> 404, same message as a missing id", async () => {
    const err: any = await appts.findOne(c1, apptB, as(dent1, 'dentist')).catch(e => e);
    const none: any = await appts.findOne(c1, '00000000-0000-4000-8000-000000000000', as(dent1, 'dentist')).catch(e => e);
    expect(err).toBeInstanceOf(NotFoundException); expect(err.message).toBe(none.message);
  });
  it('detail: cross-clinic -> 404 for every role, including super_admin (clinic-scoped by the token)', async () => {
    for (const a of [as(dent1, 'dentist'), rec(), adm(), sup()]) {
      await expect(appts.findOne(c1, apptC2, a)).rejects.toThrow(NotFoundException);
      await expect(appts.findOne(c2, apptA, a)).rejects.toThrow(NotFoundException);
    }
  });
  it('detail: receptionist, clinic admin and super_admin read any appointment of the clinic', async () => {
    for (const a of [rec(), adm(), sup()]) {
      expect(((await appts.findOne(c1, apptA, a)) as any).id).toBe(apptA);
      expect(((await appts.findOne(c1, apptB, a)) as any).id).toBe(apptB);
    }
  });

  it('list: Dentist A sees only their own appointments, and a manipulated dentistId cannot widen it', async () => {
    for (const filters of [{}, { dentistId: dent2 }, { dentistId: dent2, patientId: pB }, { date: DAY, dentistId: dent2 }] as any[]) {
      const r: any = await appts.findAll(c1, { page: 1, limit: 50, ...filters }, as(dent1, 'dentist'));
      expect(r.items.every((i: any) => i.dentistId === dent1)).toBe(true);
      expect(r.items.map((i: any) => i.id)).not.toContain(apptB);
      const json = JSON.stringify(r); expect(json).not.toContain(phones.B); expect(json).not.toContain(`Pat B ${tag}`);
      expect(r.total).toBe(r.items.length);   // the count is scoped too (no total leak)
    }
  });
  it('list: receptionist and admins see the whole clinic (not clinic 2) and may filter by dentist', async () => {
    for (const a of [rec(), adm(), sup()]) {
      const all: any = await appts.findAll(c1, { page: 1, limit: 100, date: DAY } as any, a);
      expect(all.items.map((i: any) => i.id).sort()).toEqual([apptA, apptB].sort());
      const only2: any = await appts.findAll(c1, { page: 1, limit: 100, date: DAY, dentistId: dent2 } as any, a);
      expect(only2.items.map((i: any) => i.id)).toEqual([apptB]);
    }
  });
  it('today: a dentist is pinned to their own appointments; clinic-wide roles are not', async () => {
    const mine: any[] = await appts.todaySchedule(c1, dent2, as(dent1, 'dentist'));   // manipulated filter
    expect(mine.map(a => a.id)).toContain(apptTodayA); expect(mine.map(a => a.id)).not.toContain(apptTodayB);
    expect(JSON.stringify(mine)).not.toContain(phones.B);
    const all: any[] = await appts.todaySchedule(c1, undefined, rec());
    expect(all.map(a => a.id)).toEqual(expect.arrayContaining([apptTodayA, apptTodayB]));
    expect((await appts.todaySchedule(c2, undefined, adm())).map((a: any) => a.id)).not.toContain(apptTodayA);
  });

  it('booking: a dentist booking into their own slot succeeds and the response carries the patient id and name only', async () => {
    const a: any = await appts.book(c1, as(dent1, 'dentist'), { patientId: pT, dentistId: dent1, date: DAY, startTime: '10:00', type: 'consultation' } as any);
    expect(a.patient).toEqual({ id: pT, fullName: `Pat T ${tag}` });
    expect(JSON.stringify(a)).not.toMatch(/phone|patientCode|waOptIn/i);
    const stored = await rows('select booked_by_user_id from appointments where id=$1::uuid', a.id);
    expect(stored[0].booked_by_user_id).toBe(dent1);   // FK to users: a real dentist id
  });
  it("booking: a dentist booking Dentist B's slot is refused (403) and nothing is written or claimed", async () => {
    const before = (await rows(`select (select count(*)::int from appointments where dentist_id=$1::uuid) a, (select count(*)::int from appointment_slots where dentist_id=$1::uuid and is_booked) s`, dent2))[0];
    await expect(appts.book(c1, as(dent1, 'dentist'), { patientId: pT, dentistId: dent2, date: DAY, startTime: '10:00', type: 'consultation' } as any)).rejects.toThrow(ForbiddenException);
    await expect(sched.bookAppointment({ clinicId: c1, patientId: pT, dentistId: dent2, appointmentDate: DAY, startTime: '10:00', endTime: '10:30', actor: as(dent1, 'dentist') })).rejects.toThrow(ForbiddenException);
    const after = (await rows(`select (select count(*)::int from appointments where dentist_id=$1::uuid) a, (select count(*)::int from appointment_slots where dentist_id=$1::uuid and is_booked) s`, dent2))[0];
    expect(after).toEqual(before);
  });
  it('booking: a receptionist and an admin may book for any dentist; their intake response keeps the phone', async () => {
    const a: any = await appts.book(c1, rec(), { patientId: pT, dentistId: dent2, date: DAY, startTime: '10:00', type: 'consultation' } as any);
    expect(a.patient).toMatchObject({ phone: phones.T });
    const b: any = await sched.bookAppointment({ clinicId: c1, patientId: pA, dentistId: dent2, appointmentDate: DAY, startTime: '10:30', endTime: '11:00', actor: adm() });
    expect(b.patient).toMatchObject({ phone: phones.A });
  });
  it('booking: a dentist booking into their own slot through the clinic-management path also returns the restricted patient', async () => {
    const b: any = await sched.bookAppointment({ clinicId: c1, patientId: pT, dentistId: dent1, appointmentDate: DAY, startTime: '10:30', endTime: '11:00', actor: as(dent1, 'dentist') });
    expect(b.patient).toEqual({ id: pT, fullName: `Pat T ${tag}` });
  });

  it("status and reschedule: Dentist A cannot touch Dentist B's appointment (404) and the row is unchanged", async () => {
    const before = (await rows('select status, start_time, slot_id from appointments where id=$1::uuid', apptB))[0];
    await expect(appts.updateStatus(c1, apptB, { status: 'cancelled', reason: 'not yours to cancel' } as any, as(dent1, 'dentist'))).rejects.toThrow(NotFoundException);
    await expect(appts.reschedule(c1, apptB, { date: DAY, startTime: '10:30' } as any, as(dent1, 'dentist'))).rejects.toThrow(NotFoundException);
    expect((await rows('select status, start_time, slot_id from appointments where id=$1::uuid', apptB))[0]).toEqual(before);
  });
  it('status: the owner and the front desk can still change status', async () => {
    expect(((await appts.updateStatus(c1, apptA, { status: 'confirmed' } as any, as(dent1, 'dentist'))) as any).status).toBe('confirmed');
    expect(((await appts.updateStatus(c1, apptB, { status: 'confirmed' } as any, rec())) as any).status).toBe('confirmed');
  });
  it('status: another clinic is a 404 for every role', async () => {
    for (const a of [as(dent1, 'dentist'), rec(), adm(), sup()]) await expect(appts.updateStatus(c1, apptC2, { status: 'confirmed' } as any, a)).rejects.toThrow(NotFoundException);
  });

  it('invalid actors are refused before the database is touched', async () => {
    for (const bad of [undefined, null, {}, { id: 'x', role: 'assistant' }] as any[]) {
      await expect(appts.findOne(c1, apptA, bad)).rejects.toThrow(ForbiddenException);
      await expect(appts.findAll(c1, {} as any, bad)).rejects.toThrow(ForbiddenException);
    }
  });

  it('GET /doctors: no registrationNumber for any role; email/phone only for admins; the column still exists for prescriptions', async () => {
    for (const a of [as(dent1, 'dentist'), rec(), adm(), sup()]) {
      const docs: any[] = await avail.getDoctors(c1, a);
      expect(docs.length).toBe(2);
      for (const doc of docs) expect(doc).not.toHaveProperty('registrationNumber');
      const contact = a.role === 'clinic_admin' || a.role === 'super_admin';
      for (const doc of docs) { expect('email' in doc).toBe(contact); expect('phone' in doc).toBe(contact); }
      expect(JSON.stringify(docs)).not.toContain('REG-');
    }
    expect((await rows('select registration_number from users where id=$1::uuid', dent1))[0].registration_number).toBe(`REG-one-${tag}`);   // data preserved
  });
  it('schedule/day: no patient phone for any role; a dentist sees patient names only on their own appointments', async () => {
    for (const a of [as(dent1, 'dentist'), rec(), adm(), sup()]) {
      const r = JSON.stringify(await sched.getDaySchedule(c1, DAY, a));
      for (const p of Object.values(phones)) expect(r).not.toContain(p);
    }
    const dentView = JSON.stringify(await sched.getDaySchedule(c1, DAY, as(dent1, 'dentist')));
    expect(dentView).toContain(`Pat A ${tag}`); expect(dentView).not.toContain(`Pat B ${tag}`);
    const deskView = JSON.stringify(await sched.getDaySchedule(c1, DAY, rec()));
    expect(deskView).toContain(`Pat A ${tag}`); expect(deskView).toContain(`Pat B ${tag}`);
    expect(JSON.stringify(await sched.getDaySchedule(c2, DAY, adm()))).not.toContain(`Pat A ${tag}`);
  });
  it('intake keeps the phone for authorised roles (GET /appointments for the receptionist and admin)', async () => {
    for (const a of [rec(), adm()]) expect(JSON.stringify(await appts.findAll(c1, { date: DAY, limit: 50 } as any, a))).toContain(phones.A);
  });
});
