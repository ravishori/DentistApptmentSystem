/**
 * PrescriptionsController — /v1/patients/:patientId/prescriptions
 *                           /v1/prescription-templates
 *
 * Routes:
 *  POST   /patients/:patientId/prescriptions              — create
 *  GET    /patients/:patientId/prescriptions              — list
 *  GET    /patients/:patientId/prescriptions/:rxId        — single
 *  GET    /patients/:patientId/prescriptions/:rxId/pdf    — download PDF
 *
 *  GET    /prescription-templates                         — list templates
 *  POST   /prescription-templates                         — create template
 *  DELETE /prescription-templates/:id                     — deactivate template
 */

import {
  Controller, Get, Post, Delete, Param, Body, Query, Res,
  ParseUUIDPipe, HttpCode, HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiProduces } from '@nestjs/swagger';
import { PrescriptionsService } from './prescriptions.service';
import {
  CreatePrescriptionDto, CreateTemplateDto,
} from './dto/create-prescription.dto';
import { ClinicId, CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/types/request.types';
import { RequirePermission } from '../../common/decorators/permissions.decorator';

// ── Patient prescriptions ─────────────────────────────────────────────────────

@ApiTags('Prescriptions')
@ApiBearerAuth()
@Controller({ path: 'patients/:patientId/prescriptions', version: '1' })
export class PrescriptionsController {
  constructor(private readonly svc: PrescriptionsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('treatments:write')
  @ApiOperation({ summary: 'Create a new prescription for a patient' })
  create(
    @ClinicId()                        clinicId:  string,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreatePrescriptionDto,
    @CurrentUser()                     user:      AuthenticatedUser,
  ) {
    return this.svc.create(clinicId, patientId, dto, { id: user.id, role: user.role });
  }

  @Get()
  @RequirePermission('treatments:read')
  @ApiOperation({ summary: 'List all prescriptions for a patient' })
  list(
    @ClinicId()                        clinicId:  string,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @CurrentUser()                     user:      AuthenticatedUser,
    @Query('page')  page  = 1,
    @Query('limit') limit = 20,
  ) {
    return this.svc.findAll(clinicId, patientId, +page, +limit, { id: user.id, role: user.role });
  }

  @Get(':rxId')
  @RequirePermission('treatments:read')
  @ApiOperation({ summary: 'Get a single prescription with all items' })
  findOne(
    @ClinicId()                        clinicId:  string,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('rxId', ParseUUIDPipe)      rxId:      string,
    @CurrentUser()                     user:      AuthenticatedUser,
  ) {
    return this.svc.findOne(clinicId, patientId, rxId, { id: user.id, role: user.role });
  }

  @Get(':rxId/pdf')
  @RequirePermission('treatments:read')
  @ApiOperation({ summary: 'Download prescription as PDF' })
  @ApiProduces('application/pdf')
  async downloadPdf(
    @ClinicId()                        clinicId:  string,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('rxId', ParseUUIDPipe)      rxId:      string,
    @CurrentUser()                     user:      AuthenticatedUser,
    @Res() res: Response,
  ) {
    const actor  = { id: user.id, role: user.role };
    const buffer = await this.svc.generatePdf(clinicId, patientId, rxId, actor);
    const rx     = { id: rxId };

    res.set({
      'Content-Type':        'application/pdf',
      'Content-Disposition': `attachment; filename="rx-${rx.id.slice(-8)}.pdf"`,
      'Content-Length':      buffer.length,
    });
    res.end(buffer);
  }
}

// ── Prescription templates ────────────────────────────────────────────────────

@ApiTags('Prescription Templates')
@ApiBearerAuth()
@Controller({ path: 'prescription-templates', version: '1' })
export class PrescriptionTemplatesController {
  constructor(private readonly svc: PrescriptionsService) {}

  @Get()
  @RequirePermission('treatments:read')
  @ApiOperation({ summary: 'List prescription templates for this clinic' })
  list(@ClinicId() clinicId: string) {
    return this.svc.listTemplates(clinicId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('treatments:write')
  @ApiOperation({ summary: 'Create a prescription template (e.g. "Post-RCT")' })
  create(@ClinicId() clinicId: string, @Body() dto: CreateTemplateDto) {
    return this.svc.createTemplate(clinicId, dto);
  }

  @Delete(':id')
  @RequirePermission('treatments:write')
  @ApiOperation({ summary: 'Deactivate a prescription template' })
  remove(
    @ClinicId()                  clinicId: string,
    @Param('id', ParseUUIDPipe)  id:       string,
  ) {
    return this.svc.deleteTemplate(clinicId, id);
  }
}
