/**
 * R-01 Step 4: HTTP-level tests for POST /v1/treatments/:id/invoice and GET /v1/treatments/:id/invoices.
 * REAL: TreatmentInvoicingController routing, ParseUUIDPipe, the production ValidationPipe settings, RolesGuard, PermissionsGuard, ThrottlerGuard, DTO validation.
 * STUBBED: authentication (an `x-test-user` header stands in for JwtAuthGuard + TenantMiddleware) and TreatmentInvoicingService.
 * Tenant isolation, ownership, idempotency and money are proved in treatment-invoicing.service.spec.ts and treatment-invoicing.int.spec.ts.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../billing/billing.service', () => ({ BillingService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { Injectable, CanActivate, ExecutionContext, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TreatmentInvoicingController } from './treatment-invoicing.controller';
import { TreatmentInvoicingService } from './treatment-invoicing.service';

const A = '11111111-1111-4111-8111-111111111111';
const PLAN = '33333333-3333-4333-8333-333333333333';
const I1 = '44444444-4444-4444-8444-444444444444';
const I2 = '55555555-5555-4555-8555-555555555555';
const KEY = 'idem-key-0001';

@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const raw = req.headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const user = JSON.parse(String(raw));
    req.user = user; req.clinicId = user.clinicId;
    return true;
  }
}

const svc = { invoiceItems: jest.fn(), listInvoices: jest.fn() };

async function boot(): Promise<{ app: INestApplication; url: string }> {
  const mod = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
    controllers: [TreatmentInvoicingController],
    providers: [
      { provide: TreatmentInvoicingService, useValue: svc },
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useClass: FakeAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
      { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  }).compile();
  const app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1');
  return { app, url: `${await app.getUrl()}/api/v1` };
}

const who = (role: string, clinicId = A) => JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId });
async function call(base: string, method: string, path: string, opts: { role?: string; body?: unknown; key?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.role) headers['x-test-user'] = who(opts.role);
  if (opts.key !== null) headers['idempotency-key'] = opts.key ?? KEY;
  const r = await fetch(`${base}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  let json: any = null; try { json = await r.json(); } catch { /* empty */ }
  return { status: r.status, json, headers: r.headers };
}

const good = { itemIds: [I1, I2], taxPercent: 18 };
const POST = `/treatments/${PLAN}/invoice`;
const GET = `/treatments/${PLAN}/invoices`;
const ROLES = ['super_admin', 'clinic_admin', 'dentist', 'receptionist', 'assistant'];
const ALLOWED = ['dentist', 'receptionist', 'clinic_admin'];

let ctx: { app: INestApplication; url: string };
beforeAll(async () => { ctx = await boot(); });
afterAll(async () => { await ctx.app.close(); });
beforeEach(() => {
  jest.clearAllMocks();
  svc.invoiceItems.mockResolvedValue({ replayed: false, invoice: { id: 'inv' }, items: [] });
  svc.listInvoices.mockResolvedValue({ items: [] });
});

describe('permission matrix: five roles x both routes (plans:read + plans:invoice)', () => {
  for (const role of ROLES) {
    const ok = ALLOWED.includes(role);
    it(`POST invoice: ${role} -> ${ok ? '201' : '403'}`, async () => {
      const r = await call(ctx.url, 'POST', POST, { role, body: good });
      expect(r.status).toBe(ok ? 201 : 403);
      expect(svc.invoiceItems).toHaveBeenCalledTimes(ok ? 1 : 0);
    });
    it(`GET invoices: ${role} -> ${ok ? '200' : '403'}`, async () => {
      const r = await call(ctx.url, 'GET', GET, { role, key: null });
      expect(r.status).toBe(ok ? 200 : 403);
      expect(svc.listInvoices).toHaveBeenCalledTimes(ok ? 1 : 0);
    });
  }
  it('unauthenticated -> 401 on both routes', async () => {
    expect((await call(ctx.url, 'POST', POST, { body: good })).status).toBe(401);
    expect((await call(ctx.url, 'GET', GET, { key: null })).status).toBe(401);
    expect(svc.invoiceItems).not.toHaveBeenCalled(); expect(svc.listInvoices).not.toHaveBeenCalled();
  });
});

describe('request validation (nothing reaches the service when invalid)', () => {
  const bad = async (body: unknown, key: string | null = KEY) => {
    const r = await call(ctx.url, 'POST', POST, { role: 'receptionist', body, key });
    expect(r.status).toBe(400); expect(svc.invoiceItems).not.toHaveBeenCalled();
    return r;
  };
  it('requires the Idempotency-Key header (missing, too short, bad characters)', async () => {
    await bad(good, null); await bad(good, 'short'); await bad(good, 'has spaces in it!');
  });
  it('accepts a 128 character key and rejects 129', async () => {
    expect((await call(ctx.url, 'POST', POST, { role: 'dentist', body: good, key: 'k'.repeat(128) })).status).toBe(201);
    svc.invoiceItems.mockClear();
    await bad(good, 'k'.repeat(129));
  });
  it('itemIds: required, non-empty, at most 50, unique UUIDs only', async () => {
    await bad({ taxPercent: 18 }); await bad({ itemIds: [], taxPercent: 18 });
    await bad({ itemIds: Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`), taxPercent: 18 });
    await bad({ itemIds: [I1, I1], taxPercent: 18 }); await bad({ itemIds: ['not-a-uuid'], taxPercent: 18 });
  });
  it('taxPercent is required (no default rate), within 0..28 and at most two decimals; 0 is valid', async () => {
    await bad({ itemIds: [I1] }); await bad({ itemIds: [I1], taxPercent: -1 }); await bad({ itemIds: [I1], taxPercent: 28.01 });
    await bad({ itemIds: [I1], taxPercent: 18.123 }); await bad({ itemIds: [I1], taxPercent: '18' }); await bad({ itemIds: [I1], taxPercent: null });
    expect((await call(ctx.url, 'POST', POST, { role: 'receptionist', body: { itemIds: [I1], taxPercent: 0 } })).status).toBe(201);
  });
  it('discountPercent 0..100 with at most two decimals; dueDate must be a date; notes is bounded', async () => {
    await bad({ ...good, discountPercent: 101 }); await bad({ ...good, discountPercent: -1 }); await bad({ ...good, discountPercent: 10.555 });
    await bad({ ...good, dueDate: 'tomorrow' }); await bad({ ...good, notes: 'x'.repeat(1001) }); await bad({ ...good, acknowledgeExistingInvoice: 'yes' });
  });
  it('the plan id must be a UUID', async () => {
    const r = await call(ctx.url, 'POST', '/treatments/not-a-uuid/invoice', { role: 'dentist', body: good });
    expect(r.status).toBe(400); expect(svc.invoiceItems).not.toHaveBeenCalled();
  });
});

describe('what reaches the service', () => {
  it('passes the clinic from the verified user, the plan id, the user, the validated body and the key; client prices and clinic ids are stripped', async () => {
    await call(ctx.url, 'POST', POST, {
      role: 'receptionist', body: { ...good, discountPercent: 5, unitPrice: 1, price: 1, clinicId: 'other', patientId: 'x', dentistId: 'y' },
    });
    const [clinic, user, plan, dto, key] = svc.invoiceItems.mock.calls[0];
    expect(clinic).toBe(A); expect(user).toMatchObject({ role: 'receptionist', clinicId: A }); expect(plan).toBe(PLAN); expect(key).toBe(KEY);
    expect(dto).toMatchObject({ itemIds: [I1, I2], taxPercent: 18, discountPercent: 5 });
    for (const k of ['unitPrice', 'price', 'clinicId', 'patientId', 'dentistId']) expect(dto).not.toHaveProperty(k);
  });
  it('a new invoice is 201 and a replay of the same key is 200 with Idempotent-Replayed', async () => {
    const created = await call(ctx.url, 'POST', POST, { role: 'dentist', body: good });
    expect(created.status).toBe(201); expect(created.headers.get('idempotent-replayed')).toBeNull();
    svc.invoiceItems.mockResolvedValueOnce({ replayed: true, invoice: { id: 'inv' }, items: [] });
    const replay = await call(ctx.url, 'POST', POST, { role: 'dentist', body: good });
    expect(replay.status).toBe(200); expect(replay.headers.get('idempotent-replayed')).toBe('true');
  });
  it('service errors keep their status (404, 409, 403)', async () => {
    const { ConflictException, NotFoundException, ForbiddenException } = jest.requireActual('@nestjs/common');
    svc.invoiceItems.mockRejectedValueOnce(new NotFoundException('x'));
    expect((await call(ctx.url, 'POST', POST, { role: 'dentist', body: good })).status).toBe(404);
    svc.invoiceItems.mockRejectedValueOnce(new ConflictException('x'));
    expect((await call(ctx.url, 'POST', POST, { role: 'dentist', body: good })).status).toBe(409);
    svc.invoiceItems.mockRejectedValueOnce(new ForbiddenException('not_plan_owner'));
    expect((await call(ctx.url, 'POST', POST, { role: 'dentist', body: good })).status).toBe(403);
  });
});
