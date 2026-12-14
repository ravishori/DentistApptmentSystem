/**
 * BillingService.create wiring (WP-BILL-1): the amounts handed to the database are the exact integer-paise results, as two-decimal strings,
 * and invalid money input is a 400 before anything is written. A recording fake Prisma stands in for the database (no DB, no network).
 * Transaction boundaries and numbering are NOT under test here (WP-BILL-2 / WP-BILL-3).
 */
import { BadRequestException } from '@nestjs/common';
import { BillingService } from './billing.service';

const CLINIC = 'c0000000-0000-4000-8000-000000000001';
const PATIENT = 'a0000000-0000-4000-8000-000000000001';

function setup() {
  const calls: { created?: any; patientUpdate?: any } = {};
  const prisma: any = {
    patient: { findFirst: jest.fn(async () => ({ id: PATIENT })), updateMany: jest.fn(async (a: any) => { calls.patientUpdate = a; return { count: 1 }; }) },
    appointment: { findFirst: jest.fn() },
    user: { findFirst: jest.fn() },
    $queryRaw: jest.fn(async (q: any) => (String(q.sql ?? (q.strings || []).join('')).includes('invoice_counters') ? [{ last_number: 42 }] : [{ id: PATIENT }])),
    invoice: { count: jest.fn(async () => 41), create: jest.fn(async (a: any) => { calls.created = a; return { id: 'inv', ...a.data }; }) },
  };
  prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));
  const svc = new BillingService(prisma, { get: () => undefined } as any, { emit: () => true } as any, {} as any);
  return { svc, prisma, calls };
}

describe('BillingService.create: integer-paise amounts', () => {
  it('stores exact two-decimal strings and keeps CGST + SGST equal to the tax', async () => {
    const { svc, calls } = setup();
    await svc.create(CLINIC, { patientId: PATIENT, items: [{ description: 'A', quantity: 3, unitPrice: 33.33, discountPercent: 10 }, { description: 'B', quantity: 1, unitPrice: 0.5 }], discountPercent: 1, taxPercent: 10 } as any);
    const d = calls.created.data;
    // lines 89.99 + 0.50 = 90.49; discount 1 % = 0.9049 -> 0.90; taxable 89.59; tax 10 % = 8.959 -> 8.96; total 98.55
    expect(d).toMatchObject({ subtotal: '90.49', discountPercent: '1.00', discountAmount: '0.90', taxPercent: '10.00', taxAmount: '8.96', totalAmount: '98.55', paidAmount: '0.00', balanceAmount: '98.55', igst: '0.00', status: 'draft' });
    expect(Number(d.cgst) + Number(d.sgst)).toBeCloseTo(8.96, 10);
    expect([d.cgst, d.sgst]).toEqual(['4.48', '4.48']);
    expect(d.items.create).toEqual([
      expect.objectContaining({ quantity: 3, unitPrice: '33.33', discountPercent: '10.00', lineTotal: '89.99' }),
      expect.objectContaining({ quantity: 1, unitPrice: '0.50', discountPercent: '0.00', lineTotal: '0.50' }),
    ]);
  });

  it('reserves exactly the invoice total on the patient, as the same exact string', async () => {
    const { svc, calls } = setup();
    await svc.create(CLINIC, { patientId: PATIENT, items: [{ description: 'A', quantity: 1, unitPrice: 1000 }], taxPercent: 18 } as any);
    expect(calls.created.data.totalAmount).toBe('1180.00');
    expect(calls.patientUpdate).toEqual({ where: { id: PATIENT, clinicId: CLINIC }, data: { outstandingBalance: { increment: '1180.00' } } });
  });

  it('an explicit 18 % tax with no discount', async () => {
    const { svc, calls } = setup();
    await svc.create(CLINIC, { patientId: PATIENT, items: [{ description: 'A', quantity: 1, unitPrice: 200 }], taxPercent: 18 } as any);
    expect(calls.created.data).toMatchObject({ taxPercent: '18.00', discountPercent: '0.00', discountAmount: '0.00', taxAmount: '36.00', totalAmount: '236.00' });
  });

  it('rejects an omitted tax rate with 400 and writes nothing (no default rate)', async () => {
    const { svc, calls, prisma } = setup();
    await expect(svc.create(CLINIC, { patientId: PATIENT, items: [{ description: 'A', quantity: 1, unitPrice: 200 }] } as any)).rejects.toThrow(/tax rate is required/);
    expect(calls.created).toBeUndefined(); expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('rejects a zero-total invoice with 400 and writes nothing', async () => {
    const { svc, calls, prisma } = setup();
    await expect(svc.create(CLINIC, { patientId: PATIENT, items: [{ description: 'A', quantity: 1, unitPrice: 500, discountPercent: 100 }], taxPercent: 18 } as any)).rejects.toThrow(/zero/);
    expect(calls.created).toBeUndefined(); expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty item array', { items: [] }],
    ['a negative price', { items: [{ description: 'A', quantity: 1, unitPrice: -5 }] }],
    ['an over-precise price', { items: [{ description: 'A', quantity: 1, unitPrice: 1.001 }] }],
    ['an amount beyond NUMERIC(12,2)', { items: [{ description: 'A', quantity: 2_000_000, unitPrice: 99_999_999.99 }] }],
  ])('rejects %s with 400 and writes nothing', async (_n, body) => {
    const { svc, calls, prisma } = setup();
    await expect(svc.create(CLINIC, { patientId: PATIENT, ...body } as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(calls.created).toBeUndefined();
    expect(calls.patientUpdate).toBeUndefined();
    expect(prisma.$transaction).not.toHaveBeenCalled();   // validation happens before any transaction or numbering
  });

  it('numbers from the per-clinic counter (never COUNT+1), same INV-YYYY-NNNNN format', async () => {
    const { svc, calls, prisma } = setup();
    await svc.create(CLINIC, { patientId: PATIENT, items: [{ description: 'A', quantity: 1, unitPrice: 1 }], taxPercent: 18 } as any);
    expect(calls.created.data.invoiceNumber).toBe(`INV-${new Date().getFullYear()}-00042`);
    expect(prisma.invoice.count).not.toHaveBeenCalled();
  });
});
