import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query, ParseUUIDPipe, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ClinicId, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../common/types/request.types';
import { TreatmentsService } from './treatments.service';
import {
  CreateTreatmentPlanDto, UpdateTreatmentPlanDto, UpdatePlanStatusDto, AddPlanItemDto, UpdatePlanItemDto, RemovePlanItemDto,
  CompletePlanItemDto, ListPlansQueryDto, CreateProcedureDto, UpdateProcedureDto,
} from './dto/treatment-plan.dto';

/**
 * Treatment plans and the clinic procedure catalog (WP-TP-1, PFSR H3/B3).
 * plans:read - dentist, receptionist, clinic_admin (read-only).  plans:write - dentist only.  catalog:manage - administrators.
 * Static `procedures` routes are declared before `:id` so they are never captured by it.
 */
@ApiTags('treatments')
@ApiBearerAuth()
@Controller({ path: 'treatments', version: '1' })
export class TreatmentsController {
  constructor(private readonly svc: TreatmentsService) {}

  // -- catalog --
  @Get('procedures') @RequirePermission('plans:read')
  @ApiOperation({ summary: "This clinic's procedure catalog" })
  procedures(@ClinicId() clinicId: string) { return this.svc.listProcedures(clinicId); }

  @Get('procedures/all') @RequirePermission('catalog:manage')
  @ApiOperation({ summary: 'Catalog including deactivated procedures (administrators)' })
  allProcedures(@ClinicId() clinicId: string) { return this.svc.listProcedures(clinicId, true); }

  @Post('procedures/seed-defaults') @RequirePermission('catalog:manage') @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add the standard starter procedures this clinic does not have yet (idempotent; prices start at 0.00)' })
  seed(@ClinicId() clinicId: string) { return this.svc.seedDefaults(clinicId); }

  @Post('procedures') @RequirePermission('catalog:manage')
  createProcedure(@ClinicId() clinicId: string, @Body() dto: CreateProcedureDto) { return this.svc.createProcedure(clinicId, dto); }

  @Patch('procedures/:procedureId') @RequirePermission('catalog:manage')
  updateProcedure(@ClinicId() clinicId: string, @Param('procedureId', ParseUUIDPipe) procedureId: string, @Body() dto: UpdateProcedureDto) {
    return this.svc.updateProcedure(clinicId, procedureId, dto);
  }

  // -- plans --
  @Get() @RequirePermission('plans:read')
  list(@ClinicId() clinicId: string, @Query() q: ListPlansQueryDto) { return this.svc.listPlans(clinicId, q); }

  @Post() @RequirePermission('plans:write')
  @ApiOperation({ summary: 'Create a draft treatment plan with items (totals are computed on the server)' })
  create(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: CreateTreatmentPlanDto) {
    return this.svc.createPlan(clinicId, user, dto);
  }

  @Get(':id') @RequirePermission('plans:read')
  findOne(@ClinicId() clinicId: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getPlan(clinicId, id); }

  @Get(':id/history') @RequirePermission('plans:read')
  history(@ClinicId() clinicId: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.history(clinicId, id); }

  @Patch(':id') @RequirePermission('plans:write')
  update(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTreatmentPlanDto) {
    return this.svc.updatePlan(clinicId, user, id, dto);
  }

  @Patch(':id/status') @RequirePermission('plans:write')
  @ApiOperation({ summary: 'Present, accept (records the accepting staff member), revert to draft, or cancel' })
  status(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePlanStatusDto) {
    return this.svc.changeStatus(clinicId, user, id, dto);
  }

  // -- items --
  @Post(':id/items') @RequirePermission('plans:write')
  addItem(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddPlanItemDto) {
    return this.svc.addItem(clinicId, user, id, dto);
  }

  @Patch(':id/items/:itemId') @RequirePermission('plans:write')
  updateItem(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string, @Body() dto: UpdatePlanItemDto) {
    return this.svc.updateItem(clinicId, user, id, itemId, dto);
  }

  @Delete(':id/items/:itemId') @RequirePermission('plans:write')
  removeItem(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string, @Body() dto: RemovePlanItemDto) {
    return this.svc.removeItem(clinicId, user, id, itemId, dto?.reason);
  }

  @Post(':id/items/:itemId/complete') @RequirePermission('plans:write') @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a procedure done; records who and when. Derives plan in_progress / completed.' })
  completeItem(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string, @Body() dto: CompletePlanItemDto) {
    return this.svc.completeItem(clinicId, user, id, itemId, dto?.appointmentId);
  }
}
