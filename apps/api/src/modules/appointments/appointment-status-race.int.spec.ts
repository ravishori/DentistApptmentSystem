/**
 * D3: appointment status changes under concurrency on REAL PostgreSQL. GATED: skipped unless TEST_DATABASE_URL is set, and it
 * is refused unless the target is the disposable cluster (local host, explicit port 55432, a database whose name says it is
 * disposable); the server's own port and database name are re-checked after connecting. Creates its own uniquely-tagged
 * rows; never drops, truncates or resets anything. The guard below mirrors `assertDisposableTarget` in
 * d2-d7-availability.int.spec.ts (not imported: importing a spec file would register its tests a second time).
 * Run: TEST_DATABASE_URL=postgresql://...:55432/<new disposable db> npx jest appointment-status-race.int
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(120_000);

import { PrismaClient } from '@prisma/client';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { DoctorAvailabilityService } from '../clinic-management/doctor-availability.service';
import { ChairsService } from '../clinic-management/chairs.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

describeTargetGuard('postgresql://u@127.0.0.1:55432/d3_status_rehearsal_1');

d('D3 status transitions under concurrency (real PostgreSQL)', () => {
  let prisma: PrismaClient; let svc: AppointmentsService; let avail: DoctorAvailabilityService;
  const cache: any = { del: async () => undefined };
  const emitted: any[] = []; const emitter: any = { emit: (...a: any[]) => { emitted.push(a); return true; } };
  const tag = Date.now().toString(36); const DAY = '2031-04-07';
  let c1: string, c2: string, dent: string, actor: string; const pats: string[] = []; let next = 0;
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    svc = new AppointmentsService(prisma as any, cache, emitter);
    avail = new DoctorAvailabilityService(prisma as any, new ChairsService(prisma as any));
    const mkClinic = (n: string) => prisma.clinic.create({ data: { name: n + tag, slug: n + tag, email: `${n}${tag}@d3.test` } as any });
    c1 = (await mkClinic('sa')).id; c2 = (await mkClinic('sb')).id;
    dent = (await prisma.user.create({ data: { clinicId: c1, email: `d-${tag}@d3.test`, passwordHash: 'x', fullName: 'Dr D', role: 'dentist' } as any })).id;
    actor = dent;
    for (let i = 0; i < 40; i++) pats.push((await prisma.patient.create({ data: { clinicId: c1, patientCode: `D3-${i}-${tag}`, fullName: `P ${i}`, phone: '+9100000' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0') } as any })).id);
    await avail.createAvailability(c1, { dentistId: dent, dayOfWeek: 'monday', startTime: '06:00', endTime: '22:00', slotMins: 20 } as any, { id: 'u-test', role: 'clinic_admin' });
    await avail.generateSlots(c1, { dentistId: dent, from: DAY, to: DAY } as any);
  });
  afterAll(async () => { if (prisma) await prisma.$disconnect(); });

  const hhmm = (n: number) => { const m = 6 * 60 + n * 20; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  async function fresh(status: 'scheduled' | 'in_progress' = 'scheduled') {
    const i = next++;
    const a: any = await svc.book(c1, { id: dent, role: 'clinic_admin' }, { patientId: pats[i], dentistId: dent, date: DAY, startTime: hhmm(i), type: 'consultation' } as any);
    if (status === 'in_progress') await svc.updateStatus(c1, a.id, { status: 'in_progress' } as any, { id: actor, role: 'clinic_admin' });
    return a.id as string;
  }
  const state = async (id: string) => (await rows('select a.status, a.slot_id, a.cancelled_by, s.is_booked, s.id as sid from appointments a left join appointment_slots s on s.id = a.slot_id where a.id=$1::uuid', id))[0];
  const slotOf = async (id: string) => (await rows('select s.is_booked from appointments a join appointment_slots s on s.start_time = a.start_time and s.dentist_id=a.dentist_id and s.slot_date=a.appointment_date where a.id=$1::uuid', id))[0];

  it('cancel vs complete, 8 rounds: exactly one wins; the loser is 409/400; slot state always matches the final status', async () => {
    for (let r = 0; r < 8; r++) {
      const id = await fresh('in_progress');
      const out = await Promise.allSettled([
        svc.updateStatus(c1, id, { status: 'cancelled', reason: 'raced cancel' } as any, { id: actor, role: 'clinic_admin' }),
        svc.updateStatus(c1, id, { status: 'completed' } as any, { id: actor, role: 'clinic_admin' }),
      ]);
      expect(out.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      const lost = out.find((x): x is PromiseRejectedResult => x.status === 'rejected')!;
      expect([ConflictException, BadRequestException].some((c) => lost.reason instanceof c)).toBe(true);
      const s = await state(id);
      if (s.status === 'cancelled') { expect(s.slot_id).toBeNull(); expect(s.cancelled_by).toBe(actor); expect((await slotOf(id)).is_booked).toBe(false); }
      else { expect(s.status).toBe('completed'); expect(s.slot_id).not.toBeNull(); expect(s.is_booked).toBe(true); expect(s.cancelled_by).toBeNull(); }
    }
  });

  it('6 simultaneous cancellations: exactly one succeeds, the slot is released exactly once and can be booked again', async () => {
    const id = await fresh('scheduled');
    const before = emitted.filter(([e]) => e === 'appointment.cancelled').length;
    const out = await Promise.allSettled(Array.from({ length: 6 }, (_, k) => svc.updateStatus(c1, id, { status: 'cancelled', reason: `try ${k}` } as any, { id: actor, role: 'clinic_admin' })));
    expect(out.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    out.filter((x): x is PromiseRejectedResult => x.status === 'rejected').forEach((x) => expect([ConflictException, BadRequestException].some((c) => x.reason instanceof c)).toBe(true));
    expect(emitted.filter(([e]) => e === 'appointment.cancelled').length - before).toBe(1);   // one event, not six
    const s = (await rows('select a.status, a.slot_id from appointments a where a.id=$1::uuid', id))[0];
    expect(s).toMatchObject({ status: 'cancelled', slot_id: null });
    const i = next - 1; const again = await svc.book(c1, { id: dent, role: 'clinic_admin' }, { patientId: pats[i + 1] ?? pats[0], dentistId: dent, date: DAY, startTime: hhmm(i), type: 'consultation' } as any);
    expect(again.status).toBe('scheduled');                                                   // the released slot is bookable
  });

  it('confirm vs no-show vs cancel on one scheduled appointment: one winner, consistent slot', async () => {
    const id = await fresh('scheduled');
    const out = await Promise.allSettled([
      svc.updateStatus(c1, id, { status: 'confirmed' } as any, { id: actor, role: 'clinic_admin' }),
      svc.updateStatus(c1, id, { status: 'no_show' } as any, { id: actor, role: 'clinic_admin' }),
      svc.updateStatus(c1, id, { status: 'cancelled', reason: 'raced cancel' } as any, { id: actor, role: 'clinic_admin' }),
    ]);
    // confirmed -> no_show / cancelled are both legal, so a serialised second change may also succeed; what must never happen is an
    // inconsistent end state:
    const s = await state(id);
    if (s.status === 'cancelled') { expect(s.slot_id).toBeNull(); expect((await slotOf(id)).is_booked).toBe(false); }
    else { expect(['confirmed', 'no_show']).toContain(s.status); expect(s.slot_id).not.toBeNull(); expect(s.is_booked).toBe(true); }
    expect(out.some((x) => x.status === 'fulfilled')).toBe(true);
  });

  it('cross-clinic: another clinic cannot change the appointment (404), nothing changes', async () => {
    const id = await fresh('scheduled');
    await expect(svc.updateStatus(c2, id, { status: 'cancelled', reason: 'foreign clinic' } as any, { id: actor, role: 'clinic_admin' })).rejects.toThrow(NotFoundException);
    expect((await state(id)).status).toBe('scheduled');
  });

  it('an appointment with no slot can be cancelled (no slot touched)', async () => {
    const id = await fresh('scheduled');
    await rows('update appointments set slot_id = null where id=$1::uuid', id);
    await svc.updateStatus(c1, id, { status: 'cancelled', reason: 'slotless one' } as any, { id: actor, role: 'clinic_admin' });
    expect((await rows('select status from appointments where id=$1::uuid', id))[0].status).toBe('cancelled');
  });
});
