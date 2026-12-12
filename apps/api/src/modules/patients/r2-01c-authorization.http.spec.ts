/**
 * R2-01c: HTTP-level permission and contact-redaction matrix. Real controllers (patients, clinic, analytics, billing), real
 * RolesGuard and PermissionsGuard; services are stubs and authentication is simulated with an `x-test-user` header.
 * NOT a database test: the database-backed proof is r2-01c-privacy.int.spec.ts.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RevenueAccessGuard } from '../analytics/revenue/revenue-access.guard';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';
import { ClinicController } from '../clinic/clinic.controller';
import { ClinicService } from '../clinic/clinic.service';
import { StaffInvitationsService } from '../staff-invitations/staff-invitations.service';
import { AnalyticsController } from '../analytics/analytics.controller';
import { AnalyticsService } from '../analytics/analytics.service';
import { BillingController } from '../billing/billing.controller';
import { BillingService } from '../billing/billing.service';
import { RazorpayService } from '../billing/razorpay/razorpay.service';
import { PackagesService } from '../billing/packages.service';
import { InsuranceService } from '../billing/insurance.service';
import { ReportsService } from '../billing/reports.service';

const A = '11111111-1111-4111-8111-111111111111';
const PAT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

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

const patients = { findAll: jest.fn(), findOne: jest.fn(), getTimeline: jest.fn(), getFamily: jest.fn(), getStats: jest.fn() };
const clinic = { getDentists: jest.fn() };
const analytics = { getInactivePatients: jest.fn() };
const billing = { findAll: jest.fn(), findOne: jest.fn() };
const packages = { getPackage: jest.fn(), listEnrollments: jest.fn(), getEnrollment: jest.fn() };
const insurance = { listClaims: jest.fn(), getClaim: jest.fn() };
const revenueAccess = { canView: async () => false, canViewRequest: async () => false };
let app: INestApplication; let base: string;

beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [PatientsController, ClinicController, AnalyticsController, BillingController],
    providers: [
      { provide: PatientsService, useValue: patients }, { provide: ClinicService, useValue: clinic }, { provide: StaffInvitationsService, useValue: {} },
      { provide: AnalyticsService, useValue: analytics }, { provide: RevenueAccessService, useValue: revenueAccess }, RevenueAccessGuard,
      { provide: BillingService, useValue: billing }, { provide: RazorpayService, useValue: {} }, { provide: PackagesService, useValue: packages },
      { provide: InsuranceService, useValue: insurance }, { provide: ReportsService, useValue: {} },
      { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
});
afterAll(async () => { await app.close(); });
beforeEach(() => {
  jest.clearAllMocks();
  patients.findAll.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20, pages: 0 });
  patients.findOne.mockResolvedValue({ id: PAT, appointments: [], invoices: [] });
  patients.getTimeline.mockResolvedValue({ appointments: [], invoices: [] });
  patients.getFamily.mockResolvedValue([]);
  clinic.getDentists.mockResolvedValue([]);
  analytics.getInactivePatients.mockResolvedValue([]);
});

async function call(path: string, role?: string) {
  const r = await fetch(`${base}${path}`, { headers: role ? { 'x-test-user': JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId: A }) } : {} });
  let json: any = null; try { json = await r.json(); } catch { /* empty */ }
  return { status: r.status, json };
}

describe('GET /clinic/dentists needs appointments:read', () => {
  it.each(['dentist', 'receptionist', 'clinic_admin', 'super_admin'])('%s -> 200', async (role) => { expect((await call('/clinic/dentists', role)).status).toBe(200); });
  it.each(['assistant', 'intern'])('%s -> 403 and the service is not called', async (role) => {
    expect((await call('/clinic/dentists', role)).status).toBe(403);
    expect(clinic.getDentists).not.toHaveBeenCalled();
  });
  it('anonymous -> 401', async () => { expect((await call('/clinic/dentists')).status).toBe(401); });
});

describe('GET /analytics/patients/inactive needs analytics:read and receives the token actor', () => {
  it.each(['dentist', 'receptionist', 'clinic_admin', 'super_admin'])('%s -> 200 with the actor taken from the token', async (role) => {
    expect((await call('/analytics/patients/inactive?days=30', role)).status).toBe(200);
    expect(analytics.getInactivePatients).toHaveBeenCalledWith(A, 30, 50, expect.objectContaining({ id: `u-${role}`, role }));
  });
  it.each(['assistant', 'intern'])('%s -> 403 and the service is not called', async (role) => {
    expect((await call('/analytics/patients/inactive', role)).status).toBe(403);
    expect(analytics.getInactivePatients).not.toHaveBeenCalled();
  });
});

describe('patient routes hand the token actor to the service, and assistants are denied', () => {
  const routes: Array<[string, string, jest.Mock]> = [
    ['/patients?search=asha', 'list', patients.findAll], [`/patients/${PAT}`, 'detail', patients.findOne],
    [`/patients/${PAT}/timeline`, 'timeline', patients.getTimeline], [`/patients/${PAT}/family`, 'family', patients.getFamily],
  ];
  it.each(routes)('%s (%s): dentist actor is forwarded', async (path, _n, fn) => {
    expect((await call(path, 'dentist')).status).toBe(200);
    expect(fn.mock.calls[0].at(-1)).toMatchObject({ id: 'u-dentist', role: 'dentist' });
  });
  it.each(routes)('%s (%s): assistant -> 403 and nothing is read', async (path, _n, fn) => {
    expect((await call(path, 'assistant')).status).toBe(403);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('billing reads: money stays for billing:read, patient contact is for intake roles and admins only', () => {
  const patient = { id: PAT, fullName: 'Asha Rao', phone: '+919800000001', email: 'a@x.test' };
  const rows = { id: 'i1', totalAmount: 1000, patient };
  beforeEach(() => {
    billing.findAll.mockResolvedValue({ items: [rows], total: 1, page: 1, limit: 20, pages: 1 });
    billing.findOne.mockResolvedValue({ ...rows });
    packages.getPackage.mockResolvedValue({ id: 'k', enrollments: [{ id: 'e', patient }] });
    packages.listEnrollments.mockResolvedValue([{ id: 'e', patient }]);
    packages.getEnrollment.mockResolvedValue({ id: 'e', patient });
    insurance.listClaims.mockResolvedValue([{ id: 'c', claimAmount: 500, patient }]);
    insurance.getClaim.mockResolvedValue({ id: 'c', patient });
  });
  const paths = ['/billing/invoices', '/billing/invoices/00000000-0000-4000-8000-000000000001', '/billing/packages/00000000-0000-4000-8000-000000000002',
    '/billing/enrollments', '/billing/enrollments/00000000-0000-4000-8000-000000000003', '/billing/insurance-claims', '/billing/insurance-claims/00000000-0000-4000-8000-000000000004'];
  it.each(paths)('%s: a dentist keeps money and the patient name but loses phone and email', async (path) => {
    const r = await call(path, 'dentist');
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.json);
    expect(text).toContain('Asha Rao');
    expect(text).not.toMatch(/phone|email|\+919800000001|a@x\.test/);
  });
  it.each(paths)('%s: receptionist, clinic_admin and super_admin keep the contact fields', async (path) => {
    for (const role of ['receptionist', 'clinic_admin', 'super_admin']) {
      expect(JSON.stringify((await call(path, role)).json)).toContain('+919800000001');
    }
  });
  it('an assistant (no billing:read) is still refused', async () => { expect((await call('/billing/invoices', 'assistant')).status).toBe(403); });
});
