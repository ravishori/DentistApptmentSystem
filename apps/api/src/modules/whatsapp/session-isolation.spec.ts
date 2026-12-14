/**
 * WP-TEN-2 (TEN-01): the real WebhookHandler + BookingFlow + RescheduleFlow + WhatsappSessionService, with an in-memory Redis,
 * a recording Prisma fake and a fake Twilio sender. Proves, without a database or provider, that the same phone talking to two
 * clinics keeps two independent conversations, that one clinic can never continue or complete the other's flow, and that the
 * booking / cancellation writes are clinic-scoped. Not runtime evidence against real Redis or Postgres.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });

import { InvalidSessionScopeError, WhatsappSessionService } from './session/whatsapp-session.service';
import { WebhookHandler } from './webhook/webhook.handler';
import { BookingFlow } from './flows/booking.flow';
import { RescheduleFlow } from './flows/reschedule.flow';
import { FollowupFlow } from './flows/followup.flow';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PHONE = '+919876543210';
const msg = (Body: string) => ({ From: `whatsapp:${PHONE}`, Body });
const keyOf = (c: string) => `wa:session:v2:${c}:${PHONE}`;

class FakeRedis {
  store = new Map<string, string>();
  get = jest.fn(async (k: string) => this.store.get(k) ?? null);
  setex = jest.fn(async (k: string, _t: number, v: string) => { this.store.set(k, v); return 'OK'; });
  expire = jest.fn(async () => 1);
  del = jest.fn(async (k: string) => (this.store.delete(k) ? 1 : 0));
}

function build() {
  const redis = new FakeRedis();
  const tx = {
    appointment: { update: jest.fn(async () => ({})), create: jest.fn(async () => ({ id: 'new-appt' })) },
    appointmentSlot: { update: jest.fn(async () => ({})) },
  };
  const prisma: any = {
    $transaction: jest.fn(async (fn: any) => fn(tx)),
    whatsappConversation: { findFirst: jest.fn(async () => null), update: jest.fn(async () => ({})) },
    whatsappMessage: { create: jest.fn(async () => ({})) },
    patient: { findFirst: jest.fn(async () => ({ id: 'pat-1', fullName: 'Pat One' })), findMany: jest.fn(async () => []), updateMany: jest.fn(async () => ({ count: 1 })) },
    appointment: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
    appointmentSlot: { findFirst: jest.fn(async (a: any) => ({ id: a?.where?.id ?? 'slot-1', startTime: '10:00:00', endTime: '10:30:00' })) },
    clinic: { findUnique: jest.fn(async () => ({ name: 'Clinic' })) },
    user: { findMany: jest.fn(async () => []) },
    invoice: { findMany: jest.fn(async () => []) },
  };
  const sender: any = { sendText: jest.fn(async () => {}), sendList: jest.fn(async () => {}), sendButtons: jest.fn(async () => {}), sendTemplate: jest.fn(async () => {}), fromNumber: '+10000000000' };
  const sessions = new WhatsappSessionService(redis as any);
  const booking = new BookingFlow(prisma, sender, sessions);
  const resched = new RescheduleFlow(prisma, sender, sessions);
  const followup = new FollowupFlow(prisma, sender, sessions);
  const handler = new WebhookHandler(prisma, sessions, sender, booking, resched, followup);
  return { redis, tx, prisma, sender, sessions, handler };
}

/** Put clinic `clinicId`'s session for PHONE at the CONFIRM_CANCEL step with an appointment of that clinic. */
async function atCancelConfirm(sessions: WhatsappSessionService, clinicId: string, apptId: string) {
  await sessions.startFlow(PHONE, clinicId, 'CANCEL', 'SELECT_APPOINTMENT');
  await sessions.advanceStep({ phone: PHONE, clinicId }, 'CONFIRM_CANCEL', {
    appointment: { id: apptId, slotId: `slot-${apptId}`, appointmentDate: '2031-06-15', startTime: '10:00:00', dentist: { fullName: 'Dr X' } },
    patientName: 'Pat One',
  });
}

describe('same phone, two clinics: conversations stay independent', () => {
  it('a clinic-A cancel flow does not make clinic B treat the phone as mid-flow', async () => {
    const { handler, sessions, redis, tx, sender } = build();
    await atCancelConfirm(sessions, A, 'appt-a');
    await handler.handle(B, msg('YES'));                       // B has no session: this "YES" is just a stray word
    expect(tx.appointment.update).not.toHaveBeenCalled();
    expect(sender.sendText).toHaveBeenCalledTimes(1);          // main menu
    expect(JSON.parse(redis.store.get(keyOf(B))!)).toMatchObject({ clinicId: B, flow: null });
    expect(JSON.parse(redis.store.get(keyOf(A))!)).toMatchObject({ clinicId: A, flow: 'CANCEL', step: 'CONFIRM_CANCEL' });
  });

  it('both clinics can run a flow at the same time without crossing', async () => {
    const { handler, sessions, tx } = build();
    await atCancelConfirm(sessions, A, 'appt-a');
    await atCancelConfirm(sessions, B, 'appt-b');
    await handler.handle(B, msg('CANCEL_YES'));
    expect(tx.appointment.update).toHaveBeenCalledTimes(1);
    expect(tx.appointment.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'appt-b', clinicId: B } }));
    expect((await sessions.get(PHONE, A))).toMatchObject({ flow: 'CANCEL', step: 'CONFIRM_CANCEL', data: { appointment: { id: 'appt-a' } } });
    expect((await sessions.get(PHONE, B)).flow).toBeNull();
  });
});

describe('same phone, same clinic: the existing session continues', () => {
  it('cancel confirmation completes with clinic-scoped writes and ends only that clinic\'s session', async () => {
    const { handler, sessions, tx, sender, redis } = build();
    await atCancelConfirm(sessions, A, 'appt-a');
    await handler.handle(A, msg('CANCEL_YES'));
    expect(tx.appointment.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'appt-a', clinicId: A }, data: expect.objectContaining({ status: 'cancelled' }) }));
    expect(tx.appointmentSlot.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'slot-appt-a', clinicId: A } }));
    expect(sender.sendTemplate).toHaveBeenCalledTimes(1);
    expect(redis.store.has(keyOf(A))).toBe(false);
  });

  it('declining the cancellation keeps the appointment and ends the session', async () => {
    const { handler, sessions, tx, redis } = build();
    await atCancelConfirm(sessions, A, 'appt-a');
    await handler.handle(A, msg('CANCEL_NO'));
    expect(tx.appointment.update).not.toHaveBeenCalled();
    expect(redis.store.has(keyOf(A))).toBe(false);
  });

  it('booking confirmation re-checks the slot IN the clinic and books with clinic-scoped writes', async () => {
    const { handler, sessions, tx, prisma, sender, redis } = build();
    await sessions.startFlow(PHONE, A, 'BOOKING', 'CONFIRM');
    await sessions.patchData({ phone: PHONE, clinicId: A }, { slotId: 'slot-1', dentistId: 'dent-1', dentistName: 'X', date: '2031-06-15', startTime: '10:00:00' });
    await handler.handle(A, msg('YES'));
    expect(prisma.appointmentSlot.findFirst).toHaveBeenCalledWith({ where: { id: 'slot-1', clinicId: A, isBooked: false, isBlocked: false } });
    expect(prisma.patient.findFirst).toHaveBeenCalledWith({ where: { clinicId: A, phone: PHONE } });
    expect(tx.appointment.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ clinicId: A, patientId: 'pat-1', slotId: 'slot-1' }) }));
    expect(tx.appointmentSlot.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'slot-1', clinicId: A }, data: { isBooked: true } }));
    expect(sender.sendTemplate).toHaveBeenCalledTimes(1);
    expect(redis.store.has(keyOf(A))).toBe(false);
  });

  it('a booking in progress at clinic A cannot be confirmed through clinic B', async () => {
    const { handler, sessions, tx, prisma } = build();
    await sessions.startFlow(PHONE, A, 'BOOKING', 'CONFIRM');
    await sessions.patchData({ phone: PHONE, clinicId: A }, { slotId: 'slot-1', dentistId: 'dent-1', date: '2031-06-15', startTime: '10:00:00' });
    await handler.handle(B, msg('YES'));
    expect(tx.appointment.create).not.toHaveBeenCalled();
    expect(prisma.appointmentSlot.findFirst).not.toHaveBeenCalled();
    expect((await sessions.get(PHONE, A))).toMatchObject({ flow: 'BOOKING', step: 'CONFIRM' });
  });

  it('an unavailable slot in this clinic sends the patient back to date selection without booking', async () => {
    const { handler, sessions, tx, prisma } = build();
    prisma.appointmentSlot.findFirst.mockResolvedValue(null);
    await sessions.startFlow(PHONE, A, 'BOOKING', 'CONFIRM');
    await sessions.patchData({ phone: PHONE, clinicId: A }, { slotId: 'slot-of-other-clinic' });
    await handler.handle(A, msg('YES'));
    expect(tx.appointment.create).not.toHaveBeenCalled();
    expect((await sessions.get(PHONE, A)).step).toBe('SELECT_DATE');
  });

  it('STOP ends only the opting-out clinic\'s session', async () => {
    const { handler, sessions, redis } = build();
    await atCancelConfirm(sessions, A, 'appt-a');
    await atCancelConfirm(sessions, B, 'appt-b');
    await handler.handle(A, msg('STOP'));
    expect(redis.store.has(keyOf(A))).toBe(false);
    expect(redis.store.has(keyOf(B))).toBe(true);
  });
});

describe('missing or invalid clinic context fails safely', () => {
  it.each([['empty', ''], ['not a uuid', 'abc'], ['undefined', undefined as any]])('webhook with clinic %s is rejected before anything is read, written or sent', async (_n, clinic) => {
    const { handler, redis, prisma, sender, tx } = build();
    await expect(handler.handle(clinic, msg('CANCEL'))).rejects.toBeInstanceOf(InvalidSessionScopeError);
    expect(redis.get).not.toHaveBeenCalled(); expect(redis.setex).not.toHaveBeenCalled();
    expect(prisma.whatsappConversation.findFirst).not.toHaveBeenCalled();
    expect(sender.sendText).not.toHaveBeenCalled(); expect(tx.appointment.update).not.toHaveBeenCalled();
  });
  it('a payload with no sender number is ignored without touching sessions', async () => {
    const { handler, redis } = build();
    await handler.handle(A, { Body: 'hi' });
    expect(redis.get).not.toHaveBeenCalled();
  });
});

describe('clinic-scoped queries in the flows', () => {
  it('reschedule confirmation looks the new slot up and writes with the session clinic', async () => {
    const { handler, sessions, tx, prisma } = build();
    await sessions.startFlow(PHONE, A, 'RESCHEDULE', 'CONFIRM_RESCHEDULE');
    await sessions.patchData({ phone: PHONE, clinicId: A }, {
      newSlotId: 'slot-new', newDate: '2031-06-20', patientId: 'pat-1',
      appointment: { id: 'appt-a', slotId: 'slot-old', dentistId: 'd1', type: 'consultation', dentist: { fullName: 'Dr X' } },
    });
    await handler.handle(A, msg('CONFIRM_YES'));
    expect(prisma.appointmentSlot.findFirst).toHaveBeenCalledWith({ where: { id: 'slot-new', clinicId: A, isBooked: false, isBlocked: false } });
    expect(tx.appointment.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'appt-a', clinicId: A } }));
    expect(tx.appointmentSlot.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'slot-old', clinicId: A } }));
    expect(tx.appointmentSlot.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'slot-new', clinicId: A } }));
  });
});
