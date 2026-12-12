import { Inject, Injectable, Logger } from '@nestjs/common';
import { MailService } from '../mail/mail.service';
import { MAIL_CONFIG } from '../mail/mail.module';
import { MailConfig } from '../mail/mail-config';
import { InvitationDelivery, InvitationMessage } from './invitation-delivery';
import { renderInvitationEmail } from './invitation-email';

/**
 * Sends the invitation through MailService. `queued: true` means a transport ACCEPTED the message; it is not inbox delivery.
 * A failure returns `queued: false` and leaves the invitation open, so the admin can resend (which mints a new token).
 * Retries inside MailService re-send the same message; no second invitation is ever created here.
 */
@Injectable()
export class MailInvitationDelivery extends InvitationDelivery {
  private readonly log = new Logger('InvitationDelivery');
  constructor(private readonly mail: MailService, @Inject(MAIL_CONFIG) private readonly cfg: MailConfig) { super(); }
  async send(message: InvitationMessage): Promise<{ queued: boolean }> {
    if (!this.cfg.webOrigin) { this.log.warn('invitation email not sent: WEB_URL is not a valid application origin'); return { queued: false }; }
    const r = await this.mail.send(renderInvitationEmail(message, this.cfg.webOrigin));
    return { queued: r.state === 'accepted' };
  }
}
