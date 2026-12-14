/**
 * D3 / D6: the appointment status workflow (confirm, start, complete, no-show, cancel).
 *  - service level: the FULL 7x7 transition table against an in-memory Prisma fake (allowed -> updated and event emitted;
 *    refused -> 400, nothing changed, no event), cross-clinic 404, slot release only on cancel;
 *  - HTTP level: real controller, guards and production ValidationPipe settings with a stubbed service (who may call, validation,
 *    clinic from the token).
 * EVIDENCE TYPE: in-memory service tests (a hand-written Prisma fake, NOT PostgreSQL) and HTTP tests with a stubbed service.
 * Real-PostgreSQL concurrency evidence is in appointment-status-race.int.spec.ts (gated, needs TEST_DATABASE_URL).
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ConflictException, CanActivate, ExecutionContext, Injectable, INestApplication, NotFoundException, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { SlotsService } from './slots.service';

const STATUSES = ['scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show', 'rescheduled'] as const;

// The transition table is READ FROM THE SERVICE SOURCE (not re-typed), so this matrix always tests the real rules.
const src = readFileSync(join(__dirname, 'appointments.service.ts'), 'utf8');
const block = /const TRANSITIONS[^{]*\{([\s\S]*?)\n\s*\};/.exec(src)![1];
const ALLOWED: Record<string, string[]> = {};
for (const m of Array.from(block.matchAll(/(\w+):\s*\[([^\]]*)\]/g))) ALLOWED[m[1]] = Array.from(m[2].matchAll(/'(\w+)'/g)).map((x) => x[1]);

type Hooks = { afterRead?: (appt: any) => void; failSlotUpdate?: boolean };
function makeSvc(status: string, o: { clinic?: string; slotId?: string | null } = {}, hooks: Hooks = {}) {
  const clinic = o.clinic ?? 'c1';
  const appt: any = { id: 'a1', clinicId: clinic, status, slotId: o.slotId === undefined ? 's1' : o.slotId, dentistId: 'd1', appointmentDate: new Date('2031-04-07'), clinicalNotes: null };
  const slot: any = { id: 's1', clinicId: clinic, isBooked: true };
  const calls: any = { appointmentWhere: [] as any[], slotWhere: [] as any[], emitted: 0 };
  const match = (row: any, where: any) => Object.entries(where).every(([k, v]) => row[k] === v);
  const snapshot = () => JSON.parse(JSON.stringify({ appt, slot }));
  const api: any = {
    appointment: {
      findFirst: async ({ where }: any) => { if (!match(appt, where)) return null; const row = { ...appt }; hooks.afterRead?.(appt); return row; },
      findFirstOrThrow: async ({ where }: any) => { if (!match(appt, where)) throw new Error('not found'); return { ...appt }; },
      updateMany: async ({ where, data }: any) => { if (!match(appt, where)) return { count: 0 }; Object.assign(appt, data); return { count: 1 }; },
    },
    appointmentSlot: { updateMany: async ({ where, data }: any) => { calls.slotWhere.push(where); if (hooks.failSlotUpdate) throw new Error('slot update failed'); if (!match(slot, where)) return { count: 0 }; Object.assign(slot, data); return { count: 1 }; } },
    // all-or-nothing, like a real transaction: any throw restores the pre-transaction state
    $transaction: async (fn: any) => { const before = snapshot(); try { return await fn(api); } catch (e) { for (const [row, saved] of [[appt, before.appt], [slot, before.slot]] as any) { for (const k of Object.keys(row)) delete row[k]; Object.assign(row, saved); } throw e; } },
  };
  const origUpdateMany = api.appointment.updateMany;
  api.appointment.updateMany = async (a: any) => { calls.appointmentWhere.push(a.where); return origUpdateMany(a); };
  const cache: any = { del: jest.fn().mockResolvedValue(undefined) }; const emitter: any = { emit: jest.fn() };
  return { svc: new AppointmentsService(api, cache, emitter), appt, slot, cache, emitter, calls };
}

describe('the transition table read from the service source', () => {
  it('has all seven states and the invariants the product depends on', () => {
    expect(Object.keys(ALLOWED).sort()).toEqual([...STATUSES].sort());
    for (const t of ['completed', 'cancelled', 'no_show', 'rescheduled']) expect(ALLOWED[t]).toEqual([]);   // terminal
    for (const from of STATUSES) expect(ALLOWED[from]).not.toContain(from);                                  // no self-transition
    const into = (to: string) => STATUSES.filter((f) => ALLOWED[f].includes(to));
    expect(into('completed')).toEqual(['in_progress']);                                                      // complete only after the visit started
    expect(into('rescheduled')).toEqual([]);                                                                 // reschedule has its own route
  });
});

describe('status transition table (in-memory service, full matrix)', () => {
  const pairs = STATUSES.flatMap((from) => STATUSES.map((to) => [from, to, ALLOWED[from].includes(to)] as const));
  it.each(pairs.filter((p) => p[2]))('%s -> %s is allowed: updated, conditioned on the previous status and clinic, event emitted', async (from, to) => {
    const { svc, appt, emitter, calls } = makeSvc(from);
    await svc.updateStatus('c1', 'a1', { status: to, ...(to === 'cancelled' ? { reason: 'patient called' } : {}) } as any, { id: 'u1', role: 'clinic_admin' });
    expect(appt.status).toBe(to);
    expect(calls.appointmentWhere).toEqual([{ id: 'a1', clinicId: 'c1', status: from }]);   // compare-and-set on id + clinic + read status
    expect(emitter.emit).toHaveBeenCalledWith(`appointment.${to}`, expect.objectContaining({ clinicId: 'c1' }));
  });
  it.each(pairs.filter((p) => !p[2]))('%s -> %s is refused (400): nothing is written, no event', async (from, to) => {
    const { svc, appt, emitter, cache, calls } = makeSvc(from);
    await expect(svc.updateStatus('c1', 'a1', { status: to } as any, { id: 'u1', role: 'clinic_admin' })).rejects.toThrow(BadRequestException);
    await expect(svc.updateStatus('c1', 'a1', { status: to } as any, { id: 'u1', role: 'clinic_admin' })).rejects.toThrow(new RegExp(`Cannot transition from '${from}' to '${to}'`));
    expect(appt.status).toBe(from); expect(calls.appointmentWhere).toEqual([]); expect(emitter.emit).not.toHaveBeenCalled(); expect(cache.del).not.toHaveBeenCalled();
  });
});

describe('side effects, isolation and slot consistency', () => {
  it('only cancellation releases the slot; confirm, start, complete and no-show leave it booked', async () => {
    for (const [from, to] of [['scheduled', 'confirmed'], ['confirmed', 'in_progress'], ['in_progress', 'completed'], ['scheduled', 'no_show']] as const) {
      const { svc, slot, appt, calls } = makeSvc(from); await svc.updateStatus('c1', 'a1', { status: to } as any, { id: 'u1', role: 'clinic_admin' });
      expect(slot.isBooked).toBe(true); expect(appt.slotId).toBe('s1'); expect(calls.slotWhere).toEqual([]);
    }
    const c = makeSvc('confirmed'); await c.svc.updateStatus('c1', 'a1', { status: 'cancelled', reason: 'x y z' } as any, { id: 'u1', role: 'clinic_admin' });
    expect(c.slot.isBooked).toBe(false); expect(c.appt.slotId).toBeNull(); expect(c.appt.cancelledById).toBe('u1'); expect(c.appt.cancelReason).toBe('x y z');
    expect(c.calls.slotWhere).toEqual([{ id: 's1', clinicId: 'c1' }]); expect(c.cache.del).toHaveBeenCalledTimes(1);
  });
  it('an appointment with no slot can be cancelled: status changes, no slot update, no cache call', async () => {
    const { svc, appt, calls, cache } = makeSvc('scheduled', { slotId: null });
    await svc.updateStatus('c1', 'a1', { status: 'cancelled', reason: 'no slot attached' } as any, { id: 'u1', role: 'clinic_admin' });
    expect(appt.status).toBe('cancelled'); expect(calls.slotWhere).toEqual([]); expect(cache.del).not.toHaveBeenCalled();
  });
  it("another clinic's appointment is 404, nothing is written; an unknown id is 404", async () => {
    const { svc, appt, emitter, calls } = makeSvc('scheduled');
    await expect(svc.updateStatus('c2', 'a1', { status: 'confirmed' } as any, { id: 'u', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    await expect(svc.updateStatus('c1', 'nope', { status: 'confirmed' } as any, { id: 'u', role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect(appt.status).toBe('scheduled'); expect(calls.appointmentWhere).toEqual([]); expect(emitter.emit).not.toHaveBeenCalled();
  });
});

describe('competing transitions (in-memory fake: proves the service logic, NOT PostgreSQL concurrency)', () => {
  it('a competing change between the read and the write -> 409, the winner\'s status stands, the slot is NOT released, no event', async () => {
    // the request read and validated "scheduled -> cancelled"; another request then (committed) confirmed the appointment
    const { svc, appt, slot, emitter, cache } = makeSvc('scheduled', {}, { afterRead: (a) => { a.status = 'confirmed'; } });
    await expect(svc.updateStatus('c1', 'a1', { status: 'cancelled', reason: 'late change' } as any, { id: 'u1', role: 'clinic_admin' })).rejects.toThrow(ConflictException);
    expect(appt.status).toBe('confirmed'); expect(appt.slotId).toBe('s1'); expect(slot.isBooked).toBe(true);
    expect(emitter.emit).not.toHaveBeenCalled(); expect(cache.del).not.toHaveBeenCalled();
  });
  it('two sequential cancellations: the first wins, the second is refused by the table (terminal), the slot is released once', async () => {
    const { svc, appt, slot, calls } = makeSvc('confirmed');
    await svc.updateStatus('c1', 'a1', { status: 'cancelled', reason: 'first' } as any, { id: 'u1', role: 'clinic_admin' });
    await expect(svc.updateStatus('c1', 'a1', { status: 'cancelled', reason: 'second' } as any, { id: 'u2', role: 'clinic_admin' })).rejects.toThrow(BadRequestException);
    expect(appt.cancelReason).toBe('first'); expect(slot.isBooked).toBe(false); expect(calls.slotWhere).toHaveLength(1);
  });
  it('a failure releasing the slot rolls the whole transaction back (status, cancel fields and slot link restored)', async () => {
    const { svc, appt, slot, emitter } = makeSvc('confirmed', {}, { failSlotUpdate: true });
    await expect(svc.updateStatus('c1', 'a1', { status: 'cancelled', reason: 'will fail' } as any, { id: 'u1', role: 'clinic_admin' })).rejects.toThrow('slot update failed');
    expect(appt.status).toBe('confirmed'); expect(appt.slotId).toBe('s1'); expect(appt.cancelledById).toBeUndefined(); expect(slot.isBooked).toBe(true);
    expect(emitter.emit).not.toHaveBeenCalled();
  });
  it('post-commit failures (cache, event listener) never turn a committed change into an error', async () => {
    const { svc, appt, cache, emitter } = makeSvc('confirmed');
    cache.del.mockRejectedValueOnce(new Error('redis down')); emitter.emit.mockImplementationOnce(() => { throw new Error('listener blew up'); });
    await expect(svc.updateStatus('c1', 'a1', { status: 'cancelled', reason: 'ok reason' } as any, { id: 'u1', role: 'clinic_admin' })).resolves.toBeDefined();
    expect(appt.status).toBe('cancelled');
  });
});

// ── HTTP level ────────────────────────────────────────────────────────────────────────────────────────────────────
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const APPT = '33333333-3333-4333-8333-333333333333';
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
const svcStub = { updateStatus: jest.fn(), book: jest.fn(), reschedule: jest.fn(), findOne: jest.fn(), findAll: jest.fn(), todaySchedule: jest.fn() };
let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [AppointmentsController],
    providers: [{ provide: AppointmentsService, useValue: svcStub }, { provide: SlotsService, useValue: {} },
      { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard }],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1'); base = `${await app.getUrl()}/api/v1`;
});
afterAll(async () => { await app.close(); });
beforeEach(() => { jest.clearAllMocks(); svcStub.updateStatus.mockResolvedValue({ id: APPT, status: 'confirmed' }); });
async function patch(body: unknown, role?: string, clinic = A, id = APPT) {
  const r = await fetch(`${base}/appointments/${id}/status`, { method: 'PATCH',
    headers: { 'content-type': 'application/json', ...(role ? { 'x-test-user': JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId: clinic }) } : {}) },
    body: JSON.stringify(body) });
  return r.status;
}

describe('PATCH /appointments/:id/status (HTTP, stubbed service)', () => {
  it.each(['dentist', 'receptionist', 'clinic_admin', 'super_admin'])('%s may change status; clinic and actor come from the token', async (role) => {
    expect(await patch({ status: 'confirmed' }, role, A)).toBe(200);
    expect(svcStub.updateStatus).toHaveBeenCalledWith(A, APPT, expect.objectContaining({ status: 'confirmed' }), expect.objectContaining({ id: `u-${role}`, role }));
  });
  it.each(['assistant', 'intern'])('%s is refused (403) and nothing is changed', async (role) => {
    expect(await patch({ status: 'confirmed' }, role)).toBe(403); expect(svcStub.updateStatus).not.toHaveBeenCalled();
  });
  it('anonymous -> 401', async () => { expect(await patch({ status: 'confirmed' })).toBe(401); expect(svcStub.updateStatus).not.toHaveBeenCalled(); });
  it('a clinicId in the body never overrides the token clinic', async () => {
    await patch({ status: 'no_show', clinicId: B }, 'receptionist', A);
    expect(svcStub.updateStatus.mock.calls[0][0]).toBe(A);
  });
  it.each([
    ['unknown status', { status: 'teleported' }], ['missing status', {}], ['status not a string', { status: 5 }],
    ['over-long reason', { status: 'cancelled', reason: 'x'.repeat(501) }], ['non-string reason', { status: 'cancelled', reason: 12 }],
  ])('invalid body (%s) -> 400, service not called', async (_n, body) => {
    expect(await patch(body, 'receptionist')).toBe(400); expect(svcStub.updateStatus).not.toHaveBeenCalled();
  });
  it('a non-UUID appointment id -> 400', async () => { expect(await patch({ status: 'confirmed' }, 'receptionist', A, 'not-a-uuid')).toBe(400); expect(svcStub.updateStatus).not.toHaveBeenCalled(); });
  it('service refusals reach the client: an invalid transition is 400 and another clinic\'s appointment is 404', async () => {
    svcStub.updateStatus.mockRejectedValueOnce(new BadRequestException("Cannot transition from 'completed' to 'confirmed'"));
    expect(await patch({ status: 'confirmed' }, 'receptionist')).toBe(400);
    svcStub.updateStatus.mockRejectedValueOnce(new NotFoundException('Appointment not found'));
    expect(await patch({ status: 'confirmed' }, 'receptionist', B)).toBe(404);
  });
});

describe('clinicalNotes through PATCH /appointments/:id/status (SEC-02: clinical data needs treatments:write)', () => {
  it.each(['receptionist', 'assistant', 'clinic_admin', 'super_admin'])('%s writing clinicalNotes -> 403 and the service is not called', async (role) => {
    expect(await patch({ status: 'confirmed', clinicalNotes: 'Pt anxious' }, role)).toBe(role === 'assistant' ? 403 : 403);
    expect(svcStub.updateStatus).not.toHaveBeenCalled();
  });
  it('a dentist may write clinicalNotes with a status change', async () => {
    expect(await patch({ status: 'in_progress', clinicalNotes: 'Started' }, 'dentist')).toBe(200);
    expect(svcStub.updateStatus).toHaveBeenCalledWith(A, APPT, expect.objectContaining({ clinicalNotes: 'Started' }), expect.objectContaining({ id: 'u-dentist', role: 'dentist' }));
  });
  it('front-desk roles still change status WITHOUT notes (status-only body)', async () => {
    expect(await patch({ status: 'confirmed' }, 'receptionist')).toBe(200);
    expect(await patch({ status: 'no_show' }, 'clinic_admin')).toBe(200);
  });
  it('an empty-string clinicalNotes is still a write attempt by a non-clinical role -> 403', async () => {
    expect(await patch({ status: 'confirmed', clinicalNotes: '' }, 'receptionist')).toBe(403);
  });
});

describe('clinicalNotes presence (absent vs null vs string) on PATCH /appointments/:id/status', () => {
  const noteRoles = ['receptionist', 'assistant', 'clinic_admin', 'super_admin'];
  it.each(noteRoles.flatMap((r) => [[r, 'a string', 'text'], [r, 'null', null], [r, 'an empty string', '']] as const))(
    '%s sending clinicalNotes as %s -> 403 and the service is never called', async (role, _n, value) => {
      expect(await patch({ status: 'confirmed', clinicalNotes: value }, role)).toBe(403);
      expect(svcStub.updateStatus).not.toHaveBeenCalled();
    });
  it.each(['receptionist', 'clinic_admin', 'super_admin'])('%s with the property ABSENT: normal transition, the service receives no clinicalNotes key', async (role) => {
    expect(await patch({ status: 'confirmed' }, role)).toBe(200);
    expect(svcStub.updateStatus.mock.calls[0][2]).not.toHaveProperty('clinicalNotes');
  });
  it('dentist: a string is allowed and forwarded; explicit null is allowed (clinical role) and forwarded as null; the service writes notes only when truthy', async () => {
    expect(await patch({ status: 'in_progress', clinicalNotes: 'text' }, 'dentist')).toBe(200);
    expect(svcStub.updateStatus.mock.calls[0][2].clinicalNotes).toBe('text');
    expect(await patch({ status: 'in_progress', clinicalNotes: null }, 'dentist')).toBe(200);
    expect(svcStub.updateStatus.mock.calls[1][2].clinicalNotes).toBeNull();
  });
  it('dentist: over-long or non-string notes -> 400 (validation), service not called', async () => {
    expect(await patch({ status: 'in_progress', clinicalNotes: 'x'.repeat(5001) }, 'dentist')).toBe(400);
    expect(await patch({ status: 'in_progress', clinicalNotes: 7 }, 'dentist')).toBe(400);
    expect(svcStub.updateStatus).not.toHaveBeenCalled();
  });
  it('service: explicit null/empty notes never overwrite stored notes (only a non-empty string is written)', async () => {
    for (const v of [null, '', undefined]) {
      const { svc, appt } = makeSvc('scheduled'); appt.clinicalNotes = 'existing';
      await svc.updateStatus('c1', 'a1', { status: 'confirmed', clinicalNotes: v } as any, { id: 'u1', role: 'clinic_admin' });
      expect(appt.clinicalNotes).toBe('existing');
    }
    const { svc, appt } = makeSvc('scheduled'); await svc.updateStatus('c1', 'a1', { status: 'confirmed', clinicalNotes: 'new' } as any, { id: 'u1', role: 'clinic_admin' });
    expect(appt.clinicalNotes).toBe('new');
  });
});
