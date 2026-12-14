/**
 * Cross-tab refresh coordination (Web Locks), stale-response protection and the 401 replay path.
 * "Tabs" are isolated module instances sharing ONE localStorage and ONE fake lock manager (like tabs of one browser profile).
 * The API is a fake with strict single-use refresh-token rotation. No network.
 */

const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() } });
(globalThis as any).window = globalThis;
const fakeLocation = { href: '/dashboard' };
(globalThis as any).location = fakeLocation;
jest.unmock('@/lib/auth');
jest.unmock('@/lib/api');

// ── shared fake Web Locks (exclusive, FIFO) ────────────────────────────────────────────────────────────────────────────────
let held = false; const queue: Array<() => void> = []; let lockRequests = 0; let maxHeld = 0; let nowHeld = 0;
const fakeLocks = {
  request: async (_n: string, _o: object, cb: () => Promise<unknown>) => {
    lockRequests++;
    if (held) await new Promise<void>((r) => queue.push(r));
    held = true; nowHeld++; maxHeld = Math.max(maxHeld, nowHeld);
    try { return await cb(); } finally { nowHeld--; held = false; queue.shift()?.(); }
  },
};
const setLocks = (l: unknown) => Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: l === undefined ? {} : { locks: l } });

// ── fake API with strict rotation ──────────────────────────────────────────────────────────────────────────────────────────
let n: number; let validRefresh: Set<string>; let validAccess: Set<string>; let postCalls: string[]; let postDelay: number;
function fakeRefresh(refreshToken: string) {
  postCalls.push(refreshToken);
  return new Promise<{ data: { data: { accessToken: string; refreshToken: string } } }>((resolve, reject) => setTimeout(() => {
    if (!validRefresh.has(refreshToken)) return reject(Object.assign(new Error('401'), { response: { status: 401 } }));
    validRefresh.delete(refreshToken);
    const a = `acc-${++n}`, r = `ref-${n}`; validAccess.add(a); validRefresh.add(r);
    resolve({ data: { data: { accessToken: a, refreshToken: r } } });
  }, postDelay));
}
const login = (id = 1) => { n = id; const a = `acc-${id}`, r = `ref-${id}`; validAccess = new Set([a]); validRefresh = new Set([r]); mem.set('access_token', a); mem.set('refresh_token', r); };

type Tab = { api: typeof import('@/lib/api'); sync: typeof import('@/lib/session-sync'); tr: typeof import('@/lib/token-refresh'); auth: typeof import('@/lib/auth')['useAuth']; seen: string[]; announceSpy: jest.SpyInstance };
function openTab(): Tab {
  let tab!: Tab;
  jest.isolateModules(() => {
    const sync = require('@/lib/session-sync') as Tab['sync'];
    const tr = require('@/lib/token-refresh') as Tab['tr'];
    const api = require('@/lib/api') as Tab['api'];
    const { useAuth } = require('@/lib/auth') as typeof import('@/lib/auth');
    const seen: string[] = [];
    const axiosInTab = require('axios');   // each isolated tab has its own axios copy
    jest.spyOn(axiosInTab, 'post').mockImplementation(((_u: string, body: { refreshToken: string }) => fakeRefresh(body.refreshToken)) as never);
    api.api.defaults.adapter = async (config: any) => {
      const tok = String(config.headers?.Authorization ?? '').replace('Bearer ', '');
      seen.push(`${config.url}|${tok}`);
      if (!validAccess.has(tok)) return Promise.reject(Object.assign(new Error('401'), { config, response: { status: 401, data: {}, headers: {}, config } }));
      return { data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config };
    };
    tab = { api, sync, tr, auth: useAuth, seen, announceSpy: jest.spyOn(sync, 'announce') };
  });
  return tab;
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  mem.clear(); held = false; queue.length = 0; lockRequests = 0; maxHeld = 0; nowHeld = 0; postCalls = []; postDelay = 40; fakeLocation.href = '/dashboard';
  setLocks(fakeLocks); login(1);
});
afterEach(() => { jest.restoreAllMocks(); });

describe('two tabs refreshing simultaneously', () => {
  it('exactly one refresh request; the waiting tab rereads the rotated token and replays its own request with it', async () => {
    const t1 = openTab(), t2 = openTab();
    validAccess.delete('acc-1');                     // the access token expired
    const [r1, r2] = await Promise.all([t1.api.api.get('/a'), t2.api.api.get('/b')]);
    expect(r1.data.ok && r2.data.ok).toBe(true);
    expect(postCalls).toEqual(['ref-1']);            // ONE call, with the original token; nobody reused a rotated one
    expect(mem.get('refresh_token')).toBe('ref-2');
    expect(mem.get('access_token')).toBe('acc-2');
    expect(t1.seen).toEqual(['/a|acc-1', '/a|acc-2']);
    expect(t2.seen).toEqual(['/b|acc-1', '/b|acc-2']); // replayed with the token the OTHER tab obtained
    expect(maxHeld).toBe(1);                         // never two holders
    expect(held).toBe(false);                        // lock released
    expect(fakeLocation.href).toBe('/dashboard');
  });
  it('per-tab single flight is kept: parallel 401s in one tab share one refresh', async () => {
    const t1 = openTab();
    validAccess.delete('acc-1');
    await Promise.all([t1.api.api.get('/a'), t1.api.api.get('/b'), t1.api.api.get('/c')]);
    expect(postCalls).toHaveLength(1);
    expect(lockRequests).toBe(1);
  });
  it('routine refresh broadcasts nothing (no sign-in, no sign-out) and never writes a token anywhere but storage', async () => {
    const t1 = openTab(), t2 = openTab();
    validAccess.delete('acc-1');
    await Promise.all([t1.api.api.get('/a'), t2.api.api.get('/b')]);
    expect(t1.announceSpy).not.toHaveBeenCalled();
    expect(t2.announceSpy).not.toHaveBeenCalled();
  });
  it('three tabs, slow server: still one request', async () => {
    postDelay = 120;
    const ts = [openTab(), openTab(), openTab()];
    validAccess.delete('acc-1');
    await Promise.all(ts.map((t, i) => t.api.api.get(`/x${i}`)));
    expect(postCalls).toEqual(['ref-1']);
    expect(ts.every((t) => t.seen.at(-1)!.endsWith('|acc-2'))).toBe(true);
  });
});

describe('stale-response protection', () => {
  it('remote sign-out while a refresh is pending: the late response does not restore credentials', async () => {
    const t1 = openTab();
    validAccess.delete('acc-1'); postDelay = 80;
    const p = t1.api.api.get('/a').catch((e) => e);
    await tick(20);
    mem.delete('access_token'); mem.delete('refresh_token');   // the tab that signed out removed the shared tokens
    t1.auth.getState().remoteSignOut();                          // this tab learns of it
    const res = await p;
    expect(res.response?.status).toBe(401);                      // the request fails; no replay
    expect(mem.has('access_token')).toBe(false);
    expect(mem.has('refresh_token')).toBe(false);
    expect(fakeLocation.href).toBe('/dashboard');                    // no hard redirect, nothing announced
    expect(t1.announceSpy).not.toHaveBeenCalled();
    expect(t1.seen).toEqual(['/a|acc-1']);
  });
  it('account switch elsewhere while a refresh is pending: the other account\'s tokens are kept', async () => {
    const t1 = openTab();
    validAccess.delete('acc-1'); postDelay = 80;
    const p = t1.api.api.get('/a').catch((e) => e);
    await tick(20);
    mem.set('access_token', 'acc-B'); mem.set('refresh_token', 'ref-B'); validAccess.add('acc-B');   // tab 2 signed in as another user
    await p;
    expect(mem.get('access_token')).toBe('acc-B');
    expect(mem.get('refresh_token')).toBe('ref-B');
    expect(t1.seen).toEqual(['/a|acc-1']);                       // A's request was never replayed with B's token
    expect(t1.announceSpy).not.toHaveBeenCalled();
  });
  it('account switch announced to a tab WAITING for the lock: it gives up instead of refreshing the new account', async () => {
    const t1 = openTab(), t2 = openTab();
    validAccess.delete('acc-1'); postDelay = 80;
    const p1 = t1.api.api.get('/a');
    await tick(10);
    const p2 = t2.api.api.get('/b').catch((e) => e);             // t2 now waits for the lock
    await tick(10);
    t2.auth.getState().remoteSignOut();                           // t2 hears that the account changed
    await p1; const r2 = await p2;
    expect(r2.response?.status).toBe(401);
    expect(t2.seen).toEqual(['/b|acc-1']);                        // never replayed
    expect(postCalls).toEqual(['ref-1']);
  });
  it('a sign-in in THIS tab during a refresh also discards the old result', async () => {
    const t1 = openTab();
    validAccess.delete('acc-1'); postDelay = 80;
    const p = t1.api.api.get('/a').catch((e) => e);
    await tick(20);
    t1.auth.getState().setAuth({ id: 'u2', fullName: 'B', email: 'b@x.com', role: 'dentist' }, { id: 'c2', slug: 'b', clinicName: 'B', plan: 'p', status: 'active' }, 'acc-B', 'ref-B');
    await p;
    expect(mem.get('access_token')).toBe('acc-B');
    expect(mem.get('refresh_token')).toBe('ref-B');
  });
});

describe('refresh failure', () => {
  it('a rejected refresh ends the session: storage cleared, signed-out announced, redirect to /login, lock released', async () => {
    const t1 = openTab();
    validAccess.delete('acc-1'); validRefresh.clear();
    const res = await t1.api.api.get('/a').catch((e) => e);
    expect(res.response?.status).toBe(401);
    expect(mem.size).toBe(0);
    expect(t1.announceSpy).toHaveBeenCalledWith('signed-out');
    expect(fakeLocation.href).toBe('/login');
    expect(held).toBe(false);
    login(5);                                                      // the lock is usable again afterwards
    validAccess.delete('acc-5');
    await expect(t1.api.api.get('/a')).resolves.toBeTruthy();
  });
  it('a missing refresh token is a failure too (no network call)', async () => {
    const t1 = openTab();
    mem.delete('refresh_token'); validAccess.clear();
    await t1.api.api.get('/a').catch(() => undefined);
    expect(postCalls).toHaveLength(0);
    expect(fakeLocation.href).toBe('/login');
  });
  it('one failure is shared: two waiting tabs do not both clear/announce more than their own reaction', async () => {
    const t1 = openTab(), t2 = openTab();
    validAccess.clear(); validRefresh.clear();
    await Promise.all([t1.api.api.get('/a').catch(() => 0), t2.api.api.get('/b').catch(() => 0)]);
    expect(postCalls).toEqual(['ref-1', 'ref-1']);   // the 2nd tab found no rotation to reuse and the token was already invalid
    expect(mem.size).toBe(0);
  });
});

describe('Web Locks unavailable or failing', () => {
  it('no navigator.locks: refresh still works unlocked (per-tab single flight)', async () => {
    setLocks(undefined);
    const t1 = openTab();
    validAccess.delete('acc-1');
    await Promise.all([t1.api.api.get('/a'), t1.api.api.get('/b')]);
    expect(postCalls).toHaveLength(1);
    expect(mem.get('refresh_token')).toBe('ref-2');
  });
  // KNOWN LIMITATION (browsers without Web Locks: before Chrome 69 / Firefox 96 / Safari 15.4): cross-tab races remain, exactly as before.
  it('documents the limitation: two tabs WITHOUT Web Locks can still submit the same refresh token', async () => {
    setLocks(undefined);
    const t1 = openTab(), t2 = openTab();
    validAccess.delete('acc-1');
    const rs = await Promise.allSettled([t1.api.api.get('/a'), t2.api.api.get('/b')]);
    expect(postCalls).toEqual(['ref-1', 'ref-1']);
    expect(rs.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
  it('the lock request itself throws: falls back to the unlocked refresh, once', async () => {
    setLocks({ request: () => Promise.reject(new DOMException('denied', 'SecurityError')) });
    const t1 = openTab();
    validAccess.delete('acc-1');
    await t1.api.api.get('/a');
    expect(postCalls).toEqual(['ref-1']);
  });
  it('an error thrown BY the refresh inside the lock is reported, not retried unlocked', async () => {
    const t1 = openTab();
    validAccess.delete('acc-1'); validRefresh.clear();
    await t1.api.api.get('/a').catch(() => 0);
    expect(postCalls).toEqual(['ref-1']);
  });
});

describe('source contract', () => {
  const fs = require('node:fs') as typeof import('node:fs'); const path = require('node:path') as typeof import('node:path');
  const src = (f: string) => fs.readFileSync(path.resolve(__dirname, '../lib', f), 'utf8');
  it('no localStorage mutex and no token is ever passed to announce()', () => {
    const t = src('token-refresh.ts');
    expect(t).not.toMatch(/dentalease[-_]lock|setItem\(['"`][^'"`]*lock/i);
    expect(t).not.toContain('announce(');
    expect(src('api.ts')).not.toMatch(/announce\([^)]*(token|Token)/);
  });
  it('the session epoch is bumped on sign-in, sign-out and forced sign-out', () => {
    expect((src('auth.ts').match(/bumpSessionEpoch\(\)/g) ?? []).length).toBe(3);
  });
});
