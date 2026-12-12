/**
 * H2 Phase 1 on REAL PostgreSQL. GATED: skipped unless TEST_DATABASE_URL is set; refused unless the target is the disposable cluster (local host,
 * explicit port 55432, a database whose name says it is disposable), re-checked from the server after connecting. Creates its own uniquely tagged
 * rows; never drops, truncates or resets anything. Guard mirrors staff-invitations.int.spec.ts (not imported: importing a spec registers its tests twice).
 * Run: TEST_DATABASE_URL=postgresql://...:55432/<new disposable db> npx jest ehr.int
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(180_000);

import { PrismaClient } from '@prisma/client';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EhrService } from './ehr.service';
import { SUPPORTED_FDI, PRIMARY_FDI as APP_PRIMARY_FDI } from './fdi';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard('postgresql://u@127.0.0.1:55432/e1_invitations_rehearsal_1');


d('H2 EHR on real PostgreSQL', () => {
  let prisma: PrismaClient; let svc: EhrService; const tag = Date.now().toString(36); let n = 0;
  type C = { id: string; dentist: string; admin: string; receptionist: string; inactive: string; patient: string; patient2: string };
  let A: C, B: C;
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const seed = async (nm: string): Promise<C> => {
    const clinic = await prisma.clinic.create({ data: { name: `H2 ${nm} ${tag}`, slug: `h2${nm}${tag}`, email: `h2${nm}${tag}@h2.test` } as any });
    const u = (role: string, o: any = {}) => prisma.user.create({ data: { clinicId: clinic.id, email: `${role}${++n}.${nm}${tag}@h2.test`, passwordHash: 'x', fullName: `${role} ${nm}`, role, activatedAt: new Date(), ...o } as any }).then((x) => x.id);
    const p = (k: string) => prisma.patient.create({ data: { clinicId: clinic.id, patientCode: `H2-${nm}-${k}-${tag}`, fullName: `Patient ${nm}${k}`, phone: `+9100000${String(++n).padStart(5, '0')}` } as any }).then((x) => x.id);
    return { id: clinic.id, dentist: await u('dentist'), admin: await u('clinic_admin'), receptionist: await u('receptionist'), inactive: await u('dentist', { isActive: false }), patient: await p('1'), patient2: await p('2') };
  };
  const appt = async (c: C, patientId: string) => (await prisma.appointment.create({ data: { clinicId: c.id, patientId, dentistId: c.dentist, appointmentDate: new Date('2031-01-15T00:00:00Z'), startTime: '10:00:00', endTime: '10:30:00' } as any })).id;
  const visit = (c: C, o: any = {}) => ({ dentistId: c.dentist, visitDate: '2026-12-05', chiefComplaint: 'pain', ...o });
  const lastVisit = async (pid: string) => (await rows(`select to_char(last_visit_date,'YYYY-MM-DD') d from patients where id=$1::uuid`, pid))[0].d as string | null;
  const counts = (pid: string) => rows(`select (select count(*)::int from visits where patient_id=$1::uuid) v, (select count(*)::int from diagnoses where patient_id=$1::uuid) d, (select count(*)::int from dental_charts where patient_id=$1::uuid) c`, pid).then((r) => r[0]);

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    svc = new EhrService(prisma as any);
    A = await seed('a'); B = await seed('b');
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('1. dentistId: dentist and clinic_admin of the clinic are accepted; other clinic, inactive and receptionist are 404 and write nothing', async () => {
    await expect(svc.createVisit(A.id, A.patient, visit(A), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toMatchObject({ dentistId: A.dentist });
    await expect(svc.createVisit(A.id, A.patient, visit(A, { dentistId: A.admin }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toBeDefined();
    const before = await counts(A.patient);
    for (const who of [B.dentist, A.inactive, A.receptionist, '99999999-9999-4999-8999-999999999999']) await expect(svc.createVisit(A.id, A.patient, visit(A, { dentistId: who }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect(await counts(A.patient)).toEqual(before);
  });

  it('2. diagnoses: stored with the route clinic/patient/visit only; a foreign or other-patient visit is 404 and writes nothing', async () => {
    const v: any = await svc.createVisit(A.id, A.patient, visit(A), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const d: any = await svc.addDiagnosis(A.id, v.id, A.patient, { description: 'caries', fdiNumber: 16, severity: 'mild', clinicId: B.id, patientId: B.patient, toothId: v.id } as any, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(d).toMatchObject({ clinicId: A.id, patientId: A.patient, visitId: v.id, toothFdi: 16, toothId: null });
    const before = await counts(B.patient); const beforeA2 = await counts(A.patient2);
    await expect(svc.addDiagnosis(B.id, v.id, B.patient, { description: 'x' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    await expect(svc.addDiagnosis(A.id, v.id, A.patient2, { description: 'x' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect(await counts(B.patient)).toEqual(before); expect(await counts(A.patient2)).toEqual(beforeA2);
  });

  it('3. timeline: bounded; pages and totals are consistent; ordered newest first; other clinic is 404', async () => {
    const p = (await seed('t')).patient;                                                  // fresh patient (own clinic)
    const cT = (await prisma.patient.findUnique({ where: { id: p } }))!.clinicId; const dent = (await prisma.user.findFirst({ where: { clinicId: cT, role: 'dentist', isActive: true } }))!.id;
    for (const dt of ['2026-01-01', '2026-03-01', '2026-02-01']) await svc.createVisit(cT, p, { dentistId: dent, visitDate: dt }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const p1: any = await svc.getPatientTimeline(cT, p, 1, 2, { id: 'r2-01d-test-actor', role: 'clinic_admin' }); const p2: any = await svc.getPatientTimeline(cT, p, 2, 2, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(p1).toMatchObject({ total: 3, pages: 2 }); expect(p1.items.map((x: any) => x.visitDate.toISOString().slice(0, 10))).toEqual(['2026-03-01', '2026-02-01']); expect(p2.items).toHaveLength(1);
    for (const [pg, lim] of [[0, 10], [NaN, 10], [1, 0], [1, 51]]) await expect(svc.getPatientTimeline(cT, p, pg, lim, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(BadRequestException);
    await expect(svc.getPatientTimeline(A.id, p, 1, 10, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
  });

  it('4. chart: 12 concurrent first reads create exactly one chart with 32 teeth; concurrent bulk updates on a fresh patient never 500 and the chart stays unique', async () => {
    const fresh = (await seed('c')); const reads = await Promise.allSettled(Array.from({ length: 12 }, () => svc.getOrCreateChart(fresh.id, fresh.patient, { id: 'r2-01d-test-actor', role: 'clinic_admin' })));
    expect(reads.every((r) => r.status === 'fulfilled')).toBe(true); expect(new Set(reads.map((r: any) => r.value.id)).size).toBe(1);
    expect((await rows(`select count(*)::int c from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid`, fresh.patient))[0].c).toBe(32);
    const f2 = await seed('d');
    const bulks = await Promise.allSettled(Array.from({ length: 6 }, () => svc.bulkUpdateTeeth(f2.id, f2.patient, { reason: 'Charting update', fdiNumbers: [18, 11, 11, 25], condition: 'watch' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })));
    expect(bulks.every((r) => r.status === 'fulfilled')).toBe(true);                    // no deadlock (ascending lock order), no creation-race 500
    expect((await rows(`select count(*)::int c from dental_charts where patient_id=$1::uuid`, f2.patient))[0].c).toBe(1);
    const t11 = (await rows(`select cardinality(history)::int h, condition from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid and fdi_number=11`, f2.patient))[0];
    expect(t11).toMatchObject({ h: 6, condition: 'watch' });                           // duplicates inside a request counted once; serialised history, none lost
  });

  it('4b. bulk is all-or-none on real rows; invalid and oversized lists change nothing; the other clinic is 404', async () => {
    const c = await seed('e'); await svc.getOrCreateChart(c.id, c.patient, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    await expect(svc.bulkUpdateTeeth(c.id, c.patient, { reason: 'Charting update', fdiNumbers: [11, 12, 19], condition: 'decayed' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(BadRequestException);
    await expect(svc.bulkUpdateTeeth(c.id, c.patient, { reason: 'Charting update', fdiNumbers: [], condition: 'decayed' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(BadRequestException);
    await expect(svc.bulkUpdateTeeth(B.id, c.patient, { reason: 'Charting update', fdiNumbers: [11], condition: 'decayed' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect((await rows(`select count(*)::int c from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid and (condition<>'healthy' or cardinality(history)>0)`, c.patient))[0].c).toBe(0);
  });

  it('5. affectedSurfaces survive an update that omits them; explicit values replace; [] clears; treatmentNote is a 400; history keeps the previous state', async () => {
    const c = await seed('f');
    await svc.updateTooth(c.id, c.patient, 16, { reason: 'Charting update', condition: 'decayed' as any, affectedSurfaces: ['mesial', 'occlusal'] as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const kept: any = await svc.updateTooth(c.id, c.patient, 16, { reason: 'Charting update', condition: 'filled' as any, notes: 'composite' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(kept.affectedSurfaces).toEqual(['mesial', 'occlusal']); expect(kept.history).toHaveLength(2); expect(kept.history[1]).toMatchObject({ condition: 'decayed', affectedSurfaces: ['mesial', 'occlusal'] });
    expect(((await svc.updateTooth(c.id, c.patient, 16, { reason: 'Charting update', condition: 'filled' as any, affectedSurfaces: [] }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })) as any).affectedSurfaces).toEqual([]);
    await expect(svc.updateTooth(c.id, c.patient, 16, { reason: 'Charting update', condition: 'filled' as any, treatmentNote: 'RCT' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(/treatmentNote is not supported/);
    const bulk: any[] = await svc.bulkUpdateTeeth(c.id, c.patient, { reason: 'Charting update', fdiNumbers: [17], condition: 'watch' as any, affectedSurfaces: ['buccal'] as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(bulk[0].affectedSurfaces).toEqual(['buccal']);
  });

  it('5b. concurrent updates of ONE tooth serialise: every previous state is recorded exactly once', async () => {
    const c = await seed('g'); const conds = ['decayed', 'filled', 'crown', 'watch', 'implant', 'bridge'];
    const res = await Promise.allSettled(conds.map((cond) => svc.updateTooth(c.id, c.patient, 14, { reason: 'Charting update', condition: cond as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })));
    expect(res.every((r) => r.status === 'fulfilled')).toBe(true);
    const t = (await rows(`select history, condition from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid and fdi_number=14`, c.patient))[0];
    expect(t.history).toHaveLength(6);
    const prev = t.history.map((h: any) => h.condition);                                  // the chain: healthy -> X1 -> X2 ... each state is the previous one's successor
    expect(prev[0]).toBe('healthy'); expect(new Set(prev).size).toBe(6); expect(conds).toContain(t.condition); expect(prev).not.toContain(t.condition);
  });

  it('6. one visit per appointment: sequential and 8 concurrent attempts yield exactly one visit; the rest are 409; foreign appointments are 404', async () => {
    const a1 = await appt(A, A.patient); await svc.createVisit(A.id, A.patient, visit(A, { appointmentId: a1 }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    await expect(svc.createVisit(A.id, A.patient, visit(A, { appointmentId: a1 }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(ConflictException);
    const a2 = await appt(A, A.patient); const res = await Promise.allSettled(Array.from({ length: 8 }, () => svc.createVisit(A.id, A.patient, visit(A, { appointmentId: a2 }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of res) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ConflictException);          // never a raw 500
    expect((await rows(`select count(*)::int c from visits where appointment_id=$1::uuid`, a2))[0].c).toBe(1);
    await expect(svc.createVisit(A.id, A.patient, visit(A, { appointmentId: await appt(B, B.patient) }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    await expect(svc.createVisit(A.id, A.patient, visit(A, { appointmentId: await appt(A, A.patient2) }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
  });

  it('7. lastVisitDate: forward only, also under 10 concurrent differently-dated visits; a failed visit leaves nothing behind', async () => {
    const c = await seed('h'); await svc.createVisit(c.id, c.patient, visit(c, { visitDate: '2026-06-10' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(await lastVisit(c.patient)).toBe('2026-06-10');
    await svc.createVisit(c.id, c.patient, visit(c, { visitDate: '2026-01-01' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(await lastVisit(c.patient)).toBe('2026-06-10');
    const dates = Array.from({ length: 10 }, (_, i) => `2026-07-${String(i + 5).padStart(2, '0')}`);
    await Promise.all(dates.map((dt) => svc.createVisit(c.id, c.patient, visit(c, { visitDate: dt }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })));
    expect(await lastVisit(c.patient)).toBe('2026-07-14');
    await svc.createVisit(c.id, c.patient, visit(c, { visitDate: '2026-07-20T23:30:00+05:30' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(await lastVisit(c.patient)).toBe('2026-07-20');
    const before = await counts(c.patient); const bad: any = visit(c, { visitDate: '2026-08-01', diagnoses: [{ description: 'x', fdiNumber: 16 }, { description: null }] });
    await expect(svc.createVisit(c.id, c.patient, bad, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow();            // second diagnosis violates NOT NULL inside the transaction
    expect(await counts(c.patient)).toEqual(before); expect(await lastVisit(c.patient)).toBe('2026-07-20');
  });

  it('8. visit read/update: own patient works; the clinic\'s other patient and the other clinic are 404 and the row is unchanged', async () => {
    const v: any = await svc.createVisit(A.id, A.patient, visit(A, { clinicalNotes: 'orig' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    await expect(svc.getVisit(A.id, A.patient, v.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toMatchObject({ id: v.id });
    await expect(svc.updateVisit(A.id, A.patient, v.id, { clinicalNotes: 'edited' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toMatchObject({ clinicalNotes: 'edited' });
    for (const [c, p] of [[A.id, A.patient2], [B.id, B.patient], [B.id, A.patient]] as const) {
      await expect(svc.getVisit(c, p, v.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException); await expect(svc.updateVisit(c, p, v.id, { clinicalNotes: 'HACK' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    }
    expect((await rows(`select clinical_notes n from visits where id=$1::uuid`, v.id))[0].n).toBe('edited');
  });

  // CH-1A: teeth.fdi_number accepts exactly the 52 supported FDI numbers (migration 20261208120000_teeth_fdi_supported_set).
  const PRIMARY_FDI = [51, 52, 53, 54, 55, 61, 62, 63, 64, 65, 71, 72, 73, 74, 75, 81, 82, 83, 84, 85];
  const actor = { id: 'r2-01d-test-actor', role: 'clinic_admin' };

  it('9. CH-1A: exactly one fdi CHECK on teeth; all 20 primary values accepted; every unsupported value, NULL and a duplicate rejected by PostgreSQL', async () => {
    const cons = await rows(`select conname, pg_get_constraintdef(oid) def from pg_constraint where conrelid='public.teeth'::regclass and contype='c'`);
    expect(cons.map((c) => c.conname)).toEqual(['teeth_fdi_number_supported_chk']);
    const c = await seed('i'); const chart: any = await svc.getOrCreateChart(c.id, c.patient, actor);
    const raw = (n: string) => prisma.$executeRawUnsafe(`insert into teeth (clinic_id, chart_id, fdi_number) values ($1::uuid, $2::uuid, ${n})`, c.id, chart.id);
    for (const n of PRIMARY_FDI) await expect(raw(String(n))).resolves.toBe(1);
    expect((await rows(`select count(*)::int c from teeth where chart_id=$1::uuid`, chart.id))[0].c).toBe(52);        // 32 permanent + 20 primary
    for (const n of [0, 10, 19, 20, 29, 30, 39, 40, 49, 50, 56, 60, 66, 70, 76, 80, 86, 99, -1]) await expect(raw(String(n))).rejects.toThrow(/teeth_fdi_number_supported_chk|23514/);
    await expect(raw('32768')).rejects.toThrow(/out of range|22003/);                                                 // SMALLINT overflow
    await expect(raw('NULL')).rejects.toThrow(/null value|23502/);
    await expect(raw('11')).rejects.toThrow(/unique|23505/);                                                          // (chart_id, fdi_number)
    await expect(raw('54')).rejects.toThrow(/unique|23505/);
    expect((await rows(`select count(*)::int c from teeth where chart_id=$1::uuid`, chart.id))[0].c).toBe(52);        // failures changed nothing
  });

  it('9b. CH-1A: the database accepts exactly the application\'s SUPPORTED_FDI (probed over -1..100): 32 permanent + 20 primary, nothing else', async () => {
    const c = await seed('k');                                                                       // a patient with NO chart, so the probe controls every tooth row
    const [{ id: chartId }] = await rows(`insert into dental_charts (clinic_id, patient_id) values ($1::uuid, $2::uuid) returning id`, c.id, c.patient);
    const accepted: number[] = [];
    for (let n = -1; n <= 100; n++) {
      try { await prisma.$executeRawUnsafe(`insert into teeth (clinic_id, chart_id, fdi_number) values ($1::uuid, $2::uuid, ${n})`, c.id, chartId); accepted.push(n); }
      catch (e: any) { expect(String(e.message)).toMatch(/teeth_fdi_number_supported_chk|23514/); }  // every refusal is the CHECK, not some other error
    }
    expect(accepted).toEqual([...SUPPORTED_FDI].sort((a, b) => a - b));
    expect(accepted.filter((n) => n < 51)).toHaveLength(32); expect(accepted.filter((n) => n >= 51)).toHaveLength(20);
    expect(PRIMARY_FDI).toEqual(APP_PRIMARY_FDI);                                                    // the literal list used by test 9 is the application's list
    expect((await rows(`select count(*)::int c from teeth where chart_id=$1::uuid`, chartId))[0].c).toBe(52);
  });

  it('10. CH-1A: primary teeth are created by the real service transaction (single and mixed bulk); repeats are safe; invalid numbers change nothing', async () => {
    const c = await seed('j');
    const t54: any = await svc.updateTooth(c.id, c.patient, 54, { reason: 'Charting update', condition: 'decayed' as any }, actor);
    expect(t54).toMatchObject({ fdiNumber: 54, condition: 'decayed' });
    const bulk: any[] = await svc.bulkUpdateTeeth(c.id, c.patient, { reason: 'Charting update', fdiNumbers: [11, 54, 85, 85], condition: 'watch' as any }, actor);
    expect(bulk.map((t) => t.fdiNumber).sort()).toEqual([11, 54, 85]);                                                // duplicates counted once
    await svc.bulkUpdateTeeth(c.id, c.patient, { reason: 'Charting update', fdiNumbers: [11, 54, 85], condition: 'filled' as any }, actor);       // repeat: no duplicate row, no 500
    const r = await rows(`select fdi_number::int f, cardinality(history)::int h from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid and fdi_number in (11,54,85) order by 1`, c.patient);
    expect(r.map((x) => x.f)).toEqual([11, 54, 85]); expect(r.find((x) => x.f === 54).h).toBe(3); expect(r.find((x) => x.f === 85).h).toBe(2);   // 54: single + 2 bulks; 85: 2 bulks (duplicate in one request counted once)
    expect((await rows(`select count(*)::int c from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid`, c.patient))[0].c).toBe(34);   // 32 permanent + 54 + 85
    const concurrent = await Promise.allSettled(Array.from({ length: 6 }, () => svc.updateTooth(c.id, c.patient, 71, { reason: 'Charting update', condition: 'decayed' as any }, actor)));
    expect(concurrent.every((x) => x.status === 'fulfilled')).toBe(true);                                             // creation race resolved by skipDuplicates, no 500
    expect((await rows(`select count(*)::int c from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid and fdi_number=71`, c.patient))[0].c).toBe(1);
    const before = (await rows(`select count(*)::int c from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid`, c.patient))[0].c;
    for (const bad of [19, 56, 86, 0]) await expect(svc.updateTooth(c.id, c.patient, bad, { reason: 'Charting update', condition: 'decayed' as any }, actor)).rejects.toThrow(BadRequestException);
    await expect(svc.bulkUpdateTeeth(c.id, c.patient, { reason: 'Charting update', fdiNumbers: [11, 55, 56], condition: 'decayed' as any }, actor)).rejects.toThrow(BadRequestException);
    expect((await rows(`select count(*)::int c from teeth t join dental_charts ch on ch.id=t.chart_id where ch.patient_id=$1::uuid`, c.patient))[0].c).toBe(before);
    await expect(svc.updateTooth(B.id, c.patient, 54, { reason: 'Charting update', condition: 'decayed' as any }, actor)).rejects.toThrow(NotFoundException);       // other clinic: 404, nothing created
  });

  it('tenant isolation: nothing of clinic B changed through any clinic-A call (fingerprint of B\'s EHR rows)', async () => {
    const fp = async () => (await rows(`select md5(coalesce((select string_agg(t::text, '|' order by id) from visits t where clinic_id=$1::uuid),'') || coalesce((select string_agg(t::text, '|' order by id) from diagnoses t where clinic_id=$1::uuid),'') || coalesce((select string_agg(t::text, '|' order by id) from teeth t where clinic_id=$1::uuid),'') || coalesce((select string_agg(last_visit_date::text, '|' order by id) from patients where clinic_id=$1::uuid),'')) h`, B.id))[0].h;
    const vB: any = await svc.createVisit(B.id, B.patient, visit(B, { dentistId: B.dentist }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); await svc.updateTooth(B.id, B.patient, 11, { reason: 'Charting update', condition: 'filled' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const before = await fp(); const vA: any = await svc.createVisit(A.id, A.patient, visit(A), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const attempts: Array<() => Promise<unknown>> = [
      () => svc.getVisit(A.id, B.patient, vB.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' }), () => svc.updateVisit(A.id, B.patient, vB.id, { clinicalNotes: 'X' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' }), () => svc.addDiagnosis(A.id, vB.id, B.patient, { description: 'X' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' }),
      () => svc.updateTooth(A.id, B.patient, 11, { reason: 'Charting update', condition: 'missing' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' }), () => svc.bulkUpdateTeeth(A.id, B.patient, { reason: 'Charting update', fdiNumbers: [11, 12], condition: 'missing' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' }),
      () => svc.createVisit(A.id, B.patient, visit(A), { id: 'r2-01d-test-actor', role: 'clinic_admin' }), () => svc.getPatientTimeline(A.id, B.patient, 1, 10, { id: 'r2-01d-test-actor', role: 'clinic_admin' }), () => svc.getOrCreateChart(A.id, B.patient, { id: 'r2-01d-test-actor', role: 'clinic_admin' }),
      () => svc.createVisit(A.id, A.patient, visit(A, { dentistId: B.dentist }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }),
    ];
    for (const f of attempts) await expect(f()).rejects.toThrow(NotFoundException);
    expect(await fp()).toBe(before); expect(vA.clinicId).toBe(A.id);
  });
});
