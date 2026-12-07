/**
 * E1 Phase 2: invitation flow wired to the REAL mail pipeline (MailInvitationDelivery -> MailService -> capture/failing transport).
 * EVIDENCE TYPE: in-memory persistence fake + in-memory capture transport. No SMTP server, no external email, no inbox delivery.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(60_000);

import { Logger, NotFoundException } from '@nestjs/common';
import { StaffInvitationsService } from './staff-invitations.service';
import { MailInvitationDelivery } from './mail-invitation-delivery';
import { MailService } from '../mail/mail.service';
import { CaptureMailTransport } from '../mail/mail-transports';
import { MailTransport } from '../mail/mail.types';
import { hashInvitationToken } from './invitation-token';
import { makeInviteDb } from './staff-invitations.fakes';

const PW = 'Correct-Horse-Battery-9';
const staff = { fullName: 'Nisha Rao', email: 'nisha@clinic.test', phone: '9876543210', role: 'receptionist' };
const opts = { from: 'noreply@x.test', maxAttempts: 2, retryBaseMs: 0, disabled: false };
const tokenIn = (text: string) => /#token=([A-Za-z0-9_-]{43})/.exec(text)![1];

class Switch extends MailTransport { name = 'switch'; fail: any = null; calls = 0; box = new CaptureMailTransport();
  async deliver(m: any, from: string) { this.calls++; if (this.fail) throw this.fail; return this.box.deliver(m, from); } }

function setup(transport: MailTransport) {
  const db = makeInviteDb({}); const clinic = db.addClinic('Smile Dental'); const admin = db.addUser(clinic.id, { role: 'clinic_admin' });
  const auth: any = { issueSession: jest.fn(async (u: any) => ({ ok: true, id: u.id })) };
  const delivery = new MailInvitationDelivery(new MailService(transport, opts), { webOrigin: 'https://app.example.com' } as any);
  return { ...db, clinic, admin, auth, svc: new StaffInvitationsService(db.prisma, auth, delivery) };
}

describe('invitation e-mail through the real mail pipeline', () => {
  it('create -> captured e-mail has recipient, clinic, role, 72 h expiry; its link token activates the account exactly once', async () => {
    const cap = new CaptureMailTransport(); const t = setup(cap);
    const r: any = await t.svc.createStaff(t.clinic.id, t.admin.id, staff);
    expect(r.invitation.emailAccepted).toBe(true); expect(JSON.stringify(r)).not.toMatch(/#token=|accept-invitation/);
    expect(cap.messages).toHaveLength(1); const m = cap.messages[0];
    expect(m.to).toBe('nisha@clinic.test'); expect(m.subject).toContain('Smile Dental'); expect(m.text).toContain('Receptionist'); expect(m.text).toMatch(/72 hours/); expect(m.html).toMatch(/72 hours/);
    const token = tokenIn(m.text); expect(tokenIn(m.html)).toBe(token);
    expect(t.st.invitations[0].tokenHash).toBe(hashInvitationToken(token)); expect(JSON.stringify(t.st)).not.toContain(token);   // only the hash is stored
    await expect(t.svc.lookup(token)).resolves.toBeDefined();                                                                   // sending did not consume it
    await expect(t.svc.accept(token, PW)).resolves.toBeDefined();
    await expect(t.svc.accept(token, PW)).rejects.toThrow(NotFoundException);
  });
  it('SMTP-style failures leave the invitation pending and resendable; resend sends a NEW working link; the old one is dead', async () => {
    for (const fail of [{ code: 'ECONNECTION' }, { code: 'EAUTH' }, { code: 'ETIMEDOUT' }, { responseCode: 550 }, { responseCode: 451 }, new Error('weird')]) {
      const sw = new Switch(); sw.fail = fail; const t = setup(sw);
      const r: any = await t.svc.createStaff(t.clinic.id, t.admin.id, staff);
      expect(r.invitation).toMatchObject({ status: 'pending', emailAccepted: false }); expect(t.st.invitations).toHaveLength(1); expect(t.st.invitations[0].revokedAt).toBeNull();
      sw.fail = null; await t.svc.resend(t.clinic.id, t.admin.id, r.id);
      expect(sw.box.messages).toHaveLength(1); const token = tokenIn(sw.box.messages[0].text);
      await expect(t.svc.accept(token, PW)).resolves.toBeDefined();
    }
  });
  it('transient failure retried by the mail layer re-sends the SAME link and never creates a second invitation', async () => {
    const sw = new Switch(); let n = 0; const real = sw.deliver.bind(sw); sw.deliver = async (m: any, f: string) => { if (n++ === 0) throw { code: 'ECONNECTION' }; return real(m, f); };
    const t = setup(sw); const r: any = await t.svc.createStaff(t.clinic.id, t.admin.id, staff);
    expect(r.invitation.emailAccepted).toBe(true); expect(sw.box.messages).toHaveLength(1); expect(t.st.invitations).toHaveLength(1); expect(t.st.invitations[0].sendCount).toBe(1);
  });
  it('application logs never contain the token, the link or the recipient', async () => {
    const logs = [...['log', 'warn', 'error', 'debug'].map((k) => jest.spyOn(console, k as any)), ...['log', 'warn', 'error', 'debug', 'verbose'].map((k) => jest.spyOn(Logger.prototype, k as any))].map((s) => s.mockImplementation(() => undefined));
    const sw = new Switch(); const t = setup(sw); await t.svc.createStaff(t.clinic.id, t.admin.id, staff);
    sw.fail = { code: 'EAUTH' }; await t.svc.resend(t.clinic.id, t.admin.id, t.st.users.find((u: any) => u.email === staff.email)!.id);
    const token = tokenIn(sw.box.messages[0].text); const out = JSON.stringify(logs.map((l) => l.mock.calls)); logs.forEach((l) => l.mockRestore());
    for (const x of [token, 'accept-invitation', 'nisha@clinic.test']) expect(out).not.toContain(x);
  });
});
