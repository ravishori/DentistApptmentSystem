/**
 * HTTP-level tests for the mounted treatment-plan routes (WP-TP-1).
 * REAL: TreatmentsController routing, ParseUUIDPipe, the production ValidationPipe settings, RolesGuard, PermissionsGuard, ThrottlerGuard.
 * STUBBED: authentication (an `x-test-user` header stands in for JwtAuthGuard + TenantMiddleware) and TreatmentsService.
 * Not covered here: the real JWT/tenant guards (see DB-gated tenant-isolation suites) and any database behaviour.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { Injectable, CanActivate, ExecutionContext, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TreatmentsController } from './treatments.controller';
import { TreatmentsService } from './treatments.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PLAN = '33333333-3333-4333-8333-333333333333';
const ITEM = '44444444-4444-4444-8444-444444444444';
const PAT = '55555555-5555-4555-8555-555555555555';
const PROC = '66666666-6666-4666-8666-666666666666';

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

const svc = {
  listProcedures: jest.fn(), seedDefaults: jest.fn(), createProcedure: jest.fn(), updateProcedure: jest.fn(),
  listPlans: jest.fn(), createPlan: jest.fn(), getPlan: jest.fn(), history: jest.fn(), updatePlan: jest.fn(), changeStatus: jest.fn(),
  addItem: jest.fn(), updateItem: jest.fn(), removeItem: jest.fn(), completeItem: jest.fn(),
};

async function boot(): Promise<{ app: INestApplication; url: string }> {
  const mod = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
    controllers: [TreatmentsController],
    providers: [
      { provide: TreatmentsService, useValue: svc },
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
async function call(base: string, method: string, path: string, opts: { role?: string; clinic?: string; body?: unknown } = {}) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(opts.role ? { 'x-test-user': who(opts.role, opts.clinic) } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  let json: any = null; try { json = await r.json(); } catch { /* empty */ }
  return { status: r.status, json };
}

const goodPlan = { patientId: PAT, planTitle: 'Upper left restoration', items: [{ procedureId: PROC, toothNumber: '26', quantity: 1, unitPrice: 1500.5, discountPct: 10 }] };

type Row = { name: string; method: string; path: string; body?: unknown; mock: jest.Mock; allowed: string[] };
const READ = ['dentist', 'receptionist', 'clinic_admin'];     // plans:read (clinic_admin via the explicit read-only grant)
const WRITE = ['dentist'];                                    // plans:write
const CATALOG = ['clinic_admin', 'super_admin'];              // catalog:manage (non-clinical)
const ROUTES: Row[] = [
  { name: 'list plans',        method: 'GET',    path: '/treatments',                              mock: svc.listPlans,       allowed: READ },
  { name: 'get plan',          method: 'GET',    path: `/treatments/${PLAN}`,                      mock: svc.getPlan,         allowed: READ },
  { name: 'plan history',      method: 'GET',    path: `/treatments/${PLAN}/history`,              mock: svc.history,         allowed: READ },
  { name: 'list catalog',      method: 'GET',    path: '/treatments/procedures',                   mock: svc.listProcedures,  allowed: READ },
  { name: 'create plan',       method: 'POST',   path: '/treatments',          body: goodPlan,      mock: svc.createPlan,      allowed: WRITE },
  { name: 'update plan',       method: 'PATCH',  path: `/treatments/${PLAN}`,  body: { notes: 'n' }, mock: svc.updatePlan,      allowed: WRITE },
  { name: 'change status',     method: 'PATCH',  path: `/treatments/${PLAN}/status`, body: { status: 'presented' }, mock: svc.changeStatus, allowed: WRITE },
  { name: 'add item',          method: 'POST',   path: `/treatments/${PLAN}/items`, body: { procedureId: PROC }, mock: svc.addItem, allowed: WRITE },
  { name: 'update item',       method: 'PATCH',  path: `/treatments/${PLAN}/items/${ITEM}`, body: { quantity: 2 }, mock: svc.updateItem, allowed: WRITE },
  { name: 'remove item',       method: 'DELETE', path: `/treatments/${PLAN}/items/${ITEM}`, body: {}, mock: svc.removeItem, allowed: WRITE },
  { name: 'complete item',     method: 'POST',   path: `/treatments/${PLAN}/items/${ITEM}/complete`, body: {}, mock: svc.completeItem, allowed: WRITE },
  { name: 'catalog (all)',     method: 'GET',    path: '/treatments/procedures/all',               mock: svc.listProcedures,  allowed: CATALOG },
  { name: 'seed catalog',      method: 'POST',   path: '/treatments/procedures/seed-defaults', body: {}, mock: svc.seedDefaults, allowed: CATALOG },
  { name: 'create procedure',  method: 'POST',   path: '/treatments/procedures', body: { name: 'Crown', defaultPrice: 5000 }, mock: svc.createProcedure, allowed: CATALOG },
  { name: 'update procedure',  method: 'PATCH',  path: `/treatments/procedures/${PROC}`, body: { defaultPrice: 6000 }, mock: svc.updateProcedure, allowed: CATALOG },
];
const ROLES = ['super_admin', 'clinic_admin', 'dentist', 'receptionist', 'assistant'];

let ctx: { app: INestApplication; url: string };
beforeAll(async () => { ctx = await boot(); });
afterAll(async () => { await ctx.app.close(); });
beforeEach(() => { jest.clearAllMocks(); for (const m of Object.values(svc)) (m as jest.Mock).mockResolvedValue({ ok: true }); });

describe('permission matrix: 5 roles x every treatment route', () => {
  for (const r of ROUTES) {
    describe(`${r.method} ${r.name}`, () => {
      for (const role of ROLES) {
        const ok = r.allowed.includes(role);
        it(`${role} -> ${ok ? 'allowed' : '403'}`, async () => {
          const res = await call(ctx.url, r.method, r.path, { role, body: r.body });
          if (ok) { expect(res.status).toBeLessThan(300); expect(r.mock).toHaveBeenCalledTimes(1); }
          else { expect(res.status).toBe(403); expect(r.mock).not.toHaveBeenCalled(); }
        });
      }
      it('unauthenticated -> 401', async () => {
        const res = await call(ctx.url, r.method, r.path, { body: r.body });
        expect(res.status).toBe(401);
        expect(r.mock).not.toHaveBeenCalled();
      });
    });
  }

  it('the matrix covers every role of the enum', () => {
    expect(ROLES.sort()).toEqual(['assistant', 'clinic_admin', 'dentist', 'receptionist', 'super_admin']);
  });
  it('receptionist: reads plans and prices, cannot change anything', async () => {
    for (const r of ROUTES.filter((x) => x.method === 'GET' && x.allowed === READ)) {
      expect((await call(ctx.url, r.method, r.path, { role: 'receptionist' })).status).toBe(200);
    }
    for (const r of ROUTES.filter((x) => x.allowed === WRITE || x.allowed === CATALOG)) {
      expect((await call(ctx.url, r.method, r.path, { role: 'receptionist', body: r.body })).status).toBe(403);
    }
  });
  it('super_admin has no routine access to patient plans', async () => {
    expect((await call(ctx.url, 'GET', '/treatments', { role: 'super_admin' })).status).toBe(403);
    expect((await call(ctx.url, 'GET', `/treatments/${PLAN}`, { role: 'super_admin' })).status).toBe(403);
  });
});

describe('tenant identity comes from the token, never from the request', () => {
  it('the service receives the caller clinic, and a clinicId in the body or query is ignored', async () => {
    await call(ctx.url, 'GET', `/treatments?clinicId=${B}`, { role: 'dentist', clinic: A });
    expect(svc.listPlans).toHaveBeenCalledWith(A, expect.not.objectContaining({ clinicId: B }));
    await call(ctx.url, 'POST', '/treatments', { role: 'dentist', clinic: A, body: { ...goodPlan, clinicId: B } });
    expect(svc.createPlan.mock.calls[0][0]).toBe(A);
    expect(svc.createPlan.mock.calls[0][2]).not.toHaveProperty('clinicId');
    await call(ctx.url, 'GET', `/treatments/${PLAN}`, { role: 'receptionist', clinic: B });
    expect(svc.getPlan).toHaveBeenCalledWith(B, PLAN);
  });
  it('a service NotFound (another clinic\'s id) surfaces as 404', async () => {
    const { NotFoundException } = await import('@nestjs/common');
    svc.getPlan.mockRejectedValueOnce(new NotFoundException('Treatment plan not found'));
    expect((await call(ctx.url, 'GET', `/treatments/${PLAN}`, { role: 'dentist', clinic: B })).status).toBe(404);
  });
  it('non-UUID ids are 400 before the service runs', async () => {
    expect((await call(ctx.url, 'GET', '/treatments/not-a-uuid', { role: 'dentist' })).status).toBe(400);
    expect((await call(ctx.url, 'PATCH', `/treatments/${PLAN}/items/xyz`, { role: 'dentist', body: {} })).status).toBe(400);
    expect(svc.getPlan).not.toHaveBeenCalled();
  });
});

describe('validation: invalid input is a controlled 400, never a 500', () => {
  const bad = async (body: unknown, path = '/treatments', method = 'POST') => call(ctx.url, method, path, { role: 'dentist', body });
  const withItem = (item: Record<string, unknown>) => ({ ...goodPlan, items: [item] });

  it('accepts a valid plan and passes the exact numbers through', async () => {
    const res = await bad(goodPlan);
    expect(res.status).toBe(201);
    expect(svc.createPlan.mock.calls[0][2].items[0]).toMatchObject({ unitPrice: 1500.5, discountPct: 10, quantity: 1 });
  });
  it.each([
    ['3 decimals', { unitPrice: 10.005 }],
    ['exponent form', { unitPrice: 1e-7 }],
    ['negative price', { unitPrice: -1 }],
    ['over the column maximum', { unitPrice: 100_000_000 }],
    ['string price', { unitPrice: '10' }],
    ['array price', { unitPrice: [10] }],
    ['boolean price', { unitPrice: true }],
    ['discount over 100', { discountPct: 100.01 }],
    ['discount with 3 decimals', { discountPct: 1.005 }],
    ['negative discount', { discountPct: -1 }],
    ['quantity 0', { quantity: 0 }],
    ['quantity fraction', { quantity: 1.5 }],
    ['quantity over limit', { quantity: 1001 }],
    ['tooth not FDI', { toothNumber: '19' }],
    ['tooth text', { toothNumber: 'upper' }],
    ['unknown surface', { surfaces: ['X'] }],
    ['procedureId not a uuid', { procedureId: 'abc' }],
  ])('create: %s -> 400', async (_n, patch) => {
    const res = await bad(withItem({ procedureId: PROC, ...patch }));
    expect(res.status).toBe(400);
    expect(svc.createPlan).not.toHaveBeenCalled();
  });
  it('create: no items / missing patient / empty title -> 400', async () => {
    expect((await bad({ ...goodPlan, items: [] })).status).toBe(400);
    expect((await bad({ planTitle: 'x', items: goodPlan.items })).status).toBe(400);
    expect((await bad({ ...goodPlan, planTitle: '' })).status).toBe(400);
  });
  it('supported primary teeth are accepted', async () => {
    expect((await bad(withItem({ procedureId: PROC, toothNumber: '55' }))).status).toBe(201);
  });
  it('status: unknown value -> 400; reason too short -> 400', async () => {
    expect((await bad({ status: 'done' }, `/treatments/${PLAN}/status`, 'PATCH')).status).toBe(400);
    expect((await bad({ status: 'cancelled', reason: 'x' }, `/treatments/${PLAN}/status`, 'PATCH')).status).toBe(400);
  });
  it('item edit: bad money is 400', async () => {
    expect((await bad({ unitPrice: 1.234 }, `/treatments/${PLAN}/items/${ITEM}`, 'PATCH')).status).toBe(400);
    expect(svc.updateItem).not.toHaveBeenCalled();
  });
});

describe('catalog validation (administrator)', () => {
  const adm = (method: string, path: string, body: unknown) => call(ctx.url, method, path, { role: 'clinic_admin', body });
  it('valid procedure -> 201', async () => { expect((await adm('POST', '/treatments/procedures', { name: 'Crown', defaultPrice: 5000.5 })).status).toBe(201); });
  it.each([
    [{ name: 'Crown', defaultPrice: 10.001 }], [{ name: 'Crown', defaultPrice: 1e-9 }], [{ name: 'Crown', defaultPrice: -5 }],
    [{ name: '' }], [{ defaultPrice: 5 }], [{ name: 'Crown', durationMins: 1 }],
  ])('invalid create %j -> 400', async (body) => { expect((await adm('POST', '/treatments/procedures', body)).status).toBe(400); });
  it('the static "procedures" routes are not captured by :id', async () => {
    expect((await call(ctx.url, 'GET', '/treatments/procedures', { role: 'dentist' })).status).toBe(200);
    expect(svc.listProcedures).toHaveBeenCalledWith(A);
    expect(svc.getPlan).not.toHaveBeenCalled();
  });
});
