/**
 * Idempotency-Key conflict mapping in BillingLedgerService.recordPayment (no database).
 * The invoice lock serialises requests on ONE invoice; the same key racing on DIFFERENT invoices is rejected by the partial unique index
 * (P2002). That must surface as 409 / the original result, never as an unhandled 500.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BillingLedgerService } from './billing-ledger.service';

const CLINIC = 'c1'; const INV = 'inv-1'; const KEY = 'key-abcdefgh';
const p2002 = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed on payments_clinic_idempotency_key_uniq', { code: 'P2002', clientVersion: 'test' });
const dec = (v: string) => ({ toFixed: () => v });
const input = (o: any = {}) => ({ clinicId: CLINIC, invoiceId: INV, source: 'manual' as const, amount: 100, method: 'cash', idempotencyKey: KEY, ...o });
const svc = (prior: any, err: Error = p2002()) => {
  const prisma: any = { $transaction: jest.fn(async () => { throw err; }), payment: { findFirst: jest.fn(async () => prior) } };
  return { service: new BillingLedgerService(prisma), prisma };
};

describe('recordPayment: Idempotency-Key unique-index race', () => {
  it('same key on ANOTHER invoice -> 409 Conflict (not a 500)', async () => {
    const { service } = svc({ invoiceId: 'inv-OTHER', method: 'cash', amount: dec('100.00') });
    await expect(service.recordPayment(input() as any)).rejects.toBeInstanceOf(ConflictException);
  });
  it('same key, same invoice, but a different amount or method -> 409', async () => {
    await expect(svc({ invoiceId: INV, method: 'cash', amount: dec('250.00') }).service.recordPayment(input() as any)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc({ invoiceId: INV, method: 'upi', amount: dec('100.00') }).service.recordPayment(input() as any)).rejects.toBeInstanceOf(ConflictException);
  });
  it('same key, same invoice, amount and method (the identical request lost the race) -> the original payment, as a duplicate', async () => {
    const prior = { id: 'pay-1', invoiceId: INV, method: 'cash', amount: dec('100.00') };
    await expect(svc(prior).service.recordPayment(input() as any)).resolves.toEqual({ outcome: 'duplicate', payment: prior });
  });
  it('a P2002 WITHOUT an idempotency key (or from a gateway payment) is not swallowed as a conflict', async () => {
    await expect(svc(null).service.recordPayment(input({ idempotencyKey: undefined }) as any)).rejects.toMatchObject({ code: 'P2002' });
  });
  it('other database errors are rethrown untouched', async () => {
    await expect(svc(null, new Error('boom')).service.recordPayment(input() as any)).rejects.toThrow('boom');
  });
});
