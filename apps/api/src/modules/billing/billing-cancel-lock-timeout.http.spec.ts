/**
 * R-01 Step 5A (D-30): SQLSTATE 55P03 maps to HTTP 409 ON THE INVOICE CANCELLATION ROUTE ONLY.
 * REAL: BillingController routing, ParseUUIDPipe, BillingService.cancel (the mapping), the real HttpExceptionFilter (global classifier). FAKE: the ledger, so the
 * test injects the lock-timeout failure a held row lock produces. No database. The negative controls prove the global classifier and the payment route are unchanged.
 * The real-PostgreSQL proof (a lock really held beyond 5 s) is in treatment-invoice-cancel.int.spec.ts test 8.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);
import 'reflect-metadata';
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { classifyException } from '../../common/observability/error-classifier';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { BillingLedgerService } from './billing-ledger.service';
import { RazorpayService } from './razorpay/razorpay.service';
import { PackagesService } from './packages.service';
import { InsuranceService } from './insurance.service';
import { ReportsService } from './reports.service';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { RevenueAccessGuard } from '../analytics/revenue/revenue-access.guard';

const lockTimeout = () => new Prisma.PrismaClientKnownRequestError('Raw query failed. Code: `55P03`. Message: `ERROR: canceling statement due to lock timeout`',
  { code: 'P2010', clientVersion: '5.22.0', meta: { code: '55P03', message: 'ERROR: canceling statement due to lock timeout' } });
const ledger = { cancelInvoice: jest.fn(), recordPayment: jest.fn() };
const prismaStub: any = { invoice: { findFirst: jest.fn(async () => ({ id: 'x', status: 'sent', clinicId: 'clinic-1' })) } };
let app: INestApplication; let base: string;
const INV = '22222222-2222-4222-8222-222222222222';

beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [BillingController],
    providers: [
      { provide: BillingService, useFactory: () => new BillingService(prismaStub, { get: () => undefined } as any, { emit: () => true } as any, ledger as unknown as BillingLedgerService) },
      { provide: RazorpayService, useValue: {} }, { provide: PackagesService, useValue: {} }, { provide: InsuranceService, useValue: {} },
      { provide: ReportsService, useValue: {} }, { provide: RevenueAccessService, useValue: {} },
      { provide: APP_FILTER, useClass: HttpExceptionFilter },
    ],
  }).overrideGuard(RevenueAccessGuard).useValue({ canActivate: () => true }).compile();
  app = mod.createNestApplication({ logger: false });
  app.use((req: any, _res: any, next: () => void) => { req.clinicId = 'clinic-1'; req.user = { id: 'user-1', role: 'receptionist', clinicId: 'clinic-1' }; next(); });
  app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1'); base = await app.getUrl();
});
afterAll(async () => { await app.close(); });
beforeEach(() => { ledger.cancelInvoice.mockReset(); ledger.recordPayment.mockReset(); });

const cancel = async (id = INV) => { const r = await fetch(`${base}/api/v1/billing/invoices/${id}/cancel`, { method: 'PATCH' }); let json: any; try { json = await r.json(); } catch { /* empty */ } return { status: r.status, json }; };
const pay = async () => { const r = await fetch(`${base}/api/v1/billing/invoices/${INV}/payments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"amount":10,"method":"cash"}' }); let json: any; try { json = await r.json(); } catch { /* empty */ } return { status: r.status, json }; };

describe('PATCH /billing/invoices/:id/cancel: SQLSTATE 55P03', () => {
  it('a Prisma-wrapped 55P03 becomes 409 with a retry hint and no internal detail', async () => {
    ledger.cancelInvoice.mockRejectedValue(lockTimeout());
    const r = await cancel();
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.json)).toMatch(/invoice_busy|retry/i);
    expect(JSON.stringify(r.json)).not.toMatch(/55P03|SELECT|lock timeout|prisma|P2010/i);
  });
  it('a bare database error whose message says lock timeout also becomes 409', async () => {
    ledger.cancelInvoice.mockRejectedValue(new Error('ERROR: canceling statement due to lock timeout'));
    expect((await cancel()).status).toBe(409);
  });
  it('the acting user is passed through for the audit row, and a normal success is unchanged', async () => {
    ledger.cancelInvoice.mockResolvedValue({ success: true });
    const r = await cancel();
    expect(r.status).toBeLessThan(300);
    expect(ledger.cancelInvoice).toHaveBeenCalledWith('clinic-1', INV, 'user-1');
  });
  it('every other failure keeps its own behaviour: a missing invoice is 404 and an unrelated error is not turned into 409', async () => {
    const { NotFoundException } = await import('@nestjs/common');
    ledger.cancelInvoice.mockRejectedValue(new NotFoundException('Invoice not found'));
    expect((await cancel()).status).toBe(404);
    ledger.cancelInvoice.mockRejectedValue(new Error('something else entirely'));
    expect((await cancel()).status).toBe(500);
  });
  it('a malformed id is rejected before the service (400)', async () => {
    expect((await cancel('not-a-uuid')).status).toBe(400);
    expect(ledger.cancelInvoice).not.toHaveBeenCalled();
  });
});

describe('D-26 qualifications 2 and 4: P2028 is 503 on the cancel route, and a failed cancel is never retried', () => {
  const p2028 = () => new Prisma.PrismaClientKnownRequestError('Transaction API error: Unable to start a transaction in the given time.', { code: 'P2028', clientVersion: '5.22.0' });
  it('connection acquisition or transaction timeout (P2028) returns 503, not 409, through the unchanged global classifier', async () => {
    ledger.cancelInvoice.mockRejectedValue(p2028());
    const r = await cancel();
    expect(r.status).toBe(503);
    expect(r.json?.error?.code).toBe('DB_TIMEOUT');
    expect(classifyException(p2028()).status).toBe(503);
  });
  it('the service calls the ledger exactly once per request on 55P03 and on P2028 (no automatic retry)', async () => {
    ledger.cancelInvoice.mockRejectedValue(lockTimeout()); await cancel();
    expect(ledger.cancelInvoice).toHaveBeenCalledTimes(1);
    ledger.cancelInvoice.mockReset(); ledger.cancelInvoice.mockRejectedValue(p2028()); await cancel();
    expect(ledger.cancelInvoice).toHaveBeenCalledTimes(1);
  });
});

describe('negative controls: nothing else changed (D-30)', () => {
  it('the global classifier does NOT map 55P03 to 409', () => {
    expect(classifyException(lockTimeout()).status).not.toBe(409);
  });
  it('the same 55P03 on the payment route is NOT turned into the cancel-path 409', async () => {
    ledger.recordPayment.mockRejectedValue(lockTimeout());
    const r = await pay();
    expect(r.status).not.toBe(409);
    expect(JSON.stringify(r.json)).not.toMatch(/invoice_busy/);
  });
});

// R-01 G-1 / D1: SQLSTATE 40P01 (a real deadlock) on the cancellation route. The shapes below are the ones observed from a REAL PostgreSQL 18.6 deadlock through Prisma 5.22:
// PrismaClientUnknownRequestError with no `code` and no `meta`; the SQLSTATE appears only inside the message text.
const realDeadlock = () => new Prisma.PrismaClientUnknownRequestError(
  'Invalid `tx.patient.update()` invocation: Error occurred during query execution: ConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "40P01", message: "deadlock detected", severity: "ERROR" }), transient: false })',
  { clientVersion: '5.22.0' });
const knownDeadlock = () => new Prisma.PrismaClientKnownRequestError('Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`', { code: 'P2010', clientVersion: '5.22.0', meta: { code: '40P01', message: 'ERROR: deadlock detected' } });

describe('PATCH /billing/invoices/:id/cancel: SQLSTATE 40P01 (D1)', () => {
  it('the real Prisma shape (unknown-request error, SQLSTATE only in the message) becomes 409 with a retry hint and no internal detail', async () => {
    ledger.cancelInvoice.mockRejectedValue(realDeadlock());
    const r = await cancel();
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.json)).toMatch(/invoice_busy|retry/i);
    expect(JSON.stringify(r.json)).not.toMatch(/ConnectorError|PostgresError|tx\.patient|40P01|deadlock/i);
  });
  it('a known-request error carrying meta.code 40P01 also becomes 409', async () => {
    ledger.cancelInvoice.mockRejectedValue(knownDeadlock());
    expect((await cancel()).status).toBe(409);
  });
  it('55P03 still maps to 409 (D-30 preserved) and P2028 is still 503 (D-26)', async () => {
    ledger.cancelInvoice.mockRejectedValue(lockTimeout()); expect((await cancel()).status).toBe(409);
    ledger.cancelInvoice.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Transaction API error: timeout', { code: 'P2028', clientVersion: '5.22.0' }));
    expect((await cancel()).status).toBe(503);
  });
  it('a deadlock is never retried: exactly one ledger call', async () => {
    ledger.cancelInvoice.mockRejectedValue(realDeadlock()); await cancel(); expect(ledger.cancelInvoice).toHaveBeenCalledTimes(1);
  });
  it('an unrelated database error on the cancel route is still not turned into 409', async () => {
    ledger.cancelInvoice.mockRejectedValue(new Prisma.PrismaClientUnknownRequestError('connection reset by peer', { clientVersion: '5.22.0' }));
    expect((await cancel()).status).toBe(500);
  });
  it('NEGATIVE CONTROLS: the global classifier does not map the same deadlock to 409, and the payment route is unchanged', async () => {
    expect(classifyException(realDeadlock()).status).not.toBe(409);
    ledger.recordPayment.mockRejectedValue(realDeadlock());
    const r = await pay(); expect(r.status).not.toBe(409); expect(JSON.stringify(r.json)).not.toMatch(/invoice_busy/);
  });
});
