/**
 * HTTP contract for GET /patients/:patientId/documents/visit/:visitId: RBAC, UUID validation, and that the PATH patient
 * (not just the visit) reaches the service. Real controller and guards; the service is stubbed; auth via `x-test-user`.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('./s3.service', () => ({ S3Service: class {} }), { virtual: true });
jest.mock('./ai-tagging.service', () => ({ AiTaggingService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PAT = '44444444-4444-4444-8444-444444444444';
const VIS = 'b5555555-5555-4555-8555-555555555555';

@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const raw = ctx.switchToHttp().getRequest().headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const user = JSON.parse(String(raw));
    const req = ctx.switchToHttp().getRequest();
    req.user = user; req.clinicId = user.clinicId;
    return true;
  }
}

const svc = { findByVisit: jest.fn() };
let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [DocumentsController],
    providers: [
      { provide: DocumentsService, useValue: svc },
      { provide: APP_GUARD, useClass: FakeAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
      { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
});
afterAll(async () => { await app.close(); });
beforeEach(() => jest.clearAllMocks());

const who = (role: string, clinicId = A) => JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId });
const get = async (path: string, role?: string, clinic?: string) => {
  const r = await fetch(`${base}${path}`, { headers: role ? { 'x-test-user': who(role, clinic) } : {} });
  return r.status;
};
const URL_V = `/patients/${PAT}/documents/visit/${VIS}`;

describe('GET /patients/:patientId/documents/visit/:visitId', () => {
  it.each(['dentist', 'receptionist', 'clinic_admin'])('%s → 200; the service gets the token clinic, the PATH patient and the visit', async (role) => {
    svc.findByVisit.mockResolvedValue([]);
    expect(await get(URL_V, role, B)).toBe(200);
    expect(svc.findByVisit).toHaveBeenCalledWith(B, PAT, VIS, expect.objectContaining({ role: expect.any(String) }));
  });
  it('assistant → 403 and anonymous → 401; nothing is read', async () => {
    expect(await get(URL_V, 'assistant')).toBe(403);
    expect(await get(URL_V)).toBe(401);
    expect(svc.findByVisit).not.toHaveBeenCalled();
  });
  it('non-UUID patient or visit → 400; nothing is read', async () => {
    expect(await get(`/patients/abc/documents/visit/${VIS}`, 'dentist')).toBe(400);
    expect(await get(`/patients/${PAT}/documents/visit/abc`, 'dentist')).toBe(400);
    expect(svc.findByVisit).not.toHaveBeenCalled();
  });
  it('a service 404 (visit not owned by that patient / other clinic / missing) is returned as 404', async () => {
    const { NotFoundException } = jest.requireActual('@nestjs/common');
    svc.findByVisit.mockRejectedValue(new NotFoundException('Visit not found'));
    expect(await get(URL_V, 'dentist')).toBe(404);
  });
});
