/**
 * Cross-tab session notification. Tabs of one browser share localStorage (tokens, persisted auth) but each has its own in-memory
 * store and QueryClient, so a sign-out or account switch in one tab must tell the others.
 *
 * Messages carry ONLY a type, the user/clinic ids and random ids: never a token. A tab that learns the session ended or changed
 * to another account signs itself out locally (memory only, shared storage untouched) and goes to /login; it never adopts the
 * new identity. Routine token refresh sends nothing.
 */
export type SessionEventType = 'signed-in' | 'signed-out';
export interface SessionEvent { id: string; from: string; type: SessionEventType; userId?: string; tenantId?: string }
export interface SessionIdentity { userId: string; tenantId?: string }

export const CHANNEL = 'dentalease-session';
export const FALLBACK_KEY = 'dentalease_session_event';   // used only where BroadcastChannel does not exist (storage event)

const rand = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
export const TAB_ID = rand();

/** Bumped whenever THIS tab's session changes (sign-in, sign-out, forced sign-out). A refresh that started under an older epoch must not write credentials. */
let epoch = 0;
export const sessionEpoch = () => epoch;
export const bumpSessionEpoch = () => { epoch += 1; };

type Transport = { post: (e: SessionEvent) => void; close: () => void };
const listeners = new Set<(e: SessionEvent) => void>();
let transport: Transport | null = null;

function openTransport(): Transport | null {
  if (typeof window === 'undefined') return null;
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = (m) => listeners.forEach((l) => l(m.data as SessionEvent));
    return { post: (e) => ch.postMessage(e), close: () => ch.close() };
  }
  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== FALLBACK_KEY || !ev.newValue) return;
    try { const e = JSON.parse(ev.newValue) as SessionEvent; listeners.forEach((l) => l(e)); } catch { /* ignore malformed */ }
  };
  window.addEventListener('storage', onStorage);
  return {
    post: (e) => { try { localStorage.setItem(FALLBACK_KEY, JSON.stringify(e)); localStorage.removeItem(FALLBACK_KEY); } catch { /* storage unavailable */ } },
    close: () => window.removeEventListener('storage', onStorage),
  };
}

/** Tell the other tabs. Safe to call anywhere (no-op on the server or without a transport). Never include a token. */
let sender: Transport | null = null;
export function announce(type: SessionEventType, who?: SessionIdentity): void {
  if (typeof window === 'undefined') return;
  sender ??= openTransport();
  sender?.post({ id: rand(), from: TAB_ID, type, userId: who?.userId, tenantId: who?.tenantId });
}

/** Pure decision: should THIS tab sign itself out because of `ev`? */
export function shouldSignOut(ev: SessionEvent, mine: SessionIdentity | null, myTabId = TAB_ID): boolean {
  if (ev.from === myTabId) return false;       // our own message
  if (!mine) return false;                     // this tab is already signed out: nothing to protect, nothing to adopt
  if (ev.type === 'signed-out') return true;
  return ev.userId !== mine.userId || ev.tenantId !== mine.tenantId;   // same user and clinic re-signing in elsewhere: keep going
}

/** Listen for session changes in other tabs. Returns the cleanup (Strict Mode mounts effects twice: start/stop must be repeatable). */
export function startSessionSync(opts: { identity: () => SessionIdentity | null; onForcedSignOut: () => void }): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const seen = new Set<string>();
  const handle = (ev: SessionEvent) => {
    if (!ev || typeof ev.id !== 'string' || seen.has(ev.id)) return;   // duplicate notification
    seen.add(ev.id);
    if (seen.size > 50) seen.delete(seen.values().next().value as string);
    if (shouldSignOut(ev, opts.identity())) opts.onForcedSignOut();
  };
  listeners.add(handle);
  transport ??= openTransport();
  return () => { listeners.delete(handle); if (listeners.size === 0) { transport?.close(); transport = null; } };
}

/** Release the channels (tests, and a clean teardown). Listeners are dropped too. */
export function shutdownSessionSync(): void {
  listeners.clear();
  transport?.close(); transport = null;
  sender?.close(); sender = null;
}
