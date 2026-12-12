/**
 * WP-BILL-1B-02: money validation through the REAL BillingController (routes, DTO binding, ParseUUIDPipe, HttpCode) with the production
 * ValidationPipe settings, global prefix/URI versioning and the real HttpExceptionFilter. Only the downstream services are mocks, and the
 * global auth/permission guards (APP_GUARDs in AppModule) are deliberately not mounted: a tiny middleware supplies req.clinicId / req.user.
 * No database, no provider. Authorization itself is covered elsewhere (permissions.guard.spec.ts).
 */
jest.setTimeout(30_000);
import 'reflect-metadata';
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { RazorpayService } from './razorpay/razorpay.service';
import { PackagesService } from './packages.service';
import { InsuranceService } from './insurance.service';
import { ReportsService } from './reports.service';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { RevenueAccessGuard } from '../analytics/revenue/revenue-access.guard';

const billing = { create: jest.fn(async () => ({ id: 'inv-1' })), recordManualPayment: jest.fn(async () => ({ ok: true })) };
let app: INestApplication; let base: string;

beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [BillingController],
    providers: [
      { provide: BillingService, useValue: billing },
      { provide: RazorpayService, useValue: {} },
      { provide: PackagesService, useValue: {} },
      { provide: InsuranceService, useValue: {} },
      { provide: ReportsService, useValue: {} },
      { provide: RevenueAccessService, useValue: {} },
      { provide: APP_FILTER, useClass: HttpExceptionFilter },
    ],
  }).overrideGuard(RevenueAccessGuard).useValue({ canActivate: () => true }).compile();
  app = mod.createNestApplication();
  app.use((req: any, _res: any, next: () => void) => { req.clinicId = 'clinic-1'; req.user = { id: 'user-1', role: 'receptionist', clinicId: 'clinic-1' }; next(); });
  app.setGlobalPrefix('api');                                   // = main.ts
  app.enableVersioning({ type: VersioningType.URI });          // = main.ts
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));   // = main.ts
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => { await app.close(); });
beforeEach(() => { billing.create.mockClear(); billing.recordManualPayment.mockClear(); });

const PATIENT = '"11111111-1111-4111-8111-111111111111"';
const INV_ID = '22222222-2222-4222-8222-222222222222';
const invoiceBody = (o: { unit?: string; qty?: string; lineDisc?: string; disc?: string; tax?: string; noTax?: boolean } = {}) =>
  `{"patientId":${PATIENT},"items":[{"description":"Scaling","quantity":${o.qty ?? '1'},"unitPrice":${o.unit ?? '500'}${o.lineDisc !== undefined ? `,"discountPercent":${o.lineDisc}` : ''}}]` +
  `${o.disc !== undefined ? `,"discountPercent":${o.disc}` : ''}${o.tax !== undefined ? `,"taxPercent":${o.tax}` : o.noTax ? '' : ',"taxPercent":18'}}`;
async function post(path: string, raw: string) {
  const r = await fetch(`${base}/api/v1/billing${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
  const text = await r.text();
  let json: any; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: r.status, json };
}
const expect400 = (r: { status: number; json: any }) => { expect(r.status).toBe(400); expect(r.json?.success).toBe(false); expect(r.json?.error?.code).toBe('VALIDATION_FAILED'); };
const payment = (amount: string) => post(`/invoices/${INV_ID}/payments`, `{"amount":${amount},"method":"cash"}`);

describe('POST /api/v1/billing/invoices (real BillingController)', () => {
  it.each(['10.005', '0.001', '1e-7', '5e-324', '1.5e-7', '1e999', '-1e999', '"12.50"', '[5]', 'true', 'null', '""', '{}', '-0.01', '100000000'])('unitPrice %s -> 400, service not called', async (v) => {
    expect400(await post('/invoices', invoiceBody({ unit: v })));
    expect(billing.create).not.toHaveBeenCalled();
  });
  it.each(['1e-7', '12.345', '"5"', '[5]', 'true', '101'])('discountPercent %s -> 400', async (v) => { expect400(await post('/invoices', invoiceBody({ disc: v }))); expect400(await post('/invoices', invoiceBody({ lineDisc: v }))); });
  it.each(['1e-7', '18.005', '"18"', '[18]', 'true', '28.01'])('taxPercent %s -> 400', async (v) => { expect400(await post('/invoices', invoiceBody({ tax: v }))); });
  it.each(['1.5', '0', '"2"', '[2]', 'true', '1e-7'])('quantity %s -> 400', async (v) => { expect400(await post('/invoices', invoiceBody({ qty: v }))); });
  it('empty items -> 400; malformed JSON -> 400 (not 500)', async () => {
    expect400(await post('/invoices', `{"patientId":${PATIENT},"items":[]}`));
    expect((await post('/invoices', '{"patientId":')).status).toBe(400);
    expect(billing.create).not.toHaveBeenCalled();
  });
  it.each(['0', '0.5', '10.01', '99999999.99', '1e2', '25e-1'])('valid unitPrice %s -> 201 and the service receives the clinic and the number', async (v) => {
    const r = await post('/invoices', invoiceBody({ unit: v, disc: '5.25', tax: '18' }));
    expect(r.status).toBe(201);
    expect(billing.create).toHaveBeenCalledTimes(1);
    const [clinic, dto] = billing.create.mock.calls[0] as any[];
    expect(clinic).toBe('clinic-1');
    expect(dto.items[0].unitPrice).toBe(Number(v));
  });
});

describe('POST /api/v1/billing/invoices/:id/payments (real BillingController)', () => {
  it.each(['10.005', '0.001', '1e-7', '5e-324', '9999999999.999', '0', '-1', '"10.00"', '[10]', 'true', 'null', '""', '{}', '1e999', '10000000000'])('amount %s -> 400, service not called', async (a) => {
    expect400(await payment(a));
    expect(billing.recordManualPayment).not.toHaveBeenCalled();
  });
  it.each(['10', '10.0', '10.00', '10.01', '0.01', '1234.56', '9999999999.99', '1e1', '1e-2'])('amount %s -> 200 and the service gets clinic, invoice id, number and user', async (a) => {
    const r = await payment(a);
    expect(r.status).toBe(200);                                   // @HttpCode(OK) on this route
    const [clinic, id, dto, user] = billing.recordManualPayment.mock.calls[0] as any[];
    expect([clinic, id, user]).toEqual(['clinic-1', INV_ID, 'user-1']);
    expect(dto.amount).toBe(Number(a));
  });
  it('Idempotency-Key header: a well-formed key reaches the service; a malformed key is a 400 and the service is not called', async () => {
    const send = (key: string) => fetch(`${base}/api/v1/billing/invoices/${INV_ID}/payments`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: '{"amount":10,"method":"cash"}' });
    (billing.recordManualPayment as jest.Mock).mockClear();
    expect((await send('short')).status).toBe(400);
    expect((await send('bad key with spaces!!')).status).toBe(400);
    expect((await send('x'.repeat(129))).status).toBe(400);
    expect(billing.recordManualPayment).not.toHaveBeenCalled();
    expect((await send('1b4e28ba-2fa1-11d2-883f-0016d3cca427')).status).toBe(200);
    expect((billing.recordManualPayment as jest.Mock).mock.calls[0][4]).toBe('1b4e28ba-2fa1-11d2-883f-0016d3cca427');
  });
  it('a non-UUID invoice id is a 400, not a 500', async () => {
    const r = await post('/invoices/not-a-uuid/payments', '{"amount":10,"method":"cash"}');
    expect(r.status).toBe(400);
  });
});
