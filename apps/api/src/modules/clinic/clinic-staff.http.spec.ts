/**
 * HTTP-level contract tests for staff management: POST /clinic/staff, PATCH /clinic/staff/:userId/activate|deactivate
 * and GET /clinic/dentists. Real controller, RolesGuard and the production ValidationPipe settings; the service is
 * stubbed and authentication is simulated with an `x-test-user` header (same harness as the other contract specs).
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, NotFoundException, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ClinicController } from './clinic.controller';
import { ClinicService } from './clinic.service';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { StaffInvitationsService } from '../staff-invitations/staff-invitations.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const STAFF = '33333333-3333-4333-8333-333333333333';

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

const clinic = { toggleStaff: jest.fn(), getDentists: jest.fn() };
const invites = { createStaff: jest.fn(), resend: jest.fn(), revoke: jest.fn() };   // E1: creation goes through the invitation service

let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [ClinicController],
    providers: [
      { provide: ClinicService, useValue: clinic },
      { provide: RevenueAccessService, useValue: { canView: jest.fn() } },
      { provide: StaffInvitationsService, useValue: invites },
      { provide: APP_GUARD, useClass: FakeAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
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

const who = (role: string, clinicId = A) => JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId });
async function call(method: string, path: string, opts: { role?: string; clinic?: string; body?: unknown } = {}) {
  const r = await fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', ...(opts.role ? { 'x-test-user': who(opts.role, opts.clinic) } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  let json: any = null; try { json = await r.json(); } catch { /* empty */ }
  return { status: r.status, json };
}
beforeEach(() => jest.clearAllMocks());

const staff = { fullName: 'Nisha Rao', email: 'nisha@clinic.test', phone: '9876543210', role: 'receptionist', specialization: undefined as string | undefined };

describe('add staff: POST /clinic/staff', () => {
  it('clinic_admin → 201; the clinic comes from the token, the body fields reach the service', async () => {
    invites.createStaff.mockResolvedValue({ id: STAFF, fullName: staff.fullName, role: 'receptionist', email: staff.email });
    const r = await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff });
    expect(r.status).toBe(201);
    expect(invites.createStaff).toHaveBeenCalledWith(A, 'u-clinic_admin', expect.objectContaining({ fullName: 'Nisha Rao', email: 'nisha@clinic.test', role: 'receptionist' }), expect.anything());   // clinic and actor from the token
  });

  it.each(['dentist', 'receptionist', 'assistant'])('%s → 403, nothing created', async (role) => {
    expect((await call('POST', '/clinic/staff', { role, body: staff })).status).toBe(403);
    expect(invites.createStaff).not.toHaveBeenCalled();
  });

  it('unauthenticated → 401', async () => {
    expect((await call('POST', '/clinic/staff', { body: staff })).status).toBe(401);
    expect(invites.createStaff).not.toHaveBeenCalled();
  });

  it('MASS ASSIGNMENT: clinicId, isActive, passwordHash and id in the body never reach the service', async () => {
    invites.createStaff.mockResolvedValue({ id: STAFF });
    await call('POST', '/clinic/staff', { role: 'clinic_admin', body: { ...staff, clinicId: B, isActive: false, passwordHash: 'x', id: STAFF, emailVerified: true } });
    const [clinicArg, , dto] = invites.createStaff.mock.calls[0];
    expect(clinicArg).toBe(A);
    for (const k of ['clinicId', 'isActive', 'passwordHash', 'id', 'emailVerified']) expect(dto).not.toHaveProperty(k);
  });

  it.each([
    ['missing fullName', { ...staff, fullName: undefined }],
    ['bad email', { ...staff, email: 'not-an-email' }],
    ['unknown role', { ...staff, role: 'owner' }],
    ['missing role', { ...staff, role: undefined }],
  ])('invalid input (%s) → 400, nothing created', async (_n, body) => {
    expect((await call('POST', '/clinic/staff', { role: 'clinic_admin', body })).status).toBe(400);
    expect(invites.createStaff).not.toHaveBeenCalled();
  });

  describe('role escalation', () => {
    it('a clinic_admin cannot create a super_admin (platform-level role) → 403, nothing created', async () => {
      const r = await call('POST', '/clinic/staff', { role: 'clinic_admin', body: { ...staff, role: 'super_admin' } });
      expect(r.status).toBe(403);
      expect(invites.createStaff).not.toHaveBeenCalled();
    });
    it('a super_admin may create a super_admin', async () => {
      invites.createStaff.mockResolvedValue({ id: STAFF });
      expect((await call('POST', '/clinic/staff', { role: 'super_admin', body: { ...staff, role: 'super_admin' } })).status).toBe(201);
    });
    it('a clinic_admin can still create every clinic-level role', async () => {
      invites.createStaff.mockResolvedValue({ id: STAFF });
      for (const role of ['clinic_admin', 'dentist', 'receptionist', 'assistant']) {
        expect((await call('POST', '/clinic/staff', { role: 'clinic_admin', body: { ...staff, role } })).status).toBe(201);
      }
    });
  });
});

describe.each(['activate', 'deactivate'] as const)('%s staff: PATCH /clinic/staff/:userId/%s', (action) => {
  const active = action === 'activate';
  it('clinic_admin → 200; service gets (clinic from token, userId, target state)', async () => {
    clinic.toggleStaff.mockResolvedValue({ id: STAFF, fullName: 'N', isActive: active });
    const r = await call('PATCH', `/clinic/staff/${STAFF}/${action}`, { role: 'clinic_admin' });
    expect(r.status).toBe(200);
    expect(clinic.toggleStaff).toHaveBeenCalledWith(A, STAFF, active);
  });
  it.each(['dentist', 'receptionist', 'assistant'])('%s → 403, nothing changed', async (role) => {
    expect((await call('PATCH', `/clinic/staff/${STAFF}/${action}`, { role })).status).toBe(403);
    expect(clinic.toggleStaff).not.toHaveBeenCalled();
  });
  it('unauthenticated → 401', async () => { expect((await call('PATCH', `/clinic/staff/${STAFF}/${action}`)).status).toBe(401); });
  it('non-UUID id → 400, nothing changed', async () => {
    expect((await call('PATCH', `/clinic/staff/abc/${action}`, { role: 'clinic_admin' })).status).toBe(400);
    expect(clinic.toggleStaff).not.toHaveBeenCalled();
  });
  it('a user of another clinic (service says not found) → 404 reaches the client; the caller\'s clinic is what was queried', async () => {
    clinic.toggleStaff.mockRejectedValue(new NotFoundException('Staff member not found'));
    const r = await call('PATCH', `/clinic/staff/${STAFF}/${action}`, { role: 'clinic_admin', clinic: B });
    expect(r.status).toBe(404);
    expect(clinic.toggleStaff).toHaveBeenCalledWith(B, STAFF, active);
  });
});

describe('privilege-escalation bypass attempts (E1 follow-up)', () => {
  it.each([
    ['upper case', 'SUPER_ADMIN'], ['trailing space', 'super_admin '], ['array', ['super_admin']], ['object', { toString: 'super_admin' }],
  ])('role written as a %s is rejected by validation (400), nothing created', async (_n, role) => {
    const r = await call('POST', '/clinic/staff', { role: 'clinic_admin', body: { ...staff, role } });
    expect(r.status).toBe(400);
    expect(invites.createStaff).not.toHaveBeenCalled();
  });

  it('there is no route that edits an existing staff member: PATCH/PUT/DELETE /clinic/staff/:id → 404, nothing reaches the service', async () => {
    for (const method of ['PATCH', 'PUT', 'DELETE']) {
      const r = await call(method, `/clinic/staff/${STAFF}`, { role: 'clinic_admin', body: { role: 'super_admin', clinicId: B } });
      expect(r.status).toBe(404);
    }
    expect(clinic.toggleStaff).not.toHaveBeenCalled();
    expect(invites.createStaff).not.toHaveBeenCalled();
  });

  it.each(['role', 'activate-role', 'promote', 'clinic'])('no sub-route /clinic/staff/:id/%s exists → 404', async (sub) => {
    expect((await call('PATCH', `/clinic/staff/${STAFF}/${sub}`, { role: 'clinic_admin', body: { role: 'super_admin' } })).status).toBe(404);
    expect(clinic.toggleStaff).not.toHaveBeenCalled();
  });

  it.each(['activate', 'deactivate'])('MASS ASSIGNMENT on %s: a body with role/clinicId/isActive is ignored; the service only gets (token clinic, id, fixed state)', async (action) => {
    clinic.toggleStaff.mockResolvedValue({ id: STAFF, fullName: 'N', isActive: action === 'activate' });
    const r = await call('PATCH', `/clinic/staff/${STAFF}/${action}`, { role: 'clinic_admin', body: { role: 'super_admin', clinicId: B, isActive: action !== 'activate' } });
    expect(r.status).toBe(200);
    expect(clinic.toggleStaff).toHaveBeenCalledTimes(1);
    expect(clinic.toggleStaff).toHaveBeenCalledWith(A, STAFF, action === 'activate');
    expect(clinic.toggleStaff.mock.calls[0]).toHaveLength(3);
  });

  it('a clinic id in the query string cannot redirect the operation to another clinic', async () => {
    clinic.toggleStaff.mockResolvedValue({ id: STAFF, fullName: 'N', isActive: false });
    await call('PATCH', `/clinic/staff/${STAFF}/deactivate?clinicId=${B}`, { role: 'clinic_admin' });
    expect(clinic.toggleStaff).toHaveBeenCalledWith(A, STAFF, false);
  });

  it('a clinic id in the create body cannot place the new user in another clinic', async () => {
    invites.createStaff.mockResolvedValue({ id: STAFF });
    await call('POST', '/clinic/staff?clinicId=' + B, { role: 'clinic_admin', body: { ...staff, clinicId: B } });
    expect(invites.createStaff.mock.calls[0][0]).toBe(A);
  });
});

describe('super_admin keeps the intended administrative capabilities', () => {
  it('can add staff of any role, including super_admin', async () => {
    invites.createStaff.mockResolvedValue({ id: STAFF });
    for (const role of ['super_admin', 'clinic_admin', 'dentist', 'receptionist', 'assistant']) {
      expect((await call('POST', '/clinic/staff', { role: 'super_admin', body: { ...staff, role } })).status).toBe(201);
    }
  });
  it.each(['activate', 'deactivate'])('can %s staff', async (action) => {
    clinic.toggleStaff.mockResolvedValue({ id: STAFF, fullName: 'N', isActive: action === 'activate' });
    expect((await call('PATCH', `/clinic/staff/${STAFF}/${action}`, { role: 'super_admin' })).status).toBe(200);
  });
  it('is still scoped to the clinic in its token (no implicit cross-clinic reach through these routes)', async () => {
    clinic.toggleStaff.mockResolvedValue({ id: STAFF, fullName: 'N', isActive: true });
    await call('PATCH', `/clinic/staff/${STAFF}/activate`, { role: 'super_admin', clinic: B });
    expect(clinic.toggleStaff).toHaveBeenCalledWith(B, STAFF, true);
  });
});

describe('dentist listing: GET /clinic/dentists', () => {
  it('is scoped to the caller\'s clinic from the token and returns the service rows unchanged', async () => {
    const rows = [{ id: 'd1', fullName: 'Dr A', role: 'dentist', specialization: null, phone: '1', email: 'a@x.test' }];
    clinic.getDentists.mockResolvedValue(rows);
    const r = await call('GET', '/clinic/dentists', { role: 'receptionist', clinic: B });
    expect(r.status).toBe(200);
    expect(clinic.getDentists).toHaveBeenCalledWith(B);
    expect(r.json?.data ?? r.json).toEqual(rows);
  });
  it('unauthenticated → 401', async () => {
    expect((await call('GET', '/clinic/dentists')).status).toBe(401);
    expect(clinic.getDentists).not.toHaveBeenCalled();
  });
});
