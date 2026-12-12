import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { InvitationDelivery } from './invitation-delivery';
import { MailInvitationDelivery } from './mail-invitation-delivery';
import { StaffInvitationsController } from './staff-invitations.controller';
import { StaffInvitationsService } from './staff-invitations.service';

@Module({
  imports:     [AuthModule, MailModule],
  controllers: [StaffInvitationsController],
  // Phase 2: mail-backed delivery (capture transport outside production unless MAIL_TRANSPORT says otherwise).
  providers:   [StaffInvitationsService, { provide: InvitationDelivery, useClass: MailInvitationDelivery }],
  exports:     [StaffInvitationsService],
})
export class StaffInvitationsModule {}
