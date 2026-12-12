/**
 * E1 Phase 1: HTTP contract. EVIDENCE TYPE: real controllers, RolesGuard, ThrottlerGuard and the production ValidationPipe settings with
 * the REAL invitation service over the in-memory fake database (NOT PostgreSQL); authentication is simulated with `x-test-user`.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(60_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule, ThrottlerStorage } from '@nestjs/throttler';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ClinicController } from '../clinic/clinic.controller';
import { ClinicService } from '../clinic/clinic.service';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { StaffInvitationsController } from './staff-invitations.controller';
import { StaffInvitationsService, INVITATION_INVALID } from './staff-invitations.service';
import { InvitationDelivery } from './invitation-delivery';
import { makeInviteDb } from './staff-invitations.fakes';

const PW = 'Correct-Horse-Battery-9';
@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest(); const raw = req.headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const u = JSON.parse(String(raw)); req.user = u; req.clinicId = u.clinicId; return true;
  }
}

const db = makeInviteDb();
const clinicA = db.addClinic('Clinic A'); const clinicB = db.addClinic('Clinic B');
const adminA = db.addUser(clinicA.id, { role: 'clinic_admin' }); const adminB = db.addUser(clinicB.id, { role: 'clinic_admin' });
const sent: any[] = [];
const delivery: InvitationDelivery = { send: async (m: any) => { sent.push(m); return { queued: true }; } };
const auth: any = { issueSession: jest.fn(async (u: any, c: any) => ({ accessToken: 'at', user: { id: u.id, role: u.role }, clinic: { id: c.id } })) };
const svc = new StaffInvitationsService(db.prisma, auth, delivery);
const spy = { createStaff: jest.spyOn(svc, 'createStaff'), accept: jest.spyOn(svc, 'accept') };

let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
    controllers: [ClinicController, StaffInvitationsController],
    providers: [
      { provide: ClinicService, useValue: {} }, { provide: RevenueAccessService, useValue: { canView: jest.fn() } }, { provide: StaffInvitationsService, useValue: svc },
      { provide: APP_GUARD, useClass: ThrottlerGuard }, { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard },
    ],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1'); base = `${await app.getUrl()}/api/v1`;
});
afterAll(async () => { await app.close(); });
// Each test starts with empty rate-limit counters (so one test's calls cannot trip another's limit); the rate-limit tests then exceed the limit deliberately.
beforeEach(() => { const st: any = app.get(ThrottlerStorage); st.storage?.clear?.(); for (const t of Object.values(st.timeoutIds ?? {})) clearTimeout(t as any); });

const who = (role: string, c = clinicA, id = adminA.id) => JSON.stringify({ id, email: `${role}@x.test`, role, clinicId: c.id });
async function call(method: string, path: string, o: { role?: string; clinic?: typeof clinicA; actor?: string; body?: unknown } = {}) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(o.role ? { 'x-test-user': who(o.role, o.clinic, o.actor) } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  let json: any = null; try { json = await r.json(); } catch { /* empty */ }
  return { status: r.status, json };
}
const staff = (n: string, role = 'receptionist') => ({ fullName: `Staff ${n}`, email: `${n}@clinic.test`, phone: '9876543210', role });
const lastToken = () => sent[sent.length - 1].token as string;

describe('POST /clinic/staff (admin)', () => {
  it('clinic_admin -> 201 with a PENDING user and invitation info; no token in the response; clinic and actor from the token', async () => {
    const r = await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff('s1') });
    expect(r.status).toBe(201); expect(JSON.stringify(r.json)).not.toContain(lastToken());
    expect(spy.createStaff).toHaveBeenLastCalledWith(clinicA.id, adminA.id, expect.objectContaining({ email: 's1@clinic.test' }), expect.anything());
    expect(db.st.users.find((u) => u.email === 's1@clinic.test')).toMatchObject({ clinicId: clinicA.id, passwordHash: '', activatedAt: null });
  });
  it.each(['dentist', 'receptionist', 'assistant'])('%s cannot invite (403) and nothing is created', async (role) => {
    const n = db.st.users.length; expect((await call('POST', '/clinic/staff', { role, body: staff('x' + role) })).status).toBe(403); expect(db.st.users.length).toBe(n);
  });
  it('anonymous -> 401', async () => { expect((await call('POST', '/clinic/staff', { body: staff('anon') })).status).toBe(401); });
  it('only a super_admin may invite a super_admin (existing escalation rule preserved)', async () => {
    expect((await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff('esc', 'super_admin') })).status).toBe(403);
    expect((await call('POST', '/clinic/staff', { role: 'super_admin', body: staff('sup', 'super_admin') })).status).toBe(201);
  });
  it('mass assignment (clinicId, isActive, passwordHash, activatedAt, id) is ignored: the account is pending in the token clinic', async () => {
    const r = await call('POST', '/clinic/staff', { role: 'clinic_admin', body: { ...staff('mass'), clinicId: clinicB.id, isActive: false, passwordHash: 'x', activatedAt: '2020-01-01T00:00:00Z', id: adminB.id, emailVerified: true } });
    expect(r.status).toBe(201);
    expect(db.st.users.find((u) => u.email === 'mass@clinic.test')).toMatchObject({ clinicId: clinicA.id, isActive: true, passwordHash: '', activatedAt: null });
  });
  it('invalid input -> 400', async () => {
    expect((await call('POST', '/clinic/staff', { role: 'clinic_admin', body: { ...staff('bad'), email: 'nope' } })).status).toBe(400);
    expect((await call('POST', '/clinic/staff', { role: 'clinic_admin', body: { ...staff('bad2'), role: 'wizard' } })).status).toBe(400);
  });
});

describe('resend / revoke (admin)', () => {
  it('only clinic admins; cross-clinic -> 404; resend returns no token; revoke works and a second revoke is 404', async () => {
    await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff('rr') }); const uid = db.st.users.find((u) => u.email === 'rr@clinic.test')!.id;
    expect((await call('POST', `/clinic/staff/${uid}/invitation/resend`, { role: 'receptionist' })).status).toBe(403);
    expect((await call('POST', `/clinic/staff/${uid}/invitation/resend`, { role: 'clinic_admin', clinic: clinicB, actor: adminB.id })).status).toBe(404);
    expect((await call('POST', `/clinic/staff/${uid}/invitation/revoke`, { role: 'clinic_admin', clinic: clinicB, actor: adminB.id })).status).toBe(404);
    const re = await call('POST', `/clinic/staff/${uid}/invitation/resend`, { role: 'clinic_admin' }); expect(re.status).toBe(200); expect(JSON.stringify(re.json)).not.toContain(lastToken());
    expect((await call('POST', `/clinic/staff/${uid}/invitation/revoke`, { role: 'clinic_admin' })).status).toBe(200);
    expect((await call('POST', `/clinic/staff/${uid}/invitation/revoke`, { role: 'clinic_admin' })).status).toBe(404);
    expect((await call('POST', '/clinic/staff/not-a-uuid/invitation/revoke', { role: 'clinic_admin' })).status).toBe(400);
  });
});

describe('public: GET /auth/invitation/:token and POST /auth/invitation/accept', () => {
  it('GET is read-only and safe; accept activates with ONLY token + password; role/clinic/email/userId in the body are ignored', async () => {
    await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff('acc', 'dentist') }); const token = lastToken();
    const g = await call('GET', `/auth/invitation/${token}`); expect(g.status).toBe(200);
    expect(Object.keys(g.json.data ?? g.json).sort()).toEqual(['clinicName', 'expiresAt', 'fullName', 'role']);
    expect(db.st.invitations.find((i) => i.userId === db.st.users.find((u) => u.email === 'acc@clinic.test')!.id && i.consumedAt === null)).toBeDefined();   // GET did not consume
    const a = await call('POST', '/auth/invitation/accept', { body: { token, password: PW, role: 'super_admin', clinicId: clinicB.id, email: 'evil@x.test', userId: adminB.id, activatedAt: 'x' } });
    expect(a.status).toBe(200);
    const u = db.st.users.find((x) => x.email === 'acc@clinic.test')!;
    expect(u).toMatchObject({ role: 'dentist', clinicId: clinicA.id }); expect(u.activatedAt).toBeInstanceOf(Date);
    expect(spy.accept).toHaveBeenLastCalledWith(token, PW, expect.anything());                       // the service received ONLY token + password (+ audit context)
    expect(db.st.users.find((x) => x.id === adminB.id)!.passwordHash).toBe('$2a$12$x');             // the user id in the body did not redirect the activation
  });
  it('invalid, expired, consumed and revoked invitations give the SAME status and body', async () => {
    const mk = async (n: string) => { await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff(n) }); return { token: lastToken(), inv: () => db.st.invitations[db.st.invitations.length - 1] }; };
    const expired = await mk('e1'); expired.inv().expiresAt = new Date(Date.now() - 1000);
    const consumed = await mk('e2'); consumed.inv().consumedAt = new Date();
    const revoked = await mk('e3'); revoked.inv().revokedAt = new Date();
    const results: any[] = [];
    for (const t of ['B'.repeat(43), 'junk', expired.token, consumed.token, revoked.token]) {
      const g = await call('GET', `/auth/invitation/${t}`); results.push(g.status, JSON.stringify(g.json.error?.message ?? g.json.message));
    }
    expect(new Set(results.filter((_, i) => i % 2 === 0))).toEqual(new Set([404]));
    expect(new Set(results.filter((_, i) => i % 2 === 1)).size).toBe(1); expect(results[1]).toContain(INVITATION_INVALID);
    const p = await call('POST', '/auth/invitation/accept', { body: { token: expired.token, password: PW } }); expect(p.status).toBe(404);
  });
  it('validation: missing/non-string fields and weak passwords -> 400', async () => {
    expect((await call('POST', '/auth/invitation/accept', { body: {} })).status).toBe(400);
    expect((await call('POST', '/auth/invitation/accept', { body: { token: 5, password: PW } })).status).toBe(400);
    expect((await call('POST', '/auth/invitation/accept', { body: { token: 'B'.repeat(43), password: 'short' } })).status).toBe(400);
  });
  it('rate limiting is enforced on the public accept route (429 within one minute of rapid calls)', async () => {
    const seen = new Set<number>(); for (let i = 0; i < 25; i++) seen.add((await call('POST', '/auth/invitation/accept', { body: { token: 'C'.repeat(43), password: PW } })).status);
    expect(seen.has(429)).toBe(true);
  });
  it('rate limiting is enforced on resend (limit 3 per minute)', async () => {
    await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff('rl') }); const uid = db.st.users.find((u) => u.email === 'rl@clinic.test')!.id;
    const codes: number[] = []; for (let i = 0; i < 6; i++) codes.push((await call('POST', `/clinic/staff/${uid}/invitation/resend`, { role: 'clinic_admin' })).status);
    expect(codes).toContain(429);
  });
});

describe('GET /clinic/staff (roster with invitation status)', () => {
  it('admins see their own clinic only, with safe columns and the latest invitation status; no token or hash anywhere', async () => {
    await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff('roster') });
    const r = await call('GET', '/clinic/staff', { role: 'clinic_admin' }); expect(r.status).toBe(200);
    const rows: any[] = r.json.data ?? r.json; const me = rows.find((x) => x.email === 'roster@clinic.test');
    expect(me).toMatchObject({ role: 'receptionist', accountState: 'pending', invitation: { status: 'pending', sendCount: 1 } });
    expect(rows.every((x) => x.id && !('passwordHash' in x) && !('clinicId' in x))).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/tokenHash|passwordHash/); expect(JSON.stringify(rows)).not.toContain(lastToken());
    const other: any[] = (await call('GET', '/clinic/staff', { role: 'clinic_admin', clinic: clinicB, actor: adminB.id })).json.data ?? [];
    expect(other.some((x) => x.email === 'roster@clinic.test')).toBe(false);
  });
  it('shows revoked / expired / accepted states', async () => {
    const mk = async (n: string) => { await call('POST', '/clinic/staff', { role: 'clinic_admin', body: staff(n) }); return db.st.users.find((u) => u.email === `${n}@clinic.test`)!; };
    const a = await mk('s-rev'); await call('POST', `/clinic/staff/${a.id}/invitation/revoke`, { role: 'clinic_admin' });
    const b = await mk('s-exp'); db.st.invitations.filter((i) => i.userId === b.id).forEach((i) => { i.expiresAt = new Date(Date.now() - 1000); });
    const c = await mk('s-acc'); await call('POST', '/auth/invitation/accept', { body: { token: lastToken(), password: PW } });
    const g = await call('GET', '/clinic/staff', { role: 'clinic_admin' }); const rows: any[] = g.json.data ?? g.json;
    const st = (e: string) => rows.find((x) => x.email === `${e}@clinic.test`);
    expect(st('s-rev').invitation.status).toBe('revoked'); expect(st('s-exp').invitation.status).toBe('expired'); expect(st('s-acc')).toMatchObject({ accountState: 'active', invitation: { status: 'accepted' } });
  });
  it('other roles -> 403, anonymous -> 401', async () => {
    for (const role of ['dentist', 'receptionist', 'assistant']) expect((await call('GET', '/clinic/staff', { role })).status).toBe(403);
    expect((await call('GET', '/clinic/staff')).status).toBe(401);
  });
});
