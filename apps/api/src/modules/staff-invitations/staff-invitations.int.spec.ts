/**
 * E1 Phase 1 on REAL PostgreSQL. GATED: skipped unless TEST_DATABASE_URL is set; refused unless the target is the disposable cluster (local
 * host, explicit port 55432, a database whose name says it is disposable), re-checked from the server after connecting. Creates its own
 * uniquely tagged rows; never drops, truncates or resets anything. Requires the schema incl. migration 20261206120000_staff_invitations.
 * Guard mirrors appointment-status-race.int.spec.ts (not imported: importing a spec registers its tests twice).
 * Run: TEST_DATABASE_URL=postgresql://...:55432/<new disposable db> npx jest staff-invitations.int
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(180_000);

import { PrismaClient } from '@prisma/client';
import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from '../auth/auth.service';
import { StaffInvitationsService } from './staff-invitations.service';
import { hashInvitationToken } from './invitation-token';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard('postgresql://u@127.0.0.1:55432/e1_invitations_rehearsal_1');

const PW = 'Correct-Horse-Battery-9';
d('E1 staff invitations on real PostgreSQL', () => {
  let prisma: PrismaClient; let svc: StaffInvitationsService; let authReal: AuthService;
  const sent: any[] = []; const delivery: any = { send: async (m: any) => { sent.push(m); return { queued: true }; } };
  const issued: any[] = []; const authStub: any = { issueSession: async (u: any) => { issued.push(u.id); return { ok: true }; } };
  const tag = Date.now().toString(36); let cA: string, cB: string, adminA: string, adminB: string; let n = 0;
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const staff = () => ({ fullName: 'Test Staff', email: `s${++n}-${tag}@e1.test`, phone: '9876543210', role: 'receptionist' });
  const invite = async (clinic = cA, admin = adminA) => { const before = sent.length; const r: any = await svc.createStaff(clinic, admin, staff()); expect(sent.length).toBe(before + 1); return { id: r.id as string, token: sent[sent.length - 1].token as string }; };
  const state = async (uid: string) => (await rows(`select u.activated_at is not null as activated, u.password_hash <> '' as has_hash, (select count(*)::int from staff_invitations i where i.user_id=u.id and i.consumed_at is null and i.revoked_at is null) as open, (select count(*)::int from staff_invitations i where i.user_id=u.id and i.consumed_at is not null) as consumed from users u where u.id=$1::uuid`, uid))[0];

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    const col: any[] = await prisma.$queryRawUnsafe(`select count(*)::int n from information_schema.tables where table_name='staff_invitations'`);
    if (!col[0].n) { await prisma.$disconnect(); throw new Error('migration 20261206120000_staff_invitations is not applied to this database'); }
    svc = new StaffInvitationsService(prisma as any, authStub, delivery);
    authReal = new AuthService(prisma as any, new JwtService({}), { get: (k: string) => ({ 'jwt.secret': 's'.repeat(40), 'jwt.refreshSecret': 'r'.repeat(40), 'jwt.expiresIn': '15m' } as any)[k] } as any, {} as any, { revoke: async () => undefined, revokeAllForUser: async () => undefined } as any);
    const mk = (s: string) => prisma.clinic.create({ data: { name: s + tag, slug: s + tag, email: `${s}${tag}@e1.test` } as any });
    cA = (await mk('ia')).id; cB = (await mk('ib')).id;
    const admin = (clinicId: string, s: string) => prisma.user.create({ data: { clinicId, email: `admin-${s}-${tag}@e1.test`, passwordHash: 'x', fullName: 'Admin', role: 'clinic_admin', activatedAt: new Date() } as any });
    adminA = (await admin(cA, 'a')).id; adminB = (await admin(cB, 'b')).id;
  });
  afterAll(async () => { if (prisma) await prisma.$disconnect(); });

  it('creation: pending user + hash-only invitation exist together; no column holds the plaintext token', async () => {
    const { id, token } = await invite();
    expect(await state(id)).toMatchObject({ activated: false, has_hash: false, open: 1, consumed: 0 });
    const inv = (await rows('select * from staff_invitations where user_id=$1::uuid', id))[0];
    expect(inv.token_hash).toBe(hashInvitationToken(token)); expect(JSON.stringify(inv)).not.toContain(token);
    expect(Math.abs(+new Date(inv.expires_at) - (Date.now() + 72 * 3600_000))).toBeLessThan(60_000); expect(inv.send_count).toBe(1);
  });

  it('constraints: an invitation cannot point at a user of another clinic (composite FK); at most ONE open invitation per user; state CHECK', async () => {
    const { id } = await invite();
    await rows('update staff_invitations set revoked_at=now() where user_id=$1::uuid', id);   // no open invitation now, so only the clinic FK can object
    await expect(rows(`insert into staff_invitations(clinic_id,user_id,token_hash,expires_at) values ($1::uuid,$2::uuid,'h-cross-${tag}',now()+interval '1 day')`, cB, id)).rejects.toThrow(/23503|foreign key/i);
    await rows(`insert into staff_invitations(clinic_id,user_id,token_hash,expires_at) values ($1::uuid,$2::uuid,'h-open-ok-${tag}',now()+interval '1 day')`, cA, id);
    await expect(rows(`insert into staff_invitations(clinic_id,user_id,token_hash,expires_at) values ($1::uuid,$2::uuid,'h-second-open-${tag}',now()+interval '1 day')`, cA, id)).rejects.toThrow(/23505|already exists/i);
    await expect(rows(`insert into staff_invitations(clinic_id,user_id,token_hash,expires_at,consumed_at,revoked_at) values ($1::uuid,$2::uuid,'h-both-${tag}',now()+interval '1 day',now(),now())`, cA, id)).rejects.toThrow(/23514|check/i);
  });

  it('rollback: a failure after the invitation insert leaves neither a user nor an invitation (both or neither)', async () => {
    const email = `rb-${tag}@e1.test`;
    const spy = jest.spyOn(prisma.staffInvitation, 'create');   // the service uses the transaction client; force the failure at the DB instead:
    spy.mockRestore();
    await expect(svc.createStaff(cA, '00000000-0000-4000-8000-00000000dead', { ...staff(), email })).rejects.toThrow();   // created_by FK to a non-existent user -> insert fails inside the transaction
    expect((await rows('select count(*)::int n from users where email=$1', email))[0].n).toBe(0);
  });

  it('concurrent acceptance, 3 rounds x 8 simultaneous requests: exactly ONE wins; one activation; one session', async () => {
    for (let r = 0; r < 3; r++) {
      const { id, token } = await invite(); const before = issued.length;
      const out = await Promise.allSettled(Array.from({ length: 8 }, () => svc.accept(token, PW)));
      expect(out.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      out.filter((x): x is PromiseRejectedResult => x.status === 'rejected').forEach((x) => expect(x.reason).toBeInstanceOf(NotFoundException));
      expect(issued.length - before).toBe(1);
      expect(await state(id)).toMatchObject({ activated: true, has_hash: true, open: 0, consumed: 1 });
    }
  });

  it('accept vs revoke race, 6 rounds: the end state is always consistent (activated+consumed OR pending+revoked), never both, never half', async () => {
    for (let r = 0; r < 6; r++) {
      const { id, token } = await invite();
      const [a, v] = await Promise.allSettled([svc.accept(token, PW), svc.revoke(cA, adminA, id)]);
      const s = await state(id);
      if (a.status === 'fulfilled') { expect(s).toMatchObject({ activated: true, consumed: 1, open: 0 }); expect(v.status).toBe('rejected'); }
      else { expect(s).toMatchObject({ activated: false, consumed: 0, open: 0 }); expect(v.status).toBe('fulfilled'); expect((await rows('select count(*)::int n from staff_invitations where user_id=$1::uuid and revoked_at is not null', id))[0].n).toBe(1); }
    }
  });

  it('concurrent resend x4: never more than one open invitation; losers get 409 or succeed in sequence; the old token is dead', async () => {
    const { id, token } = await invite();
    const out = await Promise.allSettled(Array.from({ length: 4 }, () => svc.resend(cA, adminA, id)));
    expect(out.filter((x) => x.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    out.filter((x): x is PromiseRejectedResult => x.status === 'rejected').forEach((x) => expect(x.reason).toBeInstanceOf(ConflictException));
    expect((await state(id)).open).toBe(1);
    await expect(svc.accept(token, PW)).rejects.toThrow(NotFoundException);                 // the original token was revoked by the first resend
  });

  it('failed activation rolls the invitation consumption back (user disabled between the read and the commit)', async () => {
    const { id, token } = await invite();
    const real = prisma.staffInvitation.findUnique.bind(prisma.staffInvitation);
    const spy = jest.spyOn(prisma.staffInvitation, 'findUnique').mockImplementation(((args: any) => real(args).then(async (r: any) => { await prisma.$executeRawUnsafe('update users set is_active=false where id=$1::uuid', id); return r; })) as any);
    await expect(svc.accept(token, PW)).rejects.toThrow(NotFoundException); spy.mockRestore();
    expect(await state(id)).toMatchObject({ activated: false, has_hash: false, open: 1, consumed: 0 });   // consumption rolled back with the failed activation
  });

  it("cross-clinic: another clinic's admin can neither resend nor revoke; the invitation is untouched", async () => {
    const { id, token } = await invite();
    await expect(svc.resend(cB, adminB, id)).rejects.toThrow(NotFoundException); await expect(svc.revoke(cB, adminB, id)).rejects.toThrow(NotFoundException);
    expect(await state(id)).toMatchObject({ open: 1, consumed: 0 }); await expect(svc.lookup(token)).resolves.toBeDefined();
  });

  it('activation cannot change role or clinic (they come from the users row); policy failures consume nothing', async () => {
    const { id, token } = await invite();
    await expect(svc.accept(token, 'short')).rejects.toThrow(BadRequestException);
    expect(await state(id)).toMatchObject({ open: 1, consumed: 0 });
    await svc.accept(token, PW);
    expect((await rows('select role, clinic_id from users where id=$1::uuid', id))[0]).toMatchObject({ role: 'receptionist', clinic_id: cA });
  });

  it('login hardening on real rows: pending is refused without a failed-login increment; after activation the password works; lockout still applies', async () => {
    const { id, token } = await invite(); const email = (await rows('select email from users where id=$1::uuid', id))[0].email;
    for (let i = 0; i < 7; i++) await expect(authReal.login({ email, password: 'whatever-' + i + 'xxxx' } as any)).rejects.toThrow(UnauthorizedException);
    expect((await rows('select failed_login_count f, locked_until l from users where id=$1::uuid', id))[0]).toMatchObject({ f: 0, l: null });
    await svc.accept(token, PW);
    const ok: any = await authReal.login({ email, password: PW } as any); expect(ok.accessToken).toBeTruthy();
    for (let i = 0; i < 5; i++) await expect(authReal.login({ email, password: 'wrong-' + i + 'xxxxxxxx' } as any)).rejects.toThrow(UnauthorizedException);
    expect((await rows('select failed_login_count f, locked_until is not null as l from users where id=$1::uuid', id))[0]).toMatchObject({ f: 5, l: true });
  });

  it('D5: concurrent resend and accept never leave an open invitation for an activated user (30 rounds, both orders); no deadlock, no unexpected error', async () => {
    const outcomes = { accepted: 0, resent: 0 }; const odd: string[] = [];
    for (let round = 0; round < 30; round++) {
      const { id, token } = await invite();
      const ops = [() => svc.accept(token, PW), () => svc.resend(cA, adminA, id)];
      if (round % 2) ops.reverse();                                                   // vary which request is issued first
      const res = await Promise.allSettled(ops.map((f) => f()));
      for (const r of res) if (r.status === 'rejected' && !(r.reason instanceof NotFoundException || r.reason instanceof ConflictException)) odd.push(String(r.reason?.code ?? r.reason?.message ?? r.reason));   // 40P01 / 40001 / 500 would land here
      const st = await state(id);
      if (st.activated) { outcomes.accepted++; expect(st.open).toBe(0); expect(st.consumed).toBe(1); expect(st.has_hash).toBe(true); }   // the invariant
      else { outcomes.resent++; expect(st.open).toBe(1); expect(st.consumed).toBe(0); }                                            // accept lost: exactly one fresh open invitation
      expect((await rows(`select count(*)::int n from staff_invitations where user_id=$1::uuid and consumed_at is null and revoked_at is null`, id))[0].n).toBe(st.activated ? 0 : 1);
    }
    expect(odd).toEqual([]); expect(outcomes.accepted + outcomes.resent).toBe(30);
  });

  it('D5 (deterministic interleaving): a resend that starts while an acceptance is uncommitted waits for it, then is refused; no open invitation for the activated user', async () => {
    const { id } = await invite(); let release!: () => void; let started!: () => void;
    const gate = new Promise<void>((r) => (release = r)); const up = new Promise<void>((r) => (started = r));
    const acceptor = prisma.$transaction(async (tx) => {                                // what accept() commits, held open
      await tx.$executeRawUnsafe(`update staff_invitations set consumed_at=now() where user_id=$1::uuid and consumed_at is null and revoked_at is null`, id);
      await tx.$executeRawUnsafe(`update users set password_hash='x-held', activated_at=now() where id=$1::uuid`, id);
      started(); await gate;
    }, { timeout: 30_000 });
    await up;
    const resending = svc.resend(cA, adminA, id).then(() => 'resent', (e) => e);
    await new Promise((r) => setTimeout(r, 800)); release(); await acceptor;            // commit while the resend is (or would be) in flight
    expect(await resending).toBeInstanceOf(NotFoundException);
    expect(await state(id)).toMatchObject({ activated: true, open: 0, consumed: 1 });
  });

  it('D5: resend on an already-activated user is refused under the row lock and leaves no open invitation', async () => {
    const { id, token } = await invite(); await svc.accept(token, PW);
    await expect(svc.resend(cA, adminA, id)).rejects.toThrow(NotFoundException);
    expect(await state(id)).toMatchObject({ activated: true, open: 0, consumed: 1 });
  });

  it('D5: concurrent double resend leaves exactly one open invitation (second request revokes the first)', async () => {
    const { id } = await invite();
    const res = await Promise.allSettled([svc.resend(cA, adminA, id), svc.resend(cA, adminA, id)]);
    for (const r of res) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ConflictException);
    expect(res.some((r) => r.status === 'fulfilled')).toBe(true); expect((await state(id)).open).toBe(1);
  });

  it('D3 on PostgreSQL: create + two accepted resends persist send_count 1,2,3 and last_sent_at', async () => {
    const { id } = await invite(); const cnt = async () => (await rows(`select max(send_count)::int c, bool_and(last_sent_at is not null) l from staff_invitations where user_id=$1::uuid`, id))[0];
    expect(await cnt()).toMatchObject({ c: 1, l: true });
    expect(((await svc.resend(cA, adminA, id)) as any).invitation.sendCount).toBe(2); expect((await cnt()).c).toBe(2);
    expect(((await svc.resend(cA, adminA, id)) as any).invitation.sendCount).toBe(3); expect((await cnt()).c).toBe(3);
  });

  it('D3 atomic counting on PostgreSQL: 8 concurrent resends whose sends are all accepted add exactly 8 (no lost update); the latest row holds the total', async () => {
    const { id } = await invite();                                                       // total 1
    const res = await Promise.allSettled(Array.from({ length: 8 }, () => svc.resend(cA, adminA, id)));
    const ok = res.filter((r) => r.status === 'fulfilled').length; for (const r of res) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ConflictException);
    expect(ok).toBeGreaterThan(0);
    const latest = (await rows(`select send_count c from staff_invitations where user_id=$1::uuid order by created_at desc, id desc limit 1`, id))[0].c;
    const max = (await rows(`select max(send_count)::int c from staff_invitations where user_id=$1::uuid`, id))[0].c;
    expect(latest).toBe(1 + ok); expect(max).toBe(1 + ok);                               // every accepted send counted once, on the latest row
  });

  it('D3 atomic counting on PostgreSQL: a slow send accepted after a later resend is still counted, and refused sends are not', async () => {
    const t = new StaffInvitationsService(prisma as any, authStub, { send: async (m: any) => { if (m.to.startsWith('refuse')) return { queued: false }; await new Promise((r) => setTimeout(r, m.fullName === 'Slow' ? 600 : 0)); return { queued: true }; } } as any);
    const mk = async (name: string, mail: string) => ((await t.createStaff(cA, adminA, { fullName: name, email: mail, phone: '9876543210', role: 'receptionist' })) as any);
    const u = await mk('Slow', `slow-${tag}-${++n}@e1.test`);                             // create counted: 1
    await prisma.user.update({ where: { id: u.id }, data: { fullName: 'Slow' } });        // keep the slow marker on resend
    const slow = t.resend(cA, adminA, u.id);                                              // issues, then waits 600 ms inside delivery
    await new Promise((r) => setTimeout(r, 150));
    await prisma.user.update({ where: { id: u.id }, data: { fullName: 'Fast' } });
    const fast: any = await t.resend(cA, adminA, u.id); expect(fast.invitation.sendCount).toBe(2);
    expect(((await slow) as any).invitation.sendCount).toBe(3);
    const refused = await mk('Refused', `refuse-${tag}-${++n}@e1.test`); expect(refused.invitation).toMatchObject({ emailAccepted: false, sendCount: 0 });
    expect((await rows(`select send_count c, last_sent_at is null as never from staff_invitations where user_id=$1::uuid`, refused.id))[0]).toMatchObject({ c: 0, never: true });
    expect((await rows(`select send_count c from staff_invitations where user_id=$1::uuid order by created_at desc, id desc limit 1`, u.id))[0].c).toBe(3);
  });

  it('D3 (deterministic): recording an accepted send waits for the user-row lock; it completes the moment the lock is released (fails if the lock is removed)', async () => {
    let delivered!: () => void; const reached = new Promise<void>((r) => (delivered = r)); let letGo!: () => void; const hold = new Promise<void>((r) => (letGo = r));
    const t = new StaffInvitationsService(prisma as any, authStub, { send: async () => { delivered(); await hold; return { queued: true }; } } as any);
    const input = staff(); const creating = t.createStaff(cA, adminA, input) as Promise<any>;                 // transaction committed; delivery now in flight
    await reached;
    let release!: () => void; const gate = new Promise<void>((r) => (release = r)); let locked!: () => void; const got = new Promise<void>((r) => (locked = r));
    const holder = prisma.$transaction(async (tx) => { await tx.$queryRawUnsafe(`select id from users where clinic_id=$1::uuid and email=$2 for update`, cA, input.email); locked(); await gate; }, { timeout: 30_000 });
    await got; letGo();                                                                   // the send is accepted while another transaction holds the user row
    let settled = false; creating.then(() => (settled = true), () => (settled = true));
    await new Promise((r) => setTimeout(r, 700)); expect(settled).toBe(false);            // recordSend is blocked on the lock
    release(); await holder; const res = await creating; expect(res.invitation).toMatchObject({ emailAccepted: true, sendCount: 1 });
  });

  it('audit rows exist for every event and contain no token, hash or password', async () => {
    const ev = await rows(`select meta->>'event' e, count(*)::int n from audit_logs where entity_type='staff_invitation' and clinic_id = any($1::uuid[]) group by 1`, [cA, cB]);
    const names = ev.map((r) => r.e); for (const e of ['staff.invited', 'invitation.accepted', 'invitation.accept_failed', 'invitation.revoked', 'invitation.resent']) expect(names).toContain(e);
    const blob = JSON.stringify(await rows(`select * from audit_logs where entity_type='staff_invitation' and (clinic_id = any($1::uuid[]) or clinic_id is null)`, [cA, cB]), (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    for (const t of sent.map((m) => m.token)) { expect(blob).not.toContain(t); expect(blob).not.toContain(hashInvitationToken(t)); }
    expect(blob).not.toContain(PW);
  });
});
