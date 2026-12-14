/**
 * H2 Phase 1: EHR request validation and argument wiring. Real EhrController + real guards + production ValidationPipe settings; EhrService is a
 * recording stub; authentication is simulated with an `x-test-user` header. NOT a database test (ehr.int.spec.ts is).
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
  return (await callFull(method, path, role, body)).status;
}
async function callFull(method: string, path: string, role?: string, body?: unknown) {
  const r = await fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', ...(role ? { 'x-test-user': JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId: A }) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, text: await r.text() };
}

const E = `/patients/${PAT}/ehr`;
const OTHER_PAT = '66666666-6666-4666-8666-666666666666';
const D = (b: unknown) => call('POST', `${E}/visits/${VIS}/diagnoses`, 'dentist', b);
const lastArgs = (fn: jest.Mock) => fn.mock.calls[fn.mock.calls.length - 1];

describe('2. diagnosis DTO', () => {
  it('positive control: a valid diagnosis reaches the service with the clinic from the token and the ids from the route', async () => {
    expect(await D({ description: 'Caries', fdiNumber: 16, icdCode: 'K02.1', severity: 'moderate' })).toBe(201);
    const [clinic, visit, patient, body] = lastArgs(ehr.addDiagnosis); expect([clinic, visit, patient]).toEqual([A, VIS, PAT]);
    expect(body).toMatchObject({ description: 'Caries', fdiNumber: 16, icdCode: 'K02.1', severity: 'moderate' });
  });
  it('mass assignment: clinicId, patientId, visitId, id, toothId and createdAt in the body never reach the service', async () => {
    expect(await D({ description: 'x', clinicId: 'evil', patientId: OTHER_PAT, visitId: OTHER_PAT, id: OTHER_PAT, toothId: OTHER_PAT, createdAt: '2000-01-01' })).toBe(201);
    const body = lastArgs(ehr.addDiagnosis)[3]; for (const k of ['clinicId', 'patientId', 'visitId', 'id', 'toothId', 'createdAt']) expect(body).not.toHaveProperty(k);
    expect(lastArgs(ehr.addDiagnosis).slice(0, 3)).toEqual([A, VIS, PAT]);
  });
  it.each([
    ['missing description', {}], ['empty description', { description: '' }], ['numeric description', { description: 5 }], ['object description', { description: { a: 1 } }], ['description over 500', { description: 'x'.repeat(501) }],
    ['FDI 19', { description: 'x', fdiNumber: 19 }], ['FDI 29', { description: 'x', fdiNumber: 29 }], ['FDI 0', { description: 'x', fdiNumber: 0 }], ['FDI 49', { description: 'x', fdiNumber: 49 }],
    ['FDI non-integer', { description: 'x', fdiNumber: 16.5 }], ['FDI string', { description: 'x', fdiNumber: 'abc' }],
    ['unknown severity', { description: 'x', severity: 'critical' }], ['non-string severity', { description: 'x', severity: 3 }],
    ['icd with spaces', { description: 'x', icdCode: 'K02 1' }], ['icd over 20', { description: 'x', icdCode: 'K'.repeat(21) }], ['icd with markup', { description: 'x', icdCode: '<b>' }],
  ])('%s -> 400 and the service is not called', async (_n, body) => { expect(await D(body)).toBe(400); expect(ehr.addDiagnosis).not.toHaveBeenCalled(); });
  it.each([51, 55, 61, 65, 71, 75, 81, 85])('CH-1 primary FDI %s is accepted on a diagnosis', async (n) => { expect(await D({ description: 'x', fdiNumber: n })).toBe(201); });
  it.each([50, 56, 60, 66, 70, 76, 80, 86])('CH-1 FDI %s is rejected on a diagnosis', async (n) => { expect(await D({ description: 'x', fdiNumber: n })).toBe(400); expect(ehr.addDiagnosis).not.toHaveBeenCalled(); });
  it.each([11, 18, 21, 28, 31, 38, 41, 48])('FDI %s is accepted', async (n) => { expect(await D({ description: 'x', fdiNumber: n })).toBe(201); });
  it('non-UUID visit id -> 400', async () => { expect(await call('POST', `${E}/visits/not-a-uuid/diagnoses`, 'dentist', { description: 'x' })).toBe(400); });
});

describe('createVisit: nested diagnoses and field bounds', () => {
  const V = (b: unknown) => call('POST', `${E}/visits`, 'dentist', b);
  const ok = { dentistId: VIS, visitDate: '2026-12-05' };
  it('positive control, with an inline diagnosis; clinicId/patientId in the body are stripped', async () => {
    expect(await V({ ...ok, clinicalNotes: 'n', diagnoses: [{ description: 'a', fdiNumber: 11 }], clinicId: 'evil', patientId: OTHER_PAT })).toBe(201);
    const [clinic, patient, body] = lastArgs(ehr.createVisit); expect([clinic, patient]).toEqual([A, PAT]); expect(body).not.toHaveProperty('clinicId'); expect(body).not.toHaveProperty('patientId');
  });
  it.each([
    ['invalid nested FDI', { ...ok, diagnoses: [{ description: 'a', fdiNumber: 99 }] }], ['nested diagnosis without description', { ...ok, diagnoses: [{ fdiNumber: 11 }] }],
    ['more than 50 diagnoses', { ...ok, diagnoses: Array.from({ length: 51 }, () => ({ description: 'a' })) }], ['non-UUID dentistId', { ...ok, dentistId: 'x' }],
    ['bad date', { ...ok, visitDate: 'yesterday' }], ['clinicalNotes over 10000', { ...ok, clinicalNotes: 'x'.repeat(10_001) }], ['chiefComplaint over 1000', { ...ok, chiefComplaint: 'x'.repeat(1001) }],
    ['non-UUID appointmentId', { ...ok, appointmentId: 'x' }],
  ])('%s -> 400', async (_n, body) => { expect(await V(body)).toBe(400); expect(ehr.createVisit).not.toHaveBeenCalled(); });
});

describe('3. timeline pagination', () => {
  it('defaults are page 1, limit 10; explicit bounds pass through as numbers', async () => {
    expect(await call('GET', `${E}/timeline`, 'dentist')).toBe(200); expect(lastArgs(ehr.getPatientTimeline).slice(2, 4)).toEqual([1, 10]);
    expect(await call('GET', `${E}/timeline?page=3&limit=50`, 'dentist')).toBe(200); expect(lastArgs(ehr.getPatientTimeline).slice(2, 4)).toEqual([3, 50]);
  });
  it.each(['page=abc', 'page=0', 'page=-1', 'page=1.5', 'page=10001', 'limit=0', 'limit=51', 'limit=abc', 'limit=1.5', 'limit=1000000'])('?%s -> 400 and the service is not called', async (q) => {
    expect(await call('GET', `${E}/timeline?${q}`, 'dentist')).toBe(400); expect(ehr.getPatientTimeline).not.toHaveBeenCalled();
  });
});

describe('4/5. tooth and bulk DTOs', () => {
  const R = { reason: 'Charting update' };   // CH-1A: every amendment carries a reason; bodies below add it so each case still tests its own rule
  const T = (fdi: number, b: unknown) => call('PATCH', `${E}/chart/tooth/${fdi}`, 'dentist', { ...R, ...(b as object) });
  const B = (b: unknown) => call('PATCH', `${E}/chart/bulk`, 'dentist', { ...R, ...(b as object) });
  it('omitted affectedSurfaces stays undefined all the way to the service (so it is preserved, not cleared)', async () => {
    expect(await T(16, { condition: 'filled', notes: 'n' })).toBe(200); expect(lastArgs(ehr.updateTooth)[3].affectedSurfaces).toBeUndefined();
    expect(await T(16, { condition: 'filled', affectedSurfaces: [] })).toBe(200); expect(lastArgs(ehr.updateTooth)[3].affectedSurfaces).toEqual([]);
  });
  it('treatmentNote is rejected with a clear 400 (not silently dropped); nothing reaches the service', async () => {
    const r = await callFull('PATCH', `${E}/chart/tooth/16`, 'dentist', { ...R, condition: 'filled', treatmentNote: 'RCT' });
    expect(r.status).toBe(400); expect(r.text).toMatch(/treatmentNote is not supported/); expect(ehr.updateTooth).not.toHaveBeenCalled();
  });
  it.each([['unknown condition', { condition: 'rotten' }], ['unknown surface', { condition: 'filled', affectedSurfaces: ['top'] }], ['duplicate surfaces', { condition: 'filled', affectedSurfaces: ['mesial', 'mesial'] }],
    ['notes over 1000', { condition: 'filled', notes: 'x'.repeat(1001) }], ['missing condition', {}]])('tooth: %s -> 400', async (_n, b) => { expect(await T(16, b)).toBe(400); expect(ehr.updateTooth).not.toHaveBeenCalled(); });
  // CH-1A: amendment reason is mandatory and validated before the service is reached
  it.each([['missing', undefined], ['empty', ''], ['whitespace only', '    '], ['2 characters', 'ab'], ['over 500', 'x'.repeat(501)], ['a number', 12345], ['an array', ['a reason']], ['an object', { r: 'a reason' }], ['null', null]])(
    'tooth and bulk: reason %s -> 400, service not called', async (_n, reason) => {
      const body = (b: object) => ({ ...b, ...(reason === undefined ? {} : { reason }) });
      expect(await call('PATCH', `${E}/chart/tooth/16`, 'dentist', body({ condition: 'filled' }))).toBe(400);
      expect(await call('PATCH', `${E}/chart/bulk`, 'dentist', body({ fdiNumbers: [16], condition: 'filled' }))).toBe(400);
      expect(ehr.updateTooth).not.toHaveBeenCalled(); expect(ehr.bulkUpdateTeeth).not.toHaveBeenCalled();
    });
  it('tooth and bulk: a valid reason is trimmed and reaches the service; 3 and 500 characters are the boundaries', async () => {
    expect(await call('PATCH', `${E}/chart/tooth/16`, 'dentist', { condition: 'filled', reason: '  Restored after caries  ' })).toBe(200);
    expect(lastArgs(ehr.updateTooth)[3].reason).toBe('Restored after caries');
    expect(await call('PATCH', `${E}/chart/tooth/16`, 'dentist', { condition: 'filled', reason: 'abc' })).toBe(200);
    expect(await call('PATCH', `${E}/chart/tooth/16`, 'dentist', { condition: 'filled', reason: 'x'.repeat(500) })).toBe(200);
    expect(await call('PATCH', `${E}/chart/bulk`, 'dentist', { fdiNumbers: [16, 51], condition: 'watch', reason: 'Review at recall' })).toBe(200);
    expect(lastArgs(ehr.bulkUpdateTeeth)[2].reason).toBe('Review at recall');
  });
  it('tooth: a non-integer FDI in the path is 400', async () => { expect(await call('PATCH', `${E}/chart/tooth/abc`, 'dentist', { ...R, condition: 'filled' })).toBe(400); });
  it('bulk: a valid list reaches the service; surfaces are accepted and passed', async () => {
    expect(await B({ fdiNumbers: [11, 12], condition: 'watch', affectedSurfaces: ['buccal'] })).toBe(200); expect(lastArgs(ehr.bulkUpdateTeeth)[2]).toMatchObject({ fdiNumbers: [11, 12], affectedSurfaces: ['buccal'] });
  });
  it.each([['empty list', { fdiNumbers: [], condition: 'watch' }], ['duplicates', { fdiNumbers: [11, 11], condition: 'watch' }], ['invalid FDI 19', { fdiNumbers: [19], condition: 'watch' }],
    ['FDI 49', { fdiNumbers: [49], condition: 'watch' }], ['non-integer', { fdiNumbers: [11.5], condition: 'watch' }], ['strings', { fdiNumbers: ['11'], condition: 'watch' }],
    ['33 entries', { fdiNumbers: Array.from({ length: 33 }, (_, i) => i + 1), condition: 'watch' }], ['not an array', { fdiNumbers: 11, condition: 'watch' }], ['bad condition', { fdiNumbers: [11], condition: 'x' }],
  ])('bulk: %s -> 400', async (_n, b) => { expect(await B(b)).toBe(400); expect(ehr.bulkUpdateTeeth).not.toHaveBeenCalled(); });
  it.each([[[51, 55, 61, 65, 71, 75, 81, 85]], [[11, 51]], [[85]]])('CH-1 bulk: primary and mixed lists %j are accepted', async (list) => { expect(await B({ fdiNumbers: list, condition: 'watch' })).toBe(200); });
  it.each([[[50]], [[56]], [[60]], [[66]], [[70]], [[76]], [[80]], [[86]], [[11, 56]], [[51.5]], [['51']]])('CH-1 bulk: %j -> 400, service not called', async (list) => { expect(await B({ fdiNumbers: list, condition: 'watch' })).toBe(400); expect(ehr.bulkUpdateTeeth).not.toHaveBeenCalled(); });
  it('CH-1 bulk: all 52 supported teeth are allowed, 53 entries are not', async () => {
    const all = [11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28, 31, 32, 33, 34, 35, 36, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 51, 52, 53, 54, 55, 61, 62, 63, 64, 65, 71, 72, 73, 74, 75, 81, 82, 83, 84, 85];
    expect(await B({ fdiNumbers: all, condition: 'healthy' })).toBe(200);
    ehr.bulkUpdateTeeth.mockClear(); expect(await B({ fdiNumbers: [...all, 99], condition: 'healthy' })).toBe(400); expect(ehr.bulkUpdateTeeth).not.toHaveBeenCalled();
  });
  it('bulk: all 32 teeth is allowed', async () => {
    const all = [11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28, 31, 32, 33, 34, 35, 36, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48];
    expect(await B({ fdiNumbers: all, condition: 'healthy' })).toBe(200);
  });
});

describe('8. visit routes pass the patient from the path to the service', () => {
  it('GET and PATCH visit receive (clinic from token, patient from path, visit from path)', async () => {
    expect(await call('GET', `${E}/visits/${VIS}`, 'dentist')).toBe(200); expect(lastArgs(ehr.getVisit).slice(0, 3)).toEqual([A, PAT, VIS]);
    expect(await call('PATCH', `${E}/visits/${VIS}`, 'dentist', { clinicalNotes: 'n', patientId: OTHER_PAT, clinicId: 'evil' })).toBe(200);
    expect(lastArgs(ehr.updateVisit).slice(0, 3)).toEqual([A, PAT, VIS]); expect(lastArgs(ehr.updateVisit)[3]).not.toHaveProperty('patientId');
  });
  it('a non-UUID patient or visit id is 400', async () => {
    expect(await call('GET', `/patients/nope/ehr/visits/${VIS}`, 'dentist')).toBe(400); expect(await call('GET', `${E}/visits/nope`, 'dentist')).toBe(400);
  });
});

describe('roles still gate before validation (SEC-02 unchanged)', () => {
  it('receptionist, assistant and administrators get 403 even with an invalid body; dentist gets the 400', async () => {
    for (const role of ['receptionist', 'assistant', 'clinic_admin', 'super_admin']) {
      expect(await call('POST', `${E}/visits/${VIS}/diagnoses`, role, {})).toBe(403); expect(await call('GET', `${E}/timeline?page=abc`, role)).toBe(403);
    }
    expect(await call('POST', `${E}/visits/${VIS}/diagnoses`, 'dentist', {})).toBe(400); expect(await call('POST', `${E}/visits/${VIS}/diagnoses`)).toBe(401);
  });
});
