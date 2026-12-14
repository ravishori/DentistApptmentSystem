/**
 * Mail configuration, validated from a key->value reader (ConfigService or a plain object).
 *   MAIL_TRANSPORT = capture | smtp | disabled   (default: capture outside production, disabled in production)
 *   MAIL_FROM (legacy EMAIL_FROM)                 sender address. In production with MAIL_TRANSPORT=smtp it is REQUIRED and valid and on a non-placeholder domain (not example.*, *.test/.example/.invalid/.localhost/.local, dentalease.local): otherwise startup fails (`fatal`); a blank MAIL_FROM falls back to EMAIL_FROM;
 *                                                 elsewhere the safe local default noreply@dentalease.local applies (capture/disabled never send)
 *   SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_SECURE   shared with the operator-alert mailer; not duplicated
 *   MAIL_SMTP_TIMEOUT_MS (default 10000), MAIL_MAX_ATTEMPTS (default 2, max 3), MAIL_RETRY_BASE_MS (default 500)
 *   MAIL_CAPTURE_DIR (capture transport only, never in production): also writes each captured message as a JSON file there (dev inspection / browser tests)
 *   WEB_URL                                       application origin used in links (https required in production)
 * Production never defaults to capture and never sends unless MAIL_TRANSPORT=smtp is set explicitly.
 */
export interface MailConfig {
  transport: 'capture' | 'smtp' | 'disabled'; from: string; webOrigin: string | null;
  smtp?: { host: string; port: number; secure: boolean; user?: string; pass?: string };
  captureDir: string | null; timeoutMs: number; maxAttempts: number; retryBaseMs: number; problems: string[];
  /** Configuration errors that must stop application startup (the module throws on any). Empty outside production-smtp sender checks. */
  fatal: string[];
}
type Reader = (key: string) => string | undefined;
const EMAIL = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/;
/** Reserved / placeholder sender domains (RFC 2606, RFC 6761 and the project's own default): never a real mailbox, so never acceptable as a production sender. */
const PLACEHOLDER_DOMAIN = /@(?:(?:[^@.]+\.)*(?:example\.(?:com|net|org)|dentalease\.local)|(?:[^@]+\.)?(?:test|example|invalid|localhost|local)|localhost)$/i;

/** Returns the origin of `raw` if it is a clean http(s) base URL (no credentials, path, query or fragment), else null. */
export function validateWebOrigin(raw: string | undefined, production: boolean): string | null {
  if (!raw) return null;
  let u: URL; try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && !production)) return null;
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null;
  return u.origin;
}

export function resolveMailConfig(get: Reader, nodeEnv = 'development'): MailConfig {
  const production = nodeEnv === 'production'; const problems: string[] = []; const fatal: string[] = [];
  const num = (k: string, d: number, min: number, max: number) => { const n = Number(get(k)); return Number.isFinite(n) && n >= min && n <= max && get(k) ? Math.floor(n) : d; };
  const requested = (get('MAIL_TRANSPORT') ?? '').trim().toLowerCase();
  let transport: MailConfig['transport'] = requested === 'smtp' || requested === 'capture' || requested === 'disabled' ? requested : production ? 'disabled' : 'capture';
  if (requested && !['smtp', 'capture', 'disabled'].includes(requested)) problems.push('MAIL_TRANSPORT must be capture, smtp or disabled');
  if (production && transport === 'capture') { problems.push('capture transport is not allowed in production'); transport = 'disabled'; }
  const explicitFrom = [get('MAIL_FROM'), get('EMAIL_FROM')].map((v) => (v ?? '').trim()).find((v) => v) ?? '';   // a blank MAIL_FROM falls back to EMAIL_FROM
  const from = explicitFrom || 'noreply@dentalease.local';
  if (production && transport === 'smtp') {
    // D2: a real sender must be configured on purpose; the placeholder default must never be used to send real mail.
    if (!explicitFrom) fatal.push('MAIL_FROM is required in production when MAIL_TRANSPORT=smtp (no default sender is used)');
    else if (!EMAIL.test(explicitFrom) || PLACEHOLDER_DOMAIN.test(explicitFrom)) fatal.push('MAIL_FROM must be a valid, real sender address in production (not a reserved or placeholder domain)');
  } else if (!EMAIL.test(from)) problems.push('MAIL_FROM is not a valid address');
  const webOrigin = validateWebOrigin(get('WEB_URL') ?? (production ? undefined : 'http://localhost:3000'), production);
  if (!webOrigin) problems.push('WEB_URL must be a clean origin (https in production)');
  let smtp: MailConfig['smtp'];
  if (transport === 'smtp') {
    const host = get('SMTP_HOST'); const port = Number(get('SMTP_PORT') ?? 587);
    if (!host) problems.push('SMTP_HOST is required for the smtp transport');
    if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('SMTP_PORT is invalid');
    const secureFlag = get('SMTP_SECURE');
    smtp = { host: host ?? '', port, secure: secureFlag !== undefined ? secureFlag === 'true' : port === 465, user: get('SMTP_USER') || undefined, pass: get('SMTP_PASS') || undefined };
    if (!!smtp.user !== !!smtp.pass) problems.push('SMTP_USER and SMTP_PASS must be set together');
  }
  let captureDir = (get('MAIL_CAPTURE_DIR') ?? '').trim() || null;
  if (captureDir && (production || transport !== 'capture')) { problems.push('MAIL_CAPTURE_DIR is only honoured by the capture transport outside production'); captureDir = null; }
  // Unusable configuration fails closed: nothing is sent.
  if (problems.length && transport === 'smtp') transport = 'disabled';
  return { transport, from, webOrigin, smtp, captureDir, timeoutMs: num('MAIL_SMTP_TIMEOUT_MS', 10_000, 1000, 60_000), maxAttempts: num('MAIL_MAX_ATTEMPTS', 2, 1, 3), retryBaseMs: num('MAIL_RETRY_BASE_MS', 500, 0, 10_000), problems, fatal };
}
