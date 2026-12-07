import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ErrorEmailService } from '../logger/error-email.service';
import { MetricsService } from './metrics.service';
import { logEvent } from './structured-logger';
import { getRequestContext, runWithRequestContext } from './context-store';
import { sanitizeText, summariseError } from './redaction';

/** Subset of a Bull job that the reporter needs (kept structural so tests need no Redis). */
export interface JobLike {
  id?: string | number;
  name?: string;
  attemptsMade?: number;
  opts?: { attempts?: number };
  data?: { requestId?: string; clinicId?: string } | null;
}

/**
 * ONE place that turns a failure OUTSIDE an HTTP request (queue jobs, cron ticks) into a structured log line, metrics and a
 * de-duplicated critical alert. It reuses ErrorEmailService (no second mail or logging path): the alert recipient,
 * transport, cooldown and caps are the existing alert configuration.
 *
 * Rules: never throws; never logs or mails an exception MESSAGE (only name + code, see summariseError) and never job data;
 * retries that will still happen are logged and counted but NOT e-mailed (only exhaustion / a broken queue / a failed
 * tick is a critical incident).
 */
@Injectable()
export class BackgroundFailureReporter {
  /** cron jobs whose last run failed: the next success is reported once as a recovery. */
  private readonly failing = new Set<string>();

  constructor(
    @Optional() @Inject(ErrorEmailService) private readonly alerts?: ErrorEmailService,
    @Optional() @Inject(MetricsService) private readonly metrics?: MetricsService,
  ) {}

  /** Bull `failed` event. `final` = no retry will follow. */
  jobFailed(queue: string, job: JobLike | undefined, err: unknown): { final: boolean } {
    let final = true;
    try {
      const attempts = job?.opts?.attempts ?? 1;
      const made = job?.attemptsMade ?? attempts;
      final = made >= attempts;
      const s = summariseError(err);
      const run = () => {
        this.metrics?.inc('queue_job_failures_total', { queue, final: String(final) });
        logEvent(final ? 'error' : 'warn', final ? 'queue.job_exhausted' : 'queue.job_failed', {
          queue, jobId: job?.id !== undefined ? String(job.id) : undefined, jobName: job?.name && job.name !== '__default__' ? sanitizeText(job.name, 60) : undefined,
          attemptsMade: made, attempts, willRetry: !final, error: s,
        });
        if (final) {
          this.metrics?.inc('queue_jobs_exhausted_total', { queue });
          this.alerts?.report({
            severity: 'critical', code: 'QUEUE_JOB_EXHAUSTED', subsystem: 'queue', discriminator: queue,
            summary: `Queue "${queue}" job gave up after ${made} attempt(s) (${s.name}${s.code ? ` ${s.code}` : ''})`,
            requestId: job?.data?.requestId, clinicId: job?.data?.clinicId,
          });
        }
      };
      this.withJobContext(job, run);
    } catch { /* reporting must never throw */ }
    return { final };
  }

  /** Bull `error` event (Redis/connection level, no job). */
  queueError(queue: string, err: unknown): void {
    try {
      const s = summariseError(err);
      this.metrics?.inc('queue_errors_total', { queue });
      logEvent('error', 'queue.error', { queue, error: s });
      this.alerts?.report({
        severity: 'critical', code: 'QUEUE_ERROR', subsystem: 'queue', discriminator: queue,
        summary: `Queue "${queue}" reported an error (${s.name}${s.code ? ` ${s.code}` : ''})`,
      });
    } catch { /* never throw */ }
  }

  /** A whole cron tick failed (e.g. its query). Per-item failures use `cronItemFailed`. */
  cronFailed(job: string, err: unknown): void {
    try {
      const s = summariseError(err);
      this.failing.add(job);
      this.metrics?.inc('cron_failures_total', { job });
      logEvent('error', 'cron.failed', { job, error: s });
      this.alerts?.report({
        severity: 'critical', code: 'CRON_FAILED', subsystem: 'cron', discriminator: job,
        summary: `Scheduled job "${job}" failed (${s.name}${s.code ? ` ${s.code}` : ''})`,
      });
    } catch { /* never throw */ }
  }

  /** One item of a batch failed; the batch retries it next tick, so it is counted and logged by the caller, not mailed. */
  cronItemFailed(job: string): void {
    try { this.metrics?.inc('cron_item_failures_total', { job }); } catch { /* never throw */ }
  }

  cronSucceeded(job: string): void {
    try {
      if (!this.failing.delete(job)) return;
      this.metrics?.inc('cron_recoveries_total', { job });
      logEvent('info', 'cron.recovered', { job });
      this.alerts?.report({
        severity: 'critical', kind: 'recovery', code: 'CRON_RECOVERED', subsystem: 'cron', discriminator: job,
        summary: `Scheduled job "${job}" ran successfully again after a failure`,
      });
    } catch { /* never throw */ }
  }

  /**
   * Run a cron tick inside a fresh correlation context (a cron has no HTTP request, so it gets its own request/trace id that
   * every log line and alert of the tick carries). Failures are reported here and NOT rethrown; success clears a failure.
   */
  async runCron(job: string, fn: () => Promise<void>): Promise<void> {
    const id = randomUUID();
    await runWithRequestContext({ requestId: `cron-${job}-${id.slice(0, 8)}`, traceId: id.replace(/-/g, '') }, async () => {
      try { await fn(); this.cronSucceeded(job); } catch (err) { this.cronFailed(job, err); }
    });
  }

  /** Re-enter the correlation id the job was enqueued under, when there is one and no request context is active. */
  private withJobContext(job: JobLike | undefined, fn: () => void): void {
    const rid = job?.data?.requestId;
    if (rid && !getRequestContext()) runWithRequestContext({ requestId: rid, traceId: rid, clinicId: job?.data?.clinicId }, fn);
    else fn();
  }
}
