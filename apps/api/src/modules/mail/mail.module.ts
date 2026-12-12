import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailTransport } from './mail.types';
import { resolveMailConfig, MailConfig } from './mail-config';
import { CaptureMailTransport, SmtpMailTransport } from './mail-transports';
import { MAIL_OPTIONS, MailService } from './mail.service';

export const MAIL_CONFIG = 'MAIL_CONFIG';
@Module({
  providers: [
    { provide: MAIL_CONFIG, inject: [ConfigService], useFactory: (c: ConfigService): MailConfig => {
      const cfg = resolveMailConfig((k) => c.get<string>(k), c.get<string>('NODE_ENV') ?? 'development');
      if (cfg.fatal.length) throw new Error(`Invalid mail configuration: ${cfg.fatal.join('; ')}`);   // fail startup, never send from a default sender
      if (cfg.problems.length) new Logger('Mail').warn(`mail configuration: ${cfg.problems.join('; ')}`);
      return cfg;
    } },
    { provide: MailTransport, inject: [MAIL_CONFIG], useFactory: (cfg: MailConfig): MailTransport =>
      cfg.transport === 'smtp' ? new SmtpMailTransport(cfg.smtp!, cfg.timeoutMs) : new CaptureMailTransport(100, cfg.captureDir) },
    { provide: MAIL_OPTIONS, inject: [MAIL_CONFIG], useFactory: (cfg: MailConfig) => ({ from: cfg.from, maxAttempts: cfg.maxAttempts, retryBaseMs: cfg.retryBaseMs, disabled: cfg.transport === 'disabled' }) },
    MailService,
  ],
  exports: [MailService, MAIL_CONFIG, MailTransport],
})
export class MailModule {}
