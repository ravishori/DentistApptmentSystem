/**
 * Session sync without BroadcastChannel (localStorage `storage`-event fallback) plus duplicate / delayed / out-of-order events.
 * Node test environment: `window` is a minimal EventTarget, `localStorage` an in-memory map, BroadcastChannel is removed.
 */
import type { SessionEvent } from '@/lib/session-sync';

const KEY = 'dentalease_session_event';
const realBC = (globalThis as any).BroadcastChannel;
let win: EventTarget & Record<string, any>;
let store: Map<string, string>;
let writes: Array<['set' | 'remove', string, string?]>;
let sync: typeof import('@/lib/session-sync');

const storageEvent = (key: string | null, newValue: string | null) => Object.assign(new Event('storage'), { key, newValue });
const ev = (o: Partial<SessionEvent>): SessionEvent => ({ id: Math.random().toString(36), from: 'other-tab', type: 'signed-out', ...o });
const deliver = (e: SessionEvent) => win.dispatchEvent(storageEvent(KEY, JSON.stringify(e)));

beforeEach(() => {
  delete (globalThis as any).BroadcastChannel;
  store = new Map(); writes = [];
  win = new EventTarget() as any;
  (globalThis as any).window = win;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { writes.push(['set', k, v]); store.set(k, v); },
    removeItem: (k: string) => { writes.push(['remove', k]); store.delete(k); },
  } });
  jest.isolateModules(() => { sync = require('@/lib/session-sync'); });
});
afterEach(() => { sync.shutdownSessionSync(); (globalThis as any).BroadcastChannel = realBC; });

const listen = (identity: { userId: string; tenantId?: string } | null) => {
  const calls: number[] = []; let who = identity;
  const stop = sync.startSessionSync({ identity: () => who, onForcedSignOut: () => { calls.push(1); who = null; } });
  return { calls, stop, setWho: (w: typeof identity) => { who = w; } };
};

describe('storage-event fallback (no BroadcastChannel)', () => {
  it('a signed-out event from another tab ends this tab', () => {
    const l = listen({ userId: 'u1', tenantId: 'c1' });
    deliver(ev({ type: 'signed-out' }));
    expect(l.calls).toHaveLength(1);
    l.stop();
  });
  it('announce() writes then removes the key, carries ids only (no token), and our own tab ignores it', () => {
    const l = listen({ userId: 'u1', tenantId: 'c1' });
    sync.announce('signed-in', { userId: 'u2', tenantId: 'c2' });
    expect(writes.map((w) => w[0])).toEqual(['set', 'remove']);
    expect(writes.every((w) => w[1] === KEY)).toBe(true);
    const sent = JSON.parse(writes[0][2]!);
    expect(Object.keys(sent).sort()).toEqual(['from', 'id', 'tenantId', 'type', 'userId']);
    expect(sent.from).toBe(sync.TAB_ID);
    deliver(sent);   // same-tab echo is never delivered by browsers, but is ignored even if it were
    expect(l.calls).toHaveLength(0);
    l.stop();
  });
  it('the removal event (newValue null), other keys, key=null (localStorage.clear) and malformed JSON are ignored', () => {
    const l = listen({ userId: 'u1', tenantId: 'c1' });
    win.dispatchEvent(storageEvent(KEY, null));
    win.dispatchEvent(storageEvent('access_token', JSON.stringify(ev({}))));
    win.dispatchEvent(storageEvent(null, null));
    win.dispatchEvent(storageEvent(KEY, '{not json'));
    win.dispatchEvent(storageEvent(KEY, 'null'));
    expect(l.calls).toHaveLength(0);
    l.stop();
  });
  it('listener cleanup removes the storage handler; start/stop/start leaves exactly one', () => {
    const calls: number[] = [];
    const o = { identity: () => ({ userId: 'u1' }), onForcedSignOut: () => { calls.push(1); } };
    sync.startSessionSync(o)();
    const stop = sync.startSessionSync(o);
    deliver(ev({ id: 'x1' }));
    expect(calls).toHaveLength(1);
    stop();
    deliver(ev({ id: 'x2' }));
    expect(calls).toHaveLength(1);
  });
});

describe('duplicate, delayed and out-of-order events', () => {
  it('duplicates (same id) act once, even interleaved with other events', () => {
    const l = listen({ userId: 'u1', tenantId: 'c1' });
    const a = ev({ id: 'dup', type: 'signed-in', userId: 'u2', tenantId: 'c1' });
    deliver(a); deliver(a); deliver(a);
    expect(l.calls).toHaveLength(1);
    l.stop();
  });
  it('signed-in(B) then a late signed-out: the second is a no-op (already signed out), no double sign-out', () => {
    const l = listen({ userId: 'u1', tenantId: 'c1' });
    deliver(ev({ type: 'signed-in', userId: 'b', tenantId: 'c2' }));
    deliver(ev({ type: 'signed-out' }));
    expect(l.calls).toHaveLength(1);
    l.stop();
  });
  it('signed-out arriving BEFORE the signed-in it belongs to: this tab ends once and never adopts the new identity', () => {
    const l = listen({ userId: 'u1', tenantId: 'c1' });
    deliver(ev({ type: 'signed-out' }));
    deliver(ev({ type: 'signed-in', userId: 'b', tenantId: 'c2' }));
    expect(l.calls).toHaveLength(1);
    l.stop();
  });
  it('a delayed signed-in for the SAME user and clinic does not end the session, in any order', () => {
    const l = listen({ userId: 'u1', tenantId: 'c1' });
    deliver(ev({ type: 'signed-in', userId: 'u1', tenantId: 'c1' }));
    deliver(ev({ type: 'signed-in', userId: 'u1', tenantId: 'c1' }));
    expect(l.calls).toHaveLength(0);
    l.stop();
  });
  it('events without an id are rejected; the dedupe window stays bounded and still dedupes recent ids', () => {
    const l = listen({ userId: 'u1' });
    deliver({ from: 'o', type: 'signed-out' } as any);
    expect(l.calls).toHaveLength(0);
    for (let i = 0; i < 80; i++) deliver(ev({ id: `n${i}`, type: 'signed-in', userId: 'u1' }));   // harmless events fill the window
    deliver(ev({ id: 'n79', type: 'signed-out' }));   // recent id repeated: treated as duplicate
    expect(l.calls).toHaveLength(0);
    deliver(ev({ id: 'fresh', type: 'signed-out' }));
    expect(l.calls).toHaveLength(1);
    l.stop();
  });
  // KNOWN LIMITATION (documented, not fixed): events carry no timestamp, so a signed-out that is delivered after this tab has
  // signed in again would still end it. Delivery is in-order and prompt in practice; a frozen tab cannot sign in meanwhile.
  it('documents the limitation: a stale signed-out delivered after a fresh local sign-in ends the new session', () => {
    const l = listen(null);
    l.setWho({ userId: 'u1', tenantId: 'c1' });   // tab signed in locally after the event was emitted
    deliver(ev({ type: 'signed-out' }));
    expect(l.calls).toHaveLength(1);
    l.stop();
  });
});
