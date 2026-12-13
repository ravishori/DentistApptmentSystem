import {
  Controller, Get, Post, Body, Param, ParseUUIDPipe, Headers, Res, HttpCode, HttpStatus, BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import { ClinicId, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../common/types/request.types';
import { TreatmentInvoicingService } from './treatment-invoicing.service';
import { InvoicePlanItemsDto } from './dto/invoice-plan.dto';

/**
 * R-01 Step 4 (DE-R01-TDS-001 v1.6 section 14.1): invoice completed treatment-plan items. Authentication, the tenant guard, the permission guard and the global
 * rate limiter are the global guards; the clinic comes only from the verified token. `plans:invoice` is a separate permission from billing:write (section 5).
 */
@ApiTags('treatments')
@ApiBearerAuth()
@Controller({ path: 'treatments', version: '1' })
export class TreatmentInvoicingController {
  constructor(private readonly svc: TreatmentInvoicingService) {}

  @Post(':id/invoice') @RequirePermission('plans:read', 'plans:invoice') @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Invoice one batch of completed plan items at one explicit GST rate (Idempotency-Key required; replay returns 200)' })
  async invoice(
    @ClinicId() clinicId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InvoicePlanItemsDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key header is required: 8-128 characters of A-Z a-z 0-9 . _ : -');
    }
    const result = await this.svc.invoiceItems(clinicId, user, id, dto, idempotencyKey);
    if (result.replayed) { res.status(HttpStatus.OK); res.setHeader('Idempotent-Replayed', 'true'); }
    return result;
  }

  @Get(':id/invoices') @RequirePermission('plans:read')
  @ApiOperation({ summary: 'Invoices created from this plan (money visible to non-dentists, and to a dentist for their own invoices)' })
  invoices(@ClinicId() clinicId: string, @CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.listInvoices(clinicId, user, id);
  }
}
