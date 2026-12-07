/**
 * Payment ledger on a REAL PostgreSQL built from the baseline migration (not \`prisma db push\`). Skipped unless TEST_DATABASE_URL is set;
 * refuses anything that is not a local disposable database or that is on port 5432.
 *
 * Two explicit modes, selected with LEDGER_TEST_MODE (the database is verified to match; a mismatch FAILS the run):
 *  - LEDGER_TEST_MODE=baseline: trigger trg_payments_sync_invoice must be PRESENT (baseline before the migration). Only the CHARACTERISATION
 *    block runs; the other block is reported as skipped.
 *  - LEDGER_TEST_MODE=migrated: the trigger must be ABSENT (baseline + migration 20261205000000_drop_sync_invoice_paid_trigger applied to a
 *    disposable copy). Only the LEDGER BEHAVIOUR block runs; every test there executes its assertions (no early returns).
 * Each test creates its own clinic(s) with synthetic data and deletes them afterwards (FK cascade). Triggers are never disabled.
 *
 * Run: LEDGER_TEST_MODE=migrated TEST_DATABASE_URL=postgresql://…:55432/<disposable db> npx jest billing-ledger.int --runInBand
 */
import { PrismaClient } from '@prisma/client';
import { BillingLedgerService } from './billing-ledger.service';
import { BillingService } from './billing.service';
import { RazorpayService } from './razorpay/razorpay.service';
import { RazorpayWebhookService } from './razorpay/razorpay-webhook.service';
import { ReportsService } from './reports.service';
import { RevenueAnalyticsService } from '../analytics/revenue/revenue-analytics.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

jest.setTimeout(60_000);
const url = process.env.TEST_DATABASE_URL;
function guard(u: string) {
  const x = new URL(u);
  if (x.port === '5432' || !['localhost', '127.0.0.1', '[::1]'].includes(x.hostname) || !/test|tmp|disposable|e2e/i.test(x.pathname)) {
    throw new Error('TEST_DATABASE_URL is not a local disposable database; refusing to run');
  }
}
const mode = process.env.LEDGER_TEST_MODE;                       // 'baseline' | 'migrated'
const d = url ? describe : describe.skip;
if (url) assertTarget(url);                 // shared guard (src/test-support): refuses anything that is not a local 55432 disposable database, before any test runs
describeTargetGuard();
const charD = url && mode === 'baseline' ? describe : describe.skip;
const ledgerD = url && mode === 'migrated' ? describe : describe.skip;
const num = (v: unknown) => Number(v);

d('payment ledger (real PostgreSQL)', () => {
  let prisma: PrismaClient; let ledger: BillingLedgerService; let billing: BillingService; let razorpay: RazorpayService; let webhook: RazorpayWebhookService;
  let triggerPresent = true;
  const emitted: any[] = [];
  const clinics: string[] = [];
  let seq = 0;

  beforeAll(async () => {
    guard(url!);
    if (mode !== 'baseline' && mode !== 'migrated') throw new Error('Set LEDGER_TEST_MODE=baseline|migrated');
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    const ident: any[] = await prisma.$queryRawUnsafe('select inet_server_port() as port, current_database() as db');
    if (Number(ident[0].port) === 5432) throw new Error('refusing port 5432');
    const t: any[] = await prisma.$queryRawUnsafe("select count(*)::int as n from pg_trigger where tgname='trg_payments_sync_invoice' and not tgisinternal");
    triggerPresent = t[0].n > 0;
    if (triggerPresent !== (mode === 'baseline')) throw new Error(`LEDGER_TEST_MODE=${mode} but trigger present=${triggerPresent}: wrong database for this mode`);
    const emitter: any = { emit: (...a: any[]) => { emitted.push(a); return true; } };
    const config: any = { get: (k: string) => (k.startsWith('razorpay') ? 'x' : undefined) };
    ledger = new BillingLedgerService(prisma as any);
    billing = new BillingService(prisma as any, config, emitter, ledger);
    razorpay = new RazorpayService(prisma as any, config, emitter, ledger);
    webhook = new RazorpayWebhookService(razorpay, prisma as any);
  });
  afterAll(async () => {
    if (!prisma) return;
    for (const c of clinics) await prisma.clinic.deleteMany({ where: { id: c } });   // cascades patients/invoices/payments
    await prisma.$disconnect();
  });

  async function world() {
    const sfx = `${Date.now()}-${++seq}`;
    const clinic = await prisma.clinic.create({ data: { name: 'pl', slug: `pl-${sfx}`, email: `pl-${sfx}@pl.test` } as any });
    clinics.push(clinic.id);
    const patient = await prisma.patient.create({ data: { clinicId: clinic.id, patientCode: `PL-${sfx}`, fullName: 'Ledger Pt', phone: '+919800000009' } as any });
    let n = 0;
    /** Mirrors BillingService.create: the invoice's balance is reserved on the patient. */
    const invoice = async (status: string, total: number, paid = 0) => {
      const inv = await prisma.invoice.create({ data: {
        clinicId: clinic.id, patientId: patient.id, invoiceNumber: `PL-${sfx}-${++n}`, status: status as any,
        subtotal: total, totalAmount: total, paidAmount: paid, balanceAmount: total - paid,
      } as any });
      await prisma.patient.update({ where: { id: patient.id }, data: { outstandingBalance: { increment: status === 'cancelled' ? 0 : total - paid } } });
      return inv;
    };
    const inv = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id } });
    const pays = (id: string) => prisma.payment.findMany({ where: { invoiceId: id }, orderBy: { createdAt: 'asc' } });
    const outstanding = async () => num((await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } })).outstandingBalance);
    /** Invariant: patient outstanding == sum(balance) of that patient's non-cancelled invoices. */
    const expectConsistent = async () => {
      const rows = await prisma.invoice.findMany({ where: { patientId: patient.id, status: { not: 'cancelled' } } });
      expect(await outstanding()).toBeCloseTo(rows.reduce((s, r) => s + num(r.balanceAmount), 0), 2);
    };
    return { clinic, patient, invoice, inv, pays, outstanding, expectConsistent };
  }
  const gw = (clinicId: string, invoiceId: string, amount: number, id: string) => ({
    clinicId, invoiceId, source: 'gateway' as const, amount, method: 'razorpay', razorpayOrderId: 'order_x', razorpayPaymentId: id,
  });

  // ── Before the migration: the trigger is attached ────────────────────────────────────────────────────────────────────────────
  charD('CHARACTERISATION (trigger present)', () => {
    it('trigger is present in this database (mode check)', () => { expect(triggerPresent).toBe(true); });

    it('every ledger payment fails with 42804 and the whole transaction rolls back (no payment row, invoice and patient unchanged)', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      await expect(ledger.recordPayment({ clinicId: w.clinic.id, invoiceId: i.id, source: 'manual', amount: 100, method: 'cash' }))
        .rejects.toThrow(/42804|invoice_status|type text/i);
      expect(await w.pays(i.id)).toHaveLength(0);
      const after = await w.inv(i.id);
      expect([num(after.paidAmount), num(after.balanceAmount), after.status]).toEqual([0, 1000, 'sent']);
      expect(await w.outstanding()).toBe(1000);
    });
    it('guards that run before any insert still hold (draft / cancelled / refunded / overpayment rejected)', async () => {
      const w = await world();
      for (const s of ['draft', 'cancelled', 'refunded']) {
        const i = await w.invoice(s, 500);
        await expect(ledger.recordPayment({ clinicId: w.clinic.id, invoiceId: i.id, source: 'manual', amount: 100, method: 'cash' })).rejects.toThrow(/Cannot record a payment/);
      }
      const o = await w.invoice('sent', 500);
      await expect(ledger.recordPayment({ clinicId: w.clinic.id, invoiceId: o.id, source: 'manual', amount: 600, method: 'cash' })).rejects.toThrow(/exceeds balance/);
    });
  });

  // ── After the approved migration: trigger removed ────────────────────────────────────────────────────────────────────────────
  ledgerD('LEDGER BEHAVIOUR (trigger absent)', () => {

    it('manual payment: partial then full, paid_at set, patient balance follows', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      expect(await billing.recordManualPayment(w.clinic.id, i.id, { amount: 400, method: 'cash' } as any, undefined)).toMatchObject({ newBalance: 600, status: 'partially_paid' });
      expect(await billing.recordManualPayment(w.clinic.id, i.id, { amount: 600, method: 'upi' } as any, undefined)).toMatchObject({ newBalance: 0, status: 'paid' });
      const a = await w.inv(i.id);
      expect([num(a.paidAmount), num(a.balanceAmount), a.status]).toEqual([1000, 0, 'paid']); expect(a.paidAt).not.toBeNull();
      expect(await w.pays(i.id)).toHaveLength(2); await w.expectConsistent();
    });

    it('manual payment rejects draft, cancelled, refunded, paid and overpayment; overdue is accepted; nothing is written on rejection', async () => {
      const w = await world();
      for (const s of ['draft', 'cancelled', 'refunded', 'paid']) {
        const i = await w.invoice(s, 500, s === 'paid' ? 500 : 0);
        await expect(billing.recordManualPayment(w.clinic.id, i.id, { amount: 100, method: 'cash' } as any)).rejects.toThrow();
        expect(await w.pays(i.id)).toHaveLength(0);
      }
      const o = await w.invoice('sent', 500);
      await expect(billing.recordManualPayment(w.clinic.id, o.id, { amount: 500.01, method: 'cash' } as any)).rejects.toThrow(/exceeds balance/);
      const od = await w.invoice('overdue', 300);
      await expect(billing.recordManualPayment(w.clinic.id, od.id, { amount: 300, method: 'cash' } as any)).resolves.toMatchObject({ status: 'paid' });
      await w.expectConsistent();
    });

    it('Razorpay success applies once; replay (sequential and 6x concurrent) is idempotent', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      const p = { clinicId: w.clinic.id, invoiceId: i.id, patientId: w.patient.id, amountPaid: 300, razorpayOrderId: 'o', razorpayPaymentId: 'pay_dupA', method: 'upi' };
      await razorpay.recordSuccessfulPayment(p);
      await razorpay.recordSuccessfulPayment(p);
      await Promise.all(Array.from({ length: 6 }, () => razorpay.recordSuccessfulPayment(p)));
      expect(await w.pays(i.id)).toHaveLength(1);
      const a = await w.inv(i.id); expect([num(a.paidAmount), num(a.balanceAmount), a.status]).toEqual([300, 700, 'partially_paid']);
      await w.expectConsistent();
    });

    it('failed webhook never changes invoice state (cancelled / refunded / overdue / paid stay as they are)', async () => {
      const w = await world();
      for (const s of ['cancelled', 'refunded', 'overdue', 'paid', 'draft']) {
        const i = await w.invoice(s, 400, s === 'paid' ? 400 : 0);
        await (webhook as any).onPaymentFailed({ payload: { payment: { entity: { notes: { invoiceId: i.id, clinicId: w.clinic.id }, error_description: 'x' } } } });
        expect((await w.inv(i.id)).status).toBe(s);
      }
    });

    it('late captured payment on a CANCELLED invoice is recorded, flagged, and does not reactivate or change balances', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000); await billing.cancel(w.clinic.id, i.id);
      const before = await w.outstanding();
      const r = await ledger.recordPayment(gw(w.clinic.id, i.id, 1000, 'pay_late1'));
      expect(r.outcome).toBe('reconciliation');
      const a = await w.inv(i.id); expect([a.status, num(a.paidAmount)]).toEqual(['cancelled', 0]);
      const [row] = await w.pays(i.id);
      expect((row.gatewayResponse as any).reconciliation).toMatchObject({ required: true, reason: 'invoice_cancelled' }); expect(row.notes).toMatch(/RECONCILIATION REQUIRED/);
      expect(await w.outstanding()).toBe(before); await w.expectConsistent();
      expect((await ledger.recordPayment(gw(w.clinic.id, i.id, 1000, 'pay_late1'))).outcome).toBe('duplicate');
    });

    it('captured overpayment / payment on a paid invoice enters reconciliation; ordinary settlement is untouched', async () => {
      const w = await world(); const i = await w.invoice('sent', 500);
      expect((await ledger.recordPayment(gw(w.clinic.id, i.id, 800, 'pay_over1'))).outcome).toBe('reconciliation');
      let a = await w.inv(i.id); expect([a.status, num(a.paidAmount), num(a.balanceAmount)]).toEqual(['sent', 0, 500]);
      await ledger.recordPayment(gw(w.clinic.id, i.id, 500, 'pay_ok1'));
      expect((await ledger.recordPayment(gw(w.clinic.id, i.id, 100, 'pay_dup_paid'))).outcome).toBe('reconciliation');
      a = await w.inv(i.id); expect([a.status, num(a.paidAmount)]).toEqual(['paid', 500]); await w.expectConsistent();
    });

    it('partial then full refund reconcile invoice and patient; over-refund, cumulative over-refund and replay are handled', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      await razorpay.recordSuccessfulPayment({ clinicId: w.clinic.id, invoiceId: i.id, patientId: w.patient.id, amountPaid: 1000, razorpayOrderId: 'o', razorpayPaymentId: 'pay_ref1', method: 'card' });
      const refund = (id: string, amt: number) => razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: id, razorpayPaymentId: 'pay_ref1', amountRefunded: amt, speed: 'normal' });
      await refund('rfnd_1', 400);
      let a = await w.inv(i.id); expect([a.status, num(a.paidAmount), num(a.balanceAmount)]).toEqual(['partially_paid', 600, 400]);
      await refund('rfnd_1', 400);                                  // replay
      await refund('rfnd_big', 700);                                // 400 + 700 > 1000
      expect((await w.pays(i.id)).filter((p) => p.status === 'refunded')).toHaveLength(1);
      await refund('rfnd_2', 600);
      a = await w.inv(i.id); expect([a.status, num(a.paidAmount), num(a.balanceAmount)]).toEqual(['refunded', 0, 1000]);
      expect(await w.outstanding()).toBe(1000); await w.expectConsistent();
    });

    it('concurrent payments never overpay: 10 x 150 against 1000 → exactly 6 succeed', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      const rs = await Promise.allSettled(Array.from({ length: 10 }, () => billing.recordManualPayment(w.clinic.id, i.id, { amount: 150, method: 'cash' } as any)));
      expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(6);
      const a = await w.inv(i.id); expect([num(a.paidAmount), num(a.balanceAmount), a.status]).toEqual([900, 100, 'partially_paid']);
      expect((await w.pays(i.id))).toHaveLength(6); await w.expectConsistent();
    });

    it('concurrent payment + refund + cancel on one invoice serialise to a consistent final state', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      await razorpay.recordSuccessfulPayment({ clinicId: w.clinic.id, invoiceId: i.id, patientId: w.patient.id, amountPaid: 500, razorpayOrderId: 'o', razorpayPaymentId: 'pay_mix1', method: 'upi' });
      await Promise.allSettled([
        billing.recordManualPayment(w.clinic.id, i.id, { amount: 200, method: 'cash' } as any),
        razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: 'rfnd_mix', razorpayPaymentId: 'pay_mix1', amountRefunded: 100, speed: 'normal' }),
        billing.cancel(w.clinic.id, i.id),
      ]);
      const a = await w.inv(i.id); const rows = await w.pays(i.id);
      const net = rows.filter((p) => !(p.gatewayResponse as any)?.reconciliation).reduce((s, p) => s + num(p.amount), 0);
      expect(num(a.paidAmount)).toBeCloseTo(net, 2);              // ledger rows == invoice paid_amount, whatever the order
      expect(num(a.paidAmount)).toBeLessThanOrEqual(num(a.totalAmount));
      await w.expectConsistent();
    });

    it('transaction rollback: a failure after the payment insert leaves no row and no invoice/patient change', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      const failing: any = { ...prisma, $transaction: (fn: any) => (prisma as any).$transaction((tx: any) => fn({
        $queryRaw: tx.$queryRaw.bind(tx), payment: tx.payment, invoice: tx.invoice,
        patient: { update: () => { throw new Error('forced failure'); } },
      })) };
      const broken = new BillingLedgerService(failing);
      await expect(broken.recordPayment({ clinicId: w.clinic.id, invoiceId: i.id, source: 'manual', amount: 100, method: 'cash' })).rejects.toThrow('forced failure');
      expect(await w.pays(i.id)).toHaveLength(0);
      const a = await w.inv(i.id); expect([num(a.paidAmount), num(a.balanceAmount), a.status]).toEqual([0, 1000, 'sent']);
      await w.expectConsistent();
    });

    it('tenant isolation: another clinic cannot pay, refund or cancel this invoice', async () => {
      const a = await world(); const b = await world(); const i = await a.invoice('sent', 1000);
      await expect(billing.recordManualPayment(b.clinic.id, i.id, { amount: 100, method: 'cash' } as any)).rejects.toThrow(/not found/i);
      expect((await ledger.recordPayment(gw(b.clinic.id, i.id, 100, 'pay_x_tenant'))).outcome).toBe('ignored');
      await expect(billing.cancel(b.clinic.id, i.id)).rejects.toThrow(/not found/i);
      await ledger.recordPayment(gw(a.clinic.id, i.id, 100, 'pay_t1'));
      expect((await ledger.recordRefund({ clinicId: b.clinic.id, razorpayRefundId: 'rf_t', razorpayPaymentId: 'pay_t1', amountRefunded: 50 })).outcome).toBe('rejected');
      const x = await a.inv(i.id); expect([num(x.paidAmount), x.status]).toEqual([100, 'partially_paid']);
      expect(await b.pays(i.id)).toHaveLength(1);                   // only A's own payment row exists on the invoice
    });

    it('repeated cancel releases the patient balance once', async () => {
      const w = await world(); const i = await w.invoice('sent', 700);
      await billing.cancel(w.clinic.id, i.id);
      await expect(billing.cancel(w.clinic.id, i.id)).rejects.toThrow(/already cancelled/);
      expect(await w.outstanding()).toBe(0);
    });

    it('concurrent refunds: 5 x 300 against a 1000 payment → exactly 3 succeed, no over-refund, patient balance consistent', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      await razorpay.recordSuccessfulPayment({ clinicId: w.clinic.id, invoiceId: i.id, patientId: w.patient.id, amountPaid: 1000, razorpayOrderId: 'o', razorpayPaymentId: 'pay_cr1', method: 'card' });
      await Promise.all(Array.from({ length: 5 }, (_, k) => razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: `rf_cr_${k}`, razorpayPaymentId: 'pay_cr1', amountRefunded: 300, speed: 'normal' })));
      const refunds = (await w.pays(i.id)).filter((p) => p.status === 'refunded');
      expect(refunds).toHaveLength(3);
      const a = await w.inv(i.id); expect([num(a.paidAmount), num(a.balanceAmount), a.status]).toEqual([100, 900, 'partially_paid']);
      await w.expectConsistent();
    });

    it('legacy refund rows without an original-payment link: invoice-level cap still applies and new refunds reconcile', async () => {
      const w = await world(); const i = await w.invoice('sent', 1000);
      await razorpay.recordSuccessfulPayment({ clinicId: w.clinic.id, invoiceId: i.id, patientId: w.patient.id, amountPaid: 1000, razorpayOrderId: 'o', razorpayPaymentId: 'pay_leg1', method: 'card' });
      // a pre-ledger refund row: negative, status refunded, NO transaction_ref link; invoice already reduced as the old code did
      await prisma.payment.create({ data: { clinicId: w.clinic.id, invoiceId: i.id, patientId: w.patient.id, amount: -300, method: 'razorpay' as any, status: 'refunded' as any, razorpayPaymentId: 'rf_legacy', paidAt: new Date() } as any });
      await prisma.invoice.update({ where: { id: i.id }, data: { paidAmount: 700, balanceAmount: 300, status: 'partially_paid' as any } });
      await prisma.patient.update({ where: { id: w.patient.id }, data: { outstandingBalance: { increment: 300 } } });
      await razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: 'rf_new', razorpayPaymentId: 'pay_leg1', amountRefunded: 500, speed: 'normal' });   // linked 500 <= 1000, invoice paid 700 >= 500
      let a = await w.inv(i.id); expect([num(a.paidAmount), a.status]).toEqual([200, 'partially_paid']);
      await razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: 'rf_new2', razorpayPaymentId: 'pay_leg1', amountRefunded: 300, speed: 'normal' });  // linked 500+300 <= 1000 but invoice paid is only 200
      a = await w.inv(i.id); expect([num(a.paidAmount), a.status]).toEqual([200, 'partially_paid']);   // rejected by the invoice-level cap
      expect((await w.pays(i.id)).filter((p) => p.status === 'refunded')).toHaveLength(2);              // legacy + rf_new only
      await w.expectConsistent();
    });

    it('refund of a flagged (unapplied) capture is recorded and flagged; invoice and patient balance untouched', async () => {
      const w = await world(); const i = await w.invoice('sent', 500); await billing.cancel(w.clinic.id, i.id);
      await ledger.recordPayment(gw(w.clinic.id, i.id, 500, 'pay_flg_ref'));
      const before = await w.outstanding();
      await razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: 'rf_flg', razorpayPaymentId: 'pay_flg_ref', amountRefunded: 500, speed: 'normal' });
      const rows = await w.pays(i.id);
      expect(rows).toHaveLength(2); expect(rows.every((r) => (r.gatewayResponse as any)?.reconciliation?.required === true)).toBe(true);
      const a = await w.inv(i.id); expect([a.status, num(a.paidAmount)]).toEqual(['cancelled', 0]);
      expect(await w.outstanding()).toBe(before); await w.expectConsistent();
    });

    it('independent monetary check: SQL sums of success and refund rows equal invoice paid_amount for every applied invoice', async () => {
      const w = await world(); const i = await w.invoice('sent', 1234.56);
      await billing.recordManualPayment(w.clinic.id, i.id, { amount: 200.10, method: 'cash' } as any);
      await billing.recordManualPayment(w.clinic.id, i.id, { amount: 300.20, method: 'cash' } as any);
      await razorpay.recordSuccessfulPayment({ clinicId: w.clinic.id, invoiceId: i.id, patientId: w.patient.id, amountPaid: 400.33, razorpayOrderId: 'o', razorpayPaymentId: 'pay_arith', method: 'upi' });
      await razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: 'rf_arith', razorpayPaymentId: 'pay_arith', amountRefunded: 100.03, speed: 'normal' });
      const r: any[] = await prisma.$queryRawUnsafe(`select i.paid_amount::text pa, i.balance_amount::text ba, i.total_amount::text ta,
        (select coalesce(sum(amount),0)::text from payments p where p.invoice_id=i.id and p.status in ('success','refunded') and coalesce(p.gateway_response #>> '{reconciliation,required}','')<>'true') net
        from invoices i where i.id='${i.id}'::uuid`);
      expect(r[0].net).toBe('800.60'); expect(r[0].pa).toBe('800.60'); expect(r[0].ba).toBe('433.96'); expect(r[0].ta).toBe('1234.56');
      await w.expectConsistent();
    });

    // ── reporting: flagged captures are excluded from revenue/GST, still listed, never lost ────────────────────────────────────
    it('reports: flagged captures/refunds are excluded from revenue, stats and trend, visible in the reconciliation listing; normal rows (NULL gateway_response) still count', async () => {
      const w = await world(); const reports = new ReportsService(prisma as any);
      const ok = await w.invoice('sent', 1000);
      await billing.recordManualPayment(w.clinic.id, ok.id, { amount: 400, method: 'cash' } as any);         // gateway_response NULL
      await razorpay.recordSuccessfulPayment({ clinicId: w.clinic.id, invoiceId: ok.id, patientId: w.patient.id, amountPaid: 100, razorpayOrderId: 'o', razorpayPaymentId: 'pay_rep_ok', method: 'upi' });
      const cx = await w.invoice('sent', 900); await billing.cancel(w.clinic.id, cx.id);
      await ledger.recordPayment(gw(w.clinic.id, cx.id, 900, 'pay_rep_late'));                              // flagged capture
      await razorpay.recordRefund({ clinicId: w.clinic.id, razorpayRefundId: 'rf_rep_late', razorpayPaymentId: 'pay_rep_late', amountRefunded: 200, speed: 'normal' }); // flagged refund
      const day = new Date().toISOString().slice(0, 10);
      const daily: any = await reports.getDailyRevenue(w.clinic.id, day, day);
      expect(daily.total).toBe(500);                                                                        // 400 + 100, not 1400
      expect(num((await billing.stats(w.clinic.id)).thisMonth)).toBe(500);
      const trend = await new RevenueAnalyticsService(prisma as any).getTrend(w.clinic.id, 2);
      expect([trend.totals.collected, trend.totals.refunded]).toEqual([500, 0]);                            // flagged capture AND flagged refund excluded
      const gst: any = await reports.getGstReport(w.clinic.id, day, day);
      expect(gst.summary.totalRevenue).toBe(1000);                                                        // GST is invoice-based: only the applied invoice (partially_paid, total 1000); the cancelled invoice with the flagged 900 capture is not counted
      const rec: any = await reports.getReconciliation(w.clinic.id);
      expect(rec.rows.map((r: any) => [r.kind, r.amount, r.reason]).sort()).toEqual([['capture', 900, 'invoice_cancelled'], ['refund', -200, 'refund_of_flagged_payment']]);
      const csv: any = await reports.getReconciliation(w.clinic.id, 'csv' as any); expect(String(csv).split('\n')).toHaveLength(3);
      expect(await prisma.payment.count({ where: { invoiceId: cx.id } })).toBe(2);                           // nothing deleted
      const other = await world(); expect((await reports.getReconciliation(other.clinic.id) as any).rows).toHaveLength(0);   // tenant scoped
    });
  });
});
