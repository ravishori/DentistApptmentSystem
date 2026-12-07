import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';
import { closeQuerySession, openQuerySession } from '@/lib/query-client';
import { announce, bumpSessionEpoch } from '@/lib/session-sync';

interface AuthUser {
  id: string; fullName: string; email: string; role: string; avatarUrl?: string;
}
interface AuthTenant {
  id: string; slug: string; clinicName: string; plan: string; status: string;
}

/**
 * Persistence of THIS tab's in-memory store into the shared localStorage. After a cross-tab forced sign-out the tab keeps an
 * empty in-memory session, and must not write that emptiness over the session another tab has just stored: writes are
 * suppressed until this tab signs in itself.
 */
let suppressWrites = false;
const guardedStorage: StateStorage = {
  getItem: (k) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(k)),
  setItem: (k, v) => { if (!suppressWrites && typeof localStorage !== 'undefined') localStorage.setItem(k, v); },
  removeItem: (k) => { if (!suppressWrites && typeof localStorage !== 'undefined') localStorage.removeItem(k); },
};

interface AuthStore {
  user: AuthUser | null;
  tenant: AuthTenant | null;
  accessToken: string | null;
  setAuth: (user: AuthUser, tenant: AuthTenant, accessToken: string, refreshToken: string) => void;
  logout: () => void;
  /** Another tab ended or changed the session: sign this tab out in memory only (shared storage and tokens untouched). */
  remoteSignOut: () => void;
  isAuthenticated: () => boolean;
}

export const useAuth = create<AuthStore>()(
  persist(
    (set, get) => ({
      user: null,
      tenant: null,
      accessToken: null,
      setAuth: (user, tenant, accessToken, refreshToken) => {
        // A new session never inherits cached data: clear BEFORE the new identity is visible, so no authenticated query can read it.
        bumpSessionEpoch();   // any refresh still in flight belongs to the previous session
        openQuerySession();
        suppressWrites = false;   // this tab signs in explicitly: it owns the shared session again
        localStorage.setItem('access_token', accessToken);
        localStorage.setItem('refresh_token', refreshToken);
        set({ user, tenant, accessToken });
        announce('signed-in', { userId: user.id, tenantId: tenant?.id });   // ids only, never a token
      },
      logout: () => {
        bumpSessionEpoch();
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        set({ user: null, tenant: null, accessToken: null });
        closeQuerySession();   // the signed-out session's data (and any request still in flight) must not outlive it
        announce('signed-out');
      },
      remoteSignOut: () => {
        bumpSessionEpoch();
        suppressWrites = true;
        set({ user: null, tenant: null, accessToken: null });
        closeQuerySession();
      },
      isAuthenticated: () => !!get().accessToken,
    }),
    { name: 'dentalease_auth', storage: createJSONStorage(() => guardedStorage), partialize: (s) => ({ user: s.user, tenant: s.tenant, accessToken: s.accessToken }) },
  ),
);
