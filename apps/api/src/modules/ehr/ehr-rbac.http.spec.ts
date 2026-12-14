/**
 * SEC-02 phase 1: EHR (chart, visits, diagnoses) is clinical data. Real EhrController + real guards; EhrService is a stub
 * and authentication is simulated with an `x-test-user` header. NOT a database test.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { EhrController } from './ehr.controller';
import { EhrService } from './ehr.service';

const A = '11111111-1111-4111-8111-111111111111';
const PAT = '44444444-4444-4444-8444-444444444444';
const VIS = '55555555-5555-4555-8555-555555555555';

@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const raw = req.headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const user = JSON.parse(String(raw)); req.user = user; req.clinicId = user.clinicId;
    return true;
  }
}

const ehr = {
  getOrCreateChart: jest.fn().mockResolvedValue({ id: 'c1' }), getPatientTimeline: jest.fn().mockResolvedValue({ items: [] }),
  getVisit: jest.fn().mockResolvedValue({ id: VIS }), updateTooth: jest.fn().mockResolvedValue({ ok: 1 }), bulkUpdateTeeth: jest.fn().mockResolvedValue({ ok: 1 }),
  createVisit: jest.fn().mockResolvedValue({ id: VIS }), updateVisit: jest.fn().mockResolvedValue({ id: VIS }), addDiagnosis: jest.fn().mockResolvedValue({ id: 'd1' }),
};
let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [EhrController],
    providers: [
      { provide: EhrService, useValue: ehr },
      { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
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

async function call(method: string, path: string, role?: string, body?: unknown) {
  const r = await fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', ...(role ? { 'x-test-user': JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId: A }) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return r.status;
}
const E = `/patients/${PAT}/ehr`;
const READS: [string, string][] = [['GET', `${E}/chart`], ['GET', `${E}/timeline`], ['GET', `${E}/visits/${VIS}`]];
const WRITES: [string, string, unknown][] = [
  ['PATCH', `${E}/chart/tooth/11`, { condition: 'healthy', reason: 'Charting update' }], ['POST', `${E}/visits`, { dentistId: VIS, visitDate: '2026-12-05', chiefComplaint: 'pain' }],
  ['PATCH', `${E}/visits/${VIS}`, { clinicalNotes: 'n' }], ['POST', `${E}/visits/${VIS}/diagnoses`, { description: 'caries' }],
];

describe('EHR reads need treatments:read (no longer patients:read)', () => {
  it.each(READS)('%s %s: dentist → 200', async (m, p) => { expect(await call(m, p, 'dentist')).toBe(200); });
  it.each(READS)('%s %s: receptionist, assistant, clinic_admin, super_admin → 403 and the service is never called', async (m, p) => {
    for (const role of ['receptionist', 'assistant', 'clinic_admin', 'super_admin']) expect(await call(m, p, role)).toBe(403);
    for (const fn of Object.values(ehr)) expect(fn).not.toHaveBeenCalled();
  });
  it('unauthenticated → 401', async () => { for (const [m, p] of READS) expect(await call(m, p)).toBe(401); });
});

describe('EHR writes need treatments:write', () => {
  it.each(WRITES)('%s %s: dentist is allowed (not 401/403)', async (m, p, b) => {
    const s = await call(m, p, 'dentist', b);
    expect([200, 201]).toContain(s);
  });
  it.each(WRITES)('%s %s: receptionist, assistant, administrators → 403, nothing written', async (m, p, b) => {
    for (const role of ['receptionist', 'assistant', 'clinic_admin', 'super_admin']) expect(await call(m, p, role, b)).toBe(403);
    for (const fn of Object.values(ehr)) expect(fn).not.toHaveBeenCalled();
  });
});
