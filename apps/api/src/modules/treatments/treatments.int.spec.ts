/**
 * WP-TP-1 treatment plans on REAL PostgreSQL. GATED: skipped unless TEST_DATABASE_URL is set; refused unless the target is the disposable
 * cluster (local host, port 55432, a name that says it is disposable), re-checked from the server. Creates its own uniquely tagged rows;
 * never drops, truncates or resets anything. Run: npm run test:api:db -- treatments.int
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(180_000);

import { PrismaClient } from '@prisma/client';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TreatmentsService, lineAmounts } from './treatments.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard('postgresql://u@127.0.0.1:55432/e1_invitations_rehearsal_1');

d('H3 treatment plans on real PostgreSQL', () => {
  let prisma: PrismaClient; let svc: TreatmentsService; const tag = Date.now().toString(36); let n = 0;
  type C = { id: string; dentist: any; admin: any; patient: string; proc: string; proc2: string };
  let A: C, B: C;
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const seed = async (nm: string): Promise<C> => {
    const clinic = await prisma.clinic.create({ data: { name: `H3 ${nm} ${tag}`, slug: `h3${nm}${tag}`, email: `h3${nm}${tag}@h3.test` } as any });
    const u = (role: string) => prisma.user.create({ data: { clinicId: clinic.id, email: `${role}${++n}.${nm}${tag}@h3.test`, passwordHash: 'x', fullName: `${role} ${nm}`, role } as any });
    const dentist = await u('dentist'); const admin = await u('clinic_admin');
    const patient = await prisma.patient.create({ data: { clinicId: clinic.id, patientCode: `H3-${nm}-${tag}`, fullName: `Patient ${nm}`, phone: `+9100001${String(++n).padStart(5, '0')}` } as any });
    const mk = async (code: string, price: string) => (await svc.createProcedure(clinic.id, { code, name: `Proc ${code}`, category: 'test', defaultPrice: Number(price) } as any) as any).id;
    const proc = await mk('X-01', '1500.50'); const proc2 = await mk('X-02', '0.05');
    const au = (x: any) => ({ id: x.id, clinicId: clinic.id, role: x.role, email: x.email } as any);
    return { id: clinic.id, dentist: au(dentist), admin: au(admin), patient: patient.id, proc, proc2 };
  };
  const create = (c: C, items: any[], title = 'Plan') => svc.createPlan(c.id, c.dentist, { patientId: c.patient, planTitle: `${title} ${tag}`, items } as any) as Promise<any>;
  const status = (c: C, id: string, s: string, reason?: string) => svc.changeStatus(c.id, c.dentist, id, { status: s, reason } as any) as Promise<any>;
  const planRow = async (id: string) => (await rows(`select status, total_cost::text tc, total_discount::text td, net_cost::text nc, accepted_by_id::text abi, accepted_at from treatment_plans where id=$1::uuid`, id))[0];
  const itemRows = (planId: string) => rows(`select id::text, status, unit_price::text up, discount_pct::text dp, quantity, line_total::text lt, completed_by_id::text cbi, completed_at from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order`, planId);
  const audits = (planId: string) => rows(`select action, old_data, new_data, meta, user_id::text uid from audit_logs where entity_type='treatment_plan' and entity_id=$1::uuid order by occurred_at, id`, planId);

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    svc = new TreatmentsService(prisma as any);
    A = await seed('a'); B = await seed('b');
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('1. creates and persists a plan; generated net_cost and line_total columns equal the server paise totals', async () => {
    const p = await create(A, [{ procedureId: A.proc, toothNumber: '26', quantity: 3, discountPct: 10 }]);
    const r = await planRow(p.id); const [it] = await itemRows(p.id);
    expect(r).toMatchObject({ status: 'draft', tc: '4501.50', td: '450.15', nc: '4051.35' });
    expect(it).toMatchObject({ up: '1500.50', dp: '10.00', quantity: 3, lt: '4051.35' });
  });

  it('2. rounding: the database line_total (generated) agrees with the server half-up line amount', async () => {
    const server = lineAmounts(1, '0.05', '50');                                      // server policy: discount rounded half-up, line = gross - discount
    const p = await create(A, [{ procedureId: A.proc2, quantity: 1, discountPct: 50 }]);
    const [it] = await itemRows(p.id); const r = await planRow(p.id);
    const serverNetRupees = (Number(server.gross - server.discount) / 100).toFixed(2);
    expect(r.nc).toBe(serverNetRupees);                                               // plan totals come from the server
    expect(it.lt).toBe(serverNetRupees);                                              // item line_total is generated by PostgreSQL: any mismatch is a real defect
  });

  it('3. acceptance and completion are attributed in dedicated columns AND audit rows', async () => {
    const p = await create(A, [{ procedureId: A.proc, toothNumber: '11', quantity: 1 }, { procedureId: A.proc, toothNumber: '12', quantity: 1 }]);
    await status(A, p.id, 'presented'); await status(A, p.id, 'accepted');
    const r = await planRow(p.id); expect(r.abi).toBe(A.dentist.id); expect(r.accepted_at).not.toBeNull();
    const [i1, i2] = await itemRows(p.id);
    await svc.completeItem(A.id, A.dentist, p.id, i1.id);
    const after = await itemRows(p.id);
    expect(after[0]).toMatchObject({ status: 'completed', cbi: A.dentist.id }); expect(after[0].completed_at).not.toBeNull();
    expect(after[1]).toMatchObject({ status: 'planned', cbi: null });
    expect((await planRow(p.id)).status).toBe('in_progress');
    await svc.completeItem(A.id, A.dentist, p.id, i2.id);
    expect((await planRow(p.id)).status).toBe('completed');
    const a = await audits(p.id);
    expect(a.every((x) => x.uid === A.dentist.id)).toBe(true);
    const events = a.map((x) => x.meta?.event);
    expect(events).toEqual(expect.arrayContaining(['plan_created', 'item_completed']));
    const h: any = await svc.history(A.id, p.id); expect(JSON.stringify(h)).toContain('item_completed');
    // completed items are immutable
    await expect(svc.updateItem(A.id, A.dentist, p.id, i1.id, { unitPrice: 1, reason: 'x' } as any)).rejects.toThrow(BadRequestException);
    await expect(svc.removeItem(A.id, A.dentist, p.id, i1.id, 'x')).rejects.toThrow(BadRequestException);
    await expect(svc.completeItem(A.id, A.dentist, p.id, i1.id)).rejects.toThrow(BadRequestException);
  });

  it('4. accepted-plan price amendment needs a reason, keeps old and new values in audit_logs, and re-totals the plan', async () => {
    const p = await create(A, [{ procedureId: A.proc, quantity: 2 }]);
    await status(A, p.id, 'presented'); await status(A, p.id, 'accepted');
    const [it] = await itemRows(p.id);
    await expect(svc.updateItem(A.id, A.dentist, p.id, it.id, { unitPrice: 1000 } as any)).rejects.toThrow(BadRequestException);
    expect((await itemRows(p.id))[0].up).toBe('1500.50');                              // unchanged after the rejected attempt
    await svc.updateItem(A.id, A.dentist, p.id, it.id, { unitPrice: 1000, reason: 'Negotiated with patient' } as any);
    expect((await itemRows(p.id))[0]).toMatchObject({ up: '1000.00', lt: '2000.00' });
    expect((await planRow(p.id)).nc).toBe('2000.00');
    const a = (await audits(p.id)).filter((x) => x.action === 'update' && JSON.stringify(x.old_data ?? {}).includes('1500'));
    expect(a.length).toBeGreaterThan(0);
    expect(JSON.stringify(a[0].new_data)).toContain('1000'); expect(JSON.stringify(a[0].meta)).toContain('Negotiated with patient');
  });

  it('5. rollback: a create that fails on its second item persists no plan, no items and no audit row', async () => {
    const title = `Rollback ${tag}`;
    const before = await rows(`select (select count(*)::int from treatment_plans where clinic_id=$1::uuid) p, (select count(*)::int from audit_logs where clinic_id=$1::uuid) a`, A.id);
    await expect(svc.createPlan(A.id, A.dentist, { patientId: A.patient, planTitle: title, items: [{ procedureId: A.proc, quantity: 1 }, { procedureId: B.proc, quantity: 1 }] } as any)).rejects.toThrow(NotFoundException);
    const after = await rows(`select (select count(*)::int from treatment_plans where clinic_id=$1::uuid) p, (select count(*)::int from audit_logs where clinic_id=$1::uuid) a`, A.id);
    expect(after).toEqual(before);
  });

  it('6. tenant isolation: clinic B cannot read, change, add to or complete clinic A plans, and nothing is written', async () => {
    const p = await create(A, [{ procedureId: A.proc, quantity: 1 }]);
    const [it] = await itemRows(p.id);
    const snap = async () => JSON.stringify([await planRow(p.id), await itemRows(p.id), (await audits(p.id)).length]);
    const s0 = await snap();
    const nf = (x: Promise<any>) => expect(x).rejects.toThrow(NotFoundException);
    await nf(svc.getPlan(B.id, p.id));
    await nf(svc.changeStatus(B.id, B.dentist, p.id, { status: 'presented' } as any));
    await nf(svc.updatePlan(B.id, B.dentist, p.id, { planTitle: 'hijack' } as any));
    await nf(svc.addItem(B.id, B.dentist, p.id, { procedureId: B.proc, quantity: 1 } as any));
    await nf(svc.updateItem(B.id, B.dentist, p.id, it.id, { quantity: 9 } as any));
    await nf(svc.removeItem(B.id, B.dentist, p.id, it.id, 'x'));
    await nf(svc.completeItem(B.id, B.dentist, p.id, it.id));
    await nf(svc.history(B.id, p.id));
    expect(await snap()).toBe(s0);
    expect((await svc.listPlans(B.id, {} as any) as any[]).some((x: any) => x.id === p.id)).toBe(false);
  });

  it('7. catalog isolation: codes are unique per clinic only; a clinic cannot read or edit another clinic\'s procedure', async () => {
    expect(await rows(`select count(*)::int c from procedures where clinic_id=$1::uuid and code='X-01'`, A.id)).toEqual([{ c: 1 }]);
    expect(await rows(`select count(*)::int c from procedures where clinic_id=$1::uuid and code='X-01'`, B.id)).toEqual([{ c: 1 }]);
    await expect(svc.updateProcedure(B.id, A.proc, { defaultPrice: 1 } as any)).rejects.toThrow(NotFoundException);
    expect((await rows(`select default_price::text p from procedures where id=$1::uuid`, A.proc))[0].p).toBe('1500.50');
    await expect(create(A, [{ procedureId: B.proc, quantity: 1 }])).rejects.toThrow(NotFoundException);
  });

  it('8. catalog price change does not re-price an existing plan', async () => {
    const p = await create(A, [{ procedureId: A.proc2, quantity: 1, unitPrice: 77 }]);
    await svc.updateProcedure(A.id, A.proc2, { defaultPrice: 999 } as any);
    expect((await itemRows(p.id))[0].up).toBe('77.00');
  });

  it('9. standard catalog seeding works on PostgreSQL, is idempotent and stays within the clinic (found by the browser run)', async () => {
    const first: any = await svc.seedDefaults(B.id); expect(first.added).toBeGreaterThan(20);
    const second: any = await svc.seedDefaults(B.id); expect(second.added).toBe(0);
    const [a] = await rows(`select count(*)::int c from procedures where clinic_id=$1::uuid and code like 'DIA-%'`, A.id);
    expect(a.c).toBe(0);
  });
});
