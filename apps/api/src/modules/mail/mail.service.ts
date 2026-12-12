import { Inject, Injectable, Logger } from '@nestjs/common';
import { MailFailure, MailMessage, MailResult, MailTransport } from './mail.types';

export const MAIL_OPTIONS = 'MAIL_OPTIONS';
export interface MailOptions { from: string; maxAttempts: number; retryBaseMs: number; disabled: boolean }

/** Maps a transport error to a coarse category. The error text is never kept: it can contain the recipient or server details. */
export function classifyMailError(e: any): MailFailure {
  const code = String(e?.code ?? ''); const rc = Number(e?.responseCode);
  if (code === 'EAUTH' || rc === 535 || rc === 534) return 'auth';
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return 'timeout';
  if (['ECONNECTION', 'ECONNREFUSED', 'ECONNRESET', 'ESOCKET', 'EDNS', 'ENOTFOUND', 'EHOSTUNREACH'].includes(code)) return 'connection';
  if (code === 'EENVELOPE' || (rc >= 550 && rc <= 559)) return 'recipient_rejected';
  if (rc >= 400 && rc < 500) return 'temporary';
  return 'unknown';
}
const RETRYABLE: MailFailure[] = ['connection', 'timeout', 'temporary'];

@Injectable()
export class MailService {
  private readonly log = new Logger('MailService');
  constructor(@Inject(MailTransport) private readonly transport: MailTransport, @Inject(MAIL_OPTIONS) private readonly opts: MailOptions) {}

  /** Never throws. Retries only transient failures, re-sending the SAME message (callers must not mint new tokens). */
  async send(message: MailMessage): Promise<MailResult> {
    const transport = this.transport.name;
    if (this.opts.disabled) return { state: 'failed', attempts: 0, transport, failure: 'disabled' };
    let failure: MailFailure = 'unknown'; let attempts = 0;
    while (attempts < this.opts.maxAttempts) {
      attempts++;
      try { const r = await this.transport.deliver(message, this.opts.from); return { state: 'accepted', attempts, transport, messageId: r.messageId }; }
      catch (e) { failure = classifyMailError(e); }
      if (!RETRYABLE.includes(failure) || attempts >= this.opts.maxAttempts) break;
      await new Promise((r) => setTimeout(r, this.opts.retryBaseMs * attempts));
    }
    this.log.warn(`mail not sent: transport=${transport} failure=${failure} attempts=${attempts}`);   // no recipient, subject or body
    return { state: 'failed', attempts, transport, failure };
  }
}
