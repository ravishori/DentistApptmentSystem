/**
 * R2-01c: patient / staff information privacy on REAL PostgreSQL (real Prisma `where` clauses, real rows).
 * Skipped unless TEST_DATABASE_URL is set; run through `npm run test:api:db`, which creates a brand-new disposable database on
 * 127.0.0.1:55432 and replays database/migrations. The suite creates its own uniquely tagged rows and never drops or truncates.
 * The shared guard (src/test-support/disposable-db.ts) refuses any other target before a client exists.
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(90_000);

import { PrismaClient } from '@prisma/client';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PatientsService } from './patients.service';
import { ClinicService } from '../clinic/clinic.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { BillingService } from '../billing/billing.service';
import { PackagesService } from '../billing/packages.service';
import { InsuranceService } from '../billing/insurance.service';
import { redactBillingContact } from '../billing/billing-privacy';
import { DoctorAvailabilityService } from '../clinic-management/doctor-availability.service';
import { ChairsService } from '../clinic-management/chairs.service';
import { SchedulingService } from '../clinic-management/scheduling.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
if (url) assertTarget(url);
describeTargetGuard();

d('R2-01c patient and staff privacy on real PostgreSQL', () => {
  let prisma: PrismaClient; let patients: PatientsService; let clinic: ClinicService; let analytics: AnalyticsService;
  let billing: BillingService; let packages: PackagesService; let insurance: InsuranceService;
  let sched: SchedulingService; let avail: DoctorAvailabilityService; let chairs: ChairsService;
  const tag = Date.now().toString(36);
  const DAY = '2032-05-10';   // a Monday (UTC)
  const as = (id: string, role: string) => ({ id, role });
  let c1: string, c2: string, d1: string, d2: string, dC2: string, recId: string, admId: string, supId: string, astId: string;
  let pOne: string, pTwo: string, pBoth: string, pFam: string, pNone: string, pC2: string, pOld: string;
  const phone: Record<string, string> = {};
  let apptOne: string, apptTwo: string, apptBoth1: string, apptBoth2: string, apptFam: string;
  const dent1 = () => as(d1, 'dentist'); const dent2 = () => as(d2, 'dentist');
  const rec = () => as(recId, 'receptionist'); const adm = () => as(admId, 'clinic_admin'); const sup = () => as(supId, 'super_admin');
  const count = async () => (await prisma.$queryRawUnsafe<any[]>(`select (select count(*)::int from patients where clinic_id in ($1::uuid,$2::uuid)) p, (select count(*)::int from appointments where clinic_id in ($1::uuid,$2::uuid)) a`, c1, c2))[0];

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma as any);
    patients = new PatientsService(prisma as any, {} as any);
    clinic = new ClinicService(prisma as any, {} as any);
    analytics = new AnalyticsService(prisma as any);
    billing = new BillingService(prisma as any, { get: () => undefined } as any, { emit: () => true } as any, {} as any);
    packages = new PackagesService(prisma as any);
    insurance = new InsuranceService(prisma as any);
    chairs = new ChairsService(prisma as any);
    avail = new DoctorAvailabilityService(prisma as any, chairs);
    sched = new SchedulingService(prisma as any, chairs, { del: async () => undefined } as any, { emit: () => true } as any);

    const mkClinic = (n: string) => prisma.clinic.create({ data: { name: n + tag, slug: n + tag, email: `${n}${tag}@r201c.test` } as any });
    c1 = (await mkClinic('qa')).id; c2 = (await mkClinic('qb')).id;
    const mkUser = async (clinicId: string, n: string, role: string) => (await prisma.user.create({ data: { clinicId, email: `${n}-${tag}@r201c.test`, phone: '+91777' + n.length + tag.length, passwordHash: 'x', fullName: `${role} ${n}`, role, registrationNumber: `REG-${n}-${tag}` } as any })).id;
    d1 = await mkUser(c1, 'dentone', 'dentist'); d2 = await mkUser(c1, 'denttwo', 'dentist'); dC2 = await mkUser(c2, 'dentthree', 'dentist');
    recId = await mkUser(c1, 'rec', 'receptionist'); admId = await mkUser(c1, 'adm', 'clinic_admin'); supId = await mkUser(c1, 'sup', 'super_admin'); astId = await mkUser(c1, 'ast', 'assistant');
    let n = 0;
    const mkPat = async (clinicId: string, name: string) => {
      phone[name] = `+9198200${String(++n).padStart(5, '0')}`;
      return (await prisma.patient.create({ data: { clinicId, patientCode: `R201C-${name}-${tag}`, fullName: `Zed ${name} ${tag}`, phone: phone[name], email: `${name}-${tag}@pat.test`, waOptIn: true } as any })).id;
    };
    pOne = await mkPat(c1, 'One'); pTwo = await mkPat(c1, 'Two'); pBoth = await mkPat(c1, 'Both'); pFam = await mkPat(c1, 'Fam');
    pNone = await mkPat(c1, 'None'); pC2 = await mkPat(c2, 'Other'); pOld = await mkPat(c1, 'Old');

    const plus30 = (t: string) => { const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) + 30; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`; };
    const mkAppt = async (clinicId: string, patientId: string, dentistId: string, date: string, start: string, status = 'scheduled', notes?: string) =>
      (await prisma.appointment.create({ data: { clinicId, patientId, dentistId, appointmentDate: new Date(date), startTime: start + ':00', endTime: plus30(start), status, clinicalNotes: notes } as any })).id;
    apptOne = await mkAppt(c1, pOne, d1, DAY, '09:00', 'scheduled', `NOTE-ONE-${tag}`);
    apptTwo = await mkAppt(c1, pTwo, d2, DAY, '09:00', 'scheduled', `NOTE-TWO-${tag}`);
    apptBoth1 = await mkAppt(c1, pBoth, d1, DAY, '10:00', 'scheduled', `NOTE-B1-${tag}`);
    apptBoth2 = await mkAppt(c1, pBoth, d2, DAY, '10:30', 'scheduled', `NOTE-B2-${tag}`);
    apptFam = await mkAppt(c1, pFam, d2, DAY, '11:00');
    await mkAppt(c2, pC2, dC2, DAY, '09:00');
    await mkAppt(c1, pOld, d1, '2020-01-06', '09:00', 'completed');       // d1 treated pOld long ago
    await mkAppt(c1, pTwo, d2, '2020-02-03', '09:00', 'completed');       // d2 treated pTwo long ago

    // pOne (seen by d1) and pFam (seen only by d2) are one family
    const g = await prisma.familyGroup.create({ data: { clinicId: c1, headPatientId: pOne } as any });
    await prisma.patientFamilyMember.create({ data: { clinicId: c1, groupId: g.id, patientId: pOne, relationship: 'self' } as any });
    await prisma.patientFamilyMember.create({ data: { clinicId: c1, groupId: g.id, patientId: pFam, relationship: 'spouse' } as any });

    for (const [clinicId, dentistId] of [[c1, d1], [c1, d2]] as const) {
      await avail.createAvailability(clinicId, { dentistId, dayOfWeek: 'monday', startTime: '12:00', endTime: '13:00', slotMins: 30 } as any, adm());
      await avail.generateSlots(clinicId, { dentistId, from: DAY, to: DAY } as any);
    }
  });
  afterAll(async () => { if (prisma) await prisma.$disconnect(); });

  // ── Finding A: patient detail / timeline / family ──────────────────────────────────────────────────────────────────
  it('detail: a dentist opens their own patient and sees only their own appointments', async () => {
    const p: any = await patients.findOne(c1, pBoth, dent1());
    expect(p.id).toBe(pBoth);
    expect(p.appointments.map((a: any) => a.id)).toEqual([apptBoth1]);
    expect(JSON.stringify(p)).not.toContain(`NOTE-B2-${tag}`);
  });
  it("detail: a dentist cannot open another dentist's patient, a patient with no appointments, or another clinic's patient -> 404", async () => {
    const before = await count();
    for (const id of [pTwo, pNone, pC2, '00000000-0000-4000-8000-000000000000']) {
      await expect(patients.findOne(c1, id, dent1())).rejects.toThrow(NotFoundException);
      await expect(patients.getTimeline(c1, id, dent1())).rejects.toThrow(NotFoundException);
      await expect(patients.getFamily(c1, id, dent1())).rejects.toThrow(NotFoundException);
    }
    expect(await count()).toEqual(before);   // refused reads change nothing
  });
  it('detail: receptionist and admins keep clinic-wide operational access (all dentists\' appointments)', async () => {
    for (const actor of [rec(), adm(), sup()]) {
      const p: any = await patients.findOne(c1, pBoth, actor);
      expect(p.appointments.map((a: any) => a.id).sort()).toEqual([apptBoth1, apptBoth2].sort());
    }
    await expect(patients.findOne(c1, pC2, rec())).rejects.toThrow(NotFoundException);   // cross-clinic stays 404 for everyone
  });
  it('timeline: a dentist gets only their own appointments; clinic-wide roles get all', async () => {
    const own: any = await patients.getTimeline(c1, pBoth, dent1());
    expect(own.appointments.map((a: any) => a.id)).toEqual([apptBoth1]);
    const all: any = await patients.getTimeline(c1, pBoth, rec());
    expect(all.appointments).toHaveLength(2);
  });
  it('family: the dentist boundary follows appointment ownership and never exposes phone numbers', async () => {
    const fam: any[] = await patients.getFamily(c1, pOne, dent1());
    expect(fam.map((m) => m.id)).toEqual([pOne]);            // pFam is d2's patient only: not visible to d1
    expect(JSON.stringify(fam)).not.toContain(phone.One);
    expect(Object.keys(fam[0]).sort()).toEqual(['familyHeadId', 'fullName', 'id', 'relationship']);
    const full: any[] = await patients.getFamily(c1, pOne, rec());
    expect(full.map((m) => m.id).sort()).toEqual([pOne, pFam].sort());
    expect(full.find((m) => m.id === pFam).phone).toBe(phone.Fam);
    const detail: any = await patients.findOne(c1, pOne, dent1());
    const members = detail.familyMemberships.flatMap((m: any) => m.group.members.map((x: any) => x.patient));
    expect(members.map((m: any) => m.id)).toEqual([pOne]);
    expect(JSON.stringify(members)).not.toContain('phone');
    const recDetail: any = await patients.findOne(c1, pOne, rec());
    expect(recDetail.familyMemberships.flatMap((m: any) => m.group.members).map((x: any) => x.patient.phone)).toEqual(expect.arrayContaining([phone.Fam]));
  });
  it('unknown roles and a missing actor fail closed on every patient read', async () => {
    for (const actor of [as(astId, 'assistant'), as(astId, 'intern'), as('', 'dentist'), undefined as any, null as any]) {
      await expect(patients.findOne(c1, pBoth, actor)).rejects.toThrow(ForbiddenException);
      await expect(patients.getTimeline(c1, pBoth, actor)).rejects.toThrow(ForbiddenException);
      await expect(patients.getFamily(c1, pBoth, actor)).rejects.toThrow(ForbiddenException);
      await expect(patients.findAll(c1, {} as any, actor)).rejects.toThrow(ForbiddenException);
    }
  });

  // ── Finding C: patient search ──────────────────────────────────────────────────────────────────────────────────────
  it('search: a dentist matches by NAME only and receives id, name and their own last appointment date', async () => {
    const r: any = await patients.findAll(c1, { search: `Zed Both ${tag}`, page: 1, limit: 20 } as any, dent1());
    expect(r.items).toHaveLength(1);
    expect(Object.keys(r.items[0]).sort()).toEqual(['fullName', 'id', 'lastAppointmentDate']);
    expect(r.items[0].id).toBe(pBoth);
    expect(new Date(r.items[0].lastAppointmentDate).toISOString().slice(0, 10)).toBe(DAY);   // d1's own date, not d2's
    expect(JSON.stringify(r)).not.toMatch(/\+9198200|@pat\.test|R201C-/);
  });
  it('search: phone, email and patient code do not match for a dentist; they still do for receptionist and admin', async () => {
    for (const term of [phone.Two, `Two-${tag}@pat.test`, `R201C-Two-${tag}`]) {
      expect(((await patients.findAll(c1, { search: term, page: 1, limit: 20 } as any, dent1())) as any).items).toHaveLength(0);
      const r: any = await patients.findAll(c1, { search: term, page: 1, limit: 20 } as any, rec());
      expect(r.items.map((i: any) => i.id)).toEqual([pTwo]);
      expect(r.items[0]).toMatchObject({ phone: phone.Two, email: `Two-${tag}@pat.test`, patientCode: `R201C-Two-${tag}`, waOptIn: true });
    }
    expect(((await patients.findAll(c1, { search: `Zed Two ${tag}`, page: 1, limit: 20 } as any, adm())) as any).items[0].phone).toBe(phone.Two);
  });
  it('search: stays clinic-scoped for every role, and a dentist can still find a patient with no appointments yet (booking workflow)', async () => {
    for (const actor of [dent1(), rec(), adm()]) {
      expect(((await patients.findAll(c1, { search: 'Zed Other', page: 1, limit: 20 } as any, actor)) as any).items).toHaveLength(0);
    }
    const r: any = await patients.findAll(c1, { search: `Zed None ${tag}`, page: 1, limit: 20 } as any, dent1());
    expect(r.items.map((i: any) => i.id)).toEqual([pNone]);
    expect(r.items[0].lastAppointmentDate).toBeNull();
  });

  // ── Finding B: dentist directory ───────────────────────────────────────────────────────────────────────────────────
  it('directory: returns only id, name, role, specialization of this clinic; no phone, email or registration number', async () => {
    const rows: any[] = await clinic.getDentists(c1);
    expect(rows.map((r) => r.id).sort()).toEqual([d1, d2, admId].sort());
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(['fullName', 'id', 'role', 'specialization']);
    expect(JSON.stringify(rows)).not.toMatch(/@r201c\.test|\+91777|REG-/);
    expect(rows.map((r) => r.id)).not.toContain(dC2);
  });

  // ── Finding D: billing, packages, enrollments, claims ──────────────────────────────────────────────────────────────
  it('billing: invoices, enrollments and claims carry patient phone/email for intake roles and admins only', async () => {
    const inv = await prisma.invoice.create({ data: { clinicId: c1, patientId: pOne, invoiceNumber: `INV-${tag}`, invoiceDate: new Date(), totalAmount: 1000, balanceAmount: 1000 } as any });
    const pkg = await prisma.treatmentPackage.create({ data: { clinicId: c1, name: `Pkg ${tag}`, totalPrice: 1000 } as any });
    const enr = await prisma.packageEnrollment.create({ data: { clinicId: c1, patientId: pOne, packageId: pkg.id, visitsTotal: 2, totalAmount: 1000 } as any });
    const clm = await prisma.insuranceClaim.create({ data: { clinicId: c1, invoiceId: inv.id, patientId: pOne, insurerName: 'Ins', claimAmount: 500 } as any });
    const reads = async (role: string) => [
      redactBillingContact(role, await billing.findAll(c1, { page: 1, limit: 50 } as any, rec())),
      redactBillingContact(role, await billing.findOne(c1, inv.id, rec())),
      redactBillingContact(role, await packages.getPackage(c1, pkg.id, rec())),
      redactBillingContact(role, await packages.listEnrollments(c1, undefined, undefined, rec())),
      redactBillingContact(role, await packages.getEnrollment(c1, enr.id, rec())),
      redactBillingContact(role, await insurance.listClaims(c1, undefined, undefined, rec())),
      redactBillingContact(role, await insurance.getClaim(c1, clm.id, rec())),
    ];
    for (const role of ['dentist', 'assistant', 'intern']) {
      const out = JSON.stringify(await reads(role));
      expect(out).not.toContain(phone.One);
      expect(out).not.toContain(`One-${tag}@pat.test`);
      expect(out).toContain(`Zed One ${tag}`);       // the patient's name (and every money field) survives
      expect(out).toContain('1000');
    }
    for (const role of ['receptionist', 'clinic_admin', 'super_admin']) {
      const out = JSON.stringify(await reads(role));
      expect(out).toContain(phone.One);
    }
  });

  // ── Finding D2: inactive-patients analytics ────────────────────────────────────────────────────────────────────────
  it('inactive patients: a dentist sees only patients they have treated, names only, ownership enforced in SQL', async () => {
    const rows: any[] = await analytics.getInactivePatients(c1, 90, 100, dent1());
    const ids = rows.map((r) => r.patientId);
    expect(ids).toEqual(expect.arrayContaining([pOld, pOne, pBoth]));
    expect(ids).not.toContain(pTwo);          // d2's patient
    expect(ids).not.toContain(pFam);
    expect(ids).not.toContain(pNone);          // never seen by d1
    expect(ids).not.toContain(pC2);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(['daysInactive', 'fullName', 'lastVisit', 'patientId', 'riskLevel', 'totalVisits']);
    expect(JSON.stringify(rows)).not.toMatch(/\+9198200|@pat\.test/);
    expect(rows.find((r) => r.patientId === pOld).daysInactive).toBeGreaterThan(365);
  });
  it('inactive patients: the inactivity clock uses the dentist\'s OWN visits, and another dentist\'s visit does not reveal itself', async () => {
    const asD2: any[] = await analytics.getInactivePatients(c1, 90, 100, dent2());
    expect(asD2.map((r) => r.patientId)).toEqual(expect.arrayContaining([pTwo]));
    expect(asD2.map((r) => r.patientId)).not.toContain(pOld);
    const pTwoRow = asD2.find((r) => r.patientId === pTwo);
    expect(new Date(pTwoRow.lastVisit).toISOString().slice(0, 10)).toBe('2020-02-03');
  });
  it('inactive patients: receptionist and admin keep the full clinic recall list with phones; others are refused', async () => {
    for (const actor of [rec(), adm(), sup()]) {
      const rows: any[] = await analytics.getInactivePatients(c1, 90, 500, actor);
      const ids = rows.map((r) => r.patientId);
      expect(ids).toEqual(expect.arrayContaining([pOld, pTwo, pNone]));
      expect(ids).not.toContain(pC2);
      expect(rows.find((r) => r.patientId === pTwo).phone).toBe(phone.Two);
    }
    for (const actor of [as(astId, 'assistant'), undefined as any]) await expect(analytics.getInactivePatients(c1, 90, 50, actor)).rejects.toThrow(ForbiddenException);
  });

  // ── Findings E/F: scheduling reads and booking conflict ─────────────────────────────────────────────────────────────
  it('scheduling reads: a dentist id from another clinic is 404; an in-clinic dentist with no slots/rules is an empty 200', async () => {
    await expect(sched.getFreeSlots(c1, dC2, DAY)).rejects.toThrow(NotFoundException);
    await expect(avail.getAvailability(c1, { dentistId: dC2, from: DAY, to: DAY } as any, adm())).rejects.toThrow(NotFoundException);
    await expect(avail.listAvailabilities(c1, dC2)).rejects.toThrow(NotFoundException);
    expect(await avail.listAvailabilities(c1, d2)).toHaveLength(1);   // in-clinic dentist: the real rule list
    expect(await sched.getFreeSlots(c1, d1, '2032-05-11')).toEqual([]);    // a day with no generated slots
    const grid: any = await avail.getAvailability(c1, { dentistId: d2, from: '2032-05-11', to: '2032-05-11' } as any, adm());
    expect(grid).toHaveLength(1);
    expect(grid[0].dentist.id).toBe(d2);
  });
  it('booking conflict: a dentist gets a generic message; receptionist and admin keep the operational message; the slot is not consumed', async () => {
    const free = async (dentistId: string) => ((await sched.getFreeSlots(c1, dentistId, DAY)) as any[]).length;
    // pBoth already has appointments at 10:00 (d1) and 10:30 (d2). Slots for d1 exist at 12:00 and 12:30 only, so give pBoth a 12:00 appointment with d2:
    await prisma.appointment.create({ data: { clinicId: c1, patientId: pNone, dentistId: d2, appointmentDate: new Date(DAY), startTime: '12:00:00', endTime: '12:30:00', status: 'scheduled' } as any });
    const before = await free(d1);
    const book = (actor: any) => sched.bookAppointment({ clinicId: c1, patientId: pNone, dentistId: actor.role === 'dentist' ? actor.id : d1, appointmentDate: DAY, startTime: '12:00', endTime: '12:30', actor });
    const e1: any = await book(dent1()).catch((e) => e);
    expect(e1).toBeInstanceOf(ConflictException);
    expect(e1.message).toBe('That time is not available.');
    for (const actor of [rec(), adm()]) {
      const e: any = await book(actor).catch((x) => x);
      expect(e).toBeInstanceOf(ConflictException);
      expect(e.message).toBe('Patient already has an appointment at this time');
    }
    expect(await free(d1)).toBe(before);   // the claimed slot was rolled back each time
  });
});
