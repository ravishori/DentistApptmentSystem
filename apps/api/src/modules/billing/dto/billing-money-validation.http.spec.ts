/**
 * WP-BILL-1A (C1/C2): money fields through the PRODUCTION ValidationPipe settings (whitelist + transform + implicit conversion) and the real
 * HttpExceptionFilter. A recording controller stands in for the service. Invalid client input must be a controlled 400 (VALIDATION_FAILED),
 * never a thrown TypeError / 500. No database, no provider.
 */
jest.setTimeout(30_000);
import 'reflect-metadata';
import { Body, Controller, INestApplication, Module, Post, ValidationPipe } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { HttpExceptionFilter } from '../../../common/filters/http-exception.filter';
import { CreateInvoiceDto } from './billing.dto';
import { RecordManualPaymentDto } from './manual-payment.dto';

const seen: any[] = [];
@Controller('t')
class ProbeController {
  @Post('invoice') invoice(@Body() dto: CreateInvoiceDto) { seen.push(dto); return { ok: true }; }
  @Post('payment') payment(@Body() dto: RecordManualPaymentDto) { seen.push(dto); return { ok: true }; }
}
@Module({ controllers: [ProbeController], providers: [{ provide: APP_FILTER, useClass: HttpExceptionFilter }] })
class ProbeModule {}

let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
  app = mod.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));   // = main.ts
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
afterAll(async () => { await app.close(); });
beforeEach(() => { seen.length = 0; });

const PATIENT = '"11111111-1111-4111-8111-111111111111"';
/** Raw JSON text, so exponent notation, 1e999 and similar literals reach the server exactly as a client could send them. */
const invoiceBody = (o: { unit?: string; qty?: string; lineDisc?: string; disc?: string; tax?: string; noTax?: boolean } = {}) =>
  `{"patientId":${PATIENT},"items":[{"description":"Scaling","quantity":${o.qty ?? '1'},"unitPrice":${o.unit ?? '500'}${o.lineDisc !== undefined ? `,"discountPercent":${o.lineDisc}` : ''}}]` +
  `${o.disc !== undefined ? `,"discountPercent":${o.disc}` : ''}${o.tax !== undefined ? `,"taxPercent":${o.tax}` : o.noTax ? '' : ',"taxPercent":18'}}`;
async function post(path: string, raw: string) {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
  const text = await r.text();
  let json: any; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: r.status, json };
}
const expect400 = (r: { status: number; json: any }) => {
  expect(r.status).toBe(400);
  expect(r.json?.success).toBe(false);
  expect(r.json?.error?.code).toBe('VALIDATION_FAILED');
};

describe('invoice money fields: invalid input is a controlled 400', () => {
  const badPrices = ['1e-7', '5e-324', '1.5e-7', '5e-3', '1e999', '-1e999', '10.005', '0.001', '"12.50"', '"1e-7"', '"abc"', '[5]', '[]', 'true', 'false', 'null', '""', '" "', '{}', '-0.01', '-1e-7', '100000000', '1e21', '1e308'];
  it.each(badPrices)('unitPrice %s -> 400', async (v) => { expect400(await post('/t/invoice', invoiceBody({ unit: v }))); expect(seen).toHaveLength(0); });

  it.each(['1e-7', '5e-324', '1e999', '12.345', '"5"', '[5]', 'true', '""', '-1', '100.01', '1e3'])('line discountPercent %s -> 400', async (v) => {
    expect400(await post('/t/invoice', invoiceBody({ lineDisc: v })));
  });
  it.each(['1e-7', '5e-324', '1e999', '5.123', '"5"', '[5]', 'true', '""', '-1', '100.5'])('invoice discountPercent %s -> 400', async (v) => {
    expect400(await post('/t/invoice', invoiceBody({ disc: v })));
  });
  it.each(['1e-7', '5e-324', '1e999', '18.005', '"18"', '[18]', 'true', '""', '-1', '28.01'])('taxPercent %s -> 400', async (v) => {
    expect400(await post('/t/invoice', invoiceBody({ tax: v })));
  });
  it.each(['1.5', '0', '-1', '"2"', '[2]', 'true', '""', '2147483648', '1e-7', '1e999'])('quantity %s -> 400', async (v) => {
    expect400(await post('/t/invoice', invoiceBody({ qty: v })));
  });
  it('an empty items array is a 400', async () => { expect400(await post('/t/invoice', `{"patientId":${PATIENT},"items":[]}`)); });
  it('a missing items array is a 400', async () => { expect400(await post('/t/invoice', `{"patientId":${PATIENT}}`)); });
  it('malformed JSON is a controlled 400', async () => { const r = await post('/t/invoice', '{"patientId":'); expect(r.status).toBe(400); });
});

describe('invoice money fields: valid input passes unchanged', () => {
  it('the line and invoice discount may be omitted or null; the TAX RATE is required (omitted or null -> 400)', async () => {
    expect((await post('/t/invoice', invoiceBody({ lineDisc: 'null', disc: 'null' }))).status).toBe(201);
    expect((await post('/t/invoice', invoiceBody({ noTax: true }))).status).toBe(400);
    expect((await post('/t/invoice', invoiceBody({ tax: 'null' }))).status).toBe(400);
  });
  it.each([
    ['0'], ['0.5'], ['10'], ['10.0'], ['99.99'], ['1500.5'], ['99999999.99'],
    ['1e2'], ['1.5e1'], ['1e-2'], ['25e-1'],        // exponent form is fine when the VALUE has at most two decimals
  ])('unitPrice %s -> 201', async (v) => {
    const r = await post('/t/invoice', invoiceBody({ unit: v }));
    expect(r.status).toBe(201);
    expect(seen).toHaveLength(1);
    expect(seen[0].items[0].unitPrice).toBe(Number(v));
  });
  it('accepts two-decimal percentages and the quantity maximum', async () => {
    const r = await post('/t/invoice', invoiceBody({ unit: '10', qty: '2147483647', lineDisc: '12.5', disc: '5.25', tax: '28' }));
    expect(r.status).toBe(201);
    expect(seen[0]).toMatchObject({ discountPercent: 5.25, taxPercent: 28 });
    expect(seen[0].items[0]).toMatchObject({ quantity: 2147483647, discountPercent: 12.5 });
  });
});

describe('manual payment amount: precision, type and range', () => {
  const pay = (amount: string) => post('/t/payment', `{"amount":${amount},"method":"cash"}`);
  it.each(['10', '10.0', '10.00', '10.01', '0.01', '0.1', '1234.56', '9999999999.99', '1e1', '1e-2'])('amount %s -> 201', async (a) => {
    const r = await pay(a);
    expect(r.status).toBe(201);
    expect(seen[0].amount).toBe(Number(a));
  });
  it.each(['10.005', '0.001', '9999999999.999', '1e-7', '5e-324', '5e-3', '0', '-1', '-0.01', '"10.00"', '"1e1"', '[10]', 'true', 'false', 'null', '""', '{}', '1e999', '-1e999', '10000000000', '1e21'])('amount %s -> 400', async (a) => {
    expect400(await pay(a));
    expect(seen).toHaveLength(0);
  });
  it('a missing amount is a 400', async () => { expect400(await post('/t/payment', '{"method":"cash"}')); });
});
