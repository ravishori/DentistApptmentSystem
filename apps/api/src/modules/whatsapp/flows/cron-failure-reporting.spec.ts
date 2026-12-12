/** The three scheduler entry points report a failing tick through the shared reporter (Phase 1). Unit tests: fake Prisma that throws, real reporter + alert service, stub SMTP. */
jest.mock('../../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
import { ReminderFlow } from './reminder.flow';
import { FollowupFlow } from './followup.flow';
import { RemindersService } from '../../appointments/reminders.service';
import { ErrorEmailService } from '../../../common/logger/error-email.service';
import { MetricsService } from '../../../common/observability/metrics.service';
import { BackgroundFailureReporter } from '../../../common/observability/background-failures';
import { setLogSink } from '../../../common/observability/structured-logger';

const cfg: any = { get: (k: string) => ({ NODE_ENV: 'production', ALERT_EMAIL_TO: 'support@example.com', ALERT_EMAIL_FROM: 'alerts@example.com', ALERT_RETRY_BASE_MS: '5' } as any)[k] };
let logs: any[]; let restore: () => void;
beforeEach(() => { logs = []; restore = setLogSink((l) => logs.push(JSON.parse(l))); });
afterEach(() => restore());
const tick = () => new Promise((r) => setTimeout(r, 30));

function env() {
  const metrics = new MetricsService();
  const t = { sendMail: jest.fn(async () => ({ accepted: ['support@example.com'], rejected: [], messageId: '<i>' })), close: jest.fn(), verify: jest.fn() };
  const rep = new BackgroundFailureReporter(new ErrorEmailService(cfg, metrics, t as any), metrics);
  return { rep, metrics, t };
}
let failing = true;
const prisma: any = { appointment: { findMany: jest.fn(async () => { if (failing) throw Object.assign(new Error('connection refused for Asha Rao'), { name: 'PrismaClientInitializationError' }); return []; }) } };
beforeEach(() => { failing = true; prisma.appointment.findMany.mockClear(); });

const entries: Array<[string, (rep?: BackgroundFailureReporter) => () => Promise<void>]> = [
  ['reminder-48h',            (rep) => { const f = new ReminderFlow(prisma, {} as any, undefined, undefined, rep); return () => f.dispatch48h(); }],
  ['reminder-24h',            (rep) => { const f = new ReminderFlow(prisma, {} as any, undefined, undefined, rep); return () => f.dispatch24h(); }],
  ['followup-dispatch',       (rep) => { const f = new FollowupFlow(prisma, {} as any, {} as any, undefined, undefined, rep); return () => f.dispatch(); }],
  ['appointment-reminders',   (rep) => { const s = new RemindersService(prisma, { emitAsync: jest.fn() } as any, rep); return () => s.dispatch(); }],
];

describe.each(entries)('%s', (job, build) => {
  it('a failing tick is reported once (log, metric, critical alert), carries a cron correlation id, and does not throw', async () => {
    const { rep, metrics, t } = env();
    await expect(build(rep)()).resolves.toBeUndefined();
    const l = logs.find((x) => x.event === 'cron.failed');
    expect(l).toMatchObject({ job, level: 'error' });
    expect(l.requestId).toMatch(new RegExp(`^cron-${job}-`));
    expect(metrics.getCounter('cron_failures_total', { job })).toBe(1);
    await tick();
    expect(t.sendMail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logs) + JSON.stringify(t.sendMail.mock.calls)).not.toContain('Asha Rao');
  });
  it('the next successful tick reports recovery once', async () => {
    const { rep, t } = env();
    const run = build(rep);
    await run(); failing = false; await run(); await run(); await tick();
    expect(logs.filter((x) => x.event === 'cron.recovered')).toHaveLength(1);
    expect(t.sendMail).toHaveBeenCalledTimes(2);
  });
  it('without the reporter the original behaviour is kept: the failure propagates to the scheduler', async () => {
    await expect(build(undefined)()).rejects.toThrow();
  });
});
