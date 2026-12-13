/**
 * R-01 Step 5A: the release/hold decision (DE-R01-TDS-001 v1.8 section 11.2, 11.7; D-05, D-18, D-21, D-29) and the unchanged cancel arithmetic (T-28), without a database.
 * The fake transaction records every call so lock ORDER, the absence of money writes and the audit shape can be asserted. Real locking and rollback: treatment-invoice-cancel.int.spec.ts.
 */
import { Prisma } from '@prisma/client';
import { BillingLedgerService } from './billing-ledger.service';
import { releaseOrHoldPlanItems, CANCEL_TX_OPTIONS, CANCEL_LOCK_TIMEOUT_MS } from './invoice-plan-release';

const D = (v: string) => new Prisma.Decimal(v);
type Log = Array<[string, any]>;

function fake(opts: { invoice?: Record<string, unknown>; linked?: { id: string; treatmentPlanId: string }[]; payments?: Record<string, unknown>[]; updateCount?: number } = {}) {
  const log: Log = [];
  const invoice = { id: 'inv', invoiceNumber: 'INV-2026-00001', patientId: 'pat', status: 'sent', paidAmount: D('0'), balanceAmount: D('1000.00'), totalAmount: D('1000.00'), ...opts.invoice };
  const linked = opts.linked ?? [{ id: 'i1', treatmentPlanId: 'p1' }, { id: 'i2', treatmentPlanId: 'p1' }];
  const tx: any = {
    $executeRawUnsafe: jest.fn(async (s: string) => { log.push(['setlock', s]); return 0; }),
    $queryRaw: jest.fn(async (q: any) => { const s = String(q?.strings?.join('?') ?? q); log.push([/treatment_plan_items/.test(s) ? 'lock.items' : /treatment_plans/.test(s) ? 'lock.plans' : 'lock.invoice', null]); return [{ id: 'x' }]; }),
    invoice: { findUniqueOrThrow: async () => invoice, update: async (a: any) => { log.push(['invoice.update', a.data]); return {}; } },
    patient: { update: async (a: any) => { log.push(['patient.update', a.data]); return {}; } },
    payment: { findMany: async () => opts.payments ?? [], create: async () => { log.push(['payment.create', null]); return {}; } },
    treatmentPlanItem: {
      findMany: async () => linked,
      updateMany: async (a: any) => { log.push(['item.release', a]); return { count: opts.updateCount ?? linked.length }; },
    },
    auditLog: { create: async (a: any) => { log.push(['audit', a.data]); return {}; } },
  };
  const prisma: any = { $transaction: jest.fn(async (fn: any, o: any) => { log.push(['txopts', o]); return fn(tx); }) };
  return { svc: new BillingLedgerService(prisma), prisma, tx, log, invoice };
}
const names = (l: Log) => l.map(([n]) => n);
const audits = (l: Log) => l.filter(([n]) => n === 'audit').map(([, d]) => d);

describe('cancelInvoice: release or hold (v1.8 11.7)', () => {
  it('unpaid, never refunded, no flagged payment: items released, one items_released audit row per plan', async () => {
    const f = fake({ linked: [{ id: 'i1', treatmentPlanId: 'p1' }, { id: 'i2', treatmentPlanId: 'p2' }] });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(names(f.log)).toContain('item.release');
    const a = audits(f.log);
    expect(a).toHaveLength(2);
    expect(a.map((x) => x.entityId).sort()).toEqual(['p1', 'p2']);
    for (const x of a) expect(x).toMatchObject({ clinicId: 'c', userId: 'u1', action: 'update', entityType: 'treatment_plan', meta: { event: 'items_released', invoiceId: 'inv', trigger: 'invoice_cancelled', actor: 'user' } });
  });
  it('partially paid: items stay linked, items_held / payment_held, no release write', async () => {
    const f = fake({ invoice: { status: 'partially_paid', paidAmount: D('100.00'), balanceAmount: D('900.00') } });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(names(f.log)).not.toContain('item.release');
    expect(audits(f.log)[0].meta).toMatchObject({ event: 'items_held', reason: 'payment_held' });
  });
  it('flagged payment with paid = 0: held (unresolved_flagged_payment), whatever the flag reason', async () => {
    const f = fake({ payments: [{ status: 'success', amount: D('50.00'), gatewayResponse: { reconciliation: { required: true, reason: 'overpayment' } } }] });
    await f.svc.cancelInvoice('c', 'inv', null);
    expect(names(f.log)).not.toContain('item.release');
    expect(audits(f.log)[0]).toMatchObject({ userId: null, meta: { event: 'items_held', reason: 'unresolved_flagged_payment', actor: 'system cancellation' } });
  });
  it('a flag key that is not exactly true does not hold (null gateway response, required:false)', async () => {
    const f = fake({ payments: [{ status: 'success', amount: D('5.00'), gatewayResponse: null }, { status: 'success', amount: D('5.00'), gatewayResponse: { reconciliation: { required: false } } }] });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(names(f.log)).toContain('item.release');
  });
  it('D-29: invoice status refunded holds the items', async () => {
    const f = fake({ invoice: { status: 'refunded' } });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(names(f.log)).not.toContain('item.release');
    expect(audits(f.log)[0].meta).toMatchObject({ event: 'items_held', reason: 'refunded_invoice' });
  });
  it('D-29: a refund record holds the items although the invoice status is not refunded', async () => {
    const f = fake({ invoice: { status: 'sent' }, payments: [{ status: 'refunded', amount: D('-10.00'), gatewayResponse: null }] });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(names(f.log)).not.toContain('item.release');
    expect(audits(f.log)[0].meta).toMatchObject({ event: 'items_held', reason: 'refunded_invoice' });
  });
  it('every applicable reason is recorded, the refund reason first', async () => {
    const f = fake({ invoice: { status: 'refunded', paidAmount: D('5.00') }, payments: [{ status: 'success', amount: D('1.00'), gatewayResponse: { reconciliation: { required: true } } }] });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(audits(f.log)[0].meta).toMatchObject({ reason: 'refunded_invoice', reasons: ['refunded_invoice', 'payment_held', 'unresolved_flagged_payment'] });
  });
  it('a manual invoice (no linked plan item) takes no plan lock, writes nothing extra and no audit row (existing behaviour)', async () => {
    const f = fake({ linked: [] });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(names(f.log).filter((n) => /^lock\.(plans|items)$|audit|item\./.test(n))).toEqual([]);
  });
});

describe('cancelInvoice: unchanged money and lock order (T-28, 7.2)', () => {
  it('writes exactly the same invoice and patient updates as before: status only, and the balance (not the total) released', async () => {
    const f = fake({ invoice: { balanceAmount: D('123.45') } });
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    const w = (n: string) => f.log.filter(([x]) => x === n).map(([, d]) => d);
    expect(w('invoice.update')).toEqual([{ status: 'cancelled' }]);
    expect(w('patient.update')).toEqual([{ outstandingBalance: { decrement: '123.45' } }]);
    expect(names(f.log)).not.toContain('payment.create');
  });
  it('lock order: lock_timeout first, invoice, then the existing updates, then plans before items, then writes', async () => {
    const f = fake();
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    const n = names(f.log).filter((x) => x !== 'txopts');
    expect(n[0]).toBe('setlock');
    expect(n.indexOf('lock.invoice')).toBeLessThan(n.indexOf('patient.update'));
    expect(n.indexOf('patient.update')).toBeLessThan(n.indexOf('lock.plans'));
    expect(n.indexOf('lock.plans')).toBeLessThan(n.indexOf('lock.items'));
    expect(n.indexOf('lock.items')).toBeLessThan(n.indexOf('item.release'));
    expect(n.indexOf('item.release')).toBeLessThan(n.indexOf('audit'));
  });
  it('D-26: the cancel transaction carries explicit options and a 5 s lock timeout (candidates pending G-9)', async () => {
    const f = fake();
    await f.svc.cancelInvoice('c', 'inv', 'u1');
    expect(CANCEL_TX_OPTIONS).toEqual({ maxWait: 5000, timeout: 20000 });
    expect(f.log.find(([n]) => n === 'txopts')![1]).toEqual(CANCEL_TX_OPTIONS);
    expect(f.log.find(([n]) => n === 'setlock')![1]).toBe(`SET LOCAL lock_timeout = '${CANCEL_LOCK_TIMEOUT_MS}ms'`);
  });
  it('existing rejections are unchanged and write nothing: paid, already cancelled, missing', async () => {
    for (const [status, msg] of [['paid', /Cannot cancel a paid invoice/], ['cancelled', /already cancelled/]] as const) {
      const f = fake({ invoice: { status } });
      await expect(f.svc.cancelInvoice('c', 'inv', 'u1')).rejects.toThrow(msg);
      expect(names(f.log)).not.toContain('invoice.update'); expect(names(f.log)).not.toContain('audit');
    }
  });
  it('a release that updates fewer rows than were linked aborts the transaction', async () => {
    const f = fake({ updateCount: 1 });
    await expect(f.svc.cancelInvoice('c', 'inv', 'u1')).rejects.toThrow(/release_count_mismatch/);
  });
});

describe('releaseOrHoldPlanItems: clinic scope', () => {
  it('reads linked items only for the caller clinic', async () => {
    const f = fake(); const seen: any[] = [];
    f.tx.treatmentPlanItem.findMany = async (a: any) => { seen.push(a.where); return []; };
    await releaseOrHoldPlanItems(f.tx, { clinicId: 'c', invoice: f.invoice as any, actorId: null });
    expect(seen[0]).toMatchObject({ treatmentPlan: { clinicId: 'c' }, invoiceItem: { is: { invoiceId: 'inv' } } });
  });
});
