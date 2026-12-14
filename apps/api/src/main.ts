import { NestFactory, Reflector } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import compression from 'compression';
import { AppModule } from './app.module';
import { mountApiDocs } from './config/api-docs';
import { StructuredLogger, logEvent } from './common/observability/structured-logger';
import { installProcessHandlers } from './common/observability/process-handlers';
import { ErrorEmailService } from './common/logger/error-email.service';
import { MetricsService } from './common/observability/metrics.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    // every Nest/application Logger call is emitted as one structured JSON line (see docs/OBSERVABILITY.md)
    bufferLogs: true,
    logger: ['log', 'error', 'warn', 'debug'],
    // Required for raw body access in Razorpay webhook signature checks
    rawBody: true,
  });

  app.useLogger(new StructuredLogger());
  const config = app.get(ConfigService);
  installProcessHandlers({ alerts: app.get(ErrorEmailService), metrics: app.get(MetricsService) });

  // ── Security headers ───────────────────────────────────────────────────────
  app.use(helmet());
  app.use(compression());
  app.enableCors({
    origin:      [config.get<string>('WEB_URL') ?? 'http://localhost:3000', 'http://localhost:3000'],
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    methods:     ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // ── Routing ────────────────────────────────────────────────────────────────
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI });

  // ── Validation ─────────────────────────────────────────────────────────────
  app.useGlobalPipes(new ValidationPipe({
    whitelist:            true,   // strip unknown properties
    forbidNonWhitelisted: false,  // don't throw on extras (use whitelist instead)
    transform:            true,   // auto-cast query params
    transformOptions:     { enableImplicitConversion: true },
  }));

  // ── Swagger ────────────────────────────────────────────────────────────────
  // SEC-05A-1: docs only when NODE_ENV is exactly "development" (raw env, not the ConfigService default); see config/api-docs.ts
  mountApiDocs(app, process.env.NODE_ENV);

  const port = config.get<number>('API_PORT') ?? 3001;
  await app.listen(port);

  logEvent('info', 'app.started', { port, api: `http://localhost:${port}/api/v1`, message: 'DentalEase API successfully started' });
}

bootstrap();
