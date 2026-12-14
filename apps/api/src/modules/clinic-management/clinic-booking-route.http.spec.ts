/**
 * D7: HTTP-level tests for POST /clinic-management/appointments: real controller, guards and the production ValidationPipe
 * settings; the services are stubs and authentication is simulated with an `x-test-user` header. NOT a database test.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ConflictException, ExecutionContext, Injectable, INestApplication, NotFoundException, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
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
const B = '22222222-2222-4222-8222-222222222222';
const DENT = '88888888-8888-4888-8888-888888888888';
const PAT = '44444444-4444-4444-8444-444444444444';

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
const scheduling = { bookAppointment: jest.fn(), getFreeSlots: jest.fn(), getDaySchedule: jest.fn() };
let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [ClinicManagementController],
    providers: [
      { provide: SchedulingService, useValue: scheduling }, { provide: ChairsService, useValue: {} }, { provide: DoctorAvailabilityService, useValue: {} },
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
beforeEach(() => { jest.clearAllMocks(); scheduling.bookAppointment.mockResolvedValue({ id: 'a1' }); });

async function post(body: unknown, role?: string, clinicId = A) {
  const r = await fetch(`${base}/clinic-management/appointments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(role ? { 'x-test-user': JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId }) } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const ok = { dentistId: DENT, patientId: PAT, date: '2026-11-02', startTime: '09:00', endTime: '09:30' };

describe('who may book', () => {
  it.each(['dentist', 'receptionist', 'clinic_admin', 'super_admin'])('%s -> 201', async (role) => {
    expect((await post(ok, role)).status).toBe(201);
  });
  it.each(['assistant', 'intern'])('%s -> 403 and nothing is booked', async (role) => {
    expect((await post(ok, role)).status).toBe(403);
    expect(scheduling.bookAppointment).not.toHaveBeenCalled();
  });
  it('anonymous -> 401', async () => { expect((await post(ok)).status).toBe(401); expect(scheduling.bookAppointment).not.toHaveBeenCalled(); });
});

describe('tenant and caller come from the token', () => {
  it('the clinic is the token\'s; a clinicId or bookedByUserId in the body is ignored', async () => {
    await post({ ...ok, clinicId: B, bookedByUserId: 'someone-else' }, 'receptionist', A);
    expect(scheduling.bookAppointment).toHaveBeenCalledWith(expect.objectContaining({ clinicId: A, actor: expect.objectContaining({ id: 'u-receptionist', role: 'receptionist' }), dentistId: DENT, patientId: PAT, appointmentDate: '2026-11-02', startTime: '09:00', endTime: '09:30' }));
    expect(scheduling.bookAppointment.mock.calls[0][0].clinicId).not.toBe(B);
  });
});

describe('request validation (400, no service call)', () => {
  it.each([
    ['missing dentist', { ...ok, dentistId: undefined }],
    ['non-uuid patient', { ...ok, patientId: 'p1' }],
    ['date not YYYY-MM-DD', { ...ok, date: 'tomorrow' }],
    ['timestamp as date', { ...ok, date: '2026-11-02T10:00:00Z' }],
    ['start not HH:MM', { ...ok, startTime: '9am' }],
    ['hour 25', { ...ok, startTime: '25:00' }],
    ['end not HH:MM', { ...ok, endTime: '9:30' }],
    ['unknown appointment type', { ...ok, type: 'surgery-of-doom' }],
    ['non-uuid chair', { ...ok, chairId: 'c1' }],
  ])('%s', async (_n, body) => {
    expect((await post(body, 'receptionist')).status).toBe(400);
    expect(scheduling.bookAppointment).not.toHaveBeenCalled();
  });
  it('a known appointment type is accepted', async () => {
    expect((await post({ ...ok, type: 'cleaning' }, 'receptionist')).status).toBe(201);
  });
});

describe('service errors reach the client with the right status', () => {
  it('slot already booked -> 409 with its message', async () => {
    scheduling.bookAppointment.mockRejectedValue(new ConflictException('This slot is already booked'));
    const r = await post(ok, 'receptionist');
    expect(r.status).toBe(409); expect(JSON.stringify(r.json)).toMatch(/already booked/);
  });
  it('other clinic\'s patient -> 404', async () => {
    scheduling.bookAppointment.mockRejectedValue(new NotFoundException('Patient not found'));
    expect((await post(ok, 'receptionist')).status).toBe(404);
  });
});
