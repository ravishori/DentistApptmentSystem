/**
 * E1 Phase 1: invitation lifecycle (service level). EVIDENCE TYPE: in-memory fake of the persistence layer (NOT PostgreSQL), real
 * bcrypt and real SHA-256. Real-database concurrency/rollback/constraints: staff-invitations.int.spec.ts (gated).
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(60_000);

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { StaffInvitationsService, INVITATION_INVALID } from './staff-invitations.service';
import { InvitationDelivery } from './invitation-delivery';
import { hashInvitationToken, INVITATION_TTL_MS } from './invitation-token';
import { makeInviteDb } from './staff-invitations.fakes';

const PW = 'Correct-Horse-Battery-9';
const staff = { fullName: 'Nisha Rao', email: 'nisha@clinic.test', phone: '9876543210', role: 'receptionist' };

function setup(hooks: Parameters<typeof makeInviteDb>[0] = {}) {
  const db = makeInviteDb(hooks);
  const clinicA = db.addClinic('Clinic A'); const clinicB = db.addClinic('Clinic B');
  const adminA = db.addUser(clinicA.id, { role: 'clinic_admin' }); const adminB = db.addUser(clinicB.id, { role: 'clinic_admin' });
  const sent: any[] = [];
  const delivery: InvitationDelivery = { send: jest.fn(async (m: any) => { sent.push(m); return { queued: true }; }) };
  const auth: any = { issueSession: jest.fn(async (u: any, c: any) => ({ accessToken: 'at', user: { id: u.id, role: u.role }, clinic: { id: c.id } })) };
  const svc = new StaffInvitationsService(db.prisma, auth, delivery);
  const invite = async (clinic = clinicA, admin = adminA, input = staff) => { const r: any = await svc.createStaff(clinic.id, admin.id, input); return { r, token: sent[sent.length - 1].token as string }; };
  return { ...db, svc, auth, delivery, sent, clinicA, clinicB, adminA, adminB, invite };
}
const rejects = async (p: Promise<unknown>) => { const e: any = await p.catch((x) => x); expect(e).toBeInstanceOf(NotFoundException); expect(e.message).toBe(INVITATION_INVALID); };

describe('creation', () => {
  it('creates a PENDING user and a hash-only invitation (72 h); the response has no token; delivery receives it once', async () => {
    const t = setup(); const { r, token } = await t.invite();
    const u = t.st.users.find((x) => x.id === r.id);
    expect(u).toMatchObject({ clinicId: t.clinicA.id, role: 'receptionist', passwordHash: '', activatedAt: null, isActive: true });
    const inv = t.st.invitations[0];
    expect(inv.tokenHash).toBe(hashInvitationToken(token)); expect(inv.tokenHash).not.toContain(token);
    expect(Math.abs(+inv.expiresAt - (Date.now() + INVITATION_TTL_MS))).toBeLessThan(5_000);
    expect(inv).toMatchObject({ clinicId: t.clinicA.id, userId: r.id, createdById: t.adminA.id, sendCount: 1, consumedAt: null, revokedAt: null });
    expect(JSON.stringify(t.st)).not.toContain(token);                                   // plaintext appears nowhere in persisted state
    expect(JSON.stringify(r)).not.toContain(token); expect(r.invitation).toMatchObject({ status: 'pending', emailAccepted: true });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); expect(t.sent).toHaveLength(1);
  });
  it('rolls back the user when the invitation cannot be created (both or neither)', async () => {
    const t = setup({ failInvitationCreate: () => true });
    await expect(t.svc.createStaff(t.clinicA.id, t.adminA.id, staff)).rejects.toThrow('invitation insert failed');
    expect(t.st.users.filter((u) => u.email === staff.email)).toHaveLength(0); expect(t.st.invitations).toHaveLength(0);
  });
  it('a duplicate e-mail in the clinic is a 409; the same e-mail in another clinic is allowed', async () => {
    const t = setup(); await t.invite();
    await expect(t.svc.createStaff(t.clinicA.id, t.adminA.id, staff)).rejects.toThrow(ConflictException);
    await expect(t.svc.createStaff(t.clinicB.id, t.adminB.id, staff)).resolves.toBeDefined();
  });
  it('a delivery failure never fails the creation; the invitation stays valid and resendable', async () => {
    const t = setup(); (t.delivery.send as jest.Mock).mockRejectedValueOnce(new Error('smtp down'));
    const r: any = await t.svc.createStaff(t.clinicA.id, t.adminA.id, staff);
    expect(r.invitation.emailAccepted).toBe(false); expect(t.st.invitations[0].revokedAt).toBeNull();
  });
});

describe('lookup (read-only, generic failures)', () => {
  it('returns only safe information and never consumes the invitation', async () => {
    const t = setup(); const { token } = await t.invite();
    const info: any = await t.svc.lookup(token);
    expect(Object.keys(info).sort()).toEqual(['clinicName', 'expiresAt', 'fullName', 'role']);
    expect(info).toMatchObject({ clinicName: 'Clinic A', role: 'receptionist', fullName: 'Nisha Rao' });
    await t.svc.lookup(token); expect(t.st.invitations[0].consumedAt).toBeNull();
  });
  it('unknown, malformed, expired, consumed, revoked and no-longer-pending all give the IDENTICAL response', async () => {
    const t = setup();
    await rejects(t.svc.lookup('A'.repeat(43))); await rejects(t.svc.lookup('short')); await rejects(t.svc.lookup(undefined as any));
    const a = await t.invite(); t.st.invitations[0].expiresAt = new Date(Date.now() - 1000); await rejects(t.svc.lookup(a.token));
    const b = await t.invite(t.clinicA, t.adminA, { ...staff, email: 'b@clinic.test' }); t.st.invitations[1].consumedAt = new Date(); await rejects(t.svc.lookup(b.token));
    const c = await t.invite(t.clinicA, t.adminA, { ...staff, email: 'c@clinic.test' }); t.st.invitations[2].revokedAt = new Date(); await rejects(t.svc.lookup(c.token));
    const d = await t.invite(t.clinicA, t.adminA, { ...staff, email: 'd@clinic.test' }); t.st.users.find((u) => u.email === 'd@clinic.test')!.isActive = false; await rejects(t.svc.lookup(d.token));
  });
});

describe('acceptance', () => {
  it('activates the account: bcrypt hash, activatedAt, clinic and role unchanged, invitation consumed, session issued AFTER commit', async () => {
    const t = setup(); const { r, token } = await t.invite();
    const out: any = await t.svc.accept(token, PW);
    const u = t.st.users.find((x) => x.id === r.id)!;
    expect(await bcrypt.compare(PW, u.passwordHash)).toBe(true); expect(u.passwordHash).not.toContain(PW);
    expect(u).toMatchObject({ clinicId: t.clinicA.id, role: 'receptionist', isActive: true, emailVerified: true }); expect(u.activatedAt).toBeInstanceOf(Date);
    expect(t.st.invitations[0].consumedAt).toBeInstanceOf(Date);
    expect(t.auth.issueSession).toHaveBeenCalledTimes(1); expect(out.accessToken).toBe('at');
  });
  it('a consumed token cannot be reused (generic failure, nothing changes, an accept_failed audit row without the token)', async () => {
    const t = setup(); const { token } = await t.invite(); await t.svc.accept(token, PW);
    const hash = t.st.users.find((x) => x.email === staff.email)!.passwordHash;
    await rejects(t.svc.accept(token, 'Another-Strong-Pass-77'));
    expect(t.st.users.find((x) => x.email === staff.email)!.passwordHash).toBe(hash); expect(t.auth.issueSession).toHaveBeenCalledTimes(1);
    expect(t.st.audit.some((a) => a.meta.event === 'invitation.accept_failed')).toBe(true);
  });
  it('expired, revoked and unknown tokens are refused with the same generic response; the account stays pending', async () => {
    const t = setup(); const { r, token } = await t.invite(); t.st.invitations[0].expiresAt = new Date(Date.now() - 1);
    await rejects(t.svc.accept(token, PW)); await rejects(t.svc.accept('Z'.repeat(43), PW));
    expect(t.st.users.find((x) => x.id === r.id)).toMatchObject({ passwordHash: '', activatedAt: null }); expect(t.auth.issueSession).not.toHaveBeenCalled();
  });
  it.each([
    ['too short', 'Short1!'], ['over 72 bytes', 'Aa1!'.repeat(19)], ['the e-mail address', 'nisha@clinic.test'], ['a common password', 'password1234'], ['one repeated character', 'aaaaaaaaaaaaaa'],
  ])('password policy: %s -> 400 and the invitation is NOT consumed', async (_n, pw) => {
    const t = setup(); const { token } = await t.invite();
    await expect(t.svc.accept(token, pw)).rejects.toThrow(BadRequestException);
    expect(t.st.invitations[0].consumedAt).toBeNull(); expect(t.auth.issueSession).not.toHaveBeenCalled();
    await expect(t.svc.accept(token, PW)).resolves.toBeDefined();                       // still usable afterwards
  });
  it('concurrent acceptance: exactly ONE request wins; one session; the loser(s) get the generic response', async () => {
    const t = setup(); const { r, token } = await t.invite();
    const out = await Promise.allSettled(Array.from({ length: 5 }, () => t.svc.accept(token, PW)));
    expect(out.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    out.filter((x): x is PromiseRejectedResult => x.status === 'rejected').forEach((x) => { expect(x.reason).toBeInstanceOf(NotFoundException); expect(x.reason.message).toBe(INVITATION_INVALID); });
    expect(t.auth.issueSession).toHaveBeenCalledTimes(1); expect(t.st.users.find((u) => u.id === r.id)!.activatedAt).toBeInstanceOf(Date);
  });
  it('a failed activation rolls the invitation consumption back (no partial activation): the user is disabled between lookup and commit', async () => {
    let t: ReturnType<typeof setup>; let uid = '';
    t = setup({ afterInvitationRead: () => { if (uid) t.st.users.find((u) => u.id === uid)!.isActive = false; } });
    const { r, token } = await t.invite(); uid = r.id;
    await rejects(t.svc.accept(token, PW));
    expect(t.st.invitations[0].consumedAt).toBeNull();                                  // consumption rolled back with the failed activation
    expect(t.st.users.find((u) => u.id === r.id)).toMatchObject({ passwordHash: '', activatedAt: null });
    expect(t.auth.issueSession).not.toHaveBeenCalled();
  });
  it('an already-activated user cannot be re-activated through an invitation (password unchanged)', async () => {
    const t = setup(); const { r, token } = await t.invite(); t.st.users.find((u) => u.id === r.id)!.activatedAt = new Date();
    await rejects(t.svc.accept(token, PW)); expect(t.st.users.find((u) => u.id === r.id)!.passwordHash).toBe('');
  });
});

describe('D3: sendCount counts only sends the transport accepted', () => {
  const persisted = (t: any) => Math.max(...t.st.invitations.map((i: any) => i.sendCount));
  const rejectNext = (t: any) => (t.delivery.send as jest.Mock).mockResolvedValueOnce({ queued: false });
  it('create + two accepted resends -> 1, 2, 3 in both the API response and the stored row; lastSentAt is set', async () => {
    const t = setup(); const { r } = await t.invite();
    expect(r.invitation.sendCount).toBe(1); expect(persisted(t)).toBe(1);
    const a: any = await t.svc.resend(t.clinicA.id, t.adminA.id, r.id); expect(a.invitation.sendCount).toBe(2); expect(persisted(t)).toBe(2);
    const b: any = await t.svc.resend(t.clinicA.id, t.adminA.id, r.id); expect(b.invitation.sendCount).toBe(3); expect(persisted(t)).toBe(3);
    const open = t.st.invitations.filter((i: any) => i.consumedAt === null && i.revokedAt === null); expect(open).toHaveLength(1); expect(open[0].sendCount).toBe(3); expect(open[0].lastSentAt).toBeInstanceOf(Date);
  });
  it('mutation-sensitive: exactly ONE count write per accepted send and NONE for a refused or thrown send (no write on attempt)', async () => {
    const t = setup(); const { r } = await t.invite(); expect(t.st.countWrites).toBe(1);
    rejectNext(t); await t.svc.resend(t.clinicA.id, t.adminA.id, r.id); expect(t.st.countWrites).toBe(1);
    (t.delivery.send as jest.Mock).mockRejectedValueOnce(new Error('smtp down')); await t.svc.resend(t.clinicA.id, t.adminA.id, r.id); expect(t.st.countWrites).toBe(1);
    expect(persisted(t)).toBe(1); expect(t.st.invitations[t.st.invitations.length - 1].sendCount).toBe(1);   // the latest row carries the running total
    await t.svc.resend(t.clinicA.id, t.adminA.id, r.id); expect(t.st.countWrites).toBe(2); expect(t.st.invitations[t.st.invitations.length - 1].sendCount).toBe(2);
  });
  it('overlapping resends: a slow earlier send that is accepted AFTER a later one is still counted (no lost update); total = accepted sends', async () => {
    const t = setup(); const { r } = await t.invite();                                    // total 1
    let release!: () => void; const gate = new Promise<void>((x) => (release = x));
    (t.delivery.send as jest.Mock).mockImplementationOnce(async () => { await gate; return { queued: true }; });
    const slow = t.svc.resend(t.clinicA.id, t.adminA.id, r.id);                           // transaction commits, delivery waits
    await new Promise((x) => setTimeout(x, 50));
    const fast: any = await t.svc.resend(t.clinicA.id, t.adminA.id, r.id); expect(fast.invitation.sendCount).toBe(2);
    release(); const late: any = await slow;                                              // the superseded invitation's send is accepted last
    expect(late.invitation.sendCount).toBe(3); expect(persisted(t)).toBe(3); expect(t.st.countWrites).toBe(3);
    expect(t.st.invitations[t.st.invitations.length - 1].sendCount).toBe(3);              // the roster (latest row) shows the total
  });
  it('a refused or thrown delivery on create leaves the count at 0 and the response agrees', async () => {
    const t = setup(); rejectNext(t); const a: any = await t.svc.createStaff(t.clinicA.id, t.adminA.id, staff);
    expect(a.invitation).toMatchObject({ emailAccepted: false, sendCount: 0 }); expect(t.st.invitations[0]).toMatchObject({ sendCount: 0, lastSentAt: null });
    const t2 = setup(); (t2.delivery.send as jest.Mock).mockRejectedValueOnce(new Error('smtp down'));
    const b: any = await t2.svc.createStaff(t2.clinicA.id, t2.adminA.id, staff); expect(b.invitation).toMatchObject({ emailAccepted: false, sendCount: 0 }); expect(t2.st.invitations[0].sendCount).toBe(0);
  });
  it('a failed resend keeps the previous count (not incremented, not reset); a later accepted resend continues from it', async () => {
    const t = setup(); const { r } = await t.invite(); await t.svc.resend(t.clinicA.id, t.adminA.id, r.id);   // count 2
    rejectNext(t); const f: any = await t.svc.resend(t.clinicA.id, t.adminA.id, r.id);
    expect(f.invitation).toMatchObject({ emailAccepted: false, sendCount: 2 }); expect(persisted(t)).toBe(2);
    const g: any = await t.svc.resend(t.clinicA.id, t.adminA.id, r.id); expect(g.invitation.sendCount).toBe(3); expect(persisted(t)).toBe(3);
  });
  it('if recording the send fails, the invitation still works and the response reports the stored (unincremented) count', async () => {
    const t = setup({ failInvitationUpdate: () => true }); const a: any = await t.svc.createStaff(t.clinicA.id, t.adminA.id, staff);
    expect(a.invitation).toMatchObject({ emailAccepted: true, sendCount: 0 }); expect(t.st.invitations[0].sendCount).toBe(0);
  });
});

describe('resend and revoke', () => {
  it('resend revokes the previous invitation and issues a replacement: never two open; the old token stops working', async () => {
    const t = setup(); const first = await t.invite();
    await t.svc.resend(t.clinicA.id, t.adminA.id, first.r.id); const second = t.sent[t.sent.length - 1].token;
    expect(second).not.toBe(first.token);
    expect(t.st.invitations.filter((i) => i.consumedAt === null && i.revokedAt === null)).toHaveLength(1);
    await rejects(t.svc.lookup(first.token)); await expect(t.svc.lookup(second)).resolves.toBeDefined();
    await rejects(t.svc.accept(first.token, PW)); await expect(t.svc.accept(second, PW)).resolves.toBeDefined();
  });
  it("cross-clinic: another clinic's admin can neither resend nor revoke (404), nothing changes", async () => {
    const t = setup(); const { r, token } = await t.invite();
    await expect(t.svc.resend(t.clinicB.id, t.adminB.id, r.id)).rejects.toThrow(NotFoundException);
    await expect(t.svc.revoke(t.clinicB.id, t.adminB.id, r.id)).rejects.toThrow(NotFoundException);
    expect(t.st.invitations).toHaveLength(1); expect(t.st.invitations[0].revokedAt).toBeNull(); await expect(t.svc.lookup(token)).resolves.toBeDefined();
  });
  it('resend is refused for an already-activated user', async () => {
    const t = setup(); const { r, token } = await t.invite(); await t.svc.accept(token, PW);
    await expect(t.svc.resend(t.clinicA.id, t.adminA.id, r.id)).rejects.toThrow(NotFoundException);
  });
  it('revoke invalidates the invitation, touches no user row and no session; a second revoke is a 404', async () => {
    const t = setup(); const { r, token } = await t.invite(); const usersBefore = JSON.stringify(t.st.users); const sessionsBefore = JSON.stringify(t.st.sessions);
    await expect(t.svc.revoke(t.clinicA.id, t.adminA.id, r.id)).resolves.toEqual({ userId: r.id, revoked: true });
    expect(JSON.stringify(t.st.users)).toBe(usersBefore); expect(JSON.stringify(t.st.sessions)).toBe(sessionsBefore);
    await rejects(t.svc.accept(token, PW)); await expect(t.svc.revoke(t.clinicA.id, t.adminA.id, r.id)).rejects.toThrow(NotFoundException);
  });
});

describe('audit', () => {
  it('records invited / resent / revoked / accepted / accept_failed, and never a token, a hash or a password', async () => {
    const t = setup(); const a = await t.invite(); await t.svc.resend(t.clinicA.id, t.adminA.id, a.r.id); const tok2 = t.sent[t.sent.length - 1].token;
    await t.svc.revoke(t.clinicA.id, t.adminA.id, a.r.id);
    const b = await t.invite(t.clinicA, t.adminA, { ...staff, email: 'b@clinic.test' }); await t.svc.accept(b.token, PW); await rejects(t.svc.accept(b.token, PW));
    expect(t.st.audit.map((x) => x.meta.event)).toEqual(['staff.invited', 'invitation.resent', 'invitation.revoked', 'staff.invited', 'invitation.accepted', 'invitation.accept_failed']);
    const blob = JSON.stringify(t.st.audit);
    for (const secret of [a.token, tok2, b.token, hashInvitationToken(a.token), hashInvitationToken(tok2), hashInvitationToken(b.token), PW, 'passwordHash']) expect(blob).not.toContain(secret);
  });
});
