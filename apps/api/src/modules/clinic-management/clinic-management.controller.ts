import {
  Controller, Get, Post, Patch, Delete,
  Param, Body, Query, ParseUUIDPipe,
  HttpCode, HttpStatus, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ChairsService } from './chairs.service';
import { DoctorAvailabilityService } from './doctor-availability.service';
import { SchedulingService } from './scheduling.service';
import {
  CreateChairDto, UpdateChairDto,
  CreateAvailabilityDto, UpdateAvailabilityDto,
  CreateScheduleOverrideDto,
  GenerateSlotsDto, AvailabilityQueryDto,
  BookAppointmentDto,
} from './dto/clinic-management.dto';
import { ClinicId, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../common/types/request.types';

@ApiTags('Clinic Management')
@ApiBearerAuth()
@Controller({ path: 'clinic-management', version: '1' })
export class ClinicManagementController {
  constructor(
    private readonly chairs:        ChairsService,
    private readonly availability:  DoctorAvailabilityService,
    private readonly scheduling:    SchedulingService,
  ) {}

  // ── Chairs ────────────────────────────────────────────────────────────────

  @Get('chairs')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'List all chairs in the clinic' })
  listChairs(
    @ClinicId() clinicId: string,
    @Query('activeOnly') activeOnly?: string,
  ) {
    return this.chairs.findAll(clinicId, activeOnly !== 'false');
  }

  @Post('chairs')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'super_admin')
  @ApiOperation({ summary: 'Create a dental chair (admin only)' })
  createChair(@ClinicId() clinicId: string, @Body() dto: CreateChairDto) {
    return this.chairs.create(clinicId, dto);
  }

  @Patch('chairs/:id')
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'super_admin')
  @ApiOperation({ summary: 'Update a chair' })
  updateChair(
    @ClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateChairDto,
  ) {
    return this.chairs.update(clinicId, id, dto);
  }

  @Delete('chairs/:id')
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'super_admin')
  @ApiOperation({ summary: 'Deactivate a chair' })
  removeChair(
    @ClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.chairs.remove(clinicId, id);
  }

  @Get('chairs/utilization')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'Chair utilization for a specific date (dentists see patient identity on their own appointments only)' })
  chairUtilization(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('date') date: string,
  ) {
    return this.chairs.utilization(clinicId, date ?? new Date().toISOString().split('T')[0], user);
  }

  // ── Doctors ───────────────────────────────────────────────────────────────

  @Get('doctors')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'List all active dentists with their availability rules (email/phone: administrators only)' })
  getDoctors(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.availability.getDoctors(clinicId, user);
  }

  // ── Availability rules ────────────────────────────────────────────────────

  @Get('availability')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'List availability rules (optionally filtered by dentist)' })
  listAvailabilities(
    @ClinicId() clinicId: string,
    @Query('dentistId') dentistId?: string,
  ) {
    return this.availability.listAvailabilities(clinicId, dentistId);
  }

  @Post('availability')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'dentist', 'super_admin')
  @ApiOperation({ summary: 'Create a recurring availability rule for a dentist' })
  createAvailability(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAvailabilityDto) {
    return this.availability.createAvailability(clinicId, dto, user);
  }

  @Patch('availability/:id')
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'dentist', 'super_admin')
  @ApiOperation({ summary: 'Update an availability rule' })
  updateAvailability(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAvailabilityDto,
  ) {
    return this.availability.updateAvailability(clinicId, id, dto, user);
  }

  @Delete('availability/:id')
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'dentist', 'super_admin')
  @ApiOperation({ summary: 'Deactivate an availability rule' })
  deleteAvailability(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.availability.deleteAvailability(clinicId, id, user);
  }

  // ── Schedule overrides ────────────────────────────────────────────────────

  @Post('schedule-overrides')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'dentist', 'super_admin')
  @ApiOperation({ summary: 'Create/upsert a one-off schedule override (leave, holiday, etc.)' })
  createOverride(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: CreateScheduleOverrideDto) {
    return this.availability.createOverride(clinicId, dto, user);
  }

  @Get('schedule-overrides')
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'dentist', 'super_admin')   // receptionists have no override access (R2-01)
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'List schedule overrides for a dentist in a date range (a dentist: own only)' })
  listOverrides(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('dentistId') dentistId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.availability.listOverrides(clinicId, dentistId, from, to, user);
  }

  // ── Availability view ─────────────────────────────────────────────────────

  @Get('availability/check')
  @RequirePermission('appointments:read')
  @ApiOperation({
    summary: 'Get per-doctor availability grid for a date range',
    description: 'Returns each doctor\'s working/leave status and booked slots per day',
  })
  checkAvailability(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Query() query: AvailabilityQueryDto) {
    return this.availability.getAvailability(clinicId, query, user);
  }

  // ── Slot generation ───────────────────────────────────────────────────────

  @Post('slots/generate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'super_admin', 'receptionist')
  @ApiOperation({ summary: 'Generate appointment slots from a dentist\'s availability rules' })
  generateSlots(@ClinicId() clinicId: string, @Body() dto: GenerateSlotsDto) {
    return this.availability.generateSlots(clinicId, dto);
  }

  @Get('slots/free')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'Get free (unbooked) slots for a dentist on a specific date' })
  getFreeSlots(
    @ClinicId() clinicId: string,
    @Query('dentistId', ParseUUIDPipe) dentistId: string,
    @Query('date') date: string,
  ) {
    return this.scheduling.getFreeSlots(clinicId, dentistId, date);
  }

  // ── Day schedule ──────────────────────────────────────────────────────────

  @Get('schedule/day')
  @RequirePermission('appointments:read')
  @ApiOperation({ summary: 'Full day schedule grouped by dentist AND by chair (dentists see patient identity on their own appointments only)' })
  getDaySchedule(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Query('date') date: string) {
    return this.scheduling.getDaySchedule(clinicId, date ?? new Date().toISOString().split('T')[0], user);
  }

  // ── Book appointment ──────────────────────────────────────────────────────

  @Post('appointments')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(RolesGuard) @Roles('clinic_admin', 'receptionist', 'super_admin', 'dentist')
  @RequirePermission('appointments:write')   // same permission as POST /appointments (D2); the Roles list above stays as defence in depth
  @ApiOperation({ summary: 'Book an appointment into an existing free slot (atomic slot claim, dentist/patient overlap checks, auto chair assignment)' })
  bookAppointment(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BookAppointmentDto,
  ) {
    return this.scheduling.bookAppointment({
      clinicId,
      dentistId:       dto.dentistId,
      patientId:       dto.patientId,
      appointmentDate: dto.date,
      startTime:       dto.startTime,
      endTime:         dto.endTime,
      preferChairId:   dto.chairId,
      type:            dto.type,
      actor:           user,
    });
  }
}
