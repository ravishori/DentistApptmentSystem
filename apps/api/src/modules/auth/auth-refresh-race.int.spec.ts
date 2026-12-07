/**
 * Refresh-token rotation under CONCURRENCY, on a real PostgreSQL. Skipped unless TEST_DATABASE_URL is set, and it refuses any
 * database that is not clearly disposable (name contains test|tmp|disposable|e2e) or that is on port 5432.
 * Schema: baseline migration applied to the disposable database (see database/migrations/00000000000000_init).
 * Run: TEST_DATABASE_URL=postgresql://…:55432/dentalease_disposable_… npx jest auth-refresh-race
 *
 * Before the fix (reproduced 2026-12-05 on PG 18.6): findFirst → update(by id) → create let concurrent requests with one token each mint a
 * valid successor (19/20 trials, up to 5 live sessions). The fix is one conditional UPDATE inside a transaction (auth.service.ts).
 */
import { PrismaClient } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
function guard(u: string) {
  const x = new URL(u);
  if (x.port === '5432' || !['localhost', '127.0.0.1', '[::1]'].includes(x.hostname) || !/test|tmp|disposable|e2e/i.test(x.pathname)) {
    throw new Error('TEST_DATABASE_URL is not a local disposable database; refusing to run');
  }
}
const d = url ? describe : describe.skip;
if (url) assertTarget(url);                 // shared guard (src/test-support): refuses anything that is not a local 55432 disposable database, before any test runs
describeTargetGuard();

d('refresh-token rotation under concurrency (real PostgreSQL)', () => {
  let prisma: PrismaClient; let svc: AuthService; let clinicId: string; let userId: string;
  const cfg: Record<string, string> = { 'jwt.secret': 'test-access-secret-0123456789abcdef0123', 'jwt.refreshSecret': 'test-refresh-secret-0123456789abcdef01', 'jwt.expiresIn': '15m' };

  beforeAll(async () => {
    guard(url!);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    svc = new AuthService(prisma as any, new JwtService({}), { get: (k: string) => cfg[k] } as any, {} as any, {} as any);
    const sfx = Date.now();
    clinicId = (await prisma.clinic.create({ data: { name: 'rr', slug: `rr-${sfx}`, email: `rr-${sfx}@rr.test` } as any })).id;
    userId = (await prisma.user.create({ data: { clinicId, email: `rr-${sfx}@rr.test`, passwordHash: 'x', fullName: 'RR', role: 'clinic_admin' } as any })).id;
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.userSession.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.clinic.deleteMany({ where: { id: clinicId } });
    await prisma.$disconnect();
  });

  /** A fresh login-equivalent session: returns its refresh token. */
  const newSession = async () => {
    const jwt = new JwtService({});
    const t = jwt.sign({ sub: userId }, { secret: cfg['jwt.refreshSecret'], expiresIn: '30d', jwtid: `${Math.random()}` });
    await prisma.userSession.create({ data: { userId, clinicId, refreshToken: t, expiresAt: new Date(Date.now() + 86_400_000) } });
    return t;
  };
  const activeFor = () => prisma.userSession.count({ where: { userId, revokedAt: null, expiresAt: { gt: new Date() } } });

  const sessionsOf = () => prisma.userSession.findMany({ where: { userId } });
  const reset = () => prisma.userSession.deleteMany({ where: { userId } });

  it('normal refresh: one successor pair, original revoked, response contract unchanged', async () => {
    await reset(); const t = await newSession();
    const r: any = await svc.refresh(t);
    expect(Object.keys(r).sort()).toEqual(['accessToken', 'clinic', 'refreshToken', 'user']);
    expect(r.refreshToken).not.toBe(t);
    const all = await sessionsOf();
    expect(all).toHaveLength(2);
    expect(all.find((x) => x.refreshToken === t)!.revokedAt).not.toBeNull();
    expect(all.find((x) => x.refreshToken === r.refreshToken)!.revokedAt).toBeNull();
  });

  it('sequential reuse of a rotated token is rejected and creates nothing', async () => {
    await reset(); const t = await newSession();
    await svc.refresh(t);
    await expect(svc.refresh(t)).rejects.toThrow(/expired|Invalid/i);
    expect(await sessionsOf()).toHaveLength(2);
  });

  it('expired, revoked, malformed and foreign-signed tokens are rejected without side effects', async () => {
    await reset();
    const jwt = new JwtService({});
    const mk = async (over: { expiresAt?: Date; revokedAt?: Date | null }) => {
      const t = jwt.sign({ sub: userId }, { secret: cfg['jwt.refreshSecret'], expiresIn: '30d', jwtid: `${Math.random()}` });
      await prisma.userSession.create({ data: { userId, clinicId, refreshToken: t, expiresAt: over.expiresAt ?? new Date(Date.now() + 86_400_000), revokedAt: over.revokedAt ?? null } });
      return t;
    };
    const expired = await mk({ expiresAt: new Date(Date.now() - 1000) });
    const revoked = await mk({ revokedAt: new Date() });
    await expect(svc.refresh(expired)).rejects.toThrow(/expired/i);
    await expect(svc.refresh(revoked)).rejects.toThrow(/expired/i);
    await expect(svc.refresh('not-a-jwt')).rejects.toThrow(/Invalid/i);
    await expect(svc.refresh(jwt.sign({ sub: userId }, { secret: 'some-other-secret-0123456789abcdef012345' }))).rejects.toThrow(/Invalid/i);
    expect(await sessionsOf()).toHaveLength(2);   // nothing was created
  });

  it('unrelated sessions are untouched (same user, other device)', async () => {
    await reset(); const mine = await newSession(); const other = await newSession();
    await svc.refresh(mine);
    expect((await prisma.userSession.findUnique({ where: { refreshToken: other } }))!.revokedAt).toBeNull();
    await expect(svc.refresh(other)).resolves.toBeTruthy();   // still usable
  });

  it.each([2, 5, 10])('%i truly concurrent refreshes with ONE token: exactly one success, n-1 safe failures, one successor, original revoked', async (n) => {
    for (let trial = 0; trial < 15; trial++) {
      await reset(); const t = await newSession();
      const rs = await Promise.allSettled(Array.from({ length: n }, () => svc.refresh(t)));
      const ok = rs.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
      const failed = rs.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(n - 1);
      expect(failed.every((f) => f.reason?.status === 401 || /expired/i.test(String(f.reason?.message)))).toBe(true);
      const all = await sessionsOf();
      expect(all).toHaveLength(2);                                    // original + exactly one successor: no orphaned pair
      expect(all.find((x) => x.refreshToken === t)!.revokedAt).not.toBeNull();
      expect(all.filter((x) => x.revokedAt === null)).toHaveLength(1);
      expect(all.find((x) => x.revokedAt === null)!.refreshToken).toBe(ok[0].value.refreshToken);
      await expect(svc.refresh(t)).rejects.toThrow();                 // sequential reuse afterwards
    }
  });

  it('a failure while issuing the successor rolls the revocation back (no stranded user)', async () => {
    await reset(); const t = await newSession();
    const orig = (prisma.userSession as any).create;   // signing the successor refresh token fails inside the transaction (after the claim)
    const spy = jest.spyOn(JwtService.prototype, 'sign').mockImplementationOnce(() => 'a.b.c').mockImplementationOnce(() => { throw new Error('signing failed'); });
    await expect(svc.refresh(t)).rejects.toThrow();
    spy.mockRestore();
    const row = await prisma.userSession.findUnique({ where: { refreshToken: t } });
    expect(row!.revokedAt).toBeNull();                                // claim rolled back
    expect(await sessionsOf()).toHaveLength(1);
    expect(orig).toBeDefined();
    await expect(svc.refresh(t)).resolves.toBeTruthy();               // and the token still works afterwards
  });
});
