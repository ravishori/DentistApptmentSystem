/** Notification queue wiring (Phase 1): failed/error handlers are registered on the Bull events and delegate to the shared reporter; the enqueue path keeps the correlation id. */
jest.mock('../../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
import { BULL_MODULE_ON_QUEUE_EVENT } from '@nestjs/bull/dist/bull.constants';
import { NotificationsProcessor } from './notifications.processor';
import { NotificationsService, NOTIFICATION_QUEUE } from '../notifications.service';
import { BackgroundFailureReporter } from '../../../common/observability/background-failures';
import { runWithRequestContext } from '../../../common/observability/context-store';
import { setLogSink } from '../../../common/observability/structured-logger';
import { MetricsService } from '../../../common/observability/metrics.service';

let restore: () => void; let logs: any[];
beforeEach(() => { logs = []; restore = setLogSink((l) => logs.push(JSON.parse(l))); });
afterEach(() => restore());

const eventOf = (name: keyof NotificationsProcessor) => Reflect.getMetadata(BULL_MODULE_ON_QUEUE_EVENT, (NotificationsProcessor.prototype as any)[name]);

describe('NotificationsProcessor event handlers', () => {
  it('registers a handler on Bull "failed" and on Bull "error" (not left to default silence)', () => {
    expect(eventOf('onFailed')?.eventName).toBe('failed');
    expect(eventOf('onError')?.eventName).toBe('error');
  });
  it('delegates failed/error to the reporter with the notifications queue name', () => {
    const rep = { jobFailed: jest.fn(), queueError: jest.fn() } as unknown as BackgroundFailureReporter;
    const p = new NotificationsProcessor({} as any, rep);
    const job = { id: 1, attemptsMade: 3, opts: { attempts: 3 }, data: {} } as any; const err = new Error('x');
    p.onFailed(job, err); p.onError(err);
    expect(rep.jobFailed).toHaveBeenCalledWith(NOTIFICATION_QUEUE, job, err);
    expect(rep.queueError).toHaveBeenCalledWith(NOTIFICATION_QUEUE, err);
  });
  it('without a reporter the handlers are harmless', () => {
    const p = new NotificationsProcessor({} as any);
    expect(() => { p.onFailed({} as any, new Error('x')); p.onError(new Error('x')); }).not.toThrow();
  });
  it('a failing handle() rethrows (so Bull retries) and logs nothing itself: the failed handler reports once per attempt', async () => {
    const prisma: any = { notification: { create: jest.fn(async () => { throw new Error('db down'); }) } };
    const p = new NotificationsProcessor(prisma);
    await expect(p.handle({ data: { clinicId: 'c', userId: 'u', type: 'payment_received', title: 't', body: 'b' } } as any)).rejects.toThrow('db down');
    expect(logs.filter((l) => l.level === 'error')).toHaveLength(0);
  });
  it('end to end through the reporter: attempts 1-2 only warn, attempt 3 is exhausted', () => {
    const metrics = new MetricsService(); const rep = new BackgroundFailureReporter(undefined, metrics);
    const p = new NotificationsProcessor({} as any, rep);
    for (const n of [1, 2, 3]) p.onFailed({ id: 7, attemptsMade: n, opts: { attempts: 3 }, data: {} } as any, new Error('x'));
    expect(metrics.getCounter('queue_job_failures_total', { queue: 'notifications', final: 'false' })).toBe(2);
    expect(metrics.getCounter('queue_jobs_exhausted_total', { queue: 'notifications' })).toBe(1);
  });
});

describe('NotificationsService.enqueue correlation', () => {
  const svc = () => { const add = jest.fn(async () => undefined); return { s: new NotificationsService({ add } as any, {} as any), add }; };
  it('stamps the active request id on the job so a failed job traces back to its request, and keeps the retry options', async () => {
    const { s, add } = svc();
    await runWithRequestContext({ requestId: 'req-enqueue-0001', traceId: 't' }, () => s.enqueue({ clinicId: 'c', type: 'payment_received', title: 't', body: 'b' } as any));
    const [data, opts] = add.mock.calls[0] as any[];
    expect(data.requestId).toBe('req-enqueue-0001');
    expect(opts).toMatchObject({ attempts: 3, backoff: { type: 'exponential' } });
  });
  it('outside a request (e.g. an event listener) no id is invented', async () => {
    const { s, add } = svc();
    await s.enqueue({ clinicId: 'c', type: 'payment_received', title: 't', body: 'b' } as any);
    expect((add.mock.calls[0] as any[])[0].requestId).toBeUndefined();
  });
});
