import {
  Controller, Get, Patch, Post, Param, Body,
  ParseUUIDPipe, HttpCode, HttpStatus, Req, ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ClinicService } from './clinic.service';
import { StaffInvitationsService } from '../staff-invitations/staff-invitations.service';
import { Throttle } from '@nestjs/throttler';
import { UpdateClinicDto } from './dto/update-clinic.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { ClinicId } from '../../common/decorators/current-user.decorator';
import { AppRequest } from '../../common/types/request.types';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { redactClinicStats } from '../analytics/revenue/financial-redaction';
import { UserRole } from '@prisma/client';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import {
  IsString, IsEmail, IsOptional, IsEnum,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

class AddStaffDto {
  @ApiProperty() @IsString() fullName: string;
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() phone: string;
  @ApiProperty({ enum: UserRole }) @IsEnum(UserRole) role: UserRole;
  @ApiPropertyOptional() @IsString() @IsOptional() specialization?: string;
}

@ApiTags('Clinic')
@ApiBearerAuth()
@Controller({ path: 'clinic', version: '1' })
export class ClinicController {
  constructor(
    private readonly clinicService: ClinicService,
    private readonly revenueAccess:  RevenueAccessService,
    private readonly invitations:    StaffInvitationsService,
  ) {}

  @Get('profile')
  @ApiOperation({ summary: 'Get clinic profile (cached 5 min)' })
  getProfile(@ClinicId() clinicId: string) {
    return this.clinicService.getProfile(clinicId);
  }

  @Patch('profile')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @ApiOperation({ summary: 'Update clinic profile / settings' })
  update(@ClinicId() clinicId: string, @Body() dto: UpdateClinicDto) {
    return this.clinicService.update(clinicId, dto);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Clinic dashboard stats (patients, today appts, outstanding)' })
  async getStats(@ClinicId() clinicId: string, @Req() req: AppRequest) {
    const stats = await this.clinicService.getStats(clinicId);
    // Counts are for all staff; the outstanding balance is private
    return (await this.revenueAccess.canViewClinicWideRequest(req)) ? stats : redactClinicStats(stats);
  }

  @Get('dentists')
  @RequirePermission('appointments:read')   // R2-01c: scheduling directory; assistants and unknown roles are denied
  @ApiOperation({ summary: 'List active dentists in the clinic' })
  getDentists(@ClinicId() clinicId: string) {
    return this.clinicService.getDentists(clinicId);
  }

  @Get('staff')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @ApiOperation({ summary: 'Staff roster with account and invitation status (E1)' })
  listStaff(@ClinicId() clinicId: string) {
    return this.invitations.listStaff(clinicId);
  }

  @Post('staff')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a staff member (pending) and issue an invitation (E1)' })
  addStaff(@ClinicId() clinicId: string, @Body() dto: AddStaffDto, @Req() req: AppRequest) {
    // super_admin is a platform role: only a super_admin may grant it (a clinic_admin must not be able to escalate).
    if (dto.role === UserRole.super_admin && req.user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only a super admin can create a super admin');
    }
    // The account is created PENDING together with its invitation (one transaction); the staff member chooses the password.
    return this.invitations.createStaff(clinicId, req.user.id, dto, { ip: (req as any).ip, userAgent: req.headers?.['user-agent'] as string | undefined });
  }

  @Post('staff/:userId/invitation/resend')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the open invitation and issue a replacement' })
  resendInvitation(@ClinicId() clinicId: string, @Param('userId', ParseUUIDPipe) userId: string, @Req() req: AppRequest) {
    return this.invitations.resend(clinicId, req.user.id, userId, { ip: (req as any).ip, userAgent: req.headers?.['user-agent'] as string | undefined });
  }

  @Post('staff/:userId/invitation/revoke')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the open invitation of a pending staff member' })
  revokeInvitation(@ClinicId() clinicId: string, @Param('userId', ParseUUIDPipe) userId: string, @Req() req: AppRequest) {
    return this.invitations.revoke(clinicId, req.user.id, userId, { ip: (req as any).ip, userAgent: req.headers?.['user-agent'] as string | undefined });
  }

  @Patch('staff/:userId/activate')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @ApiOperation({ summary: 'Activate a staff member' })
  activateStaff(
    @ClinicId() clinicId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.clinicService.toggleStaff(clinicId, userId, true);
  }

  @Patch('staff/:userId/deactivate')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @ApiOperation({ summary: 'Deactivate a staff member' })
  deactivateStaff(
    @ClinicId() clinicId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.clinicService.toggleStaff(clinicId, userId, false);
  }
}
