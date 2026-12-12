/**
 * Queue / cron failure reporting (Phase 1 error management). Evidence type: unit tests with the REAL ErrorEmailService and a stub
 * SMTP transport (no Redis, no network, no real e-mail).
 */
import { ErrorEmailService } from '../logger/error-email.service';
import { MetricsService } from './metrics.service';
import { BackgroundFailureReporter } from './background-failures';
import { setLogSink } from './structured-logger';
import { getRequestId } from './context-store';

const cfg = (over: Record<string, string> = {}) => ({ get: (k: string) => ({ NODE_ENV: 'production', ALERT_EMAIL_TO: 'support@example.com', ALERT_EMAIL_FROM: 'alerts@example.com', ALERT_RETRY_BASE_MS: '5', ALERT_COOLDOWN_SECONDS: '60', ...over } as Record<string, string>)[k] }) as any;
const okInfo = { accepted: ['support@example.com'], rejected: [], messageId: '<id@test>' };
const stub = () => ({ sendMail: jest.fn(async (_m: any) => okInfo), close: jest.fn(), verify: jest.fn(async () => true) });

let logs: any[]; let restore: () => void;
beforeEach(() => { logs = []; restore = setLogSink((l) => logs.push(JSON.parse(l))); });
afterEach(() => { restore(); jest.restoreAllMocks(); });
const evs = (name: string) => logs.filter((l) => l.event === name);

function make(over: Record<string, string> = {}) {
  const metrics = new MetricsService(); const t = stub();
  const alerts = new ErrorEmailService(cfg(over), metrics, t as any);
  return { rep: new BackgroundFailureReporter(alerts, metrics), alerts, metrics, t };
}
const job = (made: number, attempts = 3, data: any = { clinicId: 'c-1', requestId: 'req-origin-0001' }) => ({ id: 42, name: '__default__', attemptsMade: made, opts: { attempts }, data });
const leaky = Object.assign(new Error('insert failed for Asha Rao phone 9876543210 asha@example.com'), { name: 'PrismaClientKnownRequestError' });
const settle = (alerts: ErrorEmailService, over?: any) => alerts;

describe('Bull job failure: retries versus exhaustion', () => {
  it('a failed attempt with retries left is logged (warn) and counted, and is NOT e-mailed', async () => {
    const { rep, t, metrics } = make();
    expect(rep.jobFailed('notifications', job(1) as any, leaky)).toEqual({ final: false });
    expect(evs('queue.job_failed')).toHaveLength(1);
    expect(evs('queue.job_failed')[0]).toMatchObject({ level: 'warn', queue: 'notifications', jobId: '42', attemptsMade: 1, attempts: 3, willRetry: true });
    expect(metrics.getCounter('queue_job_failures_total', { queue: 'notifications', final: 'false' })).toBe(1);
    expect(metrics.getCounter('alerts_requested_total', { severity: 'critical' })).toBe(0);
    expect(t.sendMail).not.toHaveBeenCalled();
  });

  it('the last attempt (retries exhausted) logs at error, counts, and sends ONE critical alert to the configured recipient', async () => {
    const { rep, t, metrics, alerts } = make();
    expect(rep.jobFailed('notifications', job(3) as any, leaky)).toEqual({ final: true });
    expect(evs('queue.job_exhausted')[0]).toMatchObject({ level: 'error', queue: 'notifications', attemptsMade: 3, willRetry: false });
    expect(metrics.getCounter('queue_jobs_exhausted_total', { queue: 'notifications' })).toBe(1);
    expect(metrics.getCounter('alerts_queued_total', { severity: 'critical' })).toBe(1);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.sendMail).toHaveBeenCalledTimes(1);
    const mail = t.sendMail.mock.calls[0][0];
    expect(mail.to).toEqual(['support@example.com']);
    expect(mail.subject).toMatch(/CRITICAL|critical/i);
    expect(mail.subject + mail.text).toContain('QUEUE_JOB_EXHAUSTED');
    expect(alerts.getStatus().recipientsConfigured).toBe(1);
  });

  it('never logs or mails the exception message or the job data (patient data, phone, e-mail, clinic ids)', async () => {
    const { rep, t } = make();
    rep.jobFailed('notifications', job(3, 3, { clinicId: 'c-1', requestId: 'req-origin-0001', body: 'Asha Rao root canal', userId: 'u-9' }) as any, leaky);
    await new Promise((r) => setTimeout(r, 30));
    const text = JSON.stringify(logs) + JSON.stringify(t.sendMail.mock.calls);
    for (const leak of ['Asha Rao', '9876543210', 'asha@example.com', 'root canal', 'insert failed']) expect(text).not.toContain(leak);
  });

  it('five jobs exhausting in one burst produce ONE e-mail; the next window reports how many were suppressed', async () => {
    const { rep, t, metrics, alerts } = make();
    const now = jest.spyOn(Date, 'now'); const t0 = 1_800_000_000_000; now.mockReturnValue(t0);
    for (let i = 0; i < 5; i++) rep.jobFailed('notifications', job(3) as any, leaky);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.sendMail).toHaveBeenCalledTimes(1);
    expect(metrics.getCounter('alerts_suppressed_total', { reason: 'duplicate' })).toBe(4);
    expect(metrics.getCounter('queue_jobs_exhausted_total', { queue: 'notifications' })).toBe(5);   // every job still counted
    now.mockReturnValue(t0 + 61_000);
    rep.jobFailed('notifications', job(3) as any, leaky);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.sendMail).toHaveBeenCalledTimes(2);
    expect(t.sendMail.mock.calls[1][0].text).toContain('Occurrences since last alert: 5');
    void alerts;
  });

  it('a different queue is a different incident', async () => {
    const { rep, t } = make();
    rep.jobFailed('notifications', job(3) as any, leaky); rep.jobFailed('billing', job(3) as any, leaky);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.sendMail).toHaveBeenCalledTimes(2);
  });

  it('keeps the correlation id the job was enqueued under on its log lines and its alert', async () => {
    const { rep } = make();
    rep.jobFailed('notifications', job(3) as any, leaky);
    expect(evs('queue.job_exhausted')[0].requestId).toBe('req-origin-0001');
    expect(evs('alert.queued')[0].requestId).toBe('req-origin-0001');
  });

  it('critical-only policy (ALERT_MIN_SEVERITY=critical): exhaustion still mails, an ordinary error alert does not', async () => {
    const { rep, alerts, t } = make({ ALERT_MIN_SEVERITY: 'critical' });
    expect(alerts.report({ severity: 'error', code: 'INTERNAL_ERROR', subsystem: 'internal', summary: 'x', route: '/r' }).outcome).toBe('suppressed');
    rep.jobFailed('notifications', job(3) as any, leaky);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.sendMail).toHaveBeenCalledTimes(1);
  });

  it('a job without attempts configuration is treated as final (one attempt)', () => {
    const { rep } = make();
    expect(rep.jobFailed('q', { id: 1, attemptsMade: 1, opts: {} } as any, new Error('x'))).toEqual({ final: true });
    expect(rep.jobFailed('q', undefined, new Error('x'))).toEqual({ final: true });
  });
});

describe('Bull queue error (connection level)', () => {
  it('is logged, counted and sent as one deduplicated critical alert, without the message', async () => {
    const { rep, t, metrics } = make();
    const redis = Object.assign(new Error('connect ECONNREFUSED 10.1.2.3:6379 password=hunter2'), { code: 'ECONNREFUSED' });
    for (let i = 0; i < 4; i++) rep.queueError('notifications', redis);
    await new Promise((r) => setTimeout(r, 30));
    expect(evs('queue.error')).toHaveLength(4);
    expect(metrics.getCounter('queue_errors_total', { queue: 'notifications' })).toBe(4);
    expect(t.sendMail).toHaveBeenCalledTimes(1);
    const mail = JSON.stringify(t.sendMail.mock.calls);
    expect(JSON.stringify(logs)).not.toContain('hunter2');       // logs: system-coded errors keep a scrubbed message (existing summariseError policy), secrets redacted
    expect(mail).not.toContain('hunter2'); expect(mail).not.toContain('10.1.2.3'); expect(mail).not.toContain('ECONNREFUSED 10');   // the e-mail carries name + code only
    expect(mail).toContain('QUEUE_ERROR');
  });
});

describe('cron failure reporting and recovery', () => {
  it('a failing tick is reported (log + metric + critical alert), not rethrown, and runs under its own correlation id', async () => {
    const { rep, t, metrics } = make();
    let seen: string | undefined;
    await expect(rep.runCron('reminder-24h', async () => { seen = getRequestId(); throw leaky; })).resolves.toBeUndefined();
    expect(seen).toMatch(/^cron-reminder-24h-[0-9a-f]{8}$/);
    expect(evs('cron.failed')[0]).toMatchObject({ level: 'error', job: 'reminder-24h', requestId: seen });
    expect(metrics.getCounter('cron_failures_total', { job: 'reminder-24h' })).toBe(1);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.sendMail).toHaveBeenCalledTimes(1);
    expect(t.sendMail.mock.calls[0][0].subject + t.sendMail.mock.calls[0][0].text).toContain('CRON_FAILED');
    expect(JSON.stringify(logs) + JSON.stringify(t.sendMail.mock.calls)).not.toContain('Asha Rao');
  });

  it('repeated failures of the same job inside the cooldown are one e-mail; different jobs are separate incidents', async () => {
    const { rep, t } = make();
    for (let i = 0; i < 3; i++) await rep.runCron('followup-dispatch', async () => { throw new Error('db'); });
    await rep.runCron('reminder-48h', async () => { throw new Error('db'); });
    await new Promise((r) => setTimeout(r, 30));
    expect(t.sendMail).toHaveBeenCalledTimes(2);
  });

  it('the first success after a failure sends ONE recovery notice; later successes send nothing', async () => {
    const { rep, t, metrics } = make();
    await rep.runCron('reminder-24h', async () => { throw new Error('db down'); });
    await rep.runCron('reminder-24h', async () => undefined);
    await rep.runCron('reminder-24h', async () => undefined);
    await new Promise((r) => setTimeout(r, 40));
    expect(evs('cron.recovered')).toHaveLength(1);
    expect(metrics.getCounter('cron_recoveries_total', { job: 'reminder-24h' })).toBe(1);
    expect(t.sendMail).toHaveBeenCalledTimes(2);                               // failure + recovery
    expect(t.sendMail.mock.calls[1][0].subject + t.sendMail.mock.calls[1][0].text).toContain('CRON_RECOVERED');
  });

  it('a job that never failed reports no recovery; a healthy tick sends nothing', async () => {
    const { rep, t } = make();
    await rep.runCron('reminder-24h', async () => undefined);
    expect(evs('cron.recovered')).toHaveLength(0);
    expect(t.sendMail).not.toHaveBeenCalled();
  });

  it('per-item failures are counted but never e-mailed (they are retried next tick)', () => {
    const { rep, t, metrics } = make();
    rep.cronItemFailed('reminder-24h'); rep.cronItemFailed('reminder-24h');
    expect(metrics.getCounter('cron_item_failures_total', { job: 'reminder-24h' })).toBe(2);
    expect(t.sendMail).not.toHaveBeenCalled();
  });
});

describe('robustness', () => {
  it('works with no alert service or metrics, and never throws even if the alert service does', async () => {
    const bare = new BackgroundFailureReporter();
    expect(() => bare.jobFailed('q', job(3) as any, leaky)).not.toThrow();
    expect(() => bare.queueError('q', leaky)).not.toThrow();
    await expect(bare.runCron('x', async () => { throw leaky; })).resolves.toBeUndefined();
    const broken = new BackgroundFailureReporter({ report: () => { throw new Error('boom'); } } as any, new MetricsService());
    expect(() => broken.jobFailed('q', job(3) as any, leaky)).not.toThrow();
    expect(() => broken.queueError('q', leaky)).not.toThrow();
    await expect(broken.runCron('x', async () => { throw leaky; })).resolves.toBeUndefined();
  });
  it('uses the existing alert service only: no second mail or logging framework in the source', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'background-failures.ts'), 'utf8');
    expect(src).not.toMatch(/nodemailer|createTransport|winston|console\./);
    expect(src).toContain('ErrorEmailService');
  });
});
