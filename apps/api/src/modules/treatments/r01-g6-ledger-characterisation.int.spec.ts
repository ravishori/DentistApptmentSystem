/**
 * R-01 gate G-6 (DE-R01-TDS-001 v1.8 sections 11.2 and 21): cancellation, partial-payment and refund integrity on REAL PostgreSQL, Step 5A.
 * Every applicable row of section 11.2 is run with EXACT literal expected values (invoice total 3,540.00 = 3,000.00 + 18 % GST, so the numbers are checkable by hand), and
 * each money outcome is also compared with a CONTROL: the same operations on a manual invoice with the same total and no plan link, proving the release/hold step changes no money
 * (T-28). Row 2b needs the D-14 resolution workflow, which does not exist, so it is reported NOT APPLICABLE and not tested.
 * GATED like every integration spec (disposable cluster only). Run: npm run test:api:db -- r01-g6-ledger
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

d('R-01 G-6 ledger characterisation (section 11.2)', () => {
  let prisma: PrismaClient; let plans: TreatmentsService; let inv: TreatmentInvoicingService; let billing: BillingService; let ledger: BillingLedgerService;
  const tag = Date.now().toString(36); let n = 0; let k = 0;
  let C: { id: string; dentist: any; proc: string };
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const m2 = (v: unknown) => Number(v).toFixed(2);
  const log = (s: string) => console.log('G6X ' + s);

  type Sc = { pid: string; planId: string; items: string[]; invoiceId: string };
  const patient = async () => (await prisma.patient.create({ data: { clinicId: C.id, patientCode: `G6-${tag}-${++n}`, fullName: `P${n}`, phone: `+9100006${String(++n).padStart(5, '0')}` } as any })).id;
  const planned = async (pid?: string): Promise<Omit<Sc, 'invoiceId'> & { pid: string }> => {
    pid = pid ?? await patient();
    const p: any = await plans.createPlan(C.id, C.dentist, { patientId: pid, planTitle: `G6 ${tag}-${++n}`, items: [{ procedureId: C.proc, quantity: 1 }, { procedureId: C.proc, quantity: 2 }] } as any);
    await plans.changeStatus(C.id, C.dentist, p.id, { status: 'presented' } as any); await plans.changeStatus(C.id, C.dentist, p.id, { status: 'accepted' } as any);
    const items: string[] = (await rows(`select id::text from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order, id`, p.id)).map((r) => r.id);
    for (const id of items) await plans.completeItem(C.id, C.dentist, p.id, id);
    return { pid, planId: p.id, items };
  };
  const linkedPlan = async (sent = true): Promise<Sc> => {
    const s = await planned(); const r: any = await inv.invoiceItems(C.id, C.dentist, s.planId, { itemIds: s.items, taxPercent: 18 }, `g6-${tag}-${++k}`);
    if (sent) await rows(`update invoices set status='sent' where id=$1::uuid`, r.invoice.id);
    return { ...s, invoiceId: r.invoice.id };
  };
  /** The CONTROL: a manual invoice for the same total (3,000.00 + 18 % = 3,540.00), no plan link. */
  const manual = async (sent = true): Promise<Sc> => {
    const pid = await patient(); const r: any = await billing.create(C.id, { patientId: pid, taxPercent: 18, items: [{ description: 'Manual control', quantity: 1, unitPrice: 3000 }] } as any);
    if (sent) await rows(`update invoices set status='sent' where id=$1::uuid`, r.id);
    return { pid, planId: '', items: [], invoiceId: r.id };
  };
  const money = async (s: { pid: string; invoiceId: string }) => {
    const i = (await rows(`select status::text s, total_amount::text t, paid_amount::text p, balance_amount::text b from invoices where id=$1::uuid`, s.invoiceId))[0];
    const pay = await rows(`select amount::text a, status::text s from payments where invoice_id=$1::uuid order by created_at, id`, s.invoiceId);
    return { status: i.s, total: m2(i.t), paid: m2(i.p), balance: m2(i.b), outstanding: m2((await rows(`select outstanding_balance::text b from patients where id=$1::uuid`, s.pid))[0].b), payments: pay.map((x) => `${m2(x.a)}/${x.s}`) };
  };
  const links = async (planId: string) => Number((await rows(`select count(*)::int n from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, planId))[0].n);
  const ev = async (planId: string) => (await rows(`select meta from audit_logs where entity_type='treatment_plan' and entity_id=$1::uuid and meta->>'event' in ('items_released','items_held') order by id`, planId)).map((r) => r.meta);
  const pay = (s: { invoiceId: string }, amount: number, o: { gateway?: boolean } = {}) => ledger.recordPayment({ clinicId: C.id, invoiceId: s.invoiceId, amount, method: o.gateway ? 'razorpay' : 'cash', source: o.gateway ? 'gateway' : 'manual', ...(o.gateway ? { razorpayPaymentId: `pay_${tag}_${++k}`, razorpayOrderId: `ord_${tag}_${k}` } : {}) } as any);
  const lastPayId = async (invoiceId: string) => (await rows(`select razorpay_payment_id r from payments where invoice_id=$1::uuid and status='success' order by created_at desc limit 1`, invoiceId))[0].r as string;
  const refund = (s: { invoiceId: string }, payId: string, amount: number) => ledger.recordRefund({ clinicId: C.id, razorpayRefundId: `rf_${tag}_${++k}`, razorpayPaymentId: payId, amountRefunded: amount });
  /** Run the same operation on the plan-linked invoice and on the control, return both money tuples. */
  const both = async (op: (s: Sc) => Promise<void>) => { const a = await linkedPlan(); const b = await manual(); await op(a); await op(b); return { a, b, ma: await money(a), mb: await money(b) }; };
  const same = (x: any, y: any) => expect(x).toEqual(y);

  beforeAll(async () => {
    assertTarget(url!); prisma = new PrismaClient({ datasources: { db: { url } } }); await assertServerIdentity(prisma);
    plans = new TreatmentsService(prisma as any); ledger = new BillingLedgerService(prisma as any);
    billing = new BillingService(prisma as any, { get: () => undefined } as any, { emit: () => true } as any, ledger);
    inv = new TreatmentInvoicingService(prisma as any, billing);
    const clinic = await prisma.clinic.create({ data: { name: `G6 ${tag}`, slug: `g6${tag}`, email: `g6${tag}@r01.test` } as any });
    const u = await prisma.user.create({ data: { clinicId: clinic.id, email: `g6d${tag}@r01.test`, passwordHash: 'x', fullName: 'd', role: 'dentist' } as any });
    const proc = (await plans.createProcedure(clinic.id, { code: 'G6', name: 'G6', category: 't', defaultPrice: 1000 } as any) as any).id;
    C = { id: clinic.id, dentist: { id: u.id, clinicId: clinic.id, role: 'dentist', email: u.email }, proc };
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('baseline: the plan invoice is 3,540.00 (3,000.00 + 540.00 GST) and raises the patient balance by exactly that', async () => {
    const s = await linkedPlan(false);
    const m = await money(s); expect(m).toEqual({ status: 'draft', total: '3540.00', paid: '0.00', balance: '3540.00', outstanding: '3540.00', payments: [] });
    expect(await links(s.planId)).toBe(2); log('baseline OK: total 3540.00, outstanding 3540.00, 2 items linked');
  });

  it('row 1: unpaid cancel releases; patient 3540.00 -> 0.00; invoice paid 0.00 balance 3540.00; one items_released row; identical money to the control', async () => {
    const { a, ma, mb } = await both(async (s) => { await billing.cancel(C.id, s.invoiceId, C.dentist.id); });
    expect(ma).toEqual({ status: 'cancelled', total: '3540.00', paid: '0.00', balance: '3540.00', outstanding: '0.00', payments: [] }); same(ma, mb);
    expect(await links(a.planId)).toBe(0); const e = await ev(a.planId); expect(e).toHaveLength(1); expect(e[0].event).toBe('items_released'); log('row 1 OK');
  });

  it('row 2: partially paid (1,000.00) cancel keeps links; patient 2540.00 -> 0.00; paid 1000.00 balance 2540.00; items_held payment_held; identical money to control', async () => {
    const { a, ma, mb } = await both(async (s) => { await pay(s, 1000); await billing.cancel(C.id, s.invoiceId, C.dentist.id); });
    expect(ma).toEqual({ status: 'cancelled', total: '3540.00', paid: '1000.00', balance: '2540.00', outstanding: '0.00', payments: ['1000.00/success'] }); same(ma, mb);
    expect(await links(a.planId)).toBe(2); const e = await ev(a.planId); expect(e.map((x) => x.event)).toEqual(['items_held']); expect(e[0].reason).toBe('payment_held'); log('row 2 OK');
  });

  it('row 2a: a flagged payment with paid = 0 holds the items; flagged money is not applied: patient 3540.00 -> 0.00, invoice paid 0.00, balance 3540.00; items_held unresolved_flagged_payment', async () => {
    const s = await linkedPlan();
    await prisma.payment.create({ data: { clinicId: C.id, invoiceId: s.invoiceId, patientId: s.pid, amount: '50.00', method: 'razorpay', status: 'success', gatewayResponse: { reconciliation: { required: true, reason: 'overpayment' } }, razorpayPaymentId: `fl_${tag}_${++k}` } as any });
    await billing.cancel(C.id, s.invoiceId, C.dentist.id);
    const m = await money(s); expect(m).toMatchObject({ status: 'cancelled', paid: '0.00', balance: '3540.00', outstanding: '0.00' }); expect(m.payments).toEqual(['50.00/success']);
    expect(await links(s.planId)).toBe(2); expect((await ev(s.planId))[0]).toMatchObject({ event: 'items_held', reason: 'unresolved_flagged_payment' }); log('row 2a OK');
  });

  it('row 2b: NOT APPLICABLE (needs the D-14 flagged-payment resolution workflow, which is unimplemented and unapproved)', () => { log('row 2b NOT APPLICABLE (D-14 not implemented)'); });

  it('row 3: a fully paid invoice cannot be cancelled (400); nothing changes: paid 3540.00 balance 0.00 status paid patient 0.00; links stay; no audit row', async () => {
    const s = await linkedPlan();
    await pay(s, 3540); const before = await money(s);
    await expect(billing.cancel(C.id, s.invoiceId, C.dentist.id)).rejects.toThrow('Cannot cancel a paid invoice');
    expect(await money(s)).toEqual(before); expect(before).toEqual({ status: 'paid', total: '3540.00', paid: '3540.00', balance: '0.00', outstanding: '0.00', payments: ['3540.00/success'] });
    expect(await links(s.planId)).toBe(2); expect(await ev(s.planId)).toHaveLength(0); log('row 3 OK');
  });

  it('row 4: partial refund 500.00 of a paid invoice: paid 3040.00, balance 500.00, partially_paid, patient +500.00; links stay; identical money to control', async () => {
    const { a, ma, mb } = await both(async (s) => { await pay(s, 3540, { gateway: true }); await refund(s, await lastPayId(s.invoiceId), 500); });
    expect(ma).toEqual({ status: 'partially_paid', total: '3540.00', paid: '3040.00', balance: '500.00', outstanding: '500.00', payments: ['3540.00/success', '-500.00/refunded'] }); same(ma, mb);
    expect(await links(a.planId)).toBe(2); expect(await ev(a.planId)).toHaveLength(0); log('row 4 OK');
  });

  it('row 5: full refund: paid 0.00, balance 3540.00, status refunded, patient 3540.00; links stay; identical money to control', async () => {
    const { a, ma, mb } = await both(async (s) => { await pay(s, 3540, { gateway: true }); await refund(s, await lastPayId(s.invoiceId), 3540); });
    expect(ma).toEqual({ status: 'refunded', total: '3540.00', paid: '0.00', balance: '3540.00', outstanding: '3540.00', payments: ['3540.00/success', '-3540.00/refunded'] }); same(ma, mb);
    expect(await links(a.planId)).toBe(2); log('row 5 OK');
  });

  it('row 6 (D-29): cancelling the refunded invoice: status cancelled, paid 0.00, balance 3540.00, patient 3540.00 -> 0.00; links STAY; exactly one items_held (refunded_invoice); identical money to control', async () => {
    const { a, ma, mb } = await both(async (s) => { await pay(s, 3540, { gateway: true }); await refund(s, await lastPayId(s.invoiceId), 3540); await billing.cancel(C.id, s.invoiceId, C.dentist.id); });
    expect(ma).toEqual({ status: 'cancelled', total: '3540.00', paid: '0.00', balance: '3540.00', outstanding: '0.00', payments: ['3540.00/success', '-3540.00/refunded'] }); same(ma, mb);
    expect(await links(a.planId)).toBe(2); const e = await ev(a.planId); expect(e.map((x) => x.event)).toEqual(['items_held']); expect(e[0].reason).toBe('refunded_invoice'); log('row 6 OK');
  });

  it('row 6b (D-29, refund ROW detection): a refund row with the invoice status still partially_paid, then cancel: links stay, reason includes refunded_invoice and payment_held', async () => {
    const s = await linkedPlan(); await pay(s, 1000, { gateway: true }); await refund(s, await lastPayId(s.invoiceId), 300);
    expect((await money(s)).status).toBe('partially_paid'); await billing.cancel(C.id, s.invoiceId, C.dentist.id);
    expect(await links(s.planId)).toBe(2); const e = await ev(s.planId); expect(e[0].reasons).toEqual(['refunded_invoice', 'payment_held']); log('row 6b OK');
  });

  it('rows 7 and 8 (existing refund code, D-21): a refund on a CANCELLED invoice leaves the invoice cancelled, balance and patient untouched, and never releases links (paid 1000.00 -> 600.00 and then -> 0.00)', async () => {
    const { a, ma, mb } = await both(async (s) => { await pay(s, 1000, { gateway: true }); await billing.cancel(C.id, s.invoiceId, C.dentist.id); await refund(s, await lastPayId(s.invoiceId), 400); });
    expect(ma).toEqual({ status: 'cancelled', total: '3540.00', paid: '600.00', balance: '2540.00', outstanding: '0.00', payments: ['1000.00/success', '-400.00/refunded'] }); same(ma, mb);
    expect(await links(a.planId)).toBe(2);
    await refund(a, await lastPayId(a.invoiceId), 600);   // row 7: resulting paid amount is zero
    expect(await money(a)).toEqual({ status: 'cancelled', total: '3540.00', paid: '0.00', balance: '2540.00', outstanding: '0.00', payments: ['1000.00/success', '-400.00/refunded', '-600.00/refunded'] });
    expect(await links(a.planId)).toBe(2); expect((await ev(a.planId)).map((x) => x.event)).toEqual(['items_held']); log('rows 7, 8 OK');
  });

  it('row 9: after release, re-invoicing links the same items to a NEW invoice (new number); the cancelled invoice is untouched; patient 0.00 -> 3540.00', async () => {
    const s = await linkedPlan(); const oldNo = (await rows(`select invoice_number n from invoices where id=$1::uuid`, s.invoiceId))[0].n;
    await billing.cancel(C.id, s.invoiceId, C.dentist.id); const oldMoney = await money(s);
    const r: any = await inv.invoiceItems(C.id, C.dentist, s.planId, { itemIds: s.items, taxPercent: 18 }, `g6-${tag}-${++k}`);
    expect(r.invoice.invoiceNumber).not.toBe(oldNo); const { outstanding: _o, ...inv0 } = oldMoney; const { outstanding: _n, ...inv1 } = await money(s); expect(inv1).toEqual(inv0);   // the cancelled invoice itself is unchanged (patient balance legitimately moves)
    expect(await money({ pid: s.pid, invoiceId: r.invoice.id })).toMatchObject({ status: 'draft', total: '3540.00', balance: '3540.00', outstanding: '3540.00' });
    expect(await links(s.planId)).toBe(2); log('row 9 OK');
  });

  it('no unintended monetary writes: a linked cancel writes exactly invoice.update, patient.update, treatmentPlanItem.updateMany and auditLog.create; no payment write; the control writes only the first two', async () => {
    const writes = (calls: string[]) => new Proxy(prisma, { get: (t, prop) => {
      if (prop !== '$transaction') { const v = Reflect.get(t, prop); return typeof v === 'function' ? v.bind(t) : v; }
      return (fn: any, opts: any) => t.$transaction((tx: any) => fn(new Proxy(tx, { get: (x, model) => {
        const v = Reflect.get(x, model); if (typeof model !== 'string' || typeof v !== 'object' || v === null) return typeof v === 'function' ? v.bind(x) : v;
        return new Proxy(v, { get: (m, op) => (typeof op === 'string' && /^(create|update|updateMany|delete|deleteMany|upsert|createMany)$/.test(op) ? (...a: any[]) => { calls.push(`${model}.${op}`); return (m as any)[op](...a); } : (m as any)[op]?.bind?.(m) ?? (m as any)[op]) });
      } })), opts);
    } }) as unknown as PrismaClient;
    const a = await linkedPlan(); const b = await manual(); const ca: string[] = []; const cb: string[] = [];
    await new BillingLedgerService(writes(ca) as any).cancelInvoice(C.id, a.invoiceId, C.dentist.id);
    await new BillingLedgerService(writes(cb) as any).cancelInvoice(C.id, b.invoiceId, C.dentist.id);
    expect([...ca].sort()).toEqual(['auditLog.create', 'invoice.update', 'patient.update', 'treatmentPlanItem.updateMany']);
    expect([...cb].sort()).toEqual(['invoice.update', 'patient.update']);
    log(`writes: linked=${JSON.stringify(ca)} control=${JSON.stringify(cb)}`);
  });
});
