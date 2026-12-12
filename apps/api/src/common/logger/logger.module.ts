import { Global, Module } from '@nestjs/common';
import { ErrorEmailService } from './error-email.service';
import { MetricsService } from '../observability/metrics.service';
import { BackgroundFailureReporter } from '../observability/background-failures';

@Global()
@Module({
  providers: [MetricsService, ErrorEmailService, BackgroundFailureReporter],
  exports:   [MetricsService, ErrorEmailService, BackgroundFailureReporter],
})
export class LoggerModule {}
