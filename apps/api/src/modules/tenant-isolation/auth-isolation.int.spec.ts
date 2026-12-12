/**
 * SEC-03 / RG-03, phase 3A: tenant isolation through the REAL authentication stack on a REAL PostgreSQL database, over HTTP.
 * Unlike phi-isolation.int.spec.ts (identity via an `x-test-user` header) every request here carries a genuine signed JWT and goes through:
 *   TenantMiddleware (real) -> JwtAuthGuard + passport JwtStrategy (real, real user lookup in PostgreSQL) -> TenantIsolationGuard (real)
 *   -> RolesGuard -> PermissionsGuard -> real controllers/services/Prisma.
 * Stubbed (no Redis in the disposable stack): CacheService (in-memory, same get/set contract) and TokenBlacklistService (in-memory).
 * NOT exercised: AuthService login/refresh (tokens are minted with the same payload shape and the same JwtService), throttling, the app's
 * global prefix of `v1/auth/*` middleware exclusions, any browser, any production system.
 *
 * Skipped unless TEST_DATABASE_URL is set. Use ONLY a disposable database on 127.0.0.1:55432 (never port 5432, never dentalease_db).
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(180_000);

import { MiddlewareConsumer, Module, NestModule, INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../cache/cache.service';
import { TokenBlacklistService } from '../../cache/token-blacklist.service';
import { TenantMiddleware } from '../../common/middleware/tenant.middleware';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantIsolationGuard } from '../../common/guards/tenant-isolation.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { PatientsController } from '../patients/patients.controller';
import { PatientsService } from '../patients/patients.service';
import { AppointmentsController } from '../appointments/appointments.controller';
import { AppointmentsService } from '../appointments/appointments.service';
import { SlotsService } from '../appointments/slots.service';
import { EhrController } from '../ehr/ehr.controller';
import { EhrService } from '../ehr/ehr.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';
import { MemoryCache } from '../../test-support/jwt-harness';
import { fingerprint as sharedFingerprint, changed } from '../../test-support/db-fingerprint';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard();

const SECRET = 'sec03-auth-iso-access-secret-' + 'Zx9QwErTy'.repeat(4);
const OTHER_SECRET = 'attacker-chosen-secret-' + 'Aa1Bb2Cc3'.repeat(4);

const cache = new MemoryCache();
const revoked = new Set<string>(); const userRevokedAt = new Map<string, number>();
const blacklist = { isRevoked: async (t: string) => revoked.has(t), getUserRevocationTime: async (u: string) => userRevokedAt.get(u) ?? null };

let prisma: PrismaClient; let patientsSvc: PatientsService; let apptSvc: AppointmentsService; let slotsSvc: SlotsService; let ehrSvc: EhrService;
const emitter: any = { emit: jest.fn(), emitAsync: jest.fn() };

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
  controllers: [PatientsController, AppointmentsController, EhrController],
  providers: [
    JwtStrategy,
    { provide: ConfigService, useValue: { get: (k: string) => (k === 'jwt.secret' ? SECRET : undefined) } },
    { provide: PrismaService, useFactory: () => prisma },
    { provide: CacheService, useValue: cache },
    { provide: TokenBlacklistService, useValue: blacklist },
    { provide: EventEmitter2, useValue: emitter },
    { provide: PatientsService, useFactory: () => patientsSvc },
    { provide: AppointmentsService, useFactory: () => apptSvc },
    { provide: SlotsService, useFactory: () => slotsSvc },
    { provide: EhrService, useFactory: () => ehrSvc },
    TenantMiddleware,
    // same order as AppModule: JwtAuthGuard, TenantIsolationGuard, RolesGuard, PermissionsGuard
    { provide: APP_GUARD, useClass: JwtAuthGuard }, { provide: APP_GUARD, useClass: TenantIsolationGuard },
    { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
class AuthHarnessModule implements NestModule {
  configure(consumer: MiddlewareConsumer) { consumer.apply(TenantMiddleware).forRoutes('*'); }   // as AppModule.configure (no exclusions needed for these routes)
}

type Role = 'admin' | 'dentist' | 'reception';
const ROLE: Record<Role, string> = { admin: 'clinic_admin', dentist: 'dentist', reception: 'receptionist' };

d('SEC-03 phase 3A: tenant isolation through real JWT authentication (TenantMiddleware + JwtStrategy + guards) on PostgreSQL', () => {
  let app: INestApplication; let base: string; const jwt = new JwtService({}); const tag = Date.now().toString(36);
  interface Clinic { id: string; mark: string; slug: string; users: Record<Role, string>; patient: string; patient2: string; appt: string; visit: string; slot: string; }
  const mk = (m: string): Clinic => ({ id: '', mark: `${m}${tag}`, slug: `${m.toLowerCase()}${tag}`, users: {} as any, patient: '', patient2: '', appt: '', visit: '', slot: '' });
  const A = mk('ZAUTHALPHA'); const B = mk('ZAUTHBRAVO'); const C = mk('ZAUTHCLOSED');   // C: deactivated clinic
  const monday = (() => { const x = new Date(); x.setUTCDate(x.getUTCDate() + 14); while (x.getUTCDay() !== 1) x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); })();

  const claims = (c: Clinic, role: Role, over: Record<string, unknown> = {}) => ({ sub: c.users[role], email: `${role}.${c.slug}@auth.test`, role: ROLE[role], clinicId: c.id, clinicSlug: c.slug, clinicName: c.mark, ...over });
  const tok = (c: Clinic, role: Role, over: Record<string, unknown> = {}, o: { secret?: string; expiresIn?: string | number } = {}) =>
    jwt.sign(claims(c, role, over), { secret: o.secret ?? SECRET, expiresIn: o.expiresIn ?? '15m' } as any);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

  async function call(token: string | undefined, method: string, path: string, body?: unknown, extra: Record<string, string> = {}, rawAuth?: string) {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...extra };
    const auth = rawAuth ?? (token ? `Bearer ${token}` : undefined); if (auth) headers.authorization = auth;
    const r = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(10_000), method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let json: any = null; try { json = await r.json(); } catch { /* empty */ }
    return { status: r.status, json, data: json && typeof json === 'object' && 'data' in json ? json.data : json };
  }
  const q = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const fingerprint = (clinicId: string) => sharedFingerprint(prisma, clinicId);
  const needles = () => [B.mark, B.id, B.patient, B.patient2, B.appt, B.visit, B.slot, ...Object.values(B.users)];
  const leaks = (j: unknown) => { const s = JSON.stringify(j ?? ''); return needles().filter((n) => n && s.includes(n)); };
  let fpB0: Record<string, string>; let fpC0: Record<string, string>;

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    patientsSvc = new PatientsService(prisma as any, cache as any); apptSvc = new AppointmentsService(prisma as any, cache as any, emitter);
    slotsSvc = new SlotsService(prisma as any, cache as any); ehrSvc = new EhrService(prisma as any);

    for (const [c, isActive] of [[A, true], [B, true], [C, false]] as const) {
      c.id = (await prisma.clinic.create({ data: { name: c.mark, slug: c.slug, email: `${c.slug}@auth.test`, isActive } as any })).id;
      for (const role of ['admin', 'dentist', 'reception'] as Role[]) {
        c.users[role] = (await prisma.user.create({ data: { clinicId: c.id, email: `${role}.${c.slug}@auth.test`, passwordHash: 'x', fullName: `${role} ${c.mark}`, role: ROLE[role], activatedAt: new Date() } as any })).id;
      }
    }
    const mod = await Test.createTestingModule({ imports: [AuthHarnessModule] }).compile();
    app = mod.createNestApplication({ logger: ['error'] });
    app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, '127.0.0.1'); base = `${await app.getUrl()}/api/v1`;
  });
  afterAll(async () => { if (app) { (app.getHttpServer() as any).closeAllConnections?.(); await app.close(); } if (prisma) await prisma.$disconnect(); });

  async function seed(c: Clinic, n: string) {
    const must = (w: string, r: { status: number; data: any; json?: any }) => { if (![200, 201].includes(r.status)) throw new Error(`seed ${c.mark} ${w}: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`); return r.data; };
    c.patient = must('patient', await call(tok(c, 'reception'), 'POST', '/patients', { fullName: `Patient One ${c.mark}`, phone: `+9100000${n}1`, waOptIn: false })).id;
    c.patient2 = must('patient2', await call(tok(c, 'reception'), 'POST', '/patients', { fullName: `Patient Two ${c.mark}`, phone: `+9100000${n}2`, waOptIn: false })).id;
    must('slots', await call(tok(c, 'admin'), 'POST', '/appointments/slots/generate', { dentistId: c.users.dentist, date: monday, workStart: '09:00', workEnd: '11:00', slotDuration: 30 }));
    c.slot = (await q(`select id::text from appointment_slots where clinic_id=$1::uuid order by start_time limit 1 offset 3`, c.id))[0].id;
    c.appt = must('appt', await call(tok(c, 'reception'), 'POST', '/appointments', { patientId: c.patient, dentistId: c.users.dentist, date: monday, startTime: '09:00', type: 'consultation' })).id;
    c.visit = must('visit', await call(tok(c, 'dentist'), 'POST', `/patients/${c.patient}/ehr/visits`, { dentistId: c.users.dentist, visitDate: monday, chiefComplaint: `Pain ${c.mark}` })).id;
  }

  it('seeds clinics A, B (and a deactivated clinic C) through authenticated requests', async () => {
    await seed(A, '81'); await seed(B, '82');
    expect(await q(`select count(*)::int n from patients where clinic_id=$1::uuid`, A.id)).toEqual([{ n: 2 }]);
    fpB0 = await fingerprint(B.id); fpC0 = await fingerprint(C.id);
    expect(Object.keys(fpB0).length).toBeGreaterThan(10);
  });

  describe('positive controls: genuine tokens work, each clinic sees only itself', () => {
    it.each([['A', () => A, () => B], ['B', () => B, () => A]] as const)('clinic %s token: lists own patients, reads own records, sees nothing of the other clinic', async (_n, own, other) => {
      const o = own(); const x = other();
      const l = await call(tok(o, 'reception'), 'GET', '/patients'); expect(l.status).toBe(200);
      const ids = (l.data.items ?? l.data).map((p: any) => p.id); expect(new Set(ids)).toEqual(new Set([o.patient, o.patient2]));
      expect(JSON.stringify(l.json)).not.toContain(x.mark);
      expect((await call(tok(o, 'reception'), 'GET', `/patients/${o.patient}`)).status).toBe(200);
      expect((await call(tok(o, 'reception'), 'GET', `/appointments/${o.appt}`)).status).toBe(200);
      expect((await call(tok(o, 'dentist'), 'GET', `/patients/${o.patient}/ehr/visits/${o.visit}`)).status).toBe(200);
    });
  });

  describe('valid clinic-A tokens against clinic-B records (real tenant resolution)', () => {
    const cases: Array<[string, Role, string, (c: Clinic) => string, unknown?]> = [
      ['GET patient', 'reception', 'GET', (c) => `/patients/${c.patient}`],
      ['PATCH patient', 'reception', 'PATCH', (c) => `/patients/${c.patient2}`, { city: 'hijacked' }],
      ['GET appointment', 'reception', 'GET', (c) => `/appointments/${c.appt}`],
      ['PATCH appointment status', 'reception', 'PATCH', (c) => `/appointments/${c.appt}/status`, { status: 'confirmed' }],
      ['PATCH slot block', 'admin', 'PATCH', (c) => `/appointments/slots/${c.slot}/block`, { reason: 'hijacked' }],
      ['GET visit', 'dentist', 'GET', (c) => `/patients/${c.patient}/ehr/visits/${c.visit}`],
      ['PATCH visit', 'dentist', 'PATCH', (c) => `/patients/${c.patient}/ehr/visits/${c.visit}`, { clinicalNotes: 'hijacked' }],
      ['GET chart', 'dentist', 'GET', (c) => `/patients/${c.patient}/ehr/chart`],
    ];
    it.each(cases.map((c) => [c[0], c[1], c[2], c[3], c[4] ?? null] as const))('%s -> 404 and nothing disclosed', async (_n, role, method, path, body) => {   // always 5 columns: a shorter row makes jest treat the 5th parameter as a done-callback and hang
      const r = await call(tok(A, role), method, path(B), body ?? undefined); expect(r.status).toBe(404); expect(leaks(r.json)).toEqual([]);
    });
    it('lists and ?clinicId=<B> / body clinicId tampering stay in clinic A', async () => {
      for (const p of ['/patients', `/patients?clinicId=${B.id}`, `/appointments?clinicId=${B.id}`, `/patients?search=${B.mark}&clinicId=${B.id}`]) {
        const r = await call(tok(A, 'reception'), 'GET', p); expect(r.status).toBe(200); expect(leaks(r.json)).toEqual([]);
      }
      const r = await call(tok(A, 'reception'), 'POST', '/patients', { fullName: `Tamper ${tag}`, phone: '+91000008999', clinicId: B.id });
      expect(r.status).toBe(201); expect((await q(`select clinic_id::text c from patients where id=$1::uuid`, r.data.id))[0].c).toBe(A.id);
    });
    it('headers that look like tenant selectors are ignored (x-clinic-id, x-tenant-id, origin, host-style)', async () => {
      for (const h of [{ 'x-clinic-id': B.id }, { 'x-tenant-id': B.id }, { 'x-clinic-slug': B.slug }, { origin: `https://${B.slug}.example.test` }] as Array<Record<string, string>>) {
        const r = await call(tok(A, 'reception'), 'GET', '/patients', undefined, h); expect(r.status).toBe(200); expect(leaks(r.json)).toEqual([]);
      }
    });
  });

  describe('forged, mismatched and invalid credentials: 401 and no data, no write', () => {
    const own = () => `/patients/${B.patient}`;
    const expect401 = async (token: string | undefined, rawAuth?: string, path = own()) => {
      const r = await call(token, 'GET', path, undefined, {}, rawAuth); expect(r.status).toBe(401); expect(leaks(r.json)).toEqual([]);
    };
    it('no token / empty bearer / wrong scheme / garbage', async () => {
      await expect401(undefined); await expect401(undefined, 'Bearer '); await expect401(undefined, 'Bearer not.a.jwt'); await expect401(undefined, `Basic ${tok(B, 'reception')}`);
      // the scheme is case-insensitive (RFC 7235): a lower-case `bearer` with B's OWN valid token is B's own request, not an attack
      expect((await call(undefined, 'GET', own(), undefined, {}, `bearer ${tok(B, 'reception')}`)).status).toBe(200);
    });
    it('token signed with the wrong secret claiming clinic B (or A) is rejected', async () => {
      await expect401(tok(B, 'reception', {}, { secret: OTHER_SECRET })); await expect401(tok(A, 'reception', {}, { secret: OTHER_SECRET }), undefined, `/patients/${A.patient}`);
    });
    it('alg=none token claiming clinic B is rejected', async () => {
      const t = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ ...claims(B, 'reception'), iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 900 })}.`;
      await expect401(t);
    });
    it('payload tampering: A\'s genuine token with the payload swapped to clinic B / B\'s user / admin role (signature kept) is rejected', async () => {
      const [h, p, s] = tok(A, 'reception').split('.'); const pay = JSON.parse(Buffer.from(p, 'base64url').toString());
      for (const over of [{ clinicId: B.id }, { sub: B.users.reception, clinicId: B.id }, { role: 'super_admin' }]) await expect401(`${h}.${b64({ ...pay, ...over })}.${s}`);
    });
    it('expired token is rejected', async () => { await expect401(tok(B, 'reception', {}, { expiresIn: -60 })); });
    it('correctly signed token whose clinic claim disagrees with the user\'s clinic is rejected (S1-A): A user claiming B, B user claiming A', async () => {
      await expect401(tok(A, 'reception', { clinicId: B.id }));
      await expect401(tok(B, 'reception', { clinicId: A.id }), undefined, `/patients/${A.patient}`);
      await expect401(tok(A, 'reception', { sub: B.users.reception }), undefined, `/patients/${B.patient}`);          // A's clinic claim with B's user id
      await expect401(tok(A, 'reception', { clinicId: undefined }));                                                  // no clinic claim at all
      await expect401(tok(A, 'reception', { sub: '00000000-0000-4000-8000-000000000000' }));                         // unknown user
    });
    it('correctly signed token for a clinic that does not exist: 401', async () => {
      await expect401(tok(A, 'reception', { clinicId: '00000000-0000-4000-8000-0000000000aa' }));
    });
    it('a deactivated user and a revoked token are refused (exercised on clinic A own user so clinic B stays untouched)', async () => {
      const P = `/patients/${A.patient}`; const u = A.users.reception;
      const t = tok(A, 'reception'); revoked.add(t); await expect401(t, undefined, P); revoked.delete(t);
      userRevokedAt.set(u, Date.now() + 60_000); await expect401(tok(A, 'reception'), undefined, P); userRevokedAt.delete(u);
      await prisma.user.update({ where: { id: u }, data: { isActive: false } });
      try { await expect401(tok(A, 'reception'), undefined, P); } finally { await prisma.user.update({ where: { id: u }, data: { isActive: true } }); }
      expect((await call(tok(A, 'reception'), 'GET', P)).status).toBe(200);                                           // control: restored
    });
    it('a role claim in the token is ignored: the role comes from the database (A dentist claiming clinic_admin cannot generate slots)', async () => {
      const r = await call(tok(A, 'dentist', { role: 'clinic_admin' }), 'POST', '/appointments/slots/generate', { dentistId: A.users.dentist, date: monday, workStart: '14:00', workEnd: '15:00', slotDuration: 30 });
      expect(r.status).toBe(403);
      const s = await call(tok(A, 'reception', { role: 'super_admin' }), 'POST', '/appointments/slots/generate', { dentistId: A.users.dentist, date: monday, workStart: '14:00', workEnd: '15:00', slotDuration: 30 });
      expect(s.status).toBe(403);
      expect((await q(`select count(*)::int n from appointment_slots where clinic_id=$1::uuid and slot_date=$2::date and left(start_time::text,2)='14'`, A.id, monday))[0].n).toBe(0);
    });
  });

  describe('TenantMiddleware (verifies the token before any tenant lookup) and the deactivated clinic', () => {
    it('a valid token of a deactivated clinic is refused with 403 and writes nothing', async () => {
      const u = await prisma.user.findFirst({ where: { clinicId: C.id } });
      const r = await call(tok(C, 'reception'), 'GET', '/patients'); expect(u).toBeTruthy(); expect(r.status).toBe(403); expect(JSON.stringify(r.json)).not.toContain('Patient');
    });
    it('REGRESSION (3B): forged tokens naming a deactivated, an active or an unknown clinic get the IDENTICAL 401 and trigger no clinic lookup and no cache write', async () => {
      const ghost = '00000000-0000-4000-8000-0000000000bb';
      const forged = (cid: string, secret = OTHER_SECRET) => jwt.sign({ sub: A.users.reception, role: 'receptionist', clinicId: cid }, { secret, expiresIn: '5m' });
      const unsigned = (cid: string) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: A.users.reception, clinicId: cid, exp: Math.floor(Date.now() / 1000) + 300 })}.`;
      const expiredReal = (cid: string) => jwt.sign({ sub: A.users.reception, role: 'receptionist', clinicId: cid }, { secret: SECRET, expiresIn: -60 });
      await cache.del(CacheService.keys.clinicProfile(C.id)); await cache.del(CacheService.keys.clinicProfile(ghost));
      const spy = jest.spyOn(prisma.clinic, 'findUnique');
      try {
        const seen = new Set<string>();
        for (const mint of [forged, (c: string) => forged(c, SECRET + 'x'), unsigned, expiredReal]) {
          for (const cid of [C.id, B.id, ghost]) {
            const r = await call(mint(cid), 'GET', '/patients'); expect(r.status).toBe(401); expect(leaks(r.json)).toEqual([]);
            seen.add(JSON.stringify({ status: r.status, message: r.json?.message ?? r.json?.error?.message ?? r.json }));
          }
        }
        expect(seen.size).toBe(1);                                                    // byte-identical answer whatever clinic is claimed
        expect(spy).not.toHaveBeenCalled();                                           // no tenant lookup was triggered by an unverified claim
        expect(await cache.get(CacheService.keys.clinicProfile(C.id))).toBeNull();   // and nothing was cached for it
        expect(await cache.get(CacheService.keys.clinicProfile(ghost))).toBeNull();
      } finally { spy.mockRestore(); }
    });
    it('legitimate resolution after authentication is unchanged: a VERIFIED token loads its clinic (cached once), an active clinic works, a deactivated clinic gets 403, a cancelled subscription gets 403', async () => {
      await cache.del(CacheService.keys.clinicProfile(A.id));
      const spy = jest.spyOn(prisma.clinic, 'findUnique');
      try {
        expect((await call(tok(A, 'reception'), 'GET', '/patients')).status).toBe(200);
        expect((await call(tok(A, 'reception'), 'GET', '/patients')).status).toBe(200);
        expect(spy).toHaveBeenCalledTimes(1);                                         // loaded after verification, then served from the cache
        expect(await cache.get(CacheService.keys.clinicProfile(A.id))).toMatchObject({ id: A.id, isActive: true });
      } finally { spy.mockRestore(); }
      expect((await call(tok(C, 'reception'), 'GET', '/patients')).status).toBe(403);
      const D = await prisma.clinic.create({ data: { name: `ZAUTHCANC${tag}`, slug: `zauthcanc${tag}`, email: `zauthcanc${tag}@auth.test`, subStatus: 'cancelled' } as any });
      const du = await prisma.user.create({ data: { clinicId: D.id, email: `r.zauthcanc${tag}@auth.test`, passwordHash: 'x', fullName: 'r', role: 'receptionist', activatedAt: new Date() } as any });
      const r = await call(jwt.sign({ sub: du.id, email: du.email, role: 'receptionist', clinicId: D.id, clinicSlug: D.slug, clinicName: D.name }, { secret: SECRET, expiresIn: '5m' }), 'GET', '/patients');
      expect(r.status).toBe(403);
    });
    it('the middleware cache holds the clinic profile only (id, flags, name, slug) and a stale "active" entry cannot widen access to another clinic', async () => {
      const key = CacheService.keys.clinicProfile(B.id); const cached: any = await cache.get(key);
      expect(cached).toBeTruthy(); expect(Object.keys(cached).sort()).toEqual(['id', 'isActive', 'name', 'slug', 'subStatus']);
      expect((await call(tok(A, 'reception'), 'GET', `/patients/${B.patient}`)).status).toBe(404);
    });
  });

  it('FOREIGN ROWS UNCHANGED: every row of clinic B and of deactivated clinic C is byte-identical after every attempt above made as/for other identities', async () => {
    // B was also used by its own legitimate positive controls (reads only), so B must be unchanged too.
    expect(changed(fpB0, await fingerprint(B.id))).toEqual([]);
    expect(changed(fpC0, await fingerprint(C.id))).toEqual([]);
  });
});
