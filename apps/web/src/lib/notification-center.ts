/**
 * In-app notification centre state. Pure TypeScript (no React) so it is unit tested directly.
 *
 * API contract (backend `NotificationsService`, unchanged): GET /notifications → { items, total, unread, page, limit }
 * where each item is a Prisma `Notification` row (`subject` = title, `body`, `createdAt`, `readAt`);
 * PATCH /notifications/read { ids } ; PATCH /notifications/read-all. The caller and clinic come from the JWT.
 *
 * Rule: the cache is only changed AFTER the API call succeeds, so a failed request never flips anything to read.
 */
import type { QueryClient } from '@tanstack/react-query';

export interface NotificationItem {
  id: string;
  subject?: string | null;
  body: string;
  createdAt: string;
  readAt?: string | null;
}
export interface NotificationPage { items: NotificationItem[]; total: number; unread: number; page: number; limit: number }

export const NOTIFICATION_KEYS = {
  list: ['notifications', 'list'] as const,
  unread: ['notifications', 'unread'] as const,
};
export const UNREAD_REFRESH_MS = 60_000;

export interface NotificationApi {
  list: (params?: { page?: number; limit?: number }) => Promise<NotificationPage>;
  markRead: (ids: string | string[]) => Promise<unknown>;
  markAllRead: () => Promise<unknown>;
}

export const isUnread = (n: Pick<NotificationItem, 'readAt'>) => !n.readAt;
export const unreadIds = (items: NotificationItem[]) => items.filter(isUnread).map((n) => n.id);

/** The list as shown to the user: a notification without a subject falls back to a neutral label, never to guessed payload. */
export const titleOf = (n: NotificationItem) => (n.subject && n.subject.trim()) || 'Notification';

export const badgeText = (count: number) => (count > 99 ? '99+' : String(count));

/** Pure: mark `ids` read in a page. Already-read items keep their original timestamp. Returns the page and how many changed. */
export function applyRead(page: NotificationPage, ids: string[], at: string): { page: NotificationPage; changed: number } {
  const want = new Set(ids);
  let changed = 0;
  const items = page.items.map((n) => {
    if (!want.has(n.id) || !isUnread(n)) return n;
    changed += 1;
    return { ...n, readAt: at };
  });
  return { page: { ...page, items, unread: Math.max(0, page.unread - changed) }, changed };
}

export function applyAllRead(page: NotificationPage, at: string): NotificationPage {
  return { ...page, items: page.items.map((n) => (isUnread(n) ? { ...n, readAt: at } : n)), unread: 0 };
}

/**
 * Actions bound to a query client and an API. `inFlight` makes a second click on the same notification (or on
 * "Mark all" while it runs) a no-op instead of a duplicate request.
 */
export function createNotificationActions(qc: QueryClient, api: NotificationApi, now: () => string = () => new Date().toISOString()) {
  const inFlight = new Set<string>();
  let allInFlight = false;

  const setUnread = (n: number) => qc.setQueryData<number>(NOTIFICATION_KEYS.unread, Math.max(0, n));

  return {
    /** Returns 'sent' when a request was made and succeeded, 'skipped' when none was needed. Throws if the API fails (cache untouched). */
    async markRead(id: string): Promise<'sent' | 'skipped'> {
      const page = qc.getQueryData<NotificationPage>(NOTIFICATION_KEYS.list);
      const item = page?.items.find((n) => n.id === id);
      if (!item || !isUnread(item) || inFlight.has(id) || allInFlight) return 'skipped';
      inFlight.add(id);
      try {
        await api.markRead([id]);
        const current = qc.getQueryData<NotificationPage>(NOTIFICATION_KEYS.list);
        if (current) {
          const { page: next } = applyRead(current, [id], now());
          qc.setQueryData(NOTIFICATION_KEYS.list, next);
          setUnread(next.unread);
        }
        return 'sent';
      } finally {
        inFlight.delete(id);
      }
    },

    async markAllRead(): Promise<'sent' | 'skipped'> {
      const page = qc.getQueryData<NotificationPage>(NOTIFICATION_KEYS.list);
      const unread = qc.getQueryData<number>(NOTIFICATION_KEYS.unread) ?? page?.unread ?? 0;
      if (allInFlight || unread === 0) return 'skipped';
      allInFlight = true;
      try {
        await api.markAllRead();
        const current = qc.getQueryData<NotificationPage>(NOTIFICATION_KEYS.list);
        if (current) qc.setQueryData(NOTIFICATION_KEYS.list, applyAllRead(current, now()));
        setUnread(0);
        return 'sent';
      } finally {
        allInFlight = false;
      }
    },
  };
}
