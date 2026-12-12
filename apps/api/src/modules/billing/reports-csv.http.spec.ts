/**
 * HTTP-level tests for the billing report CSV downloads: real BillingController + real ReportsService (CSV generation) + the
 * production TransformInterceptor, ValidationPipe and permission guards. Prisma is an in-memory fake that filters by clinic, so
 * tenant isolation is exercised. Authentication is simulated with an `x-test-user` header. NOT a database test.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { RevenueAccessGuard } from '../analytics/revenue/revenue-access.guard';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { ReportsService } from './reports.service';
import { PatientsController } from '../patients/patients.controller';
import { PatientsService } from '../patients/patients.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const raw = req.headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const user = JSON.parse(String(raw)); req.user = user; req.clinicId = user.clinicId;
    return true;
  }
}

const D = (s: string) => new Date(s);
const payments = [
  { clinicId: A, status: 'success', invoiceId: 'i1', amount: 1180, paidAt: D('2026-11-03T10:00:00Z'), invoice: { invoiceNumber: 'A-1' } },
  { clinicId: A, status: 'success', invoiceId: 'i2', amount: 1000, paidAt: D('2026-11-10T10:00:00Z'), invoice: { invoiceNumber: 'A-2' } },
  { clinicId: B, status: 'success', invoiceId: 'iB', amount: 9999, paidAt: D('2026-11-04T10:00:00Z'), invoice: { invoiceNumber: 'B-1' } },
];
const inv = (o: object) => ({ clinicId: A, taxAmount: 0, cgst: 0, sgst: 0, igst: 0, totalAmount: 0, paidAmount: 0, balanceAmount: 0, dueDate: null, ...o });
const invoices = [
  inv({ id: 'i1', status: 'paid', invoiceDate: D('2026-11-03'), taxAmount: 180, cgst: 90, sgst: 90, totalAmount: 1180, paidAmount: 1180, invoiceNumber: 'A-1', patientId: 'p1', patient: { fullName: 'Asha Rao', phone: '+919800000001' } }),
  inv({ id: 'i2', status: 'partially_paid', invoiceDate: D('2026-11-05'), dueDate: D('2026-10-01'), taxAmount: 360, cgst: 180, sgst: 180, totalAmount: 2360, paidAmount: 1000, balanceAmount: 1360, invoiceNumber: 'A-2', patientId: 'p2', patient: { fullName: 'Vikram, Jr "VJ"', phone: '+919800000002' } }),
  inv({ clinicId: B, id: 'iB', status: 'paid', invoiceDate: D('2026-11-04'), taxAmount: 1525, cgst: 762, sgst: 763, totalAmount: 9999, paidAmount: 9999, invoiceNumber: 'B-1', patientId: 'pB', patient: { fullName: 'Other', phone: '+919800000003' } }),
];
const prisma = {
  payment: { findMany: async ({ where }: any) => payments.filter((p) => p.clinicId === where.clinicId && p.status === where.status && p.paidAt >= where.paidAt.gte && p.paidAt <= where.paidAt.lte) },
  invoice: { findMany: async ({ where }: any) => invoices.filter((i: any) => i.clinicId === where.clinicId && (where.status?.in ? where.status.in.includes(i.status) : true) && (!where.invoiceDate || (i.invoiceDate >= where.invoiceDate.gte && i.invoiceDate <= where.invoiceDate.lte))) },
};
/** Same rule as the real RevenueAccessService for this test: only clinic owners (no grants configured). */
const ownersOnly = async (v: any) => ['super_admin', 'clinic_admin'].includes(v?.role);
const revenueAccess = { canView: ownersOnly, canViewClinicWide: ownersOnly };

let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [BillingController, PatientsController],
    providers: [
      { provide: ReportsService, useFactory: () => new ReportsService(prisma as any) },
      { provide: BillingService, useValue: {} },
      { provide: 'RazorpayService', useValue: {} }, { provide: 'PackagesService', useValue: {} }, { provide: 'InsuranceService', useValue: {} },
      { provide: RevenueAccessService, useValue: revenueAccess },
      { provide: PatientsService, useValue: { getStats: async () => ({ total: 3 }) } },
      RevenueAccessGuard,
      { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
      { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    ],
  }).useMocker((t) => (typeof t === 'function' ? {} : undefined)).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
});
afterAll(async () => { await app.close(); });

const who = (role: string, clinicId = A) => JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId });
async function get(path: string, role?: string, clinic?: string) {
  const r = await fetch(`${base}${path}`, { headers: role ? { 'x-test-user': who(role, clinic) } : {} });
  return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), text: await r.text() };
}
const RANGE = 'from=2026-11-01&to=2026-11-30';

describe('CSV report downloads are RAW CSV (no JSON envelope)', () => {
  it.each([
    ['daily-revenue', `/billing/reports/daily-revenue?${RANGE}&format=csv`, 'daily-revenue-2026-11-01-2026-11-30.csv', 'date,revenue,invoices\n2026-11-03,1180,1\n2026-11-10,1000,1'],
    ['gst', `/billing/reports/gst?${RANGE}&format=csv`, 'gst-report-2026-11-01-2026-11-30.csv', 'month,taxableBase,cgst,sgst,igst,totalTax,totalRevenue\n2026-11,3000,270,270,0,540,3540'],
  ])('%s: body is exactly the CSV text, correct headers and filename', async (_n, url, filename, csv) => {
    const r = await get(url, 'clinic_admin');
    expect(r.status).toBe(200);
    expect(r.type).toMatch(/^text\/csv/);
    expect(r.disp).toBe(`attachment; filename="${filename}"`);
    expect(r.text).toBe(csv);
    expect(r.text.trimStart().startsWith('{')).toBe(false);          // not JSON
    expect(() => JSON.parse(r.text)).toThrow();
  });

  it('outstanding: header row, escaped name, formula-guarded phone, aging bucket; filename fixed', async () => {
    const r = await get('/billing/reports/outstanding?format=csv', 'clinic_admin');
    expect(r.status).toBe(200);
    expect(r.type).toMatch(/^text\/csv/);
    expect(r.disp).toBe('attachment; filename="outstanding-dues.csv"');
    const lines = r.text.split('\n');
    expect(lines[0]).toBe('invoiceNumber,patientName,phone,dueDate,totalAmount,paidAmount,balance,agingBucket');
    expect(lines[1]).toMatch(/^A-2,"Vikram, Jr ""VJ""",'\+919800000002,2026-10-01,2360,1000,1360,/);
    expect(r.text).not.toContain('"success"');
  });

  it('empty result is a header-only CSV, still raw', async () => {
    const r = await get('/billing/reports/daily-revenue?from=2025-01-01&to=2025-01-31&format=csv', 'clinic_admin');
    expect(r.status).toBe(200); expect(r.text).toBe('date,revenue,invoices');
  });

  it('tenant isolation: another clinic sees only its own rows', async () => {
    const b = await get(`/billing/reports/daily-revenue?${RANGE}&format=csv`, 'clinic_admin', B);
    expect(b.text).toBe('date,revenue,invoices\n2026-11-04,9999,1');
    expect(b.text).not.toContain('1180');
  });
});

describe('JSON responses keep their envelope', () => {
  it('report format=json is enveloped with rows and application/json', async () => {
    const r = await get(`/billing/reports/daily-revenue?${RANGE}&format=json`, 'clinic_admin');
    expect(r.type).toMatch(/application\/json/); expect(r.disp).toBeNull();
    const j = JSON.parse(r.text);
    expect(j).toMatchObject({ success: true, data: { total: 2180, rows: [{ date: '2026-11-03', revenue: 1180, invoices: 1 }, expect.anything()] } });
    expect(typeof j.timestamp).toBe('string'); expect(j.path).toContain('/billing/reports/daily-revenue');
  });
  it('an ordinary endpoint elsewhere is still wrapped', async () => {
    const r = await get('/patients/stats', 'receptionist');
    expect(JSON.parse(r.text)).toMatchObject({ success: true, data: { total: 3 } });
  });
});

describe('authorization and validation are unchanged', () => {
  it('no token → 401 JSON error (not CSV)', async () => {
    const r = await get(`/billing/reports/gst?${RANGE}&format=csv`);
    expect(r.status).toBe(401); expect(r.type).toMatch(/application\/json/); expect(r.disp).toBeNull();
  });
  it('dentist without a revenue grant → 403; assistant (no billing:read) → 403; error bodies are JSON', async () => {
    for (const role of ['dentist', 'assistant']) {
      const r = await get(`/billing/reports/gst?${RANGE}&format=csv`, role);
      expect(r.status).toBe(403); expect(r.type).toMatch(/application\/json/); expect(r.disp).toBeNull();
    }
  });
  it('invalid date / format → 400 JSON error', async () => {
    for (const q of ['from=nope&to=2026-11-30&format=csv', 'from=2026-11-01&format=csv', `${RANGE}&format=xml`]) {
      const r = await get(`/billing/reports/daily-revenue?${q}`, 'clinic_admin');
      expect(r.status).toBe(400); expect(r.type).toMatch(/application\/json/);
    }
  });
});
