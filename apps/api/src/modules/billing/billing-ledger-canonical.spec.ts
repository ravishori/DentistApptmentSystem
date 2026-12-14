/**
 * WP-BILL-1A (C3): the ledger converts a payment/refund amount to integer paise exactly once and derives EVERY write from it: the payment row,
 * the invoice paid/balance, and the patient balance. A recording fake transaction stands in for PostgreSQL (no database): the row lock, the
 * transaction wrapper and the order of writes are the real service code. DB-backed behaviour stays covered by billing-ledger.int.spec.ts.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MAX_AMOUNT_PAISE, paiseToDecimal, toPaise } from '../../common/money';
import { BillingLedgerService } from './billing-ledger.service';

const D = (v: string) => new Prisma.Decimal(v);
type Log = Array<[string, any]>;

function fake(invoice: Record<string, unknown>, original?: Record<string, unknown>) {
  const log: Log = [];
  const tx: any = {
    $queryRaw: jest.fn(async () => { log.push(['lock', null]); return [{ id: 'inv' }]; }),
    $executeRawUnsafe: jest.fn(async () => 0),                       // R-01: SET LOCAL lock_timeout on the cancel transaction
    treatmentPlanItem: { findMany: async () => [] },                  // R-01: a manual invoice has no linked plan item, so the release step is a no-op
    invoice: { findUniqueOrThrow: async () => invoice, update: async (a: any) => { log.push(['invoice.update', a.data]); return {}; } },
    payment: {
      findFirst: async () => null, findMany: async () => [],
      create: async (a: any) => { log.push(['payment.create', a.data]); return { id: 'pay', ...a.data }; },
    },
    patient: { update: async (a: any) => { log.push(['patient.update', a.data]); return {}; } },
  };
  const prisma: any = { $transaction: jest.fn(async (fn: any) => fn(tx)), payment: { findFirst: async () => original ?? null } };
  return { svc: new BillingLedgerService(prisma), prisma, log };
}
const writes = (log: Log, name: string) => log.filter(([n]) => n === name).map(([, d]) => d);
const openInvoice = (over: Record<string, unknown> = {}) => ({
  id: 'inv', patientId: 'pat', status: 'sent', totalAmount: D('100000.00'), paidAmount: D('0.00'), balanceAmount: D('100000.00'), ...over,
});
const pay = (svc: BillingLedgerService, amount: unknown, source: 'manual' | 'gateway' = 'manual') =>
  svc.recordPayment({ clinicId: 'c', invoiceId: 'inv', amount: amount as number, method: 'cash', source });

describe('payment: one canonical amount for payment row, invoice and patient balance', () => {
  it.each([10, 10.0, 10.01, 0.01, 0.1, 0.29, 99.99, 150, 1234.56, 1e1, 25e-1, 50000.99, '10.01'])('amount %p', async (amount) => {
    const { svc, log } = fake(openInvoice());
    const r: any = await pay(svc, amount);
    const expectedP = toPaise(amount);
    const dec = paiseToDecimal(expectedP);
    expect(r.outcome).toBe('applied');
    const [pay1] = writes(log, 'payment.create');
    const [inv] = writes(log, 'invoice.update');
    const [pat] = writes(log, 'patient.update');
    // all three writes carry the same normalised amount, as the same exact decimal text
    expect(pay1.amount).toBe(dec);
    expect(pat.outstandingBalance).toEqual({ decrement: dec });
    expect(inv.paidAmount).toBe(dec);
    expect(inv.balanceAmount).toBe(paiseToDecimal(10_000_000 - expectedP));
    expect(toPaise(pay1.amount)).toBe(expectedP);
    expect(toPaise(pat.outstandingBalance.decrement)).toBe(expectedP);
    expect(toPaise(inv.paidAmount)).toBe(expectedP);
  });

  it('holds for 3,000 pseudo-random two-decimal amounts, including ones that are awkward as binary floats', async () => {
    let seed = 2024; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let k = 0; k < 3000; k++) {
      const paiseAmt = 1 + rnd(5_000_000);
      const amount = Number(paiseToDecimal(paiseAmt));          // e.g. 0.29, 1.15, 4.35: not exact in binary
      const { svc, log } = fake(openInvoice());
      await pay(svc, amount);
      expect([writes(log, 'payment.create')[0].amount, writes(log, 'patient.update')[0].outstandingBalance.decrement, writes(log, 'invoice.update')[0].paidAmount])
        .toEqual([paiseToDecimal(paiseAmt), paiseToDecimal(paiseAmt), paiseToDecimal(paiseAmt)]);
    }
  });

  it('a second payment adds to the previous paid amount from integer paise', async () => {
    const { svc, log } = fake(openInvoice({ paidAmount: D('0.30'), balanceAmount: D('99999.70') }));
    await pay(svc, 0.1);
    expect(writes(log, 'invoice.update')[0]).toMatchObject({ paidAmount: '0.40', balanceAmount: '99999.60', status: 'partially_paid' });
  });

  it('the final payment settles the invoice exactly (no float residue)', async () => {
    const { svc, log } = fake(openInvoice({ totalAmount: D('0.30'), paidAmount: D('0.20'), balanceAmount: D('0.10') }));
    const r: any = await pay(svc, 0.1);
    expect(r.status).toBe('paid');
    expect(writes(log, 'invoice.update')[0]).toMatchObject({ paidAmount: '0.30', balanceAmount: '0.00', status: 'paid' });
    expect(writes(log, 'patient.update')[0].outstandingBalance).toEqual({ decrement: '0.10' });
  });

  it('a gateway payment that cannot be applied is recorded with the same canonical amount and touches neither invoice nor patient', async () => {
    const { svc, log } = fake(openInvoice({ status: 'cancelled' }));
    const r: any = await pay(svc, 12.34, 'gateway');
    expect(r.outcome).toBe('reconciliation');
    expect(writes(log, 'payment.create')[0].amount).toBe('12.34');
    expect(writes(log, 'invoice.update')).toHaveLength(0);
    expect(writes(log, 'patient.update')).toHaveLength(0);
  });

  it('the overpayment message uses the same canonical amounts', async () => {
    const { svc } = fake(openInvoice({ totalAmount: D('50.00'), balanceAmount: D('50.00') }));
    await expect(pay(svc, 50.01)).rejects.toThrow('Amount 50.01 exceeds balance 50.00');
  });
});

describe('payment: invalid amounts are rejected before anything is written (400)', () => {
  it.each([10.005, 0.001, 1e-7, 5e-324, 9999999999.999, 0, -1, -0.01, NaN, Infinity, '10.005', '1e1', 'abc', '', [10], {}, true, null, undefined, 20_000_000_000])('amount %p', async (amount) => {
    const { svc, prisma, log } = fake(openInvoice());
    await expect(pay(svc, amount)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(log).toHaveLength(0);
  });
  it('keeps the existing wording for a non-positive amount', async () => {
    const { svc } = fake(openInvoice());
    await expect(pay(svc, 0)).rejects.toThrow('Payment amount must be greater than zero');
  });
  it('rejects a gateway amount with excess precision the same way', async () => {
    const { svc, prisma } = fake(openInvoice());
    await expect(pay(svc, 10.005, 'gateway')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('refund: one canonical amount for refund row, invoice and patient balance', () => {
  const original = { invoiceId: 'inv', patientId: 'pat', amount: D('100.00'), razorpayOrderId: 'o', gatewayResponse: null };
  const paidInvoice = () => openInvoice({ status: 'paid', totalAmount: D('100.00'), paidAmount: D('100.00'), balanceAmount: D('0.00') });
  const refund = (svc: BillingLedgerService, amountRefunded: unknown) =>
    svc.recordRefund({ clinicId: 'c', razorpayRefundId: 'rf_1', razorpayPaymentId: 'pay_1', amountRefunded: amountRefunded as number });

  it.each([10, 10.01, 0.01, 0.29, 33.33, 99.99, 100])('refund %p', async (amount) => {
    const { svc, log } = fake(paidInvoice(), original);
    const r: any = await refund(svc, amount);
    expect(r.outcome).toBe('applied');
    const p = toPaise(amount);
    const [row] = writes(log, 'payment.create');
    const [inv] = writes(log, 'invoice.update');
    const [pat] = writes(log, 'patient.update');
    expect(row.amount).toBe(paiseToDecimal(-p));
    expect(pat.outstandingBalance).toEqual({ increment: paiseToDecimal(p) });
    expect(inv.paidAmount).toBe(paiseToDecimal(10000 - p));
    expect(inv.balanceAmount).toBe(paiseToDecimal(p));
    expect(toPaise(row.amount)).toBe(-p);
    expect(toPaise(pat.outstandingBalance.increment)).toBe(p);
  });

  it.each([10.005, 0.001, 1e-7, 0, -5, NaN, [5], true, null])('invalid refund %p is rejected without writing', async (amount) => {
    const { svc, prisma, log } = fake(paidInvoice(), original);
    const r: any = await refund(svc, amount);
    expect(r.outcome).toBe('rejected');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(log).toHaveLength(0);
  });
  it('names excess precision as the reason', async () => {
    const { svc } = fake(paidInvoice(), original);
    expect(await refund(svc, 10.005)).toEqual({ outcome: 'rejected', reason: 'refund amount has more than 2 decimal places' });
    expect(await refund(svc, 0)).toEqual({ outcome: 'rejected', reason: 'non-positive refund amount' });
  });
});

describe('cancel: the released balance is the invoice balance in canonical decimal form', () => {
  it('releases exactly the invoice balance from the patient', async () => {
    const { svc, log } = fake(openInvoice({ status: 'sent', balanceAmount: D('123.45') }));
    await svc.cancelInvoice('c', 'inv');
    expect(writes(log, 'patient.update')[0].outstandingBalance).toEqual({ decrement: '123.45' });
    expect(writes(log, 'invoice.update')[0]).toEqual({ status: 'cancelled' });
  });
});

describe('transaction and lock behaviour is unchanged', () => {
  it('takes the invoice row lock first, inside the transaction, before any other write', async () => {
    const { svc, prisma, log } = fake(openInvoice());
    await pay(svc, 10);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(log.map(([n]) => n)).toEqual(['lock', 'payment.create', 'invoice.update', 'patient.update']);
  });
});

// WP-BILL-1B-01: large-value and boundary coverage (complements, does not replace, the cases above)
describe('payment: large values and the NUMERIC(12,2) ceiling', () => {
  const MAX_DEC = '9999999999.99';
  const expectCanonical = (log: Log, paidP: number, balanceP: number) => {
    const dec = paiseToDecimal(paidP);
    const [row] = writes(log, 'payment.create'); const [inv] = writes(log, 'invoice.update'); const [pat] = writes(log, 'patient.update');
    expect(row.amount).toBe(dec);
    expect(inv.paidAmount).toBe(dec);
    expect(inv.balanceAmount).toBe(paiseToDecimal(balanceP));
    expect(pat.outstandingBalance).toEqual({ decrement: dec });
    expect([toPaise(row.amount), toPaise(inv.paidAmount), toPaise(pat.outstandingBalance.decrement)]).toEqual([paidP, paidP, paidP]);
  };

  it('constant: MAX_AMOUNT_PAISE is 9,999,999,999.99 rupees', () => { expect(paiseToDecimal(MAX_AMOUNT_PAISE)).toBe(MAX_DEC); });

  it('invoice of 10,000,000,000.00 (fixture above the column ceiling) + a MAX payment: same paise everywhere, balance 0.01', async () => {
    const { svc, log } = fake(openInvoice({ totalAmount: D('10000000000.00'), paidAmount: D('0.00'), balanceAmount: D('10000000000.00') }));
    const r: any = await pay(svc, 9999999999.99);
    expect(r.outcome).toBe('applied');
    expect(writes(log, 'invoice.update')[0].status).toBe('partially_paid');
    expectCanonical(log, MAX_AMOUNT_PAISE, 1);
  });

  it('exact MAX payment settling an invoice of exactly 9,999,999,999.99: paid, balance 0.00, same canonical amount everywhere', async () => {
    const { svc, log } = fake(openInvoice({ totalAmount: D(MAX_DEC), balanceAmount: D(MAX_DEC) }));
    const r: any = await pay(svc, 9999999999.99);
    expect(r.outcome).toBe('applied');
    expect(writes(log, 'invoice.update')[0]).toMatchObject({ status: 'paid', paidAmount: MAX_DEC, balanceAmount: '0.00' });
    expectCanonical(log, MAX_AMOUNT_PAISE, 0);
  });

  it('MAX payment as a decimal string and as an exponent-form number reaches the same canonical amount', async () => {
    for (const amount of ['9999999999.99', 999999999999e-2]) {
      const { svc, log } = fake(openInvoice({ totalAmount: D(MAX_DEC), balanceAmount: D(MAX_DEC) }));
      await pay(svc, amount);
      expectCanonical(log, MAX_AMOUNT_PAISE, 0);
    }
  });

  it('large two-decimal payments (1,234,567,890.12 and 9,999,999,999.98) on a MAX invoice are canonical', async () => {
    for (const [amount, paidP] of [[1234567890.12, 123_456_789_012], [9999999999.98, MAX_AMOUNT_PAISE - 1]] as const) {
      const { svc, log } = fake(openInvoice({ totalAmount: D(MAX_DEC), balanceAmount: D(MAX_DEC) }));
      await pay(svc, amount);
      expectCanonical(log, paidP, MAX_AMOUNT_PAISE - paidP);
    }
  });

  it('a MAX amount carried in a Prisma.Decimal is accepted identically', async () => {
    const { svc, log } = fake(openInvoice({ totalAmount: D(MAX_DEC), balanceAmount: D(MAX_DEC) }));
    await pay(svc, D(MAX_DEC));
    expectCanonical(log, MAX_AMOUNT_PAISE, 0);
  });

  it.each([10000000000, 10000000000.01, 9999999999.995, 1e11, 1e21, Number.MAX_SAFE_INTEGER])('over the limit: amount %p is a 400 before any transaction or write', async (amount) => {
    const { svc, prisma, log } = fake(openInvoice({ totalAmount: D('10000000000.00'), balanceAmount: D('10000000000.00') }));
    await expect(pay(svc, amount)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(log).toHaveLength(0);
  });

  it('a MAX payment above the invoice balance is an overpayment 400 inside the transaction: nothing is written', async () => {
    const { svc, log } = fake(openInvoice({ totalAmount: D('100.00'), balanceAmount: D('100.00') }));
    await expect(pay(svc, 9999999999.99)).rejects.toBeInstanceOf(BadRequestException);
    expect(writes(log, 'payment.create')).toHaveLength(0);
    expect(writes(log, 'invoice.update')).toHaveLength(0);
    expect(writes(log, 'patient.update')).toHaveLength(0);
  });

  it('write order for a large payment is unchanged: lock, payment, invoice, patient', async () => {
    const { svc, log } = fake(openInvoice({ totalAmount: D(MAX_DEC), balanceAmount: D(MAX_DEC) }));
    await pay(svc, 9999999999.99);
    expect(log.map(([n]) => n)).toEqual(['lock', 'payment.create', 'invoice.update', 'patient.update']);
  });
});
