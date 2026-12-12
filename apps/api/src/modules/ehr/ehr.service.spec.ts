/**
 * H2 Phase 1: EhrService behaviour. EVIDENCE TYPE: in-memory fake of the persistence layer (NOT PostgreSQL); `$transaction` restores state on
 * any throw. Real-database behaviour (constraints, concurrency, tenant isolation): ehr.int.spec.ts (gated).
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EhrService } from './ehr.service';
import { ALL_FDI, SUPPORTED_FDI } from './fdi';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x), (_k, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? new Date(v) : v));
const unique = (code = 'P2002') => Object.assign(new Error('unique'), { code });

function makeDb(hooks: { failAfterVisitCreate?: boolean; chartRace?: boolean } = {}) {
  const st = { patients: [] as any[], users: [] as any[], appts: [] as any[], visits: [] as any[], diagnoses: [] as any[], charts: [] as any[], teeth: [] as any[], locks: 0 };
  let seq = 0; const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
  const m = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (v === undefined) return true;
    if (k === 'OR') return v.some((w: any) => m(row, w));
    if (v === null) return row[k] === null || row[k] === undefined;
    if (v instanceof Date) return +row[k] === +v;
    if (typeof v === 'object') {
      if ('in' in v) return v.in.includes(row[k]);
      if ('lt' in v) return row[k] !== null && row[k] !== undefined && +row[k] < +v.lt;
    }
    return row[k] === v;
  });
  const pick = (r: any, sel?: any) => (r && sel ? Object.fromEntries(Object.keys(sel).filter((k) => sel[k]).map((k) => [k, r[k]])) : r ? { ...r } : null);
  const visitOut = (v: any) => ({ ...v, diagnoses: st.diagnoses.filter((d) => d.visitId === v.id), prescriptions: [], attachments: [], dentist: pick(st.users.find((u) => u.id === v.dentistId), { id: 1, fullName: 1, role: 1 }) });
  const chartOut = (c: any) => ({ ...c, teeth: st.teeth.filter((t) => t.chartId === c.id).sort((a, b) => a.fdiNumber - b.fdiNumber).map((t) => ({ ...t })) });
  const prisma: any = {
    patient: {
      findFirst: async ({ where, select }: any) => pick(st.patients.find((p) => m(p, where)), select),
      updateMany: async ({ where, data }: any) => { const hit = st.patients.filter((p) => m(p, where)); hit.forEach((p) => Object.assign(p, data)); return { count: hit.length }; },
    },
    user: { findFirst: async ({ where, select }: any) => pick(st.users.find((u) => m(u, where)), select) },
    appointment: { findFirst: async ({ where, select }: any) => pick(st.appts.find((a) => m(a, where)), select) },
    visit: {
      findFirst: async ({ where, select, include }: any) => { const v = st.visits.find((x) => m(x, where)); return v ? (include ? visitOut(v) : pick(v, select)) : null; },
      create: async ({ data, include }: any) => {
        if (data.appointmentId && st.visits.some((v) => v.appointmentId === data.appointmentId)) throw unique();
        const { diagnoses, ...cols } = data; const v = { id: id(), createdAt: new Date(), appointmentId: null, ...cols }; st.visits.push(v);
        (diagnoses?.createMany?.data ?? []).forEach((d: any) => st.diagnoses.push({ id: id(), visitId: v.id, ...d }));
        if (hooks.failAfterVisitCreate) throw new Error('boom after visit insert');
        return include ? visitOut(v) : { ...v };
      },
      update: async ({ where, data }: any) => { const v = st.visits.find((x) => x.id === where.id)!; Object.entries(data).forEach(([k, val]) => val !== undefined && (v[k] = val)); return visitOut(v); },
      findMany: async ({ where, skip, take }: any) => st.visits.filter((x) => m(x, where)).sort((a, b) => +b.visitDate - +a.visitDate).slice(skip, skip + take).map(visitOut),
      count: async ({ where }: any) => st.visits.filter((x) => m(x, where)).length,
    },
    diagnosis: { create: async ({ data }: any) => { const d = { id: id(), ...data }; st.diagnoses.push(d); return { ...d }; } },
    dentalChart: {
      findUnique: async ({ where }: any) => { const c = st.charts.find((x) => x.patientId === where.patientId); return c ? chartOut(c) : null; },
      create: async ({ data }: any) => {
        if (hooks.chartRace) { hooks.chartRace = false; const c = { id: id(), clinicId: data.clinicId, patientId: data.patientId }; st.charts.push(c); ALL_FDI.forEach((n) => st.teeth.push({ id: id(), chartId: c.id, clinicId: c.clinicId, fdiNumber: n, condition: 'healthy', affectedSurfaces: [], notes: null, history: [] })); throw unique(); }
        if (st.charts.some((x) => x.patientId === data.patientId)) throw unique();
        const c = { id: id(), clinicId: data.clinicId, patientId: data.patientId }; st.charts.push(c);
        data.teeth.createMany.data.forEach((t: any) => st.teeth.push({ id: id(), chartId: c.id, condition: 'healthy', affectedSurfaces: [], notes: null, history: [], ...t }));
        return chartOut(c);
      },
    },
    tooth: {
      findFirst: async ({ where }: any) => { const t = st.teeth.find((x) => m(x, where)); return t ? { ...t, history: [...t.history] } : null; },
      // CH-1: ON CONFLICT DO NOTHING on (chartId, fdiNumber), like Prisma createMany({ skipDuplicates: true }) on the unique key
      createMany: async ({ data, skipDuplicates }: any) => {
        let count = 0;
        for (const d of data) {
          if (st.teeth.some((x) => x.chartId === d.chartId && x.fdiNumber === d.fdiNumber)) { if (skipDuplicates) continue; throw unique(); }
          st.teeth.push({ id: id(), condition: 'healthy', affectedSurfaces: [], notes: null, history: [], ...d }); count++;
        }
        return { count };
      },
      update: async ({ where, data }: any) => {
        const t = st.teeth.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries<any>(data)) { if (k === 'history') t.history = [...t.history, v.push]; else if (v !== undefined) t[k] = v; }
        return { ...t };
      },
    },
    $queryRaw: async () => { st.locks++; return [{ id: 'x' }]; },
  };
  prisma.$transaction = async (fn: any) => {
    const before = clone({ visits: st.visits, diagnoses: st.diagnoses, patients: st.patients, teeth: st.teeth });
    try { return await fn(prisma); } catch (e) { for (const k of ['visits', 'diagnoses', 'patients', 'teeth'] as const) st[k].splice(0, st[k].length, ...before[k]); throw e; }
  };
  const ca = 'c-a'; const cb = 'c-b';
  const patient = (clinicId: string, o: any = {}) => { const p = { id: id(), clinicId, lastVisitDate: null, ...o }; st.patients.push(p); return p; };
  const user = (clinicId: string, role: string, o: any = {}) => { const u = { id: id(), clinicId, role, isActive: true, ...o }; st.users.push(u); return u; };
  const appt = (clinicId: string, patientId: string) => { const a = { id: id(), clinicId, patientId }; st.appts.push(a); return a; };
  return { prisma, st, ca, cb, patient, user, appt };
}
function setup(hooks: Parameters<typeof makeDb>[0] = {}) {
  const db = makeDb(hooks); const pa = db.patient(db.ca); const pa2 = db.patient(db.ca); const pb = db.patient(db.cb);
  const dentA = db.user(db.ca, 'dentist'); const dentB = db.user(db.cb, 'dentist');
  return { ...db, svc: new EhrService(db.prisma), pa, pa2, pb, dentA, dentB };
}
const visit = (t: any, over: any = {}) => ({ dentistId: t.dentA.id, visitDate: '2026-12-05', chiefComplaint: 'pain', ...over });

describe('1. dentistId must be an active dentist/clinic admin of the same clinic', () => {
  it('positive control: a dentist and a clinic_admin of the clinic are accepted', async () => {
    const t = setup(); const admin = t.user(t.ca, 'clinic_admin');
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toMatchObject({ dentistId: t.dentA.id });
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { dentistId: admin.id }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toBeDefined();
  });
  it.each(['another clinic', 'inactive', 'receptionist', 'assistant', 'unknown id'])('%s -> 404, nothing written', async (kind) => {
    const t = setup(); const who: any = { 'another clinic': t.dentB.id, inactive: t.user(t.ca, 'dentist', { isActive: false }).id, receptionist: t.user(t.ca, 'receptionist').id, assistant: t.user(t.ca, 'assistant').id, 'unknown id': '99999999-9999-4999-8999-999999999999' };
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { dentistId: who[kind] }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect(t.st.visits).toHaveLength(0); expect(t.st.patients.find((p: any) => p.id === t.pa.id).lastVisitDate).toBeNull();
  });
});

describe('2. diagnoses: row picking and ownership', () => {
  it('addDiagnosis stores only the DTO fields; clinic, patient and visit come from the route/token', async () => {
    const t = setup(); const v: any = await t.svc.createVisit(t.ca, t.pa.id, visit(t), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const evil: any = { description: 'caries', fdiNumber: 16, severity: 'mild', icdCode: 'K02.1', clinicId: t.cb, patientId: t.pb.id, visitId: 'x', id: 'forced', toothId: 'forced', createdAt: new Date(0) };
    const d: any = await t.svc.addDiagnosis(t.ca, v.id, t.pa.id, evil, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(d).toMatchObject({ clinicId: t.ca, patientId: t.pa.id, visitId: v.id, toothFdi: 16, description: 'caries' }); expect(d.id).not.toBe('forced'); expect(d.toothId).toBeUndefined();
  });
  it('a visit of another clinic, or of another patient, is 404 and nothing is written (positive control: own patient works)', async () => {
    const t = setup(); const v: any = await t.svc.createVisit(t.ca, t.pa.id, visit(t), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    await expect(t.svc.addDiagnosis(t.cb, v.id, t.pb.id, { description: 'x' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    await expect(t.svc.addDiagnosis(t.ca, v.id, t.pa2.id, { description: 'x' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect(t.st.diagnoses).toHaveLength(0);
    await expect(t.svc.addDiagnosis(t.ca, v.id, t.pa.id, { description: 'ok' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toBeDefined();
  });
  it('inline diagnoses on createVisit are picked the same way', async () => {
    const t = setup(); const v: any = await t.svc.createVisit(t.ca, t.pa.id, visit(t, { diagnoses: [{ description: 'a', fdiNumber: 11, clinicId: t.cb } as any] }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(v.diagnoses[0]).toMatchObject({ clinicId: t.ca, patientId: t.pa.id, toothFdi: 11 });
  });
});

describe('3. timeline pagination is bounded', () => {
  it.each([[0, 10], [-1, 10], [1.5, 10], [NaN, 10], [10_001, 10], [1, 0], [1, 51], [1, NaN], [1, 2.5]])('page=%s limit=%s -> 400, no query', async (page, limit) => {
    const t = setup(); const spy = jest.spyOn(t.prisma.visit, 'findMany');
    await expect(t.svc.getPatientTimeline(t.ca, t.pa.id, page, limit, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(BadRequestException); expect(spy).not.toHaveBeenCalled();
  });
  it('valid bounds work: limit 50 and page 1; defaults; totals and pages are right', async () => {
    const t = setup(); for (let i = 0; i < 3; i++) await t.svc.createVisit(t.ca, t.pa.id, visit(t, { visitDate: `2026-12-0${i + 1}` }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const r: any = await t.svc.getPatientTimeline(t.ca, t.pa.id, 1, 2, { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(r).toMatchObject({ total: 3, pages: 2, limit: 2 }); expect(r.items).toHaveLength(2);
    expect((await t.svc.getPatientTimeline(t.ca, t.pa.id, 2, 2, { id: 'r2-01d-test-actor', role: 'clinic_admin' }) as any).items).toHaveLength(1);
    expect((await t.svc.getPatientTimeline(t.ca, t.pa.id, 1, 50, { id: 'r2-01d-test-actor', role: 'clinic_admin' }) as any).items).toHaveLength(3); expect(await t.svc.getPatientTimeline(t.ca, t.pa.id, undefined, undefined, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).toMatchObject({ page: 1, limit: 10 });
  });
  it("another clinic's patient is 404", async () => { const t = setup(); await expect(t.svc.getPatientTimeline(t.ca, t.pb.id, 1, 10, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException); });
});

describe('4. chart creation is idempotent; bulk updates are safe', () => {
  it('first read creates 32 teeth once; the second read returns the same chart', async () => {
    const t = setup(); const a: any = await t.svc.getOrCreateChart(t.ca, t.pa.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' }); const b: any = await t.svc.getOrCreateChart(t.ca, t.pa.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(a.teeth).toHaveLength(32); expect(b.id).toBe(a.id); expect(t.st.charts).toHaveLength(1); expect(t.st.teeth).toHaveLength(32);
  });
  it('losing the creation race (unique violation) returns the winner chart instead of failing', async () => {
    const t = setup({ chartRace: true }); const c: any = await t.svc.getOrCreateChart(t.ca, t.pa.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(c.teeth).toHaveLength(32); expect(t.st.charts).toHaveLength(1);
  });
  it('4 concurrent first reads end with exactly one chart', async () => {
    const t = setup(); const all: any[] = await Promise.all([1, 2, 3, 4].map(() => t.svc.getOrCreateChart(t.ca, t.pa.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' })));
    expect(new Set(all.map((c) => c.id)).size).toBe(1); expect(t.st.charts).toHaveLength(1); expect(t.st.teeth).toHaveLength(32);
  });
  describe('CH-1A: every amendment carries a reason', () => {
    const ACT = { id: 'admin-1', role: 'clinic_admin' };   // clinic_admin skips the dentist-relationship lookup the in-memory fake does not model
    it('single: the history entry keeps the superseded state, the reason, the actor and the time', async () => {
      const t = setup(); await t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: '  Caries found at recall  ', condition: 'decayed' as any, notes: 'mesial caries' }, ACT);
      await t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Restored with composite', condition: 'filled' as any }, ACT);
      const h = t.st.teeth.find((x: any) => x.fdiNumber === 16).history;
      expect(h).toHaveLength(2);
      expect(h[0]).toMatchObject({ condition: 'healthy', reason: 'Caries found at recall', changedById: 'admin-1', changedByRole: 'clinic_admin' });
      expect(h[1]).toMatchObject({ condition: 'decayed', notes: 'mesial caries', reason: 'Restored with composite', changedById: 'admin-1' });
      expect(typeof h[1].changedAt).toBe('string');
    });
    it('bulk: every tooth in the batch records the same reason and actor', async () => {
      const t = setup(); await t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Scheduled review', fdiNumbers: [11, 12, 51], condition: 'watch' as any }, ACT);
      for (const n of [11, 12, 51]) expect(t.st.teeth.find((x: any) => x.fdiNumber === n).history[0]).toMatchObject({ reason: 'Scheduled review', changedById: 'admin-1' });
    });
    it('first charting needs a reason too: a primary tooth with no row yet is not created without one, and is created with one', async () => {
      const t = setup(); const primaryRows = () => t.st.teeth.filter((x: any) => x.fdiNumber >= 51).length;
      await expect(t.svc.updateTooth(t.ca, t.pa.id, 55, { condition: 'decayed' as any } as any, ACT)).rejects.toBeInstanceOf(BadRequestException);
      await expect(t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { fdiNumbers: [51, 52], condition: 'decayed' } as any, ACT)).rejects.toBeInstanceOf(BadRequestException);
      expect(primaryRows()).toBe(0);   // no row was created for the uncharted primary teeth
      await t.svc.updateTooth(t.ca, t.pa.id, 55, { reason: 'First charting: caries on 55', condition: 'decayed' as any }, ACT);
      const row = t.st.teeth.find((x: any) => x.fdiNumber === 55);
      expect(row).toBeDefined(); expect(row.history[0]).toMatchObject({ condition: 'healthy', reason: 'First charting: caries on 55' });
    });
    it('first charting of a permanent tooth still on the default state also needs a reason', async () => {
      const t = setup();
      await expect(t.svc.updateTooth(t.ca, t.pa.id, 16, { condition: 'watch' as any } as any, ACT)).rejects.toBeInstanceOf(BadRequestException);
      expect(t.st.teeth.find((x: any) => x.fdiNumber === 16).history).toHaveLength(0);
    });
    it.each([[undefined], [''], ['  '], ['ab'], ['x'.repeat(501)], [123 as any]])('service refuses reason %p with 400 and changes nothing (single and bulk)', async (reason) => {
      const t = setup();
      await expect(t.svc.updateTooth(t.ca, t.pa.id, 16, { reason, condition: 'decayed' as any } as any, ACT)).rejects.toBeInstanceOf(BadRequestException);
      await expect(t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason, fdiNumbers: [16, 17], condition: 'decayed' as any } as any, ACT)).rejects.toBeInstanceOf(BadRequestException);
      expect(t.st.teeth.filter((x: any) => x.condition !== 'healthy' || x.history.length)).toHaveLength(0);
    });
  });
  it('bulk: duplicates are applied once (one history entry each), in ascending order, in one transaction with row locks', async () => {
    const t = setup(); const out: any[] = await t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [18, 11, 18, 11, 12], condition: 'watch' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(out.map((x) => x.fdiNumber)).toEqual([11, 12, 18]); for (const x of out) expect(x.history).toHaveLength(1);
    expect(t.st.locks).toBe(3);
  });
  it.each([[[]], [[10]], [[19]], [[49]], [[11.5]], [Array.from({ length: 33 }, (_, i) => i)]])('bulk with invalid or oversized list %j -> 400, nothing changes', async (list) => {
    const t = setup(); await expect(t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: list as number[], condition: 'watch' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(BadRequestException);
    expect(t.st.teeth.every((x: any) => x.history.length === 0)).toBe(true);
  });
  it('bulk is all-or-none: a failure part-way rolls every tooth back', async () => {
    const t = setup(); await t.svc.getOrCreateChart(t.ca, t.pa.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const real = t.prisma.tooth.update; let n = 0; t.prisma.tooth.update = async (a: any) => { if (++n === 3) throw new Error('disk full'); return real(a); };
    await expect(t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [11, 12, 13, 14], condition: 'decayed' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow('disk full');
    expect(t.st.teeth.filter((x: any) => x.condition === 'decayed' || x.history.length)).toHaveLength(0);
  });
  it("another clinic's patient: 404 and no chart is created", async () => {
    const t = setup(); await expect(t.svc.bulkUpdateTeeth(t.ca, t.pb.id, { reason: 'Charting update', fdiNumbers: [11], condition: 'watch' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    await expect(t.svc.updateTooth(t.ca, t.pb.id, 11, { reason: 'Charting update', condition: 'watch' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException); expect(t.st.charts).toHaveLength(0);
  });
});

describe('5. affectedSurfaces is preserved when omitted; treatmentNote is rejected', () => {
  it('update without surfaces keeps them; with surfaces replaces them; [] clears them explicitly; history records the previous state', async () => {
    const t = setup();
    await t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Charting update', condition: 'decayed' as any, affectedSurfaces: ['mesial', 'occlusal'] as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const kept: any = await t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Charting update', condition: 'filled' as any, notes: 'composite' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(kept.affectedSurfaces).toEqual(['mesial', 'occlusal']); expect(kept.notes).toBe('composite'); expect(kept.history).toHaveLength(2);
    expect(kept.history[1]).toMatchObject({ condition: 'decayed', affectedSurfaces: ['mesial', 'occlusal'] });
    expect(((await t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Charting update', condition: 'filled' as any, affectedSurfaces: ['distal'] as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })) as any).affectedSurfaces).toEqual(['distal']);
    expect(((await t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Charting update', condition: 'filled' as any, affectedSurfaces: [] }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })) as any).affectedSurfaces).toEqual([]);
  });
  it('bulk update preserves each tooth\'s surfaces when none are given, and applies given ones to all', async () => {
    const t = setup(); await t.svc.updateTooth(t.ca, t.pa.id, 11, { reason: 'Charting update', condition: 'decayed' as any, affectedSurfaces: ['buccal'] as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    const out: any[] = await t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [11, 12], condition: 'watch' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(out[0].affectedSurfaces).toEqual(['buccal']); expect(out[1].affectedSurfaces).toEqual([]);
    const set: any[] = await t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [11, 12], condition: 'watch' as any, affectedSurfaces: ['lingual'] as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(set.map((x) => x.affectedSurfaces)).toEqual([['lingual'], ['lingual']]);
  });
  it('treatmentNote is explicitly rejected (400) and nothing changes; empty/absent is fine', async () => {
    const t = setup(); await expect(t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Charting update', condition: 'filled' as any, treatmentNote: 'RCT planned' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(/treatmentNote is not supported/);
    expect(t.st.teeth.every((x: any) => x.history.length === 0)).toBe(true);
    await expect(t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Charting update', condition: 'filled' as any, treatmentNote: '' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toBeDefined();
  });
  describe('CH-1 per-tooth dentition (mixed dentition in one chart)', () => {
    const ACT = { id: 'r2-01d-test-actor', role: 'clinic_admin' };
    it('a new chart still holds exactly the 32 permanent teeth (no primary rows are pre-created)', async () => {
      const t = setup(); const chart: any = await t.svc.getOrCreateChart(t.ca, t.pa.id, ACT);
      expect(chart.teeth.map((x: any) => x.fdiNumber)).toEqual([...ALL_FDI]); expect(t.st.teeth).toHaveLength(32);
    });
    it('a primary tooth is charted on first use: its row is created, then updated with history, in the same chart as permanent teeth', async () => {
      const t = setup(); await t.svc.updateTooth(t.ca, t.pa.id, 16, { reason: 'Charting update', condition: 'decayed' as any }, ACT);
      const p: any = await t.svc.updateTooth(t.ca, t.pa.id, 54, { reason: 'Charting update', condition: 'filled' as any, affectedSurfaces: ['occlusal'] as any }, ACT);
      expect(p).toMatchObject({ fdiNumber: 54, condition: 'filled', affectedSurfaces: ['occlusal'], clinicId: t.ca }); expect(p.history).toHaveLength(1);
      const chart: any = await t.svc.getOrCreateChart(t.ca, t.pa.id, ACT);
      expect(chart.teeth.map((x: any) => x.fdiNumber)).toEqual([...ALL_FDI, 54].sort((a, b) => a - b));
      expect(new Set(t.st.teeth.map((x: any) => x.chartId)).size).toBe(1);
    });
    it('charting the same primary tooth again reuses the row (no duplicate) and appends history', async () => {
      const t = setup(); await t.svc.updateTooth(t.ca, t.pa.id, 85, { reason: 'Charting update', condition: 'watch' as any }, ACT);
      const again: any = await t.svc.updateTooth(t.ca, t.pa.id, 85, { reason: 'Charting update', condition: 'extracted' as any }, ACT);
      expect(t.st.teeth.filter((x: any) => x.fdiNumber === 85)).toHaveLength(1); expect(again.history).toHaveLength(2); expect(again.history[1]).toMatchObject({ condition: 'watch' });
    });
    it('bulk: a mixed permanent + primary list is applied in ascending order in one call; primary rows are created', async () => {
      const t = setup(); const out: any[] = await t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [85, 11, 51, 16], condition: 'watch' as any }, ACT);
      expect(out.map((x) => x.fdiNumber)).toEqual([11, 16, 51, 85]); expect(t.st.teeth).toHaveLength(34);
    });
    it('bulk is all-or-none: an unsupported number in the list changes nothing and creates no primary row', async () => {
      const t = setup(); await expect(t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [51, 56], condition: 'watch' as any }, ACT)).rejects.toThrow(BadRequestException);
      expect(t.st.teeth.some((x: any) => x.fdiNumber === 51)).toBe(false);
    });
    it('a primary tooth in another clinic\'s patient is still 404 and creates nothing (ownership checks are unchanged)', async () => {
      const t = setup(); await expect(t.svc.updateTooth(t.ca, t.pb.id, 54, { reason: 'Charting update', condition: 'filled' as any }, ACT)).rejects.toThrow(NotFoundException);
      await expect(t.svc.bulkUpdateTeeth(t.ca, t.pb.id, { reason: 'Charting update', fdiNumbers: [54], condition: 'watch' as any }, ACT)).rejects.toThrow(NotFoundException);
      expect(t.st.teeth.some((x: any) => x.fdiNumber === 54)).toBe(false);
    });
    it.each([0, 10, 19, 29, 49, 50, 56, 60, 66, 70, 76, 80, 86, 99, 111, -51])('single-tooth update with unsupported FDI %i -> 400, nothing created', async (n) => {
      const t = setup(); await expect(t.svc.updateTooth(t.ca, t.pa.id, n, { reason: 'Charting update', condition: 'filled' as any }, ACT)).rejects.toThrow(BadRequestException);
      expect(t.st.teeth.every((x: any) => x.history.length === 0)).toBe(true);
    });
    it.each([[50], [56], [86], [51.5]])('bulk with unsupported number %j -> 400', async (list) => {
      const t = setup(); await expect(t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [list as unknown as number], condition: 'watch' as any }, ACT)).rejects.toThrow(BadRequestException);
    });
    it('all 52 teeth can be charted in one bulk call', async () => {
      const t = setup(); const out: any[] = await t.svc.bulkUpdateTeeth(t.ca, t.pa.id, { reason: 'Charting update', fdiNumbers: [...SUPPORTED_FDI], condition: 'healthy' as any }, ACT);
      expect(out).toHaveLength(52); expect(t.st.teeth).toHaveLength(52);
    });
  });
  it('an invalid FDI number is 400', async () => { const t = setup(); await expect(t.svc.updateTooth(t.ca, t.pa.id, 19, { reason: 'Charting update', condition: 'filled' as any }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(BadRequestException); });
});

describe('6. one visit per appointment (409)', () => {
  it('the second visit for an appointment is a 409 and creates nothing; the first is untouched', async () => {
    const t = setup(); const a = t.appt(t.ca, t.pa.id);
    const first: any = await t.svc.createVisit(t.ca, t.pa.id, visit(t, { appointmentId: a.id }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { appointmentId: a.id, clinicalNotes: 'dup' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(ConflictException);
    expect(t.st.visits).toHaveLength(1); expect(t.st.visits[0].id).toBe(first.id);
  });
  it("a unique violation raised by the database (a race the pre-check missed) is also a 409", async () => {
    const t = setup(); const a = t.appt(t.ca, t.pa.id); const real = t.prisma.visit.findFirst;
    t.prisma.visit.findFirst = async (x: any) => (x.where.appointmentId ? null : real(x));            // the pre-check sees nothing; the insert collides
    await t.svc.createVisit(t.ca, t.pa.id, visit(t, { appointmentId: a.id }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { appointmentId: a.id }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(ConflictException);
  });
  it("an appointment of another patient or clinic is 404 (not 409), and own appointment still works", async () => {
    const t = setup(); const other = t.appt(t.ca, t.pa2.id); const foreign = t.appt(t.cb, t.pb.id);
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { appointmentId: other.id }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { appointmentId: foreign.id }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { appointmentId: t.appt(t.ca, t.pa.id).id }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toBeDefined();
  });
});

describe('7. visit creation is transactional and lastVisitDate only moves forward', () => {
  const last = (t: any) => t.st.patients.find((p: any) => p.id === t.pa.id).lastVisitDate;
  it('sets it on the first visit, advances on a later one, and a back-dated visit never lowers it; equal date is stable', async () => {
    const t = setup();
    await t.svc.createVisit(t.ca, t.pa.id, visit(t, { visitDate: '2026-12-05' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(last(t).toISOString()).toBe('2026-12-05T00:00:00.000Z');
    await t.svc.createVisit(t.ca, t.pa.id, visit(t, { visitDate: '2026-12-10' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(last(t).toISOString()).toBe('2026-12-10T00:00:00.000Z');
    await t.svc.createVisit(t.ca, t.pa.id, visit(t, { visitDate: '2026-11-01' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(last(t).toISOString()).toBe('2026-12-10T00:00:00.000Z');
    await t.svc.createVisit(t.ca, t.pa.id, visit(t, { visitDate: '2026-12-10' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' }); expect(last(t).toISOString()).toBe('2026-12-10T00:00:00.000Z');
  });
  it('the visit date is the calendar date of the input, whatever the time or offset part says', async () => {
    const t = setup(); const v: any = await t.svc.createVisit(t.ca, t.pa.id, visit(t, { visitDate: '2026-12-05T23:30:00+05:30' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    expect(v.visitDate.toISOString()).toBe('2026-12-05T00:00:00.000Z'); expect(last(t).toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });
  it('a failure after the visit insert rolls back the visit, its diagnoses and the patient update', async () => {
    const t = setup({ failAfterVisitCreate: true });
    await expect(t.svc.createVisit(t.ca, t.pa.id, visit(t, { diagnoses: [{ description: 'x' }] }), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow('boom');
    expect(t.st.visits).toHaveLength(0); expect(t.st.diagnoses).toHaveLength(0); expect(last(t)).toBeNull();
  });
  it("another clinic's patient is 404 and its lastVisitDate is untouched", async () => {
    const t = setup(); await expect(t.svc.createVisit(t.ca, t.pb.id, visit(t), { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect(t.st.patients.find((p: any) => p.id === t.pb.id).lastVisitDate).toBeNull();
  });
});

describe('8. visit read/update enforce patient ownership', () => {
  it('own patient reads and updates; another patient of the same clinic, or another clinic, is 404 and nothing changes', async () => {
    const t = setup(); const v: any = await t.svc.createVisit(t.ca, t.pa.id, visit(t, { clinicalNotes: 'orig' }), { id: 'r2-01d-test-actor', role: 'clinic_admin' });
    await expect(t.svc.getVisit(t.ca, t.pa.id, v.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toMatchObject({ id: v.id });
    await expect(t.svc.updateVisit(t.ca, t.pa.id, v.id, { clinicalNotes: 'edited' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).resolves.toMatchObject({ clinicalNotes: 'edited' });
    for (const [c, p] of [[t.ca, t.pa2.id], [t.cb, t.pb.id], [t.cb, t.pa.id]] as const) {
      await expect(t.svc.getVisit(c, p, v.id, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
      await expect(t.svc.updateVisit(c, p, v.id, { clinicalNotes: 'HACK' }, { id: 'r2-01d-test-actor', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    }
    expect(t.st.visits[0].clinicalNotes).toBe('edited');
  });
});
