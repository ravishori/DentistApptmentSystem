/**
 * Query-cache isolation across authentication changes (H1). Cached data belongs to one session: sign-out and a successful
 * sign-in both clear the whole QueryClient, in-flight requests from the old session cannot repopulate it, and no logout path
 * bypasses the central flow. Uses the REAL auth store and a REAL QueryClient (no DOM, no network).
 */
import fs from 'node:fs';
import path from 'node:path';
import { QueryClient } from '@tanstack/react-query';

// A minimal localStorage so the persisted store can run under the node test environment.
const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() } });

jest.unmock('@/lib/auth');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { useAuth } = jest.requireActual('@/lib/auth') as typeof import('@/lib/auth');
import { registerQueryClient, closeQuerySession, openQuerySession } from '@/lib/query-client';
import { schedulePlan } from '@/lib/dashboard-schedule';
import { chartPlan } from '@/lib/appointment-chart';

const A = { user: { id: 'adm-a', fullName: 'Admin A', role: 'clinic_admin', email: 'a@x.t' }, tenant: { id: 'clinic-a', slug: 'a', clinicName: 'Clinic A', plan: 'p', status: 'active' } };
const B = { user: { id: 'dent-b', fullName: 'Dentist B', role: 'dentist', email: 'b@x.t' }, tenant: { id: 'clinic-b', slug: 'b', clinicName: 'Clinic B', plan: 'p', status: 'active' } };
const signIn = (who: typeof A) => useAuth.getState().setAuth(who.user, who.tenant, `tok-${who.user.id}`, `ref-${who.user.id}`);
const seed = (qc: QueryClient) => {
  qc.setQueryData(['dashboard-stats'], { today: { appointments: 777 } });
  qc.setQueryData(['top-procedures'], [{ name: 'A-only', count: 1 }]);
  qc.setQueryData(['revenue-access-me'], { canView: true });
  qc.setQueryData(['revenue-trend', 6], [{ m: 'A' }]);
  qc.setQueryData(['today-schedule', '2026-12-05', 'clinic:clinic-a'], { items: [{ patient: { fullName: 'Clinic A Patient' } }] });
  qc.setQueryData(['appt-chart', '2026-12-05', 'clinic:clinic-a'], { items: [], total: 0 });
};

// The persist middleware reads its own storage at module load (before the stub above is visible) and only warns; the store itself works in memory.
beforeAll(() => { const w = console.warn; jest.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes('zustand persist')) w(...a); }); });

let qc: QueryClient;
beforeEach(() => { mem.clear(); qc = registerQueryClient(new QueryClient()); useAuth.setState({ user: null, tenant: null, accessToken: null }); });

describe('cache is cleared at both session boundaries', () => {
  it('sign-out clears every cached query', () => {
    signIn(A); seed(qc);
    expect(qc.getQueryCache().getAll()).toHaveLength(6);
    useAuth.getState().logout();
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(useAuth.getState().user).toBeNull();
    expect(mem.has('access_token')).toBe(false);
  });
  it('a successful sign-in clears the cache before the new identity is visible', () => {
    seed(qc);                                          // left over from an earlier session
    let cacheSizeWhenIdentitySet = -1;
    const off = useAuth.subscribe((s) => { if (s.user) cacheSizeWhenIdentitySet = qc.getQueryCache().getAll().length; });
    signIn(B);
    off();
    expect(cacheSizeWhenIdentitySet).toBe(0);
    expect(useAuth.getState().user?.id).toBe('dent-b');
  });
  it('a different USER cannot reuse the previous user\'s dashboard data (same tab, no reload)', () => {
    signIn(A); seed(qc);
    useAuth.getState().logout();
    signIn(B);
    for (const k of [['dashboard-stats'], ['top-procedures'], ['revenue-access-me'], ['revenue-trend', 6]]) expect(qc.getQueryData(k)).toBeUndefined();
  });
  it('a different CLINIC cannot reuse the previous clinic\'s data: cleared, and non-dentist keys also carry the clinic id', () => {
    signIn(A); seed(qc);
    useAuth.getState().logout();
    signIn({ ...A, tenant: { ...A.tenant, id: 'clinic-c' } });
    expect(qc.getQueryData(['today-schedule', '2026-12-05', 'clinic:clinic-a'])).toBeUndefined();
    const now = new Date(2026, 11, 5);
    const key = (id: string) => (schedulePlan(A.user, '2026-12-05', id) as { scope: string }).scope;
    expect(key('clinic-a')).not.toBe(key('clinic-c'));
    expect((chartPlan(A.user, now, 'clinic-a') as { scope: string }).scope).not.toBe((chartPlan(A.user, now, 'clinic-c') as { scope: string }).scope);
    expect((schedulePlan(B.user, '2026-12-05', 'clinic-b') as { scope: string }).scope).toBe('dent-b');   // a dentist id is already unique
  });
  it('two users of the SAME clinic with different roles do not share personal or clinic keys', () => {
    const rec = { id: 'rec-a', role: 'receptionist' }; const dent = { id: 'dent-a', role: 'dentist' };
    const s = (u: { id: string; role: string }) => (schedulePlan(u, '2026-12-05', 'clinic-a') as { scope: string }).scope;
    expect(s(rec)).toBe('clinic:clinic-a');
    expect(s(dent)).toBe('dent-a');
    expect(s(rec)).not.toBe(s(dent));
  });
});

describe('signed-out gate', () => {
  const enabledDefault = () => qc.defaultQueryOptions({ queryKey: ['x'] }).enabled;
  it('while signed out, queries without their own `enabled` are off; signing in restores normal behaviour', () => {
    signIn(A);
    expect(enabledDefault()).not.toBe(false);
    useAuth.getState().logout();
    expect(enabledDefault()).toBe(false);          // components still mounted during the navigation cannot refetch unauthenticated
    expect(qc.defaultQueryOptions({ queryKey: ['x'], enabled: true }).enabled).toBe(true);   // an explicit `enabled` is the query's own decision
    signIn(B);
    expect(enabledDefault()).not.toBe(false);
  });
  it('re-registering the same client while signed out does not capture the gated defaults as the baseline', () => {
    signIn(A);
    useAuth.getState().logout();
    registerQueryClient(qc);                        // Providers re-renders call this
    signIn(B);
    expect(enabledDefault()).not.toBe(false);
  });
  it('close/open are no-ops without a client', () => { expect(() => { closeQuerySession(); openQuerySession(); }).not.toThrow(); });
});

describe('in-flight requests from an earlier session', () => {
  it('a response that arrives after sign-out is discarded, never written into the cache', async () => {
    signIn(A);
    let finish!: (v: unknown) => void;
    const slow = new Promise((r) => { finish = r; });
    const pending = qc.fetchQuery({ queryKey: ['dashboard-stats'], queryFn: () => slow }).catch(() => 'cancelled');
    useAuth.getState().logout();
    finish({ today: { appointments: 777 } });         // the old session's response lands late
    await pending;
    await Promise.resolve();
    expect(qc.getQueryData(['dashboard-stats'])).toBeUndefined();
    expect(qc.getQueryCache().getAll().filter((q) => q.state.data !== undefined)).toHaveLength(0);
  });
  it('a late response from the old session cannot show up for the next user\'s fresh query on the same key', async () => {
    signIn(A);
    let finishOld!: (v: unknown) => void;
    const old = qc.fetchQuery({ queryKey: ['dashboard-stats'], queryFn: () => new Promise((r) => { finishOld = r; }) }).catch(() => 'cancelled');
    useAuth.getState().logout();
    signIn(B);
    const fresh = await qc.fetchQuery({ queryKey: ['dashboard-stats'], queryFn: async () => ({ owner: 'B' }) });
    finishOld({ owner: 'A' });
    await old;
    expect(fresh).toEqual({ owner: 'B' });
    expect(qc.getQueryData(['dashboard-stats'])).toEqual({ owner: 'B' });
  });
  it('clearQueryCache with no registered client is a safe no-op', () => {
    jest.isolateModules(() => { const m = require('@/lib/query-client'); expect(() => { m.closeQuerySession(); m.openQuerySession(); }).not.toThrow(); });
  });
});

describe('every sign-out / sign-in path uses the central flow (source audit)', () => {
  const root = path.resolve(__dirname, '..');
  const files: string[] = [];
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); } else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  });
  walk(root);
  const src = (f: string) => fs.readFileSync(f, 'utf8');
  const rel = (f: string) => path.relative(root, f).replace(/\\/g, '/');

  it('only lib/auth.ts removes the stored tokens or writes the auth store directly (api.ts hard-redirects after clearing storage)', () => {
    const writers = files.filter((f) => /removeItem\(['"](access|refresh)_token['"]\)|useAuth\.setState|localStorage\.clear\(\)/.test(src(f))).map(rel).sort();
    expect(writers).toEqual(['lib/api.ts', 'lib/auth.ts']);
    expect(src(path.join(root, 'lib/api.ts'))).toMatch(/localStorage\.clear\(\);[^]*?announce\('signed-out'\);[^]*?window\.location\.href = '\/login'/); // full reload also drops the in-memory cache
  });
  it('every UI logout goes through useAuth().logout (sidebar and command palette)', () => {
    const callers = files.filter((f) => /\blogout\(\)/.test(src(f))).map(rel).sort();
    expect(callers).toEqual(['components/layout/command-palette.tsx', 'components/layout/sidebar.tsx']);
    for (const f of ['components/layout/command-palette.tsx', 'components/layout/sidebar.tsx']) expect(src(path.join(root, f))).toMatch(/const \{[^}]*\blogout\b[^}]*\} = useAuth\(\)/);
  });
  it('the only sign-in paths (login, register, accept-invitation) call the store\'s setAuth, which clears the cache', () => {
    const callers = files.filter((f) => /\bsetAuth\(/.test(src(f))).map(rel).sort();
    expect(callers).toEqual(['app/(auth)/login/page.tsx', 'app/(auth)/register/page.tsx', 'components/auth/accept-invitation.tsx']);
    const auth = src(path.join(root, 'lib/auth.ts'));
    expect(auth.indexOf('openQuerySession()')).toBeLessThan(auth.indexOf("set({ user, tenant, accessToken })"));
  });
  it('Providers registers its client; the login page does NOT clear the cache on mount', () => {
    const prov = src(path.join(root, 'app/providers.tsx'));
    expect(prov).toContain('registerQueryClient(client);');
    expect(prov).not.toMatch(/useState\(\(\) => registerQueryClient/);   // must register the kept client, not an initializer result React may discard
    const login = src(path.join(root, 'app/(auth)/login/page.tsx'));
    expect(login).not.toMatch(/QuerySession|clearQuery/);
    expect(login).not.toMatch(/useEffect/);
  });
  it('login failure does not establish a session: setAuth only runs after a successful login call, inside the try', () => {
    const login = src(path.join(root, 'app/(auth)/login/page.tsx'));
    const tryAt = login.indexOf('try {');
    const callAt = login.indexOf('await authApi.login');
    const setAt = login.indexOf('setAuth(');
    const catchAt = login.indexOf('} catch');
    expect(tryAt).toBeGreaterThan(-1);
    expect(tryAt).toBeLessThan(callAt);
    expect(callAt).toBeLessThan(setAt);
    expect(setAt).toBeLessThan(catchAt);
    expect(login.slice(catchAt)).not.toMatch(/setAuth\(/);
  });
  it('store behaviour: nothing authenticated until setAuth is called', () => {
    expect(useAuth.getState().isAuthenticated()).toBe(false);
    expect(useAuth.getState().user).toBeNull();
    signIn(A);
    expect(useAuth.getState().isAuthenticated()).toBe(true);
  });
});
