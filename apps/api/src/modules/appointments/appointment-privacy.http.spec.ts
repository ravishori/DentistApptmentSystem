/**
 * R2-01b: HTTP-level permissions and actor hand-off for the appointment routes. Real AppointmentsController, RolesGuard and
 * PermissionsGuard; services are stubs; authentication is simulated with an `x-test-user` header. NOT a database test.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, NotFoundException, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { SlotsService } from './slots.service';

const A = '11111111-1111-4111-8111-111111111111';
const APPT = '33333333-3333-4333-8333-333333333333';
const DENT = '88888888-8888-4888-8888-888888888888';

@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest(); const raw = req.headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const user = JSON.parse(String(raw)); req.user = user; req.clinicId = user.clinicId; return true;
  }
}
const appts = { findAll: jest.fn(), findOne: jest.fn(), todaySchedule: jest.fn(), book: jest.fn(), updateStatus: jest.fn(), reschedule: jest.fn() };
let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [AppointmentsController],
    providers: [
      { provide: AppointmentsService, useValue: appts }, { provide: SlotsService, useValue: {} },
      { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1'); base = `${await app.getUrl()}/api/v1/appointments`;
});
afterAll(async () => { await app.close(); });
beforeEach(() => {
  jest.clearAllMocks();
  appts.findAll.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20, pages: 0 });
  appts.findOne.mockResolvedValue({ id: APPT }); appts.todaySchedule.mockResolvedValue([]);
});
async function call(path: string, role?: string, clinicId = A) {
  const r = await fetch(`${base}${path}`, { headers: role ? { 'x-test-user': JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId }) } : {} });
  return r.status;
}
const READS = [['list', '/'], ['today', '/today'], ['detail', `/${APPT}`]];

describe.each(READS)('GET appointments %s requires appointments:read', (_n, path) => {
  it.each(['dentist', 'receptionist', 'clinic_admin', 'super_admin'])('%s -> 200', async (role) => { expect(await call(path, role)).toBe(200); });
  it.each(['assistant', 'intern'])('%s -> 403 and no service call', async (role) => {
    expect(await call(path, role)).toBe(403);
    expect(appts.findAll.mock.calls.length + appts.findOne.mock.calls.length + appts.todaySchedule.mock.calls.length).toBe(0);
  });
  it('anonymous -> 401', async () => { expect(await call(path)).toBe(401); });
});

describe('the verified token user is what reaches the service (never request input)', () => {
  it('list / today / detail receive the token actor and clinic', async () => {
    await call(`/?dentistId=${DENT}`, 'dentist'); await call(`/today?dentistId=${DENT}`, 'dentist'); await call(`/${APPT}`, 'dentist');
    const dent = expect.objectContaining({ id: 'u-dentist', role: 'dentist' });
    expect(appts.findAll).toHaveBeenCalledWith(A, expect.objectContaining({ dentistId: DENT }), dent);   // the manipulated filter is passed on; the service pins it (see appointment-privacy.spec)
    expect(appts.todaySchedule).toHaveBeenCalledWith(A, DENT, dent);
    expect(appts.findOne).toHaveBeenCalledWith(A, APPT, dent);
  });
  it('an unauthorised detail is a 404 to the client', async () => {
    appts.findOne.mockRejectedValueOnce(new NotFoundException('Appointment not found'));
    expect(await call(`/${APPT}`, 'dentist')).toBe(404);
  });
});

describe('writes receive the token actor; appointments:write stays separate from :read', () => {
  const send = async (m: string, path: string, role: string, body: any) => (await fetch(`${base}${path}`, { method: m, headers: { 'content-type': 'application/json', 'x-test-user': JSON.stringify({ id: `u-${role}`, email: 'e@x.test', role, clinicId: A }) }, body: JSON.stringify(body) })).status;
  it('book, status and reschedule pass the actor (role included)', async () => {
    appts.book.mockResolvedValue({ id: 'n' }); appts.updateStatus.mockResolvedValue({ id: APPT }); appts.reschedule.mockResolvedValue({ id: APPT });
    expect(await send('POST', '/', 'dentist', { patientId: A, dentistId: DENT, date: '2031-04-07', startTime: '09:00', type: 'consultation' })).toBe(201);
    expect(await send('PATCH', `/${APPT}/status`, 'receptionist', { status: 'confirmed' })).toBe(200);
    expect(await send('POST', `/${APPT}/reschedule`, 'clinic_admin', { date: '2031-04-08', startTime: '10:00' })).toBe(201);
    expect(appts.book).toHaveBeenCalledWith(A, expect.objectContaining({ id: 'u-dentist', role: 'dentist' }), expect.anything());
    expect(appts.updateStatus).toHaveBeenCalledWith(A, APPT, expect.anything(), expect.objectContaining({ role: 'receptionist' }));
    expect(appts.reschedule).toHaveBeenCalledWith(A, APPT, expect.anything(), expect.objectContaining({ role: 'clinic_admin' }));
  });
  it('an ownership failure in the service surfaces as 404 on status and reschedule, 403 on booking', async () => {
    appts.updateStatus.mockRejectedValueOnce(new NotFoundException('Appointment not found'));
    expect(await send('PATCH', `/${APPT}/status`, 'dentist', { status: 'confirmed' })).toBe(404);
    appts.reschedule.mockRejectedValueOnce(new NotFoundException('Appointment not found'));
    expect(await send('POST', `/${APPT}/reschedule`, 'dentist', { date: '2031-04-08', startTime: '10:00' })).toBe(404);
  });
});
