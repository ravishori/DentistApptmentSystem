/**
 * R-01 gate G-1 (DE-R01-TDS-001 v1.8 section 21): runtime transaction and lock-order concurrency for Step 5A (and the Step 4 paths it races with).
 * Covers T-13, T-14, X-01, X-05 to X-11. GATED like every integration spec: skipped unless TEST_DATABASE_URL is set; refused unless the target is the disposable
 * cluster (local host, port 55432). Iterations per race come from G1_ITERATIONS (default 5 so the ordinary database run stays quick; the gate is run with 200).
 * Run: G1_ITERATIONS=200 npm run test:api:db -- r01-g1-concurrency.int
 * NOT covered here (needs Step 5C, not authorised): the "explicit release afterwards succeeds once" part of X-09.
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(3_600_000);

import { PrismaClient } from '@prisma/client';
import { BillingService } from '../billing/billing.service';
import { BillingLedgerService } from '../billing/billing-ledger.service';
import { TreatmentsService } from './treatments.service';
import { TreatmentInvoicingService } from './treatment-invoicing.service';
import { classifyException } from '../../common/observability/error-classifier';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const N = Math.max(1, Number(process.env.G1_ITERATIONS ?? 5));
describeTargetGuard('postgresql://u@127.0.0.1:55432/e1_invitations_rehearsal_1');

d(`R-01 G-1 concurrency (${N} iterations per race)`, () => {
  let prisma: PrismaClient; let plans: TreatmentsService; let inv: TreatmentInvoicingService; let billing: BillingService; let ledger: BillingLedgerService;
  const tag = Date.now().toString(36); let n = 0; let k = 0;
  let C: { id: string; dentist: any; proc: string };
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const log = (s: string) => console.log('G1X ' + s);
  const key = () => `g1-${tag}-${++k}`;
  const settle = async (ps: Promise<any>[], what: string) => {
    const t = setTimeout(() => { throw new Error(`HANG in ${what}`); }, 60_000);
    try { return await Promise.allSettled(ps); } finally { clearTimeout(t); }
  };
  const fail = (r: PromiseSettledResult<any>) => (r.status === 'rejected' ? r.reason : null);
  const stat = (name: string, ms: number[], extra = '') => log(`${name}: ${ms.length} iterations OK; per-iteration p50=${[...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)]} ms max=${Math.max(...ms)} ms ${extra}`);

  const patient = async () => (await prisma.patient.create({ data: { clinicId: C.id, patientCode: `G1-${tag}-${++n}`, fullName: `P${n}`, phone: `+9100005${String(++n).padStart(5, '0')}` } as any })).id;
  /** A plan with `completed` completed items and `open` planned items; invoiced when `invoice` is true (18 %). */
  const fresh = async (o: { items?: number; open?: number; invoice?: boolean; sent?: boolean } = {}) => {
    const pid = await patient(); const total = o.items ?? 2; const open = o.open ?? 0;
    const p: any = await plans.createPlan(C.id, C.dentist, { patientId: pid, planTitle: `G1 ${tag}-${++n}`, items: Array.from({ length: total + open }, () => ({ procedureId: C.proc, quantity: 1 })) } as any);
    await plans.changeStatus(C.id, C.dentist, p.id, { status: 'presented' } as any);
    await plans.changeStatus(C.id, C.dentist, p.id, { status: 'accepted' } as any);
    const all: string[] = (await rows(`select id::text from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order, id`, p.id)).map((r) => r.id);
    const done = all.slice(0, total), planned = all.slice(total);
    for (const id of done) await plans.completeItem(C.id, C.dentist, p.id, id);
    let invoiceId: string | null = null;
    if (o.invoice) {
      const r: any = await inv.invoiceItems(C.id, C.dentist, p.id, { itemIds: done, taxPercent: 18 }, key());
      invoiceId = r.invoice.id;
      if (o.sent) await rows(`update invoices set status='sent' where id=$1::uuid`, invoiceId);
    }
    return { pid, planId: p.id as string, done, planned, invoiceId: invoiceId as string };
  };
  const linkedCount = async (planId: string) => Number((await rows(`select count(*)::int n from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, planId))[0].n);
  const invoicesOf = async (pid: string) => rows(`select id::text, status::text s, total_amount::text t, paid_amount::text p, balance_amount::text b, invoice_number n from invoices where patient_id=$1::uuid order by created_at`, pid);
  const outstanding = async (pid: string) => Number((await rows(`select outstanding_balance::text b from patients where id=$1::uuid`, pid))[0].b);
  /** Ledger invariant: the patient's outstanding balance equals the balance of every non-cancelled invoice; nothing negative. */
  const ledgerOk = async (pid: string) => {
    const invs = await invoicesOf(pid); const want = invs.filter((i) => i.s !== 'cancelled').reduce((s, i) => s + Number(i.b), 0);
    const got = await outstanding(pid);
    if (Math.abs(got - want) > 0.004) throw new Error(`ledger mismatch: outstanding ${got} vs open balances ${want} (${JSON.stringify(invs)})`);
    for (const i of invs) if (Number(i.b) < 0 || Number(i.p) < 0) throw new Error(`negative amount ${JSON.stringify(i)}`);
  };
  const deadlocks = async () => Number((await rows(`select deadlocks::int d from pg_stat_database where datname=current_database()`))[0].d);
  const events = async (planId: string, ev: string[]) => Number((await rows(`select count(*)::int n from audit_logs where entity_type='treatment_plan' and entity_id=$1::uuid and meta->>'event' = ANY($2::text[])`, planId, ev))[0].n);
  const lineLinks = async (planId: string) => rows(`select invoice_item_id::text l from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, planId);

  beforeAll(async () => {
    assertTarget(url!); prisma = new PrismaClient({ datasources: { db: { url } } }); await assertServerIdentity(prisma);
    plans = new TreatmentsService(prisma as any); ledger = new BillingLedgerService(prisma as any);
    billing = new BillingService(prisma as any, { get: () => undefined } as any, { emit: () => true } as any, ledger);
    inv = new TreatmentInvoicingService(prisma as any, billing);
    // Every service call starts after a random 0 to 12 ms delay, so concurrent calls reach the database in BOTH orders across iterations.
    const jit = <T extends object>(o: T): T => new Proxy(o, { get: (t, p) => { const v = (t as any)[p]; return typeof v === 'function' ? async (...a: any[]) => { await new Promise((r) => setTimeout(r, Math.random() * 12)); return v.apply(t, a); } : v; } });
    plans = jit(plans); inv = jit(inv); billing = jit(billing); ledger = jit(ledger);
    const clinic = await prisma.clinic.create({ data: { name: `G1 ${tag}`, slug: `g1${tag}`, email: `g1${tag}@r01.test` } as any });
    const u = await prisma.user.create({ data: { clinicId: clinic.id, email: `g1d${tag}@r01.test`, passwordHash: 'x', fullName: 'd', role: 'dentist' } as any });
    const proc = (await plans.createProcedure(clinic.id, { code: 'G1', name: 'G1', category: 't', defaultPrice: 1000 } as any) as any).id;
    C = { id: clinic.id, dentist: { id: u.id, clinicId: clinic.id, role: 'dentist', email: u.email }, proc };
    log(`server: ${(await rows(`select version() v`))[0].v.split(',')[0]}; deadlock_timeout=${(await rows(`show deadlock_timeout`))[0].deadlock_timeout}; iterations=${N}`);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('D2 deterministic lock order: removeItem takes the PATIENT lock before the PLAN lock, completes after the patient is released, and keeps its business rules', async () => {
    const f = await fresh({ items: 2, open: 1 }); let release!: () => void; let ready!: () => void;
    const gate = new Promise<void>((r) => { release = r; }); const holding = new Promise<void>((r) => { ready = r; });
    // stands in for plan invoicing / invoice cancellation, which lock the patient FIRST (FOR UPDATE)
    const holder = prisma.$transaction(async (tx) => { await tx.$queryRawUnsafe(`select id from patients where id=$1::uuid for update`, f.pid); ready(); await gate; }, { timeout: 30_000 });
    await holding;
    const removal = plans.removeItem(C.id, C.dentist, f.planId, f.planned[0], 'd2 lock order').then(() => 'done', (e) => `failed: ${String(e).slice(0, 120)}`);
    await new Promise((r) => setTimeout(r, 600));
    // removeItem must be waiting on the patient row and must NOT yet hold the plan row: a NOWAIT lock of the plan row from another connection succeeds.
    const planFree = await prisma.$transaction(async (tx) => { await tx.$queryRawUnsafe(`select id from treatment_plans where id=$1::uuid for update nowait`, f.planId); return true; }).catch(() => false);
    expect(planFree).toBe(true);
    expect(Number((await rows(`select count(*)::int n from pg_stat_activity a where a.wait_event_type='Lock' and a.datname=current_database()`))[0].n)).toBe(1);
    release(); await holder;
    expect(await removal).toBe('done');
    expect(await rows(`select status::text s from treatment_plan_items where id=$1::uuid`, f.planned[0])).toHaveLength(1);   // accepted plan: item cancelled, not deleted (existing rule)
    expect((await rows(`select status::text s from treatment_plan_items where id=$1::uuid`, f.planned[0]))[0].s).toBe('cancelled');
    expect((await rows(`select status::text s from treatment_plans where id=$1::uuid`, f.planId))[0].s).toBe('completed');       // settle still derives the plan status
    // business rules unchanged: the plan is now completed so further edits are refused; a completed item cannot be removed from an editable plan; an unknown plan is 404
    await expect(plans.removeItem(C.id, C.dentist, f.planId, f.done[0], 'x')).rejects.toThrow('A completed plan cannot be changed');
    const g = await fresh({ items: 1, open: 1 }); await expect(plans.removeItem(C.id, C.dentist, g.planId, g.done[0], 'x')).rejects.toThrow('A completed item cannot be removed');
    await expect(plans.removeItem(C.id, C.dentist, '00000000-0000-4000-8000-000000000000', f.done[0], 'x')).rejects.toThrow('Treatment plan not found');
  });

  it('X-01 same key, concurrent: one invoice, the other a 200 replay of the same invoice', async () => {
    const ms: number[] = []; let replays = 0;
    for (let i = 0; i < N; i++) {
      const f = await fresh(); const s = Date.now(); const kk = key();
      const rs = await settle([inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, kk), inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, kk)], 'X-01');
      expect(rs.map(fail).filter(Boolean)).toEqual([]);
      const [a, b] = rs.map((r: any) => r.value);
      expect(a.invoice.id).toBe(b.invoice.id); expect([a.replayed, b.replayed].sort()).toEqual([false, true]); replays++;
      expect((await invoicesOf(f.pid))).toHaveLength(1); expect(await linkedCount(f.planId)).toBe(2); await ledgerOk(f.pid);
      ms.push(Date.now() - s);
    }
    stat('X-01', ms, `(replays=${replays})`);
  });

  it('X-05 different keys, same items, concurrently: exactly one invoice; the other is a 409', async () => {
    const ms: number[] = [];
    for (let i = 0; i < N; i++) {
      const f = await fresh(); const s = Date.now();
      const rs = await settle([inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, key()), inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, key())], 'X-05');
      expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const e: any = rs.map(fail).find(Boolean); expect(e.getStatus?.()).toBe(409);
      expect(await invoicesOf(f.pid)).toHaveLength(1); expect(await linkedCount(f.planId)).toBe(2); await ledgerOk(f.pid); ms.push(Date.now() - s);
    }
    stat('X-05 / T-13', ms);
  });

  it('T-13 different batches of one plan in parallel: both succeed with distinct numbers, each item linked once', async () => {
    const ms: number[] = [];
    for (let i = 0; i < N; i++) {
      const f = await fresh({ items: 4 }); const s = Date.now();
      const rs = await settle([inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done.slice(0, 2), taxPercent: 18 }, key()), inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done.slice(2), taxPercent: 12 }, key())], 'T-13');
      expect(rs.map(fail).filter(Boolean)).toEqual([]);
      const is = await invoicesOf(f.pid); expect(is).toHaveLength(2); expect(new Set(is.map((x) => x.n)).size).toBe(2);
      expect(await linkedCount(f.planId)).toBe(4); expect(new Set((await lineLinks(f.planId)).map((x) => x.l)).size).toBe(4); await ledgerOk(f.pid); ms.push(Date.now() - s);
    }
    stat('T-13 batches', ms);
  });

  it('X-06 plan invoicing racing a manual invoice for the same patient: both succeed, distinct numbers, balance = sum of totals', async () => {
    const ms: number[] = [];
    for (let i = 0; i < N; i++) {
      const f = await fresh(); const s = Date.now();
      const rs = await settle([inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, key()), billing.create(C.id, { patientId: f.pid, taxPercent: 18, items: [{ description: 'Manual', quantity: 1, unitPrice: 500 }] } as any)], 'X-06');
      expect(rs.map(fail).filter(Boolean)).toEqual([]);
      const is = await invoicesOf(f.pid); expect(is).toHaveLength(2); expect(new Set(is.map((x) => x.n)).size).toBe(2);
      await ledgerOk(f.pid); expect(await outstanding(f.pid)).toBeCloseTo(is.reduce((a, x) => a + Number(x.t), 0), 2); ms.push(Date.now() - s);
    }
    stat('X-06', ms);
  });

  it('X-07 cancellation racing plan invoicing of the same items: serialised, items linked at most once, balance consistent either order', async () => {
    const ms: number[] = []; let invFirst = 0; let cancelFirst = 0;
    for (let i = 0; i < N; i++) {
      const f = await fresh({ invoice: true }); const s = Date.now();
      const rs = await settle([billing.cancel(C.id, f.invoiceId, C.dentist.id), inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, key())], 'X-07');
      expect(fail(rs[0])).toBeNull();
      const e: any = fail(rs[1]); const is = await invoicesOf(f.pid);
      if (e) { expect(e.getStatus?.()).toBe(409); expect(is).toHaveLength(1); expect(await linkedCount(f.planId)).toBe(0); invFirst++; }       // invoicing saw the items still linked; cancel then released them
      else { expect(is).toHaveLength(2); expect(await linkedCount(f.planId)).toBe(2); cancelFirst++; }                                      // cancel released first; invoicing linked to the new invoice
      expect(new Set((await lineLinks(f.planId)).map((x) => x.l)).size).toBe(await linkedCount(f.planId)); await ledgerOk(f.pid); ms.push(Date.now() - s);
    }
    stat('X-07 / T-14', ms, `(invoicing-first=${invFirst}, cancel-first=${cancelFirst})`);
  });

  it('X-08 payment racing cancellation: items released only when paid is zero; no negative balance; one audit row', async () => {
    const ms: number[] = []; let paidWon = 0; let cancelWon = 0;
    for (let i = 0; i < N; i++) {
      const f = await fresh({ invoice: true, sent: true }); const s = Date.now();
      const rs = await settle([ledger.recordPayment({ clinicId: C.id, invoiceId: f.invoiceId, amount: 100, method: 'cash', source: 'manual' } as any), billing.cancel(C.id, f.invoiceId, C.dentist.id)], 'X-08');
      expect(fail(rs[1])).toBeNull();
      const [inv1] = await invoicesOf(f.pid); expect(inv1.s).toBe('cancelled');
      if (Number(inv1.p) > 0) { paidWon++; expect(await linkedCount(f.planId)).toBe(2); expect(await events(f.planId, ['items_held'])).toBe(1); }
      else { cancelWon++; expect(fail(rs[0])).not.toBeNull(); expect(await linkedCount(f.planId)).toBe(0); expect(await events(f.planId, ['items_released'])).toBe(1); }
      expect(await events(f.planId, ['items_held', 'items_released'])).toBe(1); await ledgerOk(f.pid); ms.push(Date.now() - s);
    }
    stat('X-08', ms, `(payment-first=${paidWon}, cancel-first=${cancelWon})`);
  });

  /** A gateway-settled payment so refunds have an original payment (razorpay ids are test strings; no provider is called). */
  const paidInvoice = async () => {
    const f = await fresh({ invoice: true, sent: true }); const total = Number((await invoicesOf(f.pid))[0].t); const payId = `pay_${tag}_${++k}`;
    const r: any = await ledger.recordPayment({ clinicId: C.id, invoiceId: f.invoiceId, amount: total, method: 'razorpay', source: 'gateway', razorpayPaymentId: payId, razorpayOrderId: `ord_${tag}_${k}` } as any);
    expect(r.outcome).toBe('applied'); return { ...f, total, payId };
  };

  it('X-09 full refund then cancel, with and without a concurrent duplicate webhook refund: items stay linked, one items_held row', async () => {
    const ms: number[] = [];
    for (let i = 0; i < N; i++) {
      for (const concurrent of [false, true]) {
        const f = await paidInvoice(); const rid = `rf_${tag}_${++k}`; const s = Date.now();
        expect((await ledger.recordRefund({ clinicId: C.id, razorpayRefundId: rid, razorpayPaymentId: f.payId, amountRefunded: f.total })).outcome).toBe('applied');
        const ps: Promise<any>[] = [billing.cancel(C.id, f.invoiceId, C.dentist.id)];
        if (concurrent) ps.push(ledger.recordRefund({ clinicId: C.id, razorpayRefundId: rid, razorpayPaymentId: f.payId, amountRefunded: f.total }));
        const rs = await settle(ps, 'X-09'); expect(fail(rs[0])).toBeNull();
        if (concurrent) expect((rs[1] as any).value.outcome).toBe('duplicate');
        const [x] = await invoicesOf(f.pid); expect(x.s).toBe('cancelled'); expect(Number(x.p)).toBe(0);
        expect(await linkedCount(f.planId)).toBe(2); expect(await events(f.planId, ['items_held'])).toBe(1); expect(await events(f.planId, ['items_released'])).toBe(0);
        await ledgerOk(f.pid); ms.push(Date.now() - s);
      }
    }
    stat('X-09 (both variants)', ms, '(the "explicit release afterwards" step needs Step 5C and was NOT run)');
  });

  it('X-10 two concurrent refunds on one payment: the existing refund-exceeds rule holds, exactly one applies, items stay linked', async () => {
    const ms: number[] = [];
    for (let i = 0; i < N; i++) {
      const f = await paidInvoice(); const part = Math.round(f.total * 0.6 * 100) / 100; const s = Date.now();
      const rs = await settle([1, 2].map(() => ledger.recordRefund({ clinicId: C.id, razorpayRefundId: `rf_${tag}_${++k}`, razorpayPaymentId: f.payId, amountRefunded: part })), 'X-10');
      const out = rs.map((r: any) => r.value?.outcome).sort(); expect(out).toEqual(['applied', 'rejected']);
      const [x] = await invoicesOf(f.pid); expect(Number(x.p)).toBeCloseTo(f.total - part, 2); expect(await linkedCount(f.planId)).toBe(2); await ledgerOk(f.pid); ms.push(Date.now() - s);
    }
    stat('X-10', ms);
  });

  it('T-14 invoicing racing item removal and plan completion on the same plan: no hang or deadlock, one invoice, consistent', async () => {
    const ms: number[] = []; const seen: Record<string, number> = {}; const dl0 = await deadlocks();
    for (let i = 0; i < N; i++) {
      for (const variant of ['remove', 'complete'] as const) {
        const f = await fresh({ items: 2, open: 1 }); const s = Date.now();
        const other = variant === 'remove' ? plans.removeItem(C.id, C.dentist, f.planId, f.planned[0], 'g1 race removal') : plans.completeItem(C.id, C.dentist, f.planId, f.planned[0]);
        const rs = await settle([inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, key()), other], `T-14 ${variant}`);
        const e0: any = fail(rs[0]); const e1: any = fail(rs[1]);
        for (const [who, e] of [['invoicing', e0], ['item-' + variant, e1]] as const) if (e) { const c = classifyException(e); const kk = `${variant}:${who}:${e.constructor?.name}->${e.getStatus?.() ?? c.status}`; seen[kk] = (seen[kk] ?? 0) + 1; }
        // consistency regardless of who lost: invoicing either fully happened or not at all
        const is = await invoicesOf(f.pid); expect(is.length).toBe(e0 ? 0 : 1); expect(await linkedCount(f.planId)).toBe(e0 ? 0 : 2); await ledgerOk(f.pid); ms.push(Date.now() - s);
      }
    }
    stat('T-14 (remove + complete variants)', ms, `deadlocks-counter-delta=${(await deadlocks()) - dl0}; failures by kind ${JSON.stringify(seen)}`);
    // G-1 criterion: no deadlock; any lock failure is a retryable 409. Everything else fails the gate.
    expect(Object.keys(seen).filter((x) => !/->409$/.test(x))).toEqual([]);
    expect((await deadlocks()) - dl0).toBe(0);
  });

  /** Induces a REAL PostgreSQL deadlock by taking one app lock out of the canonical order. cancel: the test holds the patient row, the cancel holds the invoice row and waits for the patient; the test then asks for the invoice row.
   *  invoicing: the test holds the plan row, the invoicing holds the patient row and waits for the plan; the test then asks for the patient row. */
  const deadlock = async (kind: 'cancel' | 'invoicing') => {
    const f = await fresh({ invoice: kind === 'cancel' }); let release!: () => void; let ready!: () => void;
    const gate = new Promise<void>((r) => { release = r; }); const holding = new Promise<void>((r) => { ready = r; });
    let testErr: any = null; const retryKey = key();
    const t2 = prisma.$transaction(async (tx) => {
      if (kind === 'cancel') await tx.$queryRawUnsafe(`select id from patients where id=$1::uuid for update`, f.pid);
      else await tx.$queryRawUnsafe(`select id from treatment_plans where id=$1::uuid for update`, f.planId);
      ready(); await gate;
      try { await tx.$queryRawUnsafe(kind === 'cancel' ? `select id from invoices where id=$1::uuid for update` : `select id from patients where id=$1::uuid for update`, kind === 'cancel' ? f.invoiceId : f.pid); } catch (e) { testErr = e; throw e; }
    }, { timeout: 30_000 }).catch(() => undefined);
    await holding;
    const victim: Promise<any> = kind === 'cancel' ? billing.cancel(C.id, f.invoiceId, C.dentist.id).then(() => null, (e) => e)
      : inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, retryKey).then(() => null, (e) => e);
    // wait until the app transaction is blocked behind our patient lock
    for (let w = 0; w < 100; w++) { const b = await rows(`select count(*)::int n from pg_stat_activity where wait_event_type='Lock' and datname=current_database()`); if (Number(b[0].n) > 0) break; await new Promise((r) => setTimeout(r, 25)); }
    release();
    const appErr = await victim; await t2;
    return { f, appErr, testErr, retryKey };
  };
  for (const kind of ['cancel', 'invoicing'] as const) {
    it(`X-11 real deadlock (40P01) induced against the ${kind} path: whoever is the victim, the outcome is a clean 409-class error and full rollback; a retry then succeeds exactly once`, async () => {
      const ms: number[] = []; let appVictim = 0; let testVictim = 0; const classes: Record<string, number> = {};
      for (let i = 0; i < N; i++) {
        const s = Date.now(); const { f, appErr, testErr, retryKey } = await deadlock(kind);
        if (appErr) {
          appVictim++; const c = classifyException(appErr); classes[`${appErr?.code ?? appErr?.constructor?.name}->${c.status}/${c.code}`] = (classes[`${appErr?.code ?? appErr?.constructor?.name}->${c.status}/${c.code}`] ?? 0) + 1;
          if (i === 0) log(`X-11 ${kind} victim detail: ctor=${appErr?.constructor?.name} code=${appErr?.code} sqlstate=${(appErr?.meta as any)?.code} classified=${c.status}/${c.code} msg=${String(appErr?.message).replace(/\s+/g, ' ').slice(0, 220)}`);
          if (kind === 'cancel') { expect((await invoicesOf(f.pid))[0].s).toBe('draft'); expect(await linkedCount(f.planId)).toBe(2); expect(await events(f.planId, ['items_held', 'items_released'])).toBe(0); }
          else { expect(await invoicesOf(f.pid)).toHaveLength(0); expect(await linkedCount(f.planId)).toBe(0); expect(await outstanding(f.pid)).toBe(0); }   // nothing partial
          if (kind === 'invoicing') { const r: any = await inv.invoiceItems(C.id, C.dentist, f.planId, { itemIds: f.done, taxPercent: 18 }, retryKey); expect(r.replayed).toBe(false); expect(await invoicesOf(f.pid)).toHaveLength(1); }   // same key retried succeeds exactly once
          if (kind === 'cancel') { expect(await billing.cancel(C.id, f.invoiceId, C.dentist.id)).toEqual({ success: true }); expect(await events(f.planId, ['items_released'])).toBe(1); }
        } else { testVictim++; expect(testErr).toBeTruthy(); }
        await ledgerOk(f.pid); ms.push(Date.now() - s);
      }
      stat(`X-11 deadlock/${kind}`, ms, `(app victim=${appVictim}, test-transaction victim=${testVictim}; app error classes ${JSON.stringify(classes)})`);
      expect(Object.keys(classes).filter((x) => !/->409\//.test(x))).toEqual([]);   // G-1: a deadlock must surface as a 409-class retryable error
    });
  }
});
