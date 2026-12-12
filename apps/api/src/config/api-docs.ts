import { INestApplication } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

/**
 * SEC-05A-1 (NFR-SEC-OPS-001): API documentation is served ONLY when NODE_ENV is exactly "development".
 * Production, test, unset, empty or any unknown/mis-cased value disables it (fail closed). There is deliberately no override flag.
 * Pass the RAW process.env.NODE_ENV: ConfigService defaults an unset NODE_ENV to "development", which must not enable docs.
 */
export const shouldServeDocs = (nodeEnv: string | undefined): boolean => nodeEnv === 'development';

/** Registers /api/docs (UI) and /api/docs-json, /api/docs-yaml (OpenAPI) when allowed. Returns whether they were mounted. */
export function mountApiDocs(app: INestApplication, nodeEnv: string | undefined): boolean {
  if (!shouldServeDocs(nodeEnv)) return false;
  const swaggerDoc = new DocumentBuilder()
    .setTitle('DentalEase API')
    .setDescription('WhatsApp-first dental clinic automation platform')
    .setVersion('1.0')
    .addBearerAuth()
    .addTag('Auth')
    .addTag('Clinic')
    .addTag('Patients')
    .addTag('Appointments')
    .addTag('Billing')
    .addTag('WhatsApp')
    .addTag('Notifications')
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swaggerDoc), { swaggerOptions: { persistAuthorization: true } });
  return true;
}
