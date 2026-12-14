import { classifyMailError, MailService } from './mail.service';
import { resolveMailConfig, validateWebOrigin } from './mail-config';
import { CaptureMailTransport } from './mail-transports';
import { MailTransport } from './mail.types';
import { renderInvitationEmail, buildInvitationLink } from '../staff-invitations/invitation-email';
import { MailInvitationDelivery } from '../staff-invitations/mail-invitation-delivery';

const msg = { to: 'a@b.test', subject: 's', html: '<p>h</p>', text: 't' };
const opts = { from: 'noreply@x.test', maxAttempts: 2, retryBaseMs: 0, disabled: false };
class Flaky extends MailTransport { name = 'flaky'; calls = 0; constructor(private errs: any[]) { super(); }
  async deliver() { this.calls++; const e = this.errs.shift(); if (e) throw e; return { messageId: 'm1' }; } }
const cfgOf = (env: Record<string, string>, nodeEnv?: string) => resolveMailConfig((k) => env[k], nodeEnv);

describe('failure classification', () => {
  it.each([[{ code: 'EAUTH' }, 'auth'], [{ responseCode: 535 }, 'auth'], [{ code: 'ETIMEDOUT' }, 'timeout'], [{ code: 'ECONNECTION' }, 'connection'], [{ code: 'ECONNREFUSED' }, 'connection'],
    [{ responseCode: 550 }, 'recipient_rejected'], [{ code: 'EENVELOPE' }, 'recipient_rejected'], [{ responseCode: 451 }, 'temporary'], [new Error('boom'), 'unknown'], [undefined, 'unknown']])('%j -> %s', (e, f) => {
    expect(classifyMailError(e)).toBe(f);
  });
});

describe('MailService', () => {
  it('accepted on first try', async () => { const t = new Flaky([]); expect(await new MailService(t, opts).send(msg)).toMatchObject({ state: 'accepted', attempts: 1 }); });
  it('retries a transient failure with the SAME message and succeeds', async () => { const t = new Flaky([{ code: 'ETIMEDOUT' }]); expect(await new MailService(t, opts).send(msg)).toMatchObject({ state: 'accepted', attempts: 2 }); expect(t.calls).toBe(2); });
  it('does not retry auth or recipient failures', async () => {
    for (const [e, f] of [[{ code: 'EAUTH' }, 'auth'], [{ responseCode: 550 }, 'recipient_rejected']] as const) { const t = new Flaky([e, e]); expect(await new MailService(t, opts).send(msg)).toMatchObject({ state: 'failed', failure: f, attempts: 1 }); expect(t.calls).toBe(1); }
  });
  it('gives up after maxAttempts on persistent transient failure and never throws', async () => {
    const t = new Flaky([{ responseCode: 451 }, { responseCode: 451 }, { responseCode: 451 }]); expect(await new MailService(t, opts).send(msg)).toMatchObject({ state: 'failed', failure: 'temporary', attempts: 2 });
  });
  it('disabled sends nothing', async () => { const t = new Flaky([]); expect(await new MailService(t, { ...opts, disabled: true }).send(msg)).toMatchObject({ state: 'failed', failure: 'disabled' }); expect(t.calls).toBe(0); });
  it('failure log carries no recipient, subject or error text', async () => {
    const t = new Flaky([{ code: 'EAUTH', message: 'login failed for user secret-user a@b.test' }]); const svc = new MailService(t, opts); const warn = jest.spyOn((svc as any).log, 'warn').mockImplementation(() => undefined);
    await svc.send(msg); const out = JSON.stringify(warn.mock.calls); expect(out).toContain('auth'); for (const x of ['a@b.test', 'secret-user', 'login failed']) expect(out).not.toContain(x);
  });
});

describe('configuration validation', () => {
  it('development defaults to capture; production defaults to disabled', () => { expect(cfgOf({}).transport).toBe('capture'); expect(cfgOf({ WEB_URL: 'https://app.example.com' }, 'production').transport).toBe('disabled'); });
  it('production refuses capture', () => { const c = cfgOf({ MAIL_TRANSPORT: 'capture', WEB_URL: 'https://app.example.com' }, 'production'); expect(c.transport).toBe('disabled'); expect(c.problems.join()).toMatch(/capture/); });
  it('smtp needs host, valid port and paired credentials, else fails closed', () => {
    expect(cfgOf({ MAIL_TRANSPORT: 'smtp' }).transport).toBe('disabled');
    expect(cfgOf({ MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'h', SMTP_USER: 'u' }).problems.join()).toMatch(/together/);
    const ok = cfgOf({ MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '465', MAIL_FROM: 'no-reply@example.test' }); expect(ok).toMatchObject({ transport: 'smtp', problems: [] }); expect(ok.smtp).toMatchObject({ port: 465, secure: true });
  });
  it('config problems never contain credential values', () => { expect(JSON.stringify(cfgOf({ MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'h', SMTP_USER: 'u-secret' }).problems)).not.toContain('u-secret'); });
  it.each([['https://app.example.com', 'https://app.example.com'], ['https://app.example.com/', 'https://app.example.com'], ['http://localhost:3000', 'http://localhost:3000']])('accepts %s (dev)', (u, o) => { expect(validateWebOrigin(u, false)).toBe(o); });
  it.each(['', 'javascript:alert(1)', 'https://u:p@x.test', 'https://x.test/path', 'https://x.test?x=1', 'https://x.test/#f', 'ftp://x.test', 'not a url'])('rejects %j', (u) => { expect(validateWebOrigin(u, false)).toBeNull(); });
  it('production rejects http', () => { expect(validateWebOrigin('http://app.example.com', true)).toBeNull(); });
});

const inv = (o: any = {}) => ({ clinicId: 'c', clinicName: 'Smile <b>Care</b>', userId: 'u', to: 'dr@x.test', fullName: 'Asha "A" <script>alert(1)</script>', role: 'dentist', token: 'T'.repeat(43), expiresAt: new Date(Date.now() + 72 * 3600_000), ...o });
describe('invitation email template', () => {
  const e = renderInvitationEmail(inv(), 'https://app.example.com');
  it('addresses the recipient with subject, role, clinic, link and 72 hour expiry in BOTH html and text', () => {
    expect(e.to).toBe('dr@x.test'); expect(e.subject).toContain('Smile'); expect(e.text).toContain('Dentist'); expect(e.html).toContain('Dentist');
    const link = 'https://app.example.com/accept-invitation#token=' + 'T'.repeat(43); expect(e.text).toContain(link); expect(e.html).toContain(link);
    expect(e.text).toMatch(/expires in 72 hours/); expect(e.html).toMatch(/expires in 72 hours/); expect(e.text).toMatch(/did not expect/i);
    expect(e.html).toContain('DentalEase'); expect(e.html).toContain('viewport');
  });
  it('escapes dynamic HTML content; no raw markup survives', () => { expect(e.html).not.toContain('<script>'); expect(e.html).not.toContain('<b>Care'); expect(e.html).toContain('&lt;script&gt;'); });
  it('subject cannot be header-injected', () => { expect(renderInvitationEmail(inv({ clinicName: 'X\r\nBcc: evil@x.test' }), 'https://a.test').subject).not.toMatch(/[\r\n]/); });
  it('exposes no internal ids', () => { expect(e.html + e.text).not.toMatch(/clinicId|userId/); });
  it('link uses the configured origin, token in the fragment, token url-encoded', () => { expect(buildInvitationLink('https://a.test', 'a-b_c')).toBe('https://a.test/accept-invitation#token=a-b_c'); expect(buildInvitationLink('https://a.test', 'a b')).toContain('a%20b'); });
});

describe('MailInvitationDelivery', () => {
  const mk = (transport: MailTransport, origin: string | null = 'https://app.example.com') => new MailInvitationDelivery(new MailService(transport, opts), { webOrigin: origin } as any);
  it('captured message has the right recipient, subject and link; accepted -> queued true', async () => {
    const cap = new CaptureMailTransport(); expect(await mk(cap).send(inv())).toEqual({ queued: true });
    expect(cap.messages).toHaveLength(1); expect(cap.messages[0].to).toBe('dr@x.test'); expect(cap.messages[0].text).toContain('/accept-invitation#token=');
  });
  it('transport failure -> queued false, nothing thrown', async () => { expect(await mk(new Flaky([{ code: 'EAUTH' }])).send(inv())).toEqual({ queued: false }); });
  it('invalid WEB_URL -> not sent', async () => { const cap = new CaptureMailTransport(); expect(await mk(cap, null).send(inv())).toEqual({ queued: false }); expect(cap.messages).toHaveLength(0); });
  it('retry re-sends the same token: both attempts carry an identical message', async () => {
    const seen: string[] = []; class T extends MailTransport { name = 't'; n = 0; async deliver(m: any) { seen.push(m.text); if (this.n++ === 0) throw { code: 'ECONNECTION' }; return {}; } }
    expect(await mk(new T()).send(inv())).toEqual({ queued: true }); expect(seen).toHaveLength(2); expect(seen[0]).toBe(seen[1]);
  });
  it('logs never contain the token or the link, on success or failure', async () => {
    const spies = ['log', 'warn', 'error', 'debug'].map((m) => jest.spyOn(console, m as any).mockImplementation(() => undefined));
    const d = mk(new Flaky([{ code: 'EAUTH' }])); const w = jest.spyOn((d as any).log, 'warn'); await d.send(inv()); await mk(new CaptureMailTransport()).send(inv());
    const out = JSON.stringify([...spies.map((s) => s.mock.calls), w.mock.calls]); expect(out).not.toContain('T'.repeat(43)); expect(out).not.toContain('accept-invitation'); spies.forEach((s) => s.mockRestore());
  });
});

describe('MailModule wiring (Nest DI, no network)', () => {
  it('resolves to the capture transport outside production and to disabled in production without MAIL_TRANSPORT=smtp', async () => {
    const { Test } = await import('@nestjs/testing'); const { ConfigModule } = await import('@nestjs/config'); const { MailModule, MAIL_CONFIG } = await import('./mail.module');
    const keys = ['NODE_ENV', 'WEB_URL', 'MAIL_TRANSPORT']; const saved = keys.map((k) => process.env[k]);
    const boot = async (env: Record<string, string>) => { keys.forEach((k) => delete process.env[k]); Object.assign(process.env, env); return Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), MailModule] }).compile(); };
    const dev = await boot({ NODE_ENV: 'development' }); expect(dev.get(MailTransport)).toBeInstanceOf(CaptureMailTransport); expect(dev.get(MAIL_CONFIG).transport).toBe('capture');
    const prod = await boot({ NODE_ENV: 'production', WEB_URL: 'https://app.example.com' }); expect(prod.get(MAIL_CONFIG).transport).toBe('disabled');
    expect(await prod.get(MailService).send(msg)).toMatchObject({ state: 'failed', failure: 'disabled' });
    keys.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i])));
  });
});

describe('capture directory (dev/browser verification aid)', () => {
  it('is honoured only by the capture transport outside production, and writes one JSON file per message without logging it', async () => {
    const { mkdtempSync, readdirSync, readFileSync, rmSync } = await import('fs'); const { tmpdir } = await import('os'); const { join } = await import('path');
    const dir = mkdtempSync(join(tmpdir(), 'mailcap-')); try {
      const t = new CaptureMailTransport(100, dir); await t.deliver(msg, 'from@x.test');
      const files = readdirSync(dir); expect(files).toHaveLength(1); expect(JSON.parse(readFileSync(join(dir, files[0]), 'utf8'))).toMatchObject({ to: 'a@b.test', from: 'from@x.test' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
    expect(cfgOf({ MAIL_CAPTURE_DIR: '/x' }).captureDir).toBe('/x');
    expect(cfgOf({ MAIL_CAPTURE_DIR: '/x', MAIL_TRANSPORT: 'disabled' }).captureDir).toBeNull();
    expect(cfgOf({ MAIL_CAPTURE_DIR: '/x', WEB_URL: 'https://a.example.com' }, 'production').captureDir).toBeNull();
  });
  it('D2: production + MAIL_TRANSPORT=smtp without MAIL_FROM fails startup with a clear error (no default sender)', async () => {
    const { Test } = await import('@nestjs/testing'); const { ConfigModule } = await import('@nestjs/config'); const { MailModule } = await import('./mail.module');
    const keys = ['NODE_ENV', 'WEB_URL', 'MAIL_TRANSPORT', 'MAIL_FROM', 'EMAIL_FROM', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS']; const saved = keys.map((k) => process.env[k]);
    const boot = async (env: Record<string, string>) => { keys.forEach((k) => delete process.env[k]); Object.assign(process.env, env); return Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), MailModule] }).compile(); };
    const base = { NODE_ENV: 'production', WEB_URL: 'https://app.example.com', MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '465' };
    try {
      await expect(boot(base)).rejects.toThrow(/Invalid mail configuration: MAIL_FROM is required in production/);
      await expect(boot({ ...base, MAIL_FROM: 'noreply@dentalease.local' })).rejects.toThrow(/MAIL_FROM must be a valid, real sender/);
      await expect(boot({ ...base, MAIL_FROM: 'not-an-address' })).rejects.toThrow(/MAIL_FROM must be a valid/);
      const ok = await boot({ ...base, MAIL_FROM: 'no-reply@clinicmail.in' }); expect((ok.get('MAIL_CONFIG') as any).from).toBe('no-reply@clinicmail.in');
    } finally { keys.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i]))); }
  });
});

describe('D2: sender configuration (resolveMailConfig)', () => {
  const smtp = { MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '465', WEB_URL: 'https://app.example.com' };
  it('production + smtp: a missing, placeholder-domain or malformed MAIL_FROM is fatal; the default sender is never used', () => {
    for (const env of [smtp, { ...smtp, MAIL_FROM: '   ' }, { ...smtp, MAIL_FROM: 'noreply@dentalease.local' }, { ...smtp, MAIL_FROM: 'nope' }]) {
      const c = cfgOf(env, 'production'); expect(c.fatal.length).toBeGreaterThan(0); expect(c.fatal.join()).toMatch(/MAIL_FROM/);
    }
  });
  it('production + smtp: an explicit valid MAIL_FROM (or EMAIL_FROM) is accepted with nothing fatal', () => {
    expect(cfgOf({ ...smtp, MAIL_FROM: 'no-reply@clinicmail.in' }, 'production')).toMatchObject({ fatal: [], from: 'no-reply@clinicmail.in', transport: 'smtp' });
    expect(cfgOf({ ...smtp, EMAIL_FROM: 'ops@clinicmail.in' }, 'production').fatal).toEqual([]);
  });
  it('safe local behaviour is unchanged: capture, disabled and non-production keep the default sender and are never fatal', () => {
    expect(cfgOf({}).fatal).toEqual([]); expect(cfgOf({}).from).toBe('noreply@dentalease.local');
    expect(cfgOf(smtp).fatal).toEqual([]);                                                      // development + smtp: no MAIL_FROM needed
    expect(cfgOf({ WEB_URL: 'https://app.example.com' }, 'production')).toMatchObject({ fatal: [], transport: 'disabled' });   // production, no MAIL_TRANSPORT
    expect(cfgOf({ MAIL_TRANSPORT: 'capture', WEB_URL: 'https://app.example.com' }, 'production').fatal).toEqual([]);
  });
});

describe('D2 hardening: blank fallback and placeholder domains', () => {
  const smtp = { MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '465', WEB_URL: 'https://app.example.com' };
  it('a blank or whitespace MAIL_FROM falls back to EMAIL_FROM; both blank is fatal in production smtp', () => {
    expect(cfgOf({ ...smtp, MAIL_FROM: '', EMAIL_FROM: 'ops@clinicmail.in' }, 'production')).toMatchObject({ fatal: [], from: 'ops@clinicmail.in' });
    expect(cfgOf({ ...smtp, MAIL_FROM: '   ', EMAIL_FROM: 'ops@clinicmail.in' }, 'production').from).toBe('ops@clinicmail.in');
    expect(cfgOf({ ...smtp, MAIL_FROM: 'a@clinicmail.in', EMAIL_FROM: 'b@clinicmail.in' }, 'production').from).toBe('a@clinicmail.in');   // MAIL_FROM wins when set
    expect(cfgOf({ ...smtp, MAIL_FROM: '', EMAIL_FROM: ' ' }, 'production').fatal.join()).toMatch(/MAIL_FROM is required/);
  });
  it.each(['a@example.com', 'a@mail.example.com', 'a@example.org', 'a@example.net', 'a@x.test', 'a@host.example', 'a@x.invalid', 'a@x.localhost', 'a@localhost', 'a@clinic.local', 'a@dentalease.local', 'a@sub.dentalease.local', 'A@EXAMPLE.COM'])('production rejects the placeholder sender %s', (from) => {
    expect(cfgOf({ ...smtp, MAIL_FROM: from }, 'production').fatal.join()).toMatch(/real sender|placeholder/);
  });
  it.each(['no-reply@clinicmail.in', 'noreply@dentalease.in', 'care@smile-dental.com', 'no-reply@myexample.com', 'a@examples.org', 'a@contest.com', 'a@notlocal.io', 'a@testing.co.uk', 'a@mail.localhost.in'])('production accepts the legitimate sender %s', (from) => {
    expect(cfgOf({ ...smtp, MAIL_FROM: from }, 'production')).toMatchObject({ fatal: [], from });
  });
  it('placeholder domains stay usable outside production-smtp (local capture / development)', () => {
    expect(cfgOf({ MAIL_FROM: 'a@example.com' }).fatal).toEqual([]); expect(cfgOf({ ...smtp, MAIL_FROM: 'a@x.test' }).fatal).toEqual([]);
    expect(cfgOf({ MAIL_FROM: 'a@example.com', WEB_URL: 'https://app.example.com' }, 'production')).toMatchObject({ fatal: [], transport: 'disabled' });
  });
});
