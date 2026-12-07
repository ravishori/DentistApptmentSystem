import { MailMessage } from '../mail/mail.types';
import { InvitationMessage } from './invitation-delivery';

const esc = (s: string) => s.replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' } as Record<string, string>)[c]);
const oneLine = (s: string, max = 120) => s.replace(/[\u0000-\u001f\u2028\u2029]+/g, ' ').trim().slice(0, max);
const ROLE: Record<string, string> = { clinic_admin: 'Clinic Administrator', super_admin: 'Super Administrator', dentist: 'Dentist', receptionist: 'Receptionist', assistant: 'Dental Assistant', intern: 'Intern' };
export const roleLabel = (r: string) => ROLE[r] ?? oneLine(r.replace(/_/g, ' '), 40);

/** The token goes in the URL FRAGMENT: browsers do not send it to servers, proxies or Referer headers. Phase 3 reads it client-side. */
export function buildInvitationLink(origin: string, token: string): string {
  return `${origin}/accept-invitation#token=${encodeURIComponent(token)}`;
}

/** Pure: builds subject, HTML and plain text. All dynamic values are escaped (HTML) or flattened to one line (subject, text). */
export function renderInvitationEmail(m: InvitationMessage, origin: string, now: Date = new Date()): MailMessage {
  const clinic = oneLine(m.clinicName) || 'your clinic'; const name = oneLine(m.fullName, 80); const role = roleLabel(m.role);
  const link = buildInvitationLink(origin, m.token);
  const hours = Math.max(1, Math.round((m.expiresAt.getTime() - now.getTime()) / 3_600_000));
  const until = m.expiresAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const subject = `You're invited to join ${clinic} on DentalEase`;
  const greeting = name ? `Hello ${name},` : 'Hello,';
  const text = [
    greeting, '', `${clinic} has invited you to join DentalEase as ${role}.`, '',
    'Set your password and activate your account here:', link, '',
    `This link can be used once and expires in ${hours} hours (${until}).`, '',
    'If you did not expect this invitation, ignore this email: no account is active until you set a password. Do not forward this message, because anyone with the link can activate the account.',
    '', '— DentalEase',
  ].join('\n');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6f8"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#0f766e;padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold">DentalEase</td></tr>
<tr><td style="padding:28px">
<p style="margin:0 0 16px;font-size:16px">${esc(greeting)}</p>
<p style="margin:0 0 16px;font-size:16px;line-height:1.5"><strong>${esc(clinic)}</strong> has invited you to join DentalEase as <strong>${esc(role)}</strong>.</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:16px;font-weight:bold">Accept invitation</a></p>
<p style="margin:0 0 16px;font-size:14px;line-height:1.5">This link can be used once and expires in ${hours} hours (${esc(until)}).</p>
<p style="margin:0 0 8px;font-size:13px;color:#52606d;line-height:1.5">If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${esc(link)}</span></p>
<p style="margin:16px 0 0;font-size:13px;color:#52606d;line-height:1.5">Did not expect this? Ignore this email: no account is active until you set a password. Do not forward it, because anyone with the link can activate the account.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { to: m.to, subject, html, text };
}
