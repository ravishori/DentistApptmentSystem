/**
 * Cross-tab session isolation (M1), protected layout guard (M2) and dashboard key identity (M3).
 * "Tabs" are separate module instances (own store, own QueryClient, own session-sync) joined by a REAL BroadcastChannel.
 * The notification carries ids only, never a token; routine token refresh sends nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { QueryClient } from '@tanstack/react-query';
import { shouldSignOut, type SessionEvent } from '@/lib/session-sync';
import { sessionScope } from '@/lib/session-scope';
import { html, newClient } from './helpers';

const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() } });
(globalThis as any).window = globalThis;   // lets session-sync open its transport under the node test environment
jest.unmock('@/lib/auth');

const A = { user: { id: 'adm-a', fullName: 'Admin A', role: 'clinic_admin', email: 'a@x.com' }, tenant: { id: 'clinic-a', slug: 'a', clinicName: 'A', plan: 'p', status: 'active' } };
const A2 = { user: { id: 'dent-a2', fullName: 'Dentist A2', role: 'dentist', email: 'c@x.com' }, tenant: A.tenant };
const B = { user: { id: 'dent-b', fullName: 'Dentist B', role: 'dentist', email: 'b@x.com' }, tenant: { id: 'clinic-b', slug: 'b', clinicName: 'B', plan: 'p', status: 'active' } };

type Tab = { auth: typeof import('@/lib/auth')['useAuth']; qc: QueryClient; redirects: string[]; stop: () => void; signIn: (w: typeof A) => void; sync: typeof import('@/lib/session-sync') };
function openTab(): Tab {
  let tab!: Tab;
  jest.isolateModules(() => {
    const { useAuth } = require('@/lib/auth') as typeof import('@/lib/auth');
    const q = require('@/lib/query-client') as typeof import('@/lib/query-client');
    const sync = require('@/lib/session-sync') as typeof import('@/lib/session-sync');
    const qc = q.registerQueryClient(new QueryClient());
    const redirects: string[] = [];
    const stop = sync.startSessionSync({
      identity: () => { const s = useAuth.getState(); return s.user ? { userId: s.user.id, tenantId: s.tenant?.id } : null; },
      onForcedSignOut: () => { useAuth.getState().remoteSignOut(); redirects.push('/login'); },
    });
    tab = { auth: useAuth, qc, redirects, stop, sync, signIn: (w) => useAuth.getState().setAuth(w.user, w.tenant, `tok-${w.user.id}`, `ref-${w.user.id}`) };
  });
  return tab;
}
const tick = () => new Promise((r) => setTimeout(r, 60));
const seed = (qc: QueryClient) => { qc.setQueryData(['dashboard-stats', 'x'], { n: 1 }); qc.setQueryData(['appointments'], { items: ['A-patient'] }); };

let t1: Tab; let t2: Tab;
beforeEach(() => { mem.clear(); (console.warn as any) = jest.fn(); t1 = openTab(); t2 = openTab(); });
afterEach(async () => { t1.stop(); t2.stop(); await tick(); t1.sync.shutdownSessionSync(); t2.sync.shutdownSessionSync(); });

describe('cross-tab sign-out and account switching', () => {
  it('sign-out in tab 1 ends tab 2: cache cleared, store empty, redirect to /login', async () => {
    t1.signIn(A); t2.signIn(A); await tick(); seed(t2.qc);
    t1.auth.getState().logout(); await tick();
    expect(t2.auth.getState().user).toBeNull();
    expect(t2.qc.getQueryCache().getAll().length).toBe(0);
    expect(t2.redirects).toEqual(['/login']);
  });
  it('account switch (clinic B dentist signs in in tab 1): tab 2 is signed out and does NOT adopt B', async () => {
    t1.signIn(A); t2.signIn(A); await tick(); seed(t2.qc);
    t1.auth.getState().logout(); await tick();
    t1.signIn(B); await tick();
    expect(t2.auth.getState().user).toBeNull();
    expect(t2.auth.getState().accessToken).toBeNull();
    expect(t2.redirects.length).toBeGreaterThanOrEqual(1);
    expect(mem.get('access_token')).toBe('tok-dent-b');                       // tab 1's session is intact in shared storage
    expect(JSON.parse(mem.get('dentalease_auth')!).state.user.id).toBe('dent-b');   // tab 2's empty memory did not overwrite it
  });
  it('same clinic, administrator -> dentist switch in tab 1 also ends the administrator tab', async () => {
    t1.signIn(A); t2.signIn(A); await tick();
    t1.signIn(A2); await tick();   // tab 1 switches account without a separate sign-out
    expect(t2.auth.getState().user).toBeNull();
    expect(t2.redirects).toEqual(['/login']);
  });
  it('the other tab can then sign in explicitly, and ends tab 1 if the account differs', async () => {
    t1.signIn(A); t2.signIn(A); await tick();
    t1.auth.getState().logout(); await tick();
    t1.signIn(B); await tick();
    t2.signIn(B); await tick();                                    // explicit sign-in in tab 2 as the SAME account as tab 1
    expect(t2.auth.getState().user?.id).toBe('dent-b');
    expect(t1.auth.getState().user?.id).toBe('dent-b');            // same user + clinic: tab 1 is not disturbed
    t2.auth.getState().logout(); await tick();
    expect(t1.auth.getState().user).toBeNull();
  });
  it('the same user signing in again in another tab does not sign this tab out', async () => {
    t1.signIn(A); await tick();
    t2.signIn(A); await tick();
    expect(t1.auth.getState().user?.id).toBe('adm-a');
    expect(t1.redirects).toEqual([]);
  });
  it('a tab that is already signed out ignores notifications (nothing to adopt)', async () => {
    t1.signIn(B); await tick();
    expect(t2.auth.getState().user).toBeNull();
    expect(t2.redirects).toEqual([]);
  });
  it('after a forced sign-out the tab ignores shared storage until it signs in itself', async () => {
    t1.signIn(A); t2.signIn(A); await tick();
    t1.auth.getState().logout(); await tick();
    t1.signIn(B); await tick();
    expect(t2.auth.getState().isAuthenticated()).toBe(false);
    t2.signIn(B);
    expect(t2.auth.getState().isAuthenticated()).toBe(true);
  });
  it('closes the tab\'s query session: un-gated queries are off after a forced sign-out', async () => {
    t1.signIn(A); t2.signIn(A); await tick();
    t1.auth.getState().logout(); await tick();
    expect(t2.qc.defaultQueryOptions({ queryKey: ['x'] }).enabled).toBe(false);
  });
});

describe('message safety', () => {
  it('notifications carry ids only: no token or credential field', async () => {
    const seen: SessionEvent[] = [];
    const ch = new BroadcastChannel('dentalease-session');
    ch.onmessage = (m) => seen.push(m.data);
    t1.signIn(A); t1.auth.getState().logout(); await tick();
    ch.close();
    expect(seen.length).toBe(2);
    for (const e of seen) {
      expect(Object.keys(e).sort().filter((k) => !['id', 'from', 'type', 'userId', 'tenantId'].includes(k))).toEqual([]);
      expect(JSON.stringify(e)).not.toMatch(/tok-|ref-|token|password/i);
    }
    expect(seen.map((e) => e.type)).toEqual(['signed-in', 'signed-out']);
  });
  it('routine token refresh sends nothing and signs nobody out', async () => {
    t1.signIn(A); t2.signIn(A); await tick();
    const seen: SessionEvent[] = [];
    const ch = new BroadcastChannel('dentalease-session');
    ch.onmessage = (m) => seen.push(m.data);
    mem.set('access_token', 'tok-rotated'); mem.set('refresh_token', 'ref-rotated');   // what api.ts refreshAccessToken does
    await tick();
    ch.close();
    expect(seen).toEqual([]);
    expect(t2.auth.getState().user?.id).toBe('adm-a');
    expect(t2.redirects).toEqual([]);
    const apiSrc = fs.readFileSync(path.resolve(__dirname, '../lib/api.ts'), 'utf8');
    const refresh = apiSrc.slice(apiSrc.indexOf('function refreshAccessToken'), apiSrc.indexOf('type Retriable'));
    expect(refresh).not.toContain('announce(');
  });
  it('duplicate notifications are handled once', async () => {
    t1.signIn(A); await tick();
    let calls = 0;
    const stop = t1.sync.startSessionSync({ identity: () => ({ userId: 'adm-a', tenantId: 'clinic-a' }), onForcedSignOut: () => { calls++; } });
    const ev: SessionEvent = { id: 'dup-1', from: 'other-tab', type: 'signed-out' };
    const ch = new BroadcastChannel('dentalease-session');
    ch.postMessage(ev); ch.postMessage(ev); ch.postMessage(ev);
    await tick(); ch.close(); stop();
    expect(calls).toBe(1);
  });
  it('shouldSignOut decisions', () => {
    const mine = { userId: 'u1', tenantId: 'c1' };
    const ev = (o: Partial<SessionEvent>): SessionEvent => ({ id: 'i', from: 'other', type: 'signed-in', userId: 'u1', tenantId: 'c1', ...o });
    expect(shouldSignOut(ev({ type: 'signed-out' }), mine, 'me')).toBe(true);
    expect(shouldSignOut(ev({ userId: 'u2' }), mine, 'me')).toBe(true);
    expect(shouldSignOut(ev({ tenantId: 'c2' }), mine, 'me')).toBe(true);
    expect(shouldSignOut(ev({}), mine, 'me')).toBe(false);
    expect(shouldSignOut(ev({ from: 'me', type: 'signed-out' }), mine, 'me')).toBe(false);
    expect(shouldSignOut(ev({ type: 'signed-out' }), null, 'me')).toBe(false);
  });
  it('StrictMode-style start/stop/start leaves exactly one live listener', async () => {
    let calls = 0;
    const opts = { identity: () => ({ userId: 'u1', tenantId: 'c1' }), onForcedSignOut: () => { calls++; } };
    const s1 = t1.sync.startSessionSync(opts); s1();
    const s2 = t1.sync.startSessionSync(opts);
    const ch = new BroadcastChannel('dentalease-session');
    ch.postMessage({ id: 'sm-1', from: 'other', type: 'signed-out' });
    await tick(); ch.close(); s2();
    expect(calls).toBe(1);
  });
});

describe('protected layout guard (source contract + render)', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../app/(dashboard)/layout.tsx'), 'utf8');
  it('redirects only after mount when there is no session; children also require an access token', () => {
    expect(src).toMatch(/useState\(false\)/);
    expect(src).toMatch(/if \(mounted && !authed\) router\.replace\('\/login'\)/);
    expect(src).toMatch(/if \(!mounted \|\| !authed\)/);
    expect(src.indexOf('if (!mounted || !authed)')).toBeLessThan(src.indexOf('{children}'));
  });
});

describe('dashboard query keys carry user and clinic identity', () => {
  const dash = fs.readFileSync(path.resolve(__dirname, '../app/(dashboard)/dashboard/page.tsx'), 'utf8');
  const rev = fs.readFileSync(path.resolve(__dirname, '../components/analytics/RevenueTrendCard.tsx'), 'utf8');
  it('sessionScope differs across users and clinics', () => {
    expect(sessionScope(A.user, A.tenant)).not.toBe(sessionScope(A2.user, A.tenant));   // same clinic, different user
    expect(sessionScope(A.user, A.tenant)).not.toBe(sessionScope(A.user, B.tenant));     // same user id, different clinic
    expect(sessionScope(null, null)).toBe('-:-');
  });
  it('the four keys include the scope', () => {
    expect(dash).toContain("queryKey: ['dashboard-stats', scope]");
    expect(dash).toContain("queryKey: ['top-procedures', scope]");
    expect(rev).toContain("queryKey: ['revenue-access-me', scope]");
    expect(rev).toContain("queryKey: ['revenue-trend', scope, months]");
  });
  it('prefix invalidations of the old key names still match the scoped keys', () => {
    const qc = new QueryClient();
    qc.setQueryData(['dashboard-stats', 'clinic-a:adm-a'], { n: 1 });
    qc.setQueryData(['revenue-access-me', 'clinic-a:adm-a'], { canView: true });
    void qc.invalidateQueries({ queryKey: ['dashboard-stats'] });
    void qc.invalidateQueries({ queryKey: ['revenue-access-me'] });
    expect(qc.getQueryState(['dashboard-stats', 'clinic-a:adm-a'])!.isInvalidated).toBe(true);
    expect(qc.getQueryState(['revenue-access-me', 'clinic-a:adm-a'])!.isInvalidated).toBe(true);
  });
});
