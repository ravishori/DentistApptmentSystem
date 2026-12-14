/**
 * WP-TEN-2: WhatsApp session state is isolated by clinic AND phone. Uses an in-memory Redis stand-in; no Redis, DB or provider.
 */
import { InvalidSessionScopeError, WhatsappSessionService } from './whatsapp-session.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PHONE = '+919876543210';

class FakeRedis {
  store = new Map<string, string>();
  ttl = new Map<string, number>();
  get = jest.fn(async (k: string) => this.store.get(k) ?? null);
  setex = jest.fn(async (k: string, t: number, v: string) => { this.store.set(k, v); this.ttl.set(k, t); return 'OK'; });
  expire = jest.fn(async (k: string, t: number) => { this.ttl.set(k, t); return 1; });
  del = jest.fn(async (k: string) => (this.store.delete(k) ? 1 : 0));
}
const make = () => { const redis = new FakeRedis(); return { redis, svc: new WhatsappSessionService(redis as any) }; };

describe('same phone, two clinics: sessions are completely independent', () => {
  it('stores them under different keys that contain the clinic id', async () => {
    const { redis, svc } = make();
    await svc.startFlow(PHONE, A, 'BOOKING', 'SELECT_DENTIST');
    await svc.startFlow(PHONE, B, 'CANCEL', 'SELECT_APPOINTMENT');
    expect([...redis.store.keys()].sort()).toEqual([`wa:session:v2:${A}:${PHONE}`, `wa:session:v2:${B}:${PHONE}`]);
  });
  it('a write for one clinic never changes the other', async () => {
    const { svc } = make();
    await svc.startFlow(PHONE, A, 'BOOKING', 'SELECT_DENTIST');
    await svc.patchData({ phone: PHONE, clinicId: A }, { dentistId: 'd-a' });
    await svc.startFlow(PHONE, B, 'CANCEL', 'SELECT_APPOINTMENT');
    await svc.advanceStep({ phone: PHONE, clinicId: B }, 'CONFIRM_CANCEL', { appointment: { id: 'appt-b' } });
    const a = await svc.get(PHONE, A); const b = await svc.get(PHONE, B);
    expect(a).toMatchObject({ clinicId: A, flow: 'BOOKING', step: 'SELECT_DENTIST', data: { dentistId: 'd-a' } });
    expect(b).toMatchObject({ clinicId: B, flow: 'CANCEL', step: 'CONFIRM_CANCEL', data: { appointment: { id: 'appt-b' } } });
    expect(a.data.appointment).toBeUndefined();
  });
  it('ending or resetting one clinic leaves the other session intact', async () => {
    const { svc } = make();
    await svc.startFlow(PHONE, A, 'BOOKING', 'CONFIRM');
    await svc.startFlow(PHONE, B, 'BOOKING', 'CONFIRM');
    await svc.end({ phone: PHONE, clinicId: A });
    expect((await svc.get(PHONE, B)).flow).toBe('BOOKING');
    expect((await svc.get(PHONE, A)).flow).toBeNull();           // A starts fresh
    await svc.reset(PHONE, A);
    expect((await svc.get(PHONE, B)).step).toBe('CONFIRM');
  });
  it('a clinic that has no session of its own never sees another clinic\'s flow, step or data', async () => {
    const { svc } = make();
    await svc.startFlow(PHONE, A, 'CANCEL', 'CONFIRM_CANCEL');
    await svc.patchData({ phone: PHONE, clinicId: A }, { appointment: { id: 'appt-a' } });
    const b = await svc.get(PHONE, B);
    expect(b).toMatchObject({ clinicId: B, flow: null, step: null, data: {} });
  });
  it('different phones in the same clinic are independent too', async () => {
    const { svc } = make();
    await svc.startFlow('+911111111111', A, 'BOOKING', 'CONFIRM');
    expect((await svc.get('+922222222222', A)).flow).toBeNull();
  });
  it('the clinic id is case-insensitive (one key per clinic)', async () => {
    const { redis, svc } = make();
    await svc.startFlow(PHONE, A.toUpperCase(), 'BOOKING', 'CONFIRM');
    expect((await svc.get(PHONE, A)).flow).toBe('BOOKING');
    expect(redis.store.size).toBe(1);
  });
});

describe('same phone, same clinic: the session continues', () => {
  it('keeps flow, step and accumulated data across calls and refreshes the TTL', async () => {
    const { redis, svc } = make();
    await svc.startFlow(PHONE, A, 'BOOKING', 'SELECT_DENTIST');
    await svc.advanceStep({ phone: PHONE, clinicId: A }, 'SELECT_DATE', { dentistId: 'd1' });
    await svc.patchData({ phone: PHONE, clinicId: A }, { dentistName: 'Dr X' });
    const s = await svc.get(PHONE, A);
    expect(s).toMatchObject({ flow: 'BOOKING', step: 'SELECT_DATE', data: { dentistId: 'd1', dentistName: 'Dr X' } });
    expect(redis.expire).toHaveBeenCalledWith(`wa:session:v2:${A}:${PHONE}`, 30 * 60);
  });
});

describe('cross-clinic access is rejected', () => {
  it('a stored session whose clinic differs from the key is discarded, never returned', async () => {
    const { redis, svc } = make();
    redis.store.set(`wa:session:v2:${B}:${PHONE}`, JSON.stringify({ phone: PHONE, clinicId: A, flow: 'CANCEL', step: 'CONFIRM_CANCEL', data: { appointment: { id: 'appt-a' } }, updatedAt: 1 }));
    const s = await svc.get(PHONE, B);
    expect(s).toMatchObject({ clinicId: B, flow: null, step: null, data: {} });
  });
  it('a stored session whose phone differs from the key is discarded', async () => {
    const { redis, svc } = make();
    redis.store.set(`wa:session:v2:${A}:${PHONE}`, JSON.stringify({ phone: '+910000000000', clinicId: A, flow: 'BOOKING', step: 'CONFIRM', data: { x: 1 }, updatedAt: 1 }));
    expect((await svc.get(PHONE, A)).data).toEqual({});
  });
  it('a corrupt stored value is replaced, not thrown', async () => {
    const { redis, svc } = make();
    redis.store.set(`wa:session:v2:${A}:${PHONE}`, '{not json');
    expect((await svc.get(PHONE, A)).flow).toBeNull();
  });
});

describe('legacy phone-only sessions', () => {
  it('are never read, written, deleted or associated with a clinic', async () => {
    const { redis, svc } = make();
    const legacyKey = `wa:session:${PHONE}`;
    const legacy = JSON.stringify({ phone: PHONE, clinicId: A, flow: 'CANCEL', step: 'CONFIRM_CANCEL', data: { appointment: { id: 'appt-a' } }, updatedAt: 1 });
    redis.store.set(legacyKey, legacy);
    expect((await svc.get(PHONE, A)).flow).toBeNull();
    expect((await svc.get(PHONE, B)).flow).toBeNull();
    await svc.end({ phone: PHONE, clinicId: A });
    expect(redis.store.get(legacyKey)).toBe(legacy);
    expect(redis.get).not.toHaveBeenCalledWith(legacyKey);
  });
});

describe('missing or invalid clinic / phone context fails safely', () => {
  const bad: Array<[string, any]> = [['empty', ''], ['not a uuid', 'clinic-1'], ['undefined', undefined], ['null', null], ['number', 7], ['path-like', `${A}:../x`]];
  it.each(bad)('clinicId %s is rejected by every operation and Redis is untouched', async (_n, clinicId) => {
    const { redis, svc } = make();
    const scope = { phone: PHONE, clinicId };
    await expect(svc.get(PHONE, clinicId)).rejects.toBeInstanceOf(InvalidSessionScopeError);
    await expect(svc.startFlow(PHONE, clinicId, 'BOOKING', 'X')).rejects.toBeInstanceOf(InvalidSessionScopeError);
    await expect(svc.reset(PHONE, clinicId)).rejects.toBeInstanceOf(InvalidSessionScopeError);
    await expect(svc.advanceStep(scope, 'X')).rejects.toBeInstanceOf(InvalidSessionScopeError);
    await expect(svc.patchData(scope, {})).rejects.toBeInstanceOf(InvalidSessionScopeError);
    await expect(svc.end(scope)).rejects.toBeInstanceOf(InvalidSessionScopeError);
    expect(() => svc.assertScope(scope)).toThrow(InvalidSessionScopeError);
    expect(redis.get).not.toHaveBeenCalled(); expect(redis.setex).not.toHaveBeenCalled(); expect(redis.del).not.toHaveBeenCalled();
  });
  it.each([['empty', ''], ['whitespace', '+91 98'], ['too long', '+' + '9'.repeat(70)], ['undefined', undefined]])('phone %s is rejected', async (_n, phone: any) => {
    const { redis, svc } = make();
    await expect(svc.get(phone, A)).rejects.toBeInstanceOf(InvalidSessionScopeError);
    expect(redis.setex).not.toHaveBeenCalled();
  });
  it('a missing scope object is rejected', async () => {
    const { svc } = make();
    await expect(svc.end(undefined as any)).rejects.toBeInstanceOf(InvalidSessionScopeError);
  });
});
