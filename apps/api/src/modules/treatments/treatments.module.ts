import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { TreatmentsService } from './treatments.service';
import { TreatmentsController } from './treatments.controller';
import { TreatmentInvoicingService } from './treatment-invoicing.service';
import { TreatmentInvoicingController } from './treatment-invoicing.controller';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [PrismaModule, BillingModule],   // R-01: createInvoiceInTx; BillingModule does not import this module (no cycle)
  controllers: [TreatmentsController, TreatmentInvoicingController],
  providers: [TreatmentsService, TreatmentInvoicingService],
  exports: [TreatmentsService, TreatmentInvoicingService],
})
export class TreatmentsModule {}
