import * as nodemailer from 'nodemailer';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { MailMessage, MailTransport } from './mail.types';
import { MailConfig } from './mail-config';

/** SMTP via nodemailer. Credentials come from configuration only; nothing here logs them or the message. */
export class SmtpMailTransport extends MailTransport {
  readonly name = 'smtp';
  private readonly t: nodemailer.Transporter;
  constructor(cfg: NonNullable<MailConfig['smtp']>, timeoutMs: number) {
    super();
    this.t = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.secure, ...(cfg.user && cfg.pass ? { auth: { user: cfg.user, pass: cfg.pass } } : {}), connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs });
  }
  async deliver(m: MailMessage, from: string) {
    const r = await this.t.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text });
    if (!r.accepted?.length) throw Object.assign(new Error('no recipient accepted'), { code: 'EENVELOPE' });
    return { messageId: r.messageId };
  }
}

/** Local/test capture: keeps messages in a bounded in-memory list. Never logs content, never opens a socket. */
export class CaptureMailTransport extends MailTransport {
  readonly name = 'capture';
  private readonly box: (MailMessage & { from: string; at: Date })[] = [];
  constructor(private readonly max = 100, private readonly dir: string | null = null) { super(); if (dir) mkdirSync(dir, { recursive: true }); }
  async deliver(m: MailMessage, from: string) {
    this.box.push({ ...m, from, at: new Date() }); if (this.box.length > this.max) this.box.shift();
    const messageId = `capture-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (this.dir) writeFileSync(join(this.dir, `${messageId}.json`), JSON.stringify({ from, ...m, at: new Date().toISOString() }, null, 2));   // dev only; file is NOT logged
    return { messageId };
  }
  /** Test/dev inspection only (the content contains the invitation link). */
  get messages(): ReadonlyArray<MailMessage & { from: string; at: Date }> { return this.box; }
  clear(): void { this.box.length = 0; }
}
