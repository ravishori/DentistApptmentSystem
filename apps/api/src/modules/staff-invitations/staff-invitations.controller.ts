import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Public } from '../../common/decorators/public.decorator';
import { StaffInvitationsService } from './staff-invitations.service';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';

const ctxOf = (req: any) => ({ ip: req?.ip ?? req?.socket?.remoteAddress, userAgent: req?.headers?.['user-agent'] });

/** Public invitation endpoints (no session yet). GET never consumes an invitation. Clinic, role and user id are never read from the request. */
@ApiTags('Auth')
@Controller({ path: 'auth/invitation', version: '1' })
@UseGuards(JwtAuthGuard)
export class StaffInvitationsController {
  constructor(private readonly svc: StaffInvitationsService) {}

  @Post('accept')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept a staff invitation: set a password and activate the account' })
  accept(@Body() dto: AcceptInvitationDto, @Req() req: any) {
    return this.svc.accept(dto.token, dto.password, ctxOf(req));
  }

  @Get(':token')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Safe information about an invitation (read-only)' })
  lookup(@Param('token') token: string) {
    return this.svc.lookup(token);
  }
}
