import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { BillingLedgerService } from './billing-ledger.service';
import { RazorpayService } from './razorpay/razorpay.service';
import { RazorpayWebhookController } from './razorpay/razorpay-webhook.controller';
import { RazorpayWebhookService } from './razorpay/razorpay-webhook.service';
import { PackagesService } from './packages.service';
import { InsuranceService } from './insurance.service';
import { ReportsService } from './reports.service';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
  imports: [AnalyticsModule],   // RevenueAccessService / RevenueAccessGuard (private financial reports)
  controllers: [
    BillingController,
    RazorpayWebhookController,
  ],
  providers: [
    BillingService,
    BillingLedgerService,
    RazorpayService,
    RazorpayWebhookService,
    PackagesService,
    InsuranceService,
    ReportsService,
  ],
  exports: [
    BillingService,
    BillingLedgerService,
    RazorpayService,
    PackagesService,
    InsuranceService,
    ReportsService,
  ],
})
export class BillingModule {}
