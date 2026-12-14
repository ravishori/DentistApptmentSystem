import {
  Controller, Get, Post, Patch, Param, Body, Query,
  ParseUUIDPipe, HttpCode, HttpStatus, Req, ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { PatientsService } from './patients.service';
import {
  CreatePatientDto, UpdatePatientDto, SearchPatientsDto, LinkFamilyDto,
} from './dto/patient.dto';
import { ClinicId } from '../../common/decorators/current-user.decorator';
import { AppRequest } from '../../common/types/request.types';
import { roleHasPermission } from '../../common/guards/permissions.guard';
import { RequirePermission, RequireAnyPermission } from '../../common/decorators/permissions.decorator';
import {
  redactClinicalDetail, redactClinicalList, redactClinicalRecord, redactClinicalTimeline, touchesClinicalFields, touchesDemographicFields,
} from './patient-clinical';
import {
  redactPatientDetail, redactPatientList, redactPatientTimeline, redactPatientRecord, redactPatientStats,
} from './patient-financials';

@ApiTags('Patients')
@ApiBearerAuth()
@Controller({ path: 'patients', version: '1' })
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  /** Patient-level money (balance, invoices, treatment prices) needs the billing:read permission. */
  private canSeeFinancials(req: AppRequest): boolean {
    return roleHasPermission(req.user?.role, 'billing:read');
  }

  /** Clinical columns (allergies, medical history, clinical notes on nested appointments) need treatments:read. */
  private canSeeClinical(req: AppRequest): boolean {
    return roleHasPermission(req.user?.role, 'treatments:read');
  }

  /** Reject (never silently drop) a write that touches fields the caller's role may not write. */
  private assertWritable(req: AppRequest, dto: Record<string, unknown>, allowDemographics: boolean) {
    const role = req.user?.role;
    if (touchesClinicalFields(dto) && !roleHasPermission(role, 'treatments:write')) {
      throw new ForbiddenException('Changing allergies, medical history or blood group requires the clinical permission (treatments:write)');
    }
    if (allowDemographics && touchesDemographicFields(dto) && !roleHasPermission(role, 'patients:write')) {
      throw new ForbiddenException('Changing patient demographics requires the patients:write permission');
    }
  }

  /** Money redaction (billing:read) and clinical redaction (treatments:read), applied independently. */
  private shape<T extends Record<string, any>>(req: AppRequest, value: T, money: (v: any) => any, clinical: (v: any) => any) {
    let out: any = this.canSeeFinancials(req) ? value : money(value);
    if (!this.canSeeClinical(req)) out = clinical(out);
    return out;
  }

  @Get()
  @RequirePermission('patients:read')
  @ApiOperation({ summary: 'Search and list patients (paginated)' })
  async findAll(@ClinicId() clinicId: string, @Req() req: AppRequest, @Query() dto: SearchPatientsDto) {
    const result = await this.patientsService.findAll(clinicId, dto, req.user);
    const shaped = this.canSeeFinancials(req) ? result : redactPatientList(result);
    return this.canSeeClinical(req) ? shaped : redactClinicalList(shaped);
  }

  /** Declared BEFORE ':id' so "stats" is not parsed as a patient id. */
  @Get('stats')
  @RequirePermission('patients:read')
  @ApiOperation({ summary: 'Clinic patient counts (total, new this month, active in 30 days); outstanding total needs billing:read' })
  async stats(@ClinicId() clinicId: string, @Req() req: AppRequest) {
    const stats = await this.patientsService.getStats(clinicId);
    return this.canSeeFinancials(req) ? stats : redactPatientStats(stats);
  }

  @Get(':id')
  @RequirePermission('patients:read')
  @ApiOperation({ summary: 'Patient detail with appointments, invoices, family' })
  async findOne(
    @ClinicId() clinicId: string,
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const patient = await this.patientsService.findOne(clinicId, id, req.user);
    return this.shape(req, patient, redactPatientDetail, redactClinicalDetail);
  }

  @Get(':id/family')
  @RequirePermission('patients:read')
  @ApiOperation({ summary: 'Get all family members linked to this patient' })
  getFamily(
    @ClinicId() clinicId: string,
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.patientsService.getFamily(clinicId, id, req.user);
  }

  @Get(':id/timeline')
  @RequirePermission('patients:read')
  @ApiOperation({ summary: 'Full appointment + invoice timeline for a patient' })
  async getTimeline(
    @ClinicId() clinicId: string,
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const timeline = await this.patientsService.getTimeline(clinicId, id, req.user);
    return this.shape(req, timeline, redactPatientTimeline, redactClinicalTimeline);
  }

  @Post()
  @RequirePermission('patients:write')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a new patient' })
  async create(@ClinicId() clinicId: string, @Req() req: AppRequest, @Body() dto: CreatePatientDto) {
    this.assertWritable(req, dto as any, false);
    const patient = await this.patientsService.create(clinicId, dto);
    return this.shape(req, patient, redactPatientRecord, redactClinicalRecord);
  }

  @Patch(':id')
  @RequireAnyPermission('patients:write', 'treatments:write')   // narrowed per field in update()
  @ApiOperation({ summary: 'Update patient profile' })
  async update(
    @ClinicId() clinicId: string,
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePatientDto,
  ) {
    this.assertWritable(req, dto as any, true);
    const patient = await this.patientsService.update(clinicId, id, dto);
    return this.shape(req, patient, redactPatientRecord, redactClinicalRecord);
  }

  @Patch(':id/family-link')
  @RequirePermission('patients:write')
  @ApiOperation({ summary: 'Link patient under a family head' })
  linkFamily(
    @ClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkFamilyDto,
  ) {
    return this.patientsService.linkFamily(clinicId, id, dto.familyHeadId, dto.relationship);
  }
}
