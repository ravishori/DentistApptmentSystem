import { Module } from '@nestjs/common';
import { ClinicController } from './clinic.controller';
import { ClinicService } from './clinic.service';
import { AnalyticsModule } from '../analytics/analytics.module';
import { StaffInvitationsModule } from '../staff-invitations/staff-invitations.module';

@Module({
  imports:     [AnalyticsModule, StaffInvitationsModule],
  controllers: [ClinicController],
  providers:   [ClinicService],
  exports:     [ClinicService],
})
export class ClinicModule {}
