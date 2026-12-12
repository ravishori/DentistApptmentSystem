'use client';
import * as React from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { QueryBoundary } from '@/components/ui/query-boundary';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { notificationsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, relativeTime } from '@/lib/utils';
import {
  NOTIFICATION_KEYS, UNREAD_REFRESH_MS, badgeText, createNotificationActions, isUnread, titleOf,
  type NotificationItem, type NotificationPage,
} from '@/lib/notification-center';

/** Presentational list: loading / error / empty / ready come from QueryBoundary, so a failure is never shown as "no notifications". */
export function NotificationPanel({
  query, onSelect, onMarkAll,
}: {
  query: Parameters<typeof QueryBoundary<NotificationPage>>[0]['query'];
  onSelect: (id: string) => void;
  onMarkAll: () => void;
}) {
  return (
    <QueryBoundary<NotificationPage>
      query={query}
      isEmpty={(p) => p.items.length === 0}
      loading={<div className="space-y-2 p-3" aria-busy="true" aria-label="Loading notifications"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>}
      empty={<EmptyState title="No notifications" description="You are all caught up." className="py-8" />}
      errorTitle="Could not load notifications"
    >
      {(page) => (
        <>
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <p className="text-xs text-muted-foreground">{page.unread} unread</p>
            <Button type="button" variant="ghost" size="sm" onClick={onMarkAll} disabled={page.unread === 0}>
              <CheckCheck className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Mark all as read
            </Button>
          </div>
          <ul className="max-h-96 divide-y divide-border overflow-y-auto">
            {page.items.map((n: NotificationItem) => {
              const unread = isUnread(n);
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(n.id)}
                    data-unread={unread ? 'true' : 'false'}
                    className={cn('flex w-full flex-col gap-0.5 px-3 py-2.5 text-left hover:bg-muted focus-visible:bg-muted', unread && 'bg-primary/5')}
                  >
                    <span className="flex items-center gap-2">
                      {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />}
                      <span className={cn('truncate text-sm', unread ? 'font-semibold' : 'font-medium text-muted-foreground')}>{titleOf(n)}</span>
                      {unread && <span className="sr-only">(unread)</span>}
                    </span>
                    <span className="text-xs text-muted-foreground">{n.body}</span>
                    <time className="text-[11px] text-muted-foreground" dateTime={n.createdAt}>{relativeTime(n.createdAt)}</time>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </QueryBoundary>
  );
}

export function NotificationBell({ initialOpen = false }: { initialOpen?: boolean }) {
  const [open, setOpen] = React.useState(initialOpen);
  const qc = useQueryClient();
  const { accessToken } = useAuth();
  const authenticated = !!accessToken;
  const root = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);

  // Unread badge: refreshed every 60 s while authenticated. The list itself is fetched only when the panel is open.
  const unreadQuery = useQuery({
    queryKey: NOTIFICATION_KEYS.unread,
    queryFn: async () => (await notificationsApi.list({ page: 1, limit: 1 }) as NotificationPage).unread,
    enabled: authenticated,
    refetchInterval: UNREAD_REFRESH_MS,
    refetchIntervalInBackground: false,
  });
  const listQuery = useQuery({
    queryKey: NOTIFICATION_KEYS.list,
    queryFn: () => notificationsApi.list({ page: 1, limit: 20 }) as Promise<NotificationPage>,
    enabled: authenticated && open,
    refetchOnMount: 'always',
    staleTime: 0,
  });

  // A freshly loaded list is the most accurate unread figure: keep the badge in step with it.
  React.useEffect(() => {
    if (listQuery.data) qc.setQueryData(NOTIFICATION_KEYS.unread, listQuery.data.unread);
  }, [listQuery.data, qc]);

  const actions = React.useMemo(() => createNotificationActions(qc, notificationsApi as never), [qc]);

  const run = React.useCallback((p: Promise<unknown>) => { p.catch(() => toast.error('Could not update notifications. Please try again.')); }, []);

  // Dismiss on Escape (focus returns to the bell) and on a click outside the panel.
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);

  const unread = unreadQuery.data ?? 0;
  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications';

  return (
    <div ref={root} className="relative hidden sm:block">
      <Button
        ref={trigger}
        type="button"
        variant="ghost"
        size="icon"
        className="relative"
        aria-label={label}
        title="Notifications"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="notification-panel"
        onClick={() => setOpen((v) => !v)}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unread > 0 && (
          <span data-testid="notification-badge" className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white" aria-hidden="true">
            {badgeText(unread)}
          </span>
        )}
      </Button>
      {open && (
        <div
          id="notification-panel"
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-border bg-card shadow-lg"
        >
          <NotificationPanel
            query={listQuery}
            onSelect={(id) => run(actions.markRead(id))}
            onMarkAll={() => run(actions.markAllRead())}
          />
        </div>
      )}
    </div>
  );
}
