/**
 * R-01 Step 5A: invoice cancellation release/hold of treatment-plan items on REAL PostgreSQL (DE-R01-TDS-001 v1.8 sections 7.6, 11.2, 11.7; D-05, D-18, D-26, D-29, D-30).
 * GATED: skipped unless TEST_DATABASE_URL is set; refused unless the target is the disposable cluster (local host, port 55432, a disposable name), re-checked from the server.
 * Creates its own uniquely tagged clinics; never drops, truncates or resets anything. Run: npm run test:api:db -- treatment-invoice-cancel.int
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(240_000);

import { PrismaClient } from '@prisma/client';
import { BillingService } from '../billing/billing.service';
import { BillingLedgerService } from '../billing/billing-ledger.service';
import { TreatmentsService } from './treatments.service';
import { TreatmentInvoicingService } from './treatment-invoicing.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard('postgresql://u@127.0.0.1:55432/e1_invitations_rehearsal_1');

d('R-01 5A invoice cancellation release/hold on real PostgreSQL', () => {
  let prisma: PrismaClient; let plans: TreatmentsService; let inv: TreatmentInvoicingService; let billing: BillingService; let ledger: BillingLedgerService;
  const tag = Date.now().toString(36); let n = 0; let k = 0;
  type C = { id: string; dentist: any; patient: string; proc: string };
  let A: C, B: C;
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const au = (clinicId: string, u: any) => ({ id: u.id, clinicId, role: u.role, email: u.email } as any);
  const code = async (p: Promise<any>) => { try { await p; return 'ok'; } catch (e: any) { return `${e.getStatus?.() ?? e.constructor.name}:${String(e.message).split(':')[0]}`; } };

  const seed = async (nm: string): Promise<C> => {
    const clinic = await prisma.clinic.create({ data: { name: `R01C ${nm} ${tag}`, slug: `r01c${nm}${tag}`, email: `r01c${nm}${tag}@r01.test` } as any });
    const dentist = await prisma.user.create({ data: { clinicId: clinic.id, email: `dentist${++n}.${nm}${tag}@r01.test`, passwordHash: 'x', fullName: `dentist ${nm}`, role: 'dentist' } as any });
    const patient = await prisma.patient.create({ data: { clinicId: clinic.id, patientCode: `R01C-${nm}-${tag}`, fullName: `Patient ${nm}`, phone: `+9100003${String(++n).padStart(5, '0')}` } as any });
    const proc = (await plans.createProcedure(clinic.id, { code: 'RC-01', name: 'Proc RC-01', category: 'test', defaultPrice: 1000 } as any) as any).id;
    return { id: clinic.id, dentist: au(clinic.id, dentist), patient: patient.id, proc };
  };
  /** A completed plan with 2 items, invoiced at 18%. Returns plan, item and invoice ids. */
  const invoiced = async (c: C) => {
    const p: any = await plans.createPlan(c.id, c.dentist, { patientId: c.patient, planTitle: `Plan ${tag}-${++n}`, items: [{ procedureId: c.proc, quantity: 1 }, { procedureId: c.proc, quantity: 2 }] } as any);
    await plans.changeStatus(c.id, c.dentist, p.id, { status: 'presented' } as any);
    await plans.changeStatus(c.id, c.dentist, p.id, { status: 'accepted' } as any);
    const ids: string[] = (await rows(`select id::text from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order, id`, p.id)).map((r) => r.id);
    for (const id of ids) await plans.completeItem(c.id, c.dentist, p.id, id);
    const r: any = await inv.invoiceItems(c.id, c.dentist, p.id, { itemIds: ids, taxPercent: 18 }, `idem-c-${tag}-${++k}`);
    return { planId: p.id as string, ids, invoiceId: r.invoice.id as string };
  };
  const links = async (planId: string) => (await rows(`select invoice_item_id::text l from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order, id`, planId)).map((r) => r.l as string | null);
  const bal = async (c: C) => (await rows(`select outstanding_balance::text b from patients where id=$1::uuid`, c.patient))[0].b as string;
  const status = async (id: string) => (await rows(`select status::text s from invoices where id=$1::uuid`, id))[0].s as string;
  const events = async (planId: string, ev?: string) => (await rows(`select meta, user_id::text u from audit_logs where entity_type='treatment_plan' and entity_id=$1::uuid and meta->>'event' = ANY($2::text[]) order by id`, planId, ev ? [ev] : ['items_released', 'items_held']));
  const markSent = (invoiceId: string) => rows(`update invoices set status='sent' where id=$1::uuid`, invoiceId);
  const payRow = (c: C, invoiceId: string, o: { amount: string; status: string; gw?: unknown }) =>
    prisma.payment.create({ data: { clinicId: c.id, invoiceId, patientId: c.patient, amount: o.amount, method: 'razorpay', status: o.status, gatewayResponse: o.gw ?? undefined, razorpayPaymentId: `p_${tag}_${++k}` } as any });

  beforeAll(async () => {
    assertTarget(url!);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    plans = new TreatmentsService(prisma as any);
    ledger = new BillingLedgerService(prisma as any);
    billing = new BillingService(prisma as any, { get: () => undefined } as any, { emit: () => true } as any, ledger);
    inv = new TreatmentInvoicingService(prisma as any, billing);
    A = await seed('a'); B = await seed('b');
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('1. eligible unpaid cancel releases every item, restores the patient balance, writes items_released, and the items can be re-invoiced', async () => {
    const start = await bal(A);
    const x = await invoiced(A);
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect(await billing.cancel(A.id, x.invoiceId, A.dentist.id)).toEqual({ success: true });
    expect(await links(x.planId)).toEqual([null, null]);
    expect(await status(x.invoiceId)).toBe('cancelled');
    expect(Number(await bal(A))).toBeCloseTo(Number(start), 2);
    const ev = await events(x.planId);
    expect(ev).toHaveLength(1);
    expect(ev[0].meta).toMatchObject({ event: 'items_released', invoiceId: x.invoiceId, trigger: 'invoice_cancelled', actor: 'user' });
    expect([...ev[0].meta.itemIds].sort()).toEqual([...x.ids].sort());   // the audit lists items in ascending id order (the lock order)
    expect(ev[0].u).toBe(A.dentist.id);
    const again: any = await inv.invoiceItems(A.id, A.dentist, x.planId, { itemIds: x.ids, taxPercent: 18 }, `idem-c-${tag}-${++k}`);
    expect(again.replayed).toBe(false);
    expect((await links(x.planId)).every(Boolean)).toBe(true);
  });

  it('2. a partially paid invoice cancels but its items stay linked (items_held, payment_held); money behaves exactly as before', async () => {
    const x = await invoiced(A); await markSent(x.invoiceId);
    const total = Number((await rows(`select total_amount::text t from invoices where id=$1::uuid`, x.invoiceId))[0].t);
    const before = Number(await bal(A));
    const pay = await ledger.recordPayment({ clinicId: A.id, invoiceId: x.invoiceId, amount: 100, method: 'cash', source: 'manual' } as any);
    expect(pay.outcome).toBe('applied');
    await billing.cancel(A.id, x.invoiceId, A.dentist.id);
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect(await status(x.invoiceId)).toBe('cancelled');
    expect(Number(await bal(A))).toBeCloseTo(before - 100 - (total - 100), 2);   // the payment reduced it by 100, cancel released the remaining balance
    const ev = await events(x.planId);
    expect(ev[0].meta).toMatchObject({ event: 'items_held', reason: 'payment_held' });
  });

  it('3. a flagged payment (money received, not applied) keeps the items linked even with paid = 0 (D-05, D-18)', async () => {
    const x = await invoiced(A); await markSent(x.invoiceId);
    await payRow(A, x.invoiceId, { amount: '50.00', status: 'success', gw: { reconciliation: { required: true, reason: 'overpayment' } } });
    await billing.cancel(A.id, x.invoiceId, A.dentist.id);
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect((await events(x.planId))[0].meta).toMatchObject({ event: 'items_held', reason: 'unresolved_flagged_payment' });
  });

  it('4. D-29: status refunded keeps the items linked when cancelled', async () => {
    const x = await invoiced(A);
    await rows(`update invoices set status='refunded' where id=$1::uuid`, x.invoiceId);
    await billing.cancel(A.id, x.invoiceId, A.dentist.id);
    expect(await status(x.invoiceId)).toBe('cancelled');
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect((await events(x.planId))[0].meta).toMatchObject({ event: 'items_held', reason: 'refunded_invoice' });
  });

  it('5. D-29: a refund record keeps the items linked even when the invoice status is not refunded', async () => {
    const x = await invoiced(A); await markSent(x.invoiceId);
    await payRow(A, x.invoiceId, { amount: '-10.00', status: 'refunded' });
    await billing.cancel(A.id, x.invoiceId, A.dentist.id);
    expect(await status(x.invoiceId)).toBe('cancelled');
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect((await events(x.planId))[0].meta).toMatchObject({ event: 'items_held', reason: 'refunded_invoice' });
  });

  it('6. rollback: a failure after the release and audit rolls back the cancellation, links, audit row and patient balance together', async () => {
    const x = await invoiced(A);
    const before = await bal(A);
    const proxy = new Proxy(prisma, {
      get: (t, prop) => {
        if (prop !== '$transaction') { const v = Reflect.get(t, prop); return typeof v === 'function' ? v.bind(t) : v; }
        return (fn: any, opts: any) => t.$transaction((tx: any) => fn(new Proxy(tx, {
          get: (o, p) => p === 'auditLog'
            ? { create: async (a: any) => { await o.auditLog.create(a); throw new Error('forced failure after the audit insert'); } }
            : (() => { const v = Reflect.get(o, p); return typeof v === 'function' ? v.bind(o) : v; })(),
        })), opts);
      },
    }) as unknown as PrismaClient;
    const failing = new BillingLedgerService(proxy as any);
    await expect(failing.cancelInvoice(A.id, x.invoiceId, A.dentist.id)).rejects.toThrow('forced failure');
    expect(await status(x.invoiceId)).toBe('draft');
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect(await events(x.planId)).toHaveLength(0);
    expect(await bal(A)).toBe(before);
  });

  it('7. concurrent cancellations: exactly one wins, the balance is released once, one audit row is written', async () => {
    const x = await invoiced(A); const before = await bal(A);
    const rs = await Promise.allSettled([billing.cancel(A.id, x.invoiceId, A.dentist.id), billing.cancel(A.id, x.invoiceId, A.dentist.id), billing.cancel(A.id, x.invoiceId, A.dentist.id)]);
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of rs.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]) expect(String(r.reason.message)).toMatch(/already cancelled/);
    expect(await links(x.planId)).toEqual([null, null]);
    expect(await events(x.planId)).toHaveLength(1);
    expect(Number(await bal(A))).toBeLessThan(Number(before));
    const after = Number(await bal(A));
    expect(after).toBeCloseTo(Number(before) - Number((await rows(`select total_amount::text t from invoices where id=$1::uuid`, x.invoiceId))[0].t), 2);
  });

  it('8. a held invoice lock beyond the 5 s lock timeout gives 409 invoice_busy and changes nothing (D-30)', async () => {
    const x = await invoiced(A); const before = await bal(A);
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    let locked!: () => void; const isLocked = new Promise<void>((r) => { locked = r; });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`select id from invoices where id=$1::uuid for update`, x.invoiceId);
      locked(); await gate;
    }, { timeout: 60_000 });
    await isLocked;
    const t0 = Date.now();
    const res = await code(billing.cancel(A.id, x.invoiceId, A.dentist.id));
    const waited = Date.now() - t0;
    release(); await holder;
    expect(res).toBe('409:invoice_busy');
    expect(waited).toBeGreaterThanOrEqual(4500); expect(waited).toBeLessThan(15_000);   // lock timeout (5 s) fired before the 20 s transaction timeout
    console.log(`G9-EVIDENCE lock-wait: cancel waited ${waited} ms behind a held invoice lock, then returned 409 invoice_busy (lock_timeout 5000 ms, Prisma timeout 20000 ms)`);
    expect(await status(x.invoiceId)).toBe('draft');
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect(await bal(A)).toBe(before);
    expect(await events(x.planId)).toHaveLength(0);
    expect(await code(billing.cancel(A.id, x.invoiceId, A.dentist.id))).toBe('ok');   // and a retry succeeds
  });

  it('11. G-9 transaction duration: cancelling an invoice with 40 linked items under 10 concurrent cancellations of other invoices stays far below the 5 s / 20 s candidates', async () => {
    const mk = async (count: number) => {
      const p: any = await plans.createPlan(A.id, A.dentist, { patientId: A.patient, planTitle: `Big ${tag}-${++n}`, items: Array.from({ length: count }, () => ({ procedureId: A.proc, quantity: 1 })) } as any);
      await plans.changeStatus(A.id, A.dentist, p.id, { status: 'presented' } as any);
      await plans.changeStatus(A.id, A.dentist, p.id, { status: 'accepted' } as any);
      const ids: string[] = (await rows(`select id::text from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order, id`, p.id)).map((r) => r.id);
      for (const id of ids) await plans.completeItem(A.id, A.dentist, p.id, id);
      const r: any = await inv.invoiceItems(A.id, A.dentist, p.id, { itemIds: ids, taxPercent: 18 }, `idem-c-${tag}-${++k}`);
      return { planId: p.id as string, invoiceId: r.invoice.id as string };
    };
    const big = await mk(40);
    const others = [] as { planId: string; invoiceId: string }[];
    for (let i = 0; i < 10; i++) others.push(await mk(2));
    const t0 = Date.now();
    const times: number[] = [];
    const timed = (id: string) => { const s = Date.now(); return billing.cancel(A.id, id, A.dentist.id).then((r) => { times.push(Date.now() - s); return r; }); };
    await Promise.all([timed(big.invoiceId), ...others.map((o) => timed(o.invoiceId))]);
    const total = Date.now() - t0;
    expect(Math.max(...times)).toBeLessThan(5000);
    expect((await links(big.planId)).every((l) => l === null)).toBe(true);
    for (const o of others) expect(await links(o.planId)).toEqual([null, null]);
    console.log(`G9-EVIDENCE duration: 11 concurrent cancels (one with 40 items) finished in ${total} ms; per-cancel max ${Math.max(...times)} ms, median ${[...times].sort((a, b) => a - b)[5]} ms`);
  });

  it('9. tenant scope: clinic B cannot cancel clinic A\'s invoice (404) and clinic A\'s links are untouched', async () => {
    const x = await invoiced(A);
    expect(await code(billing.cancel(B.id, x.invoiceId, B.dentist.id))).toMatch(/^404/);
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect(await status(x.invoiceId)).toBe('draft');
  });

  it('10. a paid invoice still cannot be cancelled (existing rule) and keeps its links', async () => {
    const x = await invoiced(A); await markSent(x.invoiceId);
    const total = Number((await rows(`select total_amount::text t from invoices where id=$1::uuid`, x.invoiceId))[0].t);
    await ledger.recordPayment({ clinicId: A.id, invoiceId: x.invoiceId, amount: total, method: 'cash', source: 'manual' } as any);
    expect(await code(billing.cancel(A.id, x.invoiceId, A.dentist.id))).toBe('400:Cannot cancel a paid invoice');
    expect((await links(x.planId)).every(Boolean)).toBe(true);
    expect(await events(x.planId)).toHaveLength(0);
  });
});
