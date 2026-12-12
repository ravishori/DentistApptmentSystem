/**
 * R2-01: HTTP-level endpoint permission matrix for the clinic-management scheduling routes. Real controller, RolesGuard and
 * PermissionsGuard; services are stubs and authentication is simulated with an `x-test-user` header. NOT a database test.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { ClinicManagementController } from './clinic-management.controller';
import { ChairsService } from './chairs.service';
import { DoctorAvailabilityService } from './doctor-availability.service';
import { SchedulingService } from './scheduling.service';

const A = '11111111-1111-4111-8111-111111111111';
const DENT = '88888888-8888-4888-8888-888888888888';
const RULE = '99999999-9999-4999-8999-999999999999';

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
const chairs = { findAll: jest.fn(), utilization: jest.fn(), create: jest.fn(), update: jest.fn(), remove: jest.fn() };
const availability = {
  getDoctors: jest.fn(), listAvailabilities: jest.fn(), createAvailability: jest.fn(), updateAvailability: jest.fn(),
  deleteAvailability: jest.fn(), createOverride: jest.fn(), listOverrides: jest.fn(), getAvailability: jest.fn(), generateSlots: jest.fn(),
};
const scheduling = { getFreeSlots: jest.fn(), getDaySchedule: jest.fn(), bookAppointment: jest.fn() };
let app: INestApplication; let base: string;

beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [ClinicManagementController],
    providers: [
      { provide: SchedulingService, useValue: scheduling }, { provide: ChairsService, useValue: chairs }, { provide: DoctorAvailabilityService, useValue: availability },
      { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1/clinic-management`;
});
afterAll(async () => { await app.close(); });
beforeEach(() => { jest.clearAllMocks(); for (const m of [...Object.values(chairs), ...Object.values(availability), ...Object.values(scheduling)]) (m as jest.Mock).mockResolvedValue([]); });

async function call(method: string, path: string, role?: string, body?: unknown) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(role ? { 'x-test-user': JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId: A }) } : {}) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return r.status;
}

const OVR = `/schedule-overrides?dentistId=${DENT}&from=2026-11-01&to=2026-11-30`;
// Read endpoints: appointments:read (D-3). Assistants (D-8) and unknown roles are denied; dentist, receptionist and both admins pass.
const READS: Array<[string, string]> = [
  ['chairs', '/chairs'], ['chairs/utilization', '/chairs/utilization?date=2026-11-02'], ['doctors', '/doctors'],
  ['availability', '/availability'], ['availability/check', '/availability/check?from=2026-11-02&to=2026-11-03'],
  ['slots/free', `/slots/free?dentistId=${DENT}&date=2026-11-02`], ['schedule/day', '/schedule/day?date=2026-11-02'],
];

describe.each(READS)('GET %s', (_n, path) => {
  it.each(['dentist', 'receptionist', 'clinic_admin', 'super_admin'])('%s -> 200', async (role) => { expect(await call('GET', path, role)).toBe(200); });
  it.each(['assistant', 'intern'])('%s -> 403', async (role) => { expect(await call('GET', path, role)).toBe(403); });
  it('anonymous -> 401', async () => { expect(await call('GET', path)).toBe(401); });
});

describe('GET schedule-overrides (override management is not for receptionists or assistants)', () => {
  it.each(['dentist', 'clinic_admin', 'super_admin'])('%s -> 200', async (role) => { expect(await call('GET', OVR, role)).toBe(200); });
  it.each(['receptionist', 'assistant'])('%s -> 403 and the service is not called', async (role) => {
    expect(await call('GET', OVR, role)).toBe(403);
    expect(availability.listOverrides).not.toHaveBeenCalled();
  });
  it('anonymous -> 401', async () => { expect(await call('GET', OVR)).toBe(401); });
});

describe('availability and override writes keep their role restrictions', () => {
  const rule = { dentistId: DENT, dayOfWeek: 'monday', startTime: '09:00', endTime: '12:00' };
  const ov = { dentistId: DENT, date: '2026-11-02', type: 'leave' };
  const cases: Array<[string, string, string, unknown]> = [
    ['POST', '/availability', 'availability create', rule], ['PATCH', `/availability/${RULE}`, 'availability update', { slotMins: 20 }],
    ['DELETE', `/availability/${RULE}`, 'availability delete', undefined], ['POST', '/schedule-overrides', 'override create', ov],
  ];
  it.each(cases)('%s %s (%s): receptionist and assistant -> 403', async (m, p, _l, b) => {
    for (const role of ['receptionist', 'assistant']) expect(await call(m, p, role, b)).toBe(403);
    expect(availability.createAvailability).not.toHaveBeenCalled(); expect(availability.updateAvailability).not.toHaveBeenCalled();
    expect(availability.deleteAvailability).not.toHaveBeenCalled(); expect(availability.createOverride).not.toHaveBeenCalled();
  });
  it.each(cases)('%s %s (%s): dentist, clinic_admin, super_admin pass the guards', async (m, p, _l, b) => {
    for (const role of ['dentist', 'clinic_admin', 'super_admin']) expect([200, 201]).toContain(await call(m, p, role, b));
  });
});

describe('the caller identity handed to the services comes from the token, not the request', () => {
  it('a dentist token is forwarded as the actor on writes and on the redacted reads', async () => {
    await call('POST', '/availability', 'dentist', { dentistId: DENT, dayOfWeek: 'monday', startTime: '09:00', endTime: '12:00', role: 'clinic_admin', clinicId: 'x' });
    expect(availability.createAvailability).toHaveBeenCalledWith(A, expect.objectContaining({ dentistId: DENT }), expect.objectContaining({ id: 'u-dentist', role: 'dentist' }));
    await call('GET', '/schedule/day?date=2026-11-02', 'dentist');
    expect(scheduling.getDaySchedule).toHaveBeenCalledWith(A, '2026-11-02', expect.objectContaining({ role: 'dentist' }));
    await call('GET', '/doctors', 'receptionist');
    expect(availability.getDoctors).toHaveBeenCalledWith(A, expect.objectContaining({ role: 'receptionist' }));
    await call('GET', '/chairs/utilization?date=2026-11-02', 'dentist');
    expect(chairs.utilization).toHaveBeenCalledWith(A, '2026-11-02', expect.objectContaining({ role: 'dentist' }));
  });
});
