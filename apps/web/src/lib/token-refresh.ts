/**
 * Cross-tab coordinated token refresh. The API ROTATES refresh tokens (the old one is revoked on use), so two tabs of one
 * browser that refresh with the same stored token make the second one fail and sign everybody out.
 *
 * - Web Locks (`navigator.locks`, exclusive, one name per origin) lets only ONE tab refresh at a time. A waiting tab RE-READS
 *   localStorage after it gets the lock: if the access token is no longer the one its request failed with, another tab already
 *   rotated it and that token is reused without a second refresh call.
 * - Per-tab single flight is kept: concurrent 401s in one tab share one refresh.
 * - A refresh result is written only if the session is unchanged: this tab's session epoch is the same (no sign-out, forced
 *   sign-out or sign-in meanwhile) AND the stored refresh token is still the one that was sent (compare-and-set against
 *   another tab having signed in or refreshed). Otherwise the late response is discarded (StaleSessionError).
 * - No Web Locks (old browser) or the lock request itself fails: refresh runs unlocked, exactly as before (per-tab single flight
 *   only). There is deliberately NO localStorage mutex: it cannot give reliable ownership or expiry. Nothing here is broadcast;
 *   routine refresh announces nothing and no token ever leaves localStorage.
 */
import { sessionEpoch } from './session-sync';

export const REFRESH_LOCK = 'dentalease-token-refresh';
export class StaleSessionError extends Error { constructor() { super('session changed during token refresh'); this.name = 'StaleSessionError'; } }

export interface RefreshedPair { accessToken: string; refreshToken?: string }
export type RefreshPost = (refreshToken: string) => Promise<RefreshedPair>;

let inflight: Promise<string> | null = null;

/** `usedAccess` is the access token the failed request carried. Resolves with the access token to replay the request with. */
export function refreshTokens(usedAccess: string | null, post: RefreshPost): Promise<string> {
  if (!inflight) {
    const epoch = sessionEpoch();
    inflight = withLock(() => run(epoch, usedAccess, post)).finally(() => { inflight = null; });
  }
  return inflight;
}

async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: { request?: (n: string, o: object, cb: () => Promise<T>) => Promise<T> } }).locks : undefined;
  if (!locks || typeof locks.request !== 'function') return fn();
  let entered = false;
  try {
    return await locks.request(REFRESH_LOCK, { mode: 'exclusive' }, () => { entered = true; return fn(); });
  } catch (e) {
    if (entered) throw e;     // the refresh itself failed: report it
    return fn();              // the lock could not be acquired: unlocked per-tab behaviour
  }
}

async function run(epoch: number, usedAccess: string | null, post: RefreshPost): Promise<string> {
  if (epoch !== sessionEpoch()) throw new StaleSessionError();   // signed out / switched while waiting for the lock
  const access = localStorage.getItem('access_token');
  if (access && usedAccess && access !== usedAccess) return access;   // another tab already rotated: reuse, no second refresh
  const sent = localStorage.getItem('refresh_token');
  if (!sent) throw new Error('no refresh token');
  let pair: RefreshedPair;
  try { pair = await post(sent); } catch (e) {
    if (epoch !== sessionEpoch() || localStorage.getItem('refresh_token') !== sent) throw new StaleSessionError();   // the credentials moved on: not this session's failure
    throw e;
  }
  if (epoch !== sessionEpoch() || localStorage.getItem('refresh_token') !== sent) throw new StaleSessionError();   // late response: never restore stale credentials
  localStorage.setItem('access_token', pair.accessToken);
  if (pair.refreshToken) localStorage.setItem('refresh_token', pair.refreshToken);
  return pair.accessToken;
}
