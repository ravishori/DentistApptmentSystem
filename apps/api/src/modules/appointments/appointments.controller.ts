import {
  Controller, Get, Post, Patch, Param, Body, Query,
  ParseUUIDPipe, HttpCode, HttpStatus, ForbiddenException,
} from '@nestjs/common';
import {
  ApiTags, ApiBearerAuth, ApiOperation, ApiQuery,
} from '@nestjs/swagger';
import { AppointmentsService } from './appointments.service';
import { SlotsService } from './slots.service';
import { BookAppointmentDto } from './dto/book-appointment.dto';
import {
  UpdateAppointmentStatusDto, RescheduleAppointmentDto,
} from './dto/update-appointment.dto';
import { FilterAppointmentsDto } from './dto/filter-appointments.dto';
import { GenerateSlotsDto, BlockSlotBodyDto } from './dto/generate-slots.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, ClinicId } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/types/request.types';
import { UserRole } from '@prisma/client';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { roleHasPermission } from '../../common/guards/permissions.guard';
import { redactAppointment, redactAppointments, redactAppointmentPage } from './appointment-financials';

/** Roles that may block and unblock slots (and therefore see blocked slots with their reasons). */
export const SLOT_MANAGER_ROLES = [UserRole.clinic_admin, UserRole.super_admin, UserRole.receptionist] as const;

@ApiTags('Appointments')
@ApiBearerAuth()
@Controller({ path: 'appointments', version: '1' })
export class AppointmentsController {
  constructor(
    private readonly appointmentsService: AppointmentsService,
    private readonly slotsService: SlotsService,
  ) {}

  /** Patient-level money on appointments (estimated cost, linked invoice, treatment prices) needs billing:read. */
  private canSeeMoney(user: AuthenticatedUser | undefined): boolean {
    return roleHasPermission(user?.role, 'billing:read');
  }

  // ── Slots ─────────────────────────────────────────────────────────────────

  @Get('slots')
  @ApiOperation({ summary: 'Get available slots for a dentist on a date' })
  @ApiQuery({ name: 'dentistId', required: true })
  @ApiQuery({ name: 'date', required: true, example: '2024-11-15' })
  @ApiQuery({ name: 'includeAll', required: false, description: 'true = every slot with its booked/blocked state (admin, receptionist only)' })
  getAvailableSlots(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('dentistId', ParseUUIDPipe) dentistId: string,
    @Query('date') date: string,
    @Query('includeAll') includeAll?: string,
  ) {
    if (includeAll === 'true') {
      // Blocked slots carry free-text reasons: only the roles that can block/unblock may read them
      if (!user?.role || !(SLOT_MANAGER_ROLES as readonly string[]).includes(user.role)) {
        throw new ForbiddenException('Insufficient permissions to view blocked slots');
      }
      return this.slotsService.listForDay(clinicId, dentistId, date);
    }
    return this.slotsService.getAvailable(clinicId, dentistId, date);
  }

  @Post('slots/generate')
  @Roles(UserRole.clinic_admin, UserRole.super_admin)
  @ApiOperation({ summary: 'Generate slots for a dentist on a given day' })
  generateSlots(
    @ClinicId() clinicId: string,
    @Body() dto: GenerateSlotsDto,
  ) {
    return this.slotsService.generate(clinicId, dto);
  }

  @Patch('slots/:slotId/block')
  @Roles(...SLOT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Block a slot to prevent booking' })
  blockSlot(
    @ClinicId() clinicId: string,
    @Param('slotId', ParseUUIDPipe) slotId: string,
    @Body() dto: BlockSlotBodyDto,
  ) {
    return this.slotsService.block(clinicId, { slotId, reason: dto.reason });
  }

  @Patch('slots/:slotId/unblock')
  @Roles(...SLOT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Unblock a previously blocked slot' })
  unblockSlot(
    @ClinicId() clinicId: string,
    @Param('slotId', ParseUUIDPipe) slotId: string,
  ) {
    return this.slotsService.unblock(clinicId, slotId);
  }

  // ── Today's schedule ──────────────────────────────────────────────────────

  @Get('today')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: "Today's appointment schedule" })
  @ApiQuery({ name: 'dentistId', required: false })
  async todaySchedule(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('dentistId') dentistId?: string,
  ) {
    const rows = await this.appointmentsService.todaySchedule(clinicId, dentistId, user);
    return this.canSeeMoney(user) ? rows : redactAppointments(rows);
  }

  // ── List ──────────────────────────────────────────────────────────────────

  @Get()
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'List / filter appointments (paginated)' })
  async findAll(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() filters: FilterAppointmentsDto,
  ) {
    const page = await this.appointmentsService.findAll(clinicId, filters, user);
    return this.canSeeMoney(user) ? page : redactAppointmentPage(page);
  }

  // ── Single ────────────────────────────────────────────────────────────────

  @Get(':id')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'Get full appointment detail (treatments + invoice)' })
  async findOne(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const appt = await this.appointmentsService.findOne(clinicId, id, user);
    return this.canSeeMoney(user) ? appt : redactAppointment(appt);
  }

  // ── Book ──────────────────────────────────────────────────────────────────

  @Post()
  @RequirePermission('appointments:write')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Book a new appointment' })
  async book(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BookAppointmentDto,
  ) {
    const appt = await this.appointmentsService.book(clinicId, user, dto);
    return this.canSeeMoney(user) ? appt : redactAppointment(appt);
  }

  // ── Status ────────────────────────────────────────────────────────────────

  @Patch(':id/status')
  @RequirePermission('appointments:write')
  @ApiOperation({ summary: 'Transition appointment status (FSM-guarded)' })
  async updateStatus(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAppointmentStatusDto,
  ) {
    // SEC-02: clinical notes are clinical data. Status transitions stay open to appointments:write (front desk); writing
    // notes needs the clinical write permission (dentist; administrators only if the permission map grants it).
    if (dto.clinicalNotes !== undefined && !roleHasPermission(user?.role, 'treatments:write')) {
      throw new ForbiddenException('Writing clinical notes requires the clinical permission (treatments:write)');
    }
    const appt = await this.appointmentsService.updateStatus(clinicId, id, dto, user);
    return this.canSeeMoney(user) ? appt : redactAppointment(appt);
  }

  // ── Reschedule ────────────────────────────────────────────────────────────

  @Post(':id/reschedule')
  @RequirePermission('appointments:write')
  @ApiOperation({ summary: 'Reschedule appointment to a new date/time slot' })
  async reschedule(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleAppointmentDto,
  ) {
    const appt = await this.appointmentsService.reschedule(clinicId, id, dto, user);
    return this.canSeeMoney(user) ? appt : redactAppointment(appt);
  }
}
