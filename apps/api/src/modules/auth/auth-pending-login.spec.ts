/**
 * E1 Phase 1: login hardening for pending (not yet activated) accounts. EVIDENCE TYPE: in-memory persistence fake, real bcrypt and
 * real JWT signing (NOT PostgreSQL). Existing lockout behaviour for activated accounts is pinned alongside.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(60_000);

import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';

const CFG: Record<string, string> = { 'jwt.secret': 'test-access-secret-' + 'a1B2c3D4'.repeat(4), 'jwt.refreshSecret': 'test-refresh-secret-' + 'Z9y8X7w6'.repeat(4), 'jwt.expiresIn': '15m' };
const clinic = { id: 'c1', slug: 'demo', name: 'Demo', plan: 'starter', subStatus: 'trial' };
const clinics: Record<string, any> = { c1: clinic, c2: { id: 'c2', slug: 'other', name: 'Other', plan: 'starter', subStatus: 'trial' } };
const PW = 'Correct-Horse-Battery-9';

function setup(users: any[]) {
  const sessions: any[] = []; const updates: any[] = []; const queries: any[] = [];
  const prisma: any = {
    user: {
      findMany: async (args: any) => { queries.push(args); const { where, take } = args;
        return users.filter((x) => x.email === where.email && x.passwordHash !== where.passwordHash.not && (x.activatedAt ?? null) !== where.activatedAt.not && (!where.clinic || clinics[x.clinicId].slug === where.clinic.slug)).slice(0, take ?? 99).map((u) => ({ ...u, clinic: clinics[u.clinicId] })); },
      update: async ({ where, data }: any) => { updates.push({ where, data }); return Object.assign(users.find((u) => u.id === where.id), data); },
    },
    userSession: { create: async ({ data }: any) => { sessions.push(data); return data; } },
  };
  const svc = new AuthService(prisma, new JwtService({}), { get: (k: string) => CFG[k] } as any, {} as any, { revoke: jest.fn(), revokeAllForUser: jest.fn() } as any);
  return { svc, users, sessions, updates, queries };
}
const base = (o: Record<string, unknown>) => ({ id: 'u', clinicId: 'c1', email: 'u@x.test', role: 'receptionist', fullName: 'U', isActive: true, failedLoginCount: 0, lockedUntil: null, ...o });
const msg = async (p: Promise<unknown>) => { const e: any = await p.catch((x) => x); expect(e).toBeInstanceOf(UnauthorizedException); return e.message as string; };

describe('login: pending and unactivated accounts', () => {
  it('a pending account (empty hash, activatedAt null) is refused with the generic message, even with an empty or guessed password', async () => {
    const t = setup([base({ passwordHash: '', activatedAt: null })]);
    expect(await msg(t.svc.login({ email: 'u@x.test', password: PW } as any))).toBe('Invalid credentials');
    expect(await msg(t.svc.login({ email: 'u@x.test', password: '' } as any))).toBe('Invalid credentials');
    expect(t.sessions).toHaveLength(0);
  });
  it('eight attempts never increment failedLoginCount or lock a pending account (no lock-out abuse)', async () => {
    const t = setup([base({ passwordHash: '', activatedAt: null })]);
    for (let i = 0; i < 8; i++) await msg(t.svc.login({ email: 'u@x.test', password: 'guess-' + i } as any));
    expect(t.updates).toHaveLength(0); expect(t.users[0]).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
  });
  it('an empty password hash is rejected even when activatedAt is set; a valid hash with activatedAt null is rejected too', async () => {
    const hash = await bcrypt.hash(PW, 12);
    const t = setup([base({ id: 'a', email: 'a@x.test', passwordHash: '', activatedAt: new Date() }), base({ id: 'b', email: 'b@x.test', passwordHash: hash, activatedAt: null })]);
    expect(await msg(t.svc.login({ email: 'a@x.test', password: PW } as any))).toBe('Invalid credentials');
    expect(await msg(t.svc.login({ email: 'b@x.test', password: PW } as any))).toBe('Invalid credentials');
    expect(t.updates).toHaveLength(0);
  });
  it('the response for a pending account is identical to the response for a wrong password', async () => {
    const hash = await bcrypt.hash(PW, 12);
    const t = setup([base({ id: 'p', email: 'p@x.test', passwordHash: '', activatedAt: null }), base({ id: 'v', email: 'v@x.test', passwordHash: hash, activatedAt: new Date() })]);
    expect(await msg(t.svc.login({ email: 'p@x.test', password: 'x'.repeat(12) } as any))).toBe(await msg(t.svc.login({ email: 'v@x.test', password: 'wrong-password-1' } as any)));
  });
});

describe('login: activated accounts are unchanged', () => {
  it('an activated account signs in (tokens issued, counters reset, lastLoginAt set)', async () => {
    const t = setup([base({ passwordHash: await bcrypt.hash(PW, 12), activatedAt: new Date(), failedLoginCount: 2 })]);
    const out: any = await t.svc.login({ email: 'u@x.test', password: PW } as any);
    expect(out.accessToken).toBeTruthy(); expect(out.refreshToken).toBeTruthy(); expect(t.sessions).toHaveLength(1);
    expect(t.users[0]).toMatchObject({ failedLoginCount: 0, lockedUntil: null }); expect(t.users[0].lastLoginAt).toBeInstanceOf(Date);
  });
  it('existing lockout: 5 wrong passwords lock an activated account for 15 minutes; a locked account is refused even with the right password', async () => {
    const t = setup([base({ passwordHash: await bcrypt.hash(PW, 12), activatedAt: new Date() })]);
    for (let i = 0; i < 5; i++) expect(await msg(t.svc.login({ email: 'u@x.test', password: 'wrong-' + i + 'xxxxxx' } as any))).toBe('Invalid credentials');
    expect(t.users[0].failedLoginCount).toBe(5); expect(+t.users[0].lockedUntil - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(await msg(t.svc.login({ email: 'u@x.test', password: PW } as any))).toMatch(/locked/i);
  });
  it('a deactivated activated account is still refused with the existing message', async () => {
    const t = setup([base({ passwordHash: await bcrypt.hash(PW, 12), activatedAt: new Date(), isActive: false })]);
    expect(await msg(t.svc.login({ email: 'u@x.test', password: PW } as any))).toBe('Account deactivated');
  });
});


describe('S1-A: login resolves eligible accounts only', () => {
  const act = async (o: Record<string, unknown>) => base({ passwordHash: await bcrypt.hash(PW, 12), activatedAt: new Date(), ...o });
  it('the query asks only for accounts with a non-empty hash and a non-null activatedAt (query shape pinned)', async () => {
    const t = setup([await act({})]); await t.svc.login({ email: 'u@x.test', password: PW } as any);
    expect(t.queries[0].where).toMatchObject({ email: 'u@x.test', passwordHash: { not: '' }, activatedAt: { not: null } });
  });
  it('a pending duplicate (even created first) cannot shadow the active account: the active owner still signs in', async () => {
    const t = setup([base({ id: 'pending', clinicId: 'c2', passwordHash: '', activatedAt: null }), await act({ id: 'active' })]);
    const r: any = await t.svc.login({ email: 'u@x.test', password: PW } as any); expect(r.accessToken).toBeTruthy(); expect(r.user.id).toBe('active');
    expect(t.updates.every((u) => u.where.id === 'active')).toBe(true);   // the pending row is never touched
  });
  it('a pending-only e-mail cannot authenticate and nothing is written', async () => {
    const t = setup([base({ passwordHash: '', activatedAt: null })]);
    expect(await msg(t.svc.login({ email: 'u@x.test', password: PW } as any))).toBe('Invalid credentials'); expect(t.updates).toHaveLength(0); expect(t.sessions).toHaveLength(0);
  });
  it('two ACTIVE accounts with the same e-mail: refused generically, no session, no counters touched, the ambiguity is logged without the e-mail', async () => {
    const t = setup([await act({ id: 'a1', clinicId: 'c1' }), await act({ id: 'a2', clinicId: 'c2' })]);
    const warn = jest.spyOn((t.svc as any).log, 'warn').mockImplementation(() => undefined);
    expect(await msg(t.svc.login({ email: 'u@x.test', password: PW } as any))).toBe('Invalid credentials');
    expect(t.sessions).toHaveLength(0); expect(t.updates).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1); expect(JSON.stringify(warn.mock.calls)).not.toContain('u@x.test'); expect(JSON.stringify(warn.mock.calls)).toMatch(/ambiguous/);
  });
  it('the ambiguity answer equals the wrong-password and unknown-e-mail answers (no disclosure that other accounts exist)', async () => {
    const t = setup([await act({ id: 'a1' }), await act({ id: 'a2', clinicId: 'c2' }), await act({ id: 'solo', email: 'solo@x.test' })]);
    jest.spyOn((t.svc as any).log, 'warn').mockImplementation(() => undefined);
    const amb = await msg(t.svc.login({ email: 'u@x.test', password: PW } as any));
    expect(amb).toBe(await msg(t.svc.login({ email: 'solo@x.test', password: 'wrong-password-1' } as any)));
    expect(amb).toBe(await msg(t.svc.login({ email: 'nobody@x.test', password: PW } as any)));
  });
  it('a caller who names the clinic is not affected by the ambiguity, and lands in THAT clinic only', async () => {
    const t = setup([await act({ id: 'a1', clinicId: 'c1' }), await act({ id: 'a2', clinicId: 'c2' })]);
    const r1: any = await t.svc.login({ email: 'u@x.test', password: PW, clinicSlug: 'demo' } as any); expect(r1.user.id).toBe('a1');
    const r2: any = await t.svc.login({ email: 'u@x.test', password: PW, clinicSlug: 'other' } as any); expect(r2.user.id).toBe('a2');
    expect(await msg(t.svc.login({ email: 'u@x.test', password: PW, clinicSlug: 'nowhere' } as any))).toBe('Invalid credentials');
  });
  it('normal login keeps lockout for the single eligible account', async () => {
    const t = setup([await act({})]);
    for (let i = 0; i < 5; i++) await msg(t.svc.login({ email: 'u@x.test', password: 'wrong-pass-' + i } as any));
    expect(t.users[0]).toMatchObject({ failedLoginCount: 5 }); expect(t.users[0].lockedUntil).toBeTruthy();
  });
});
