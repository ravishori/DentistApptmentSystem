/**
 * In-app notification centre (header bell dropdown).
 *  - State/actions (`lib/notification-center.ts`): real QueryClient + a fake API, so request counts, cache updates and failure
 *    behaviour are exercised for real.
 *  - Rendering: server-rendered with seeded query results (the repo's web tests have no browser; see AGENTS.md).
 * Click/keyboard/outside-click wiring on the real DOM is NOT covered by an automated browser test.
 */
import * as React from 'react';
import { QueryClient } from '@tanstack/react-query';

// The shared setup mock ignores zustand selectors; the bell selects `accessToken`, so give it a selector-aware store.
jest.mock('@/lib/auth', () => ({
  useAuth: (sel?: (s: unknown) => unknown) => {
    const state = { user: { id: 'u1', fullName: 'Test Admin', role: 'clinic_admin' }, accessToken: 'test-token' };
    return sel ? sel(state) : state;
  },
}));
import { NotificationBell } from '@/components/layout/notification-bell';
import {
  NOTIFICATION_KEYS, applyAllRead, applyRead, badgeText, createNotificationActions, titleOf,
  type NotificationApi, type NotificationPage,
} from '@/lib/notification-center';
import { failQueries, html, newClient, networkDown, succeedQueries } from './helpers';

const N1 = '55555555-5555-4555-8555-555555555555';
const N2 = '66666666-6666-4666-8666-666666666666';
const N3 = '77777777-7777-4777-8777-777777777777';
const AT = '2026-12-05T10:00:00.000Z';

const page = (): NotificationPage => ({
  items: [
    { id: N1, subject: 'New Appointment', body: 'Asha booked for 09:30', createdAt: '2026-12-05T08:00:00.000Z', readAt: null },
    { id: N2, subject: 'Appointment cancelled', body: 'Ravi cancelled 11:00', createdAt: '2026-12-05T07:00:00.000Z', readAt: null },
    { id: N3, subject: 'Payment received', body: 'Invoice paid', createdAt: '2026-12-04T07:00:00.000Z', readAt: '2026-12-04T09:00:00.000Z' },
  ],
  total: 3, unread: 2, page: 1, limit: 20,
});

function setup(api: Partial<NotificationApi> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(NOTIFICATION_KEYS.list, page());
  qc.setQueryData(NOTIFICATION_KEYS.unread, 2);
  const fake: NotificationApi = {
    list: jest.fn(),
    markRead: jest.fn().mockResolvedValue({ count: 1 }),
    markAllRead: jest.fn().mockResolvedValue({ count: 2 }),
    ...api,
  };
  return { qc, fake, actions: createNotificationActions(qc, fake, () => AT) };
}
const listOf = (qc: QueryClient) => qc.getQueryData<NotificationPage>(NOTIFICATION_KEYS.list)!;
const unreadOf = (qc: QueryClient) => qc.getQueryData<number>(NOTIFICATION_KEYS.unread);

describe('notification actions: mark one as read', () => {
  it('clicking an unread notification calls markRead with exactly that id', async () => {
    const { actions, fake } = setup();
    expect(await actions.markRead(N1)).toBe('sent');
    expect(fake.markRead).toHaveBeenCalledTimes(1);
    expect(fake.markRead).toHaveBeenCalledWith([N1]);
  });

  it('on success the item is read, the others untouched, and the badge drops immediately', async () => {
    const { actions, qc } = setup();
    await actions.markRead(N1);
    const l = listOf(qc);
    expect(l.items.find((n) => n.id === N1)!.readAt).toBe(AT);
    expect(l.items.find((n) => n.id === N2)!.readAt).toBeNull();
    expect(l.unread).toBe(1);
    expect(unreadOf(qc)).toBe(1);
  });

  it('an already-read notification does not trigger a request', async () => {
    const { actions, fake, qc } = setup();
    expect(await actions.markRead(N3)).toBe('skipped');
    expect(fake.markRead).not.toHaveBeenCalled();
    expect(unreadOf(qc)).toBe(2);
  });

  it('a second click after success does not send a duplicate request', async () => {
    const { actions, fake } = setup();
    await actions.markRead(N1);
    expect(await actions.markRead(N1)).toBe('skipped');
    expect(fake.markRead).toHaveBeenCalledTimes(1);
  });

  it('a second click while the first is still in flight does not send a duplicate request', async () => {
    let release!: () => void;
    const { actions, fake } = setup({ markRead: jest.fn(() => new Promise((r) => { release = () => r({ count: 1 }); })) });
    const first = actions.markRead(N1);
    expect(await actions.markRead(N1)).toBe('skipped');
    release();
    await first;
    expect(fake.markRead).toHaveBeenCalledTimes(1);
  });

  it('API failure preserves the previous state: item still unread, badge unchanged, error surfaces', async () => {
    const { actions, qc } = setup({ markRead: jest.fn().mockRejectedValue(networkDown()) });
    await expect(actions.markRead(N1)).rejects.toBeDefined();
    expect(listOf(qc)).toEqual(page());
    expect(unreadOf(qc)).toBe(2);
  });

  it('after a failure the user can retry and it then succeeds (the in-flight guard is released)', async () => {
    const markRead = jest.fn().mockRejectedValueOnce(networkDown()).mockResolvedValue({ count: 1 });
    const { actions, qc } = setup({ markRead });
    await expect(actions.markRead(N1)).rejects.toBeDefined();
    expect(await actions.markRead(N1)).toBe('sent');
    expect(markRead).toHaveBeenCalledTimes(2);
    expect(unreadOf(qc)).toBe(1);
  });
});

describe('notification actions: mark all as read', () => {
  it('calls markAllRead once, marks every item read and sets the badge to 0', async () => {
    const { actions, fake, qc } = setup();
    expect(await actions.markAllRead()).toBe('sent');
    expect(fake.markAllRead).toHaveBeenCalledTimes(1);
    expect(listOf(qc).items.every((n) => !!n.readAt)).toBe(true);
    expect(listOf(qc).unread).toBe(0);
    expect(unreadOf(qc)).toBe(0);
  });

  it('keeps the original read time of items that were already read', async () => {
    const { actions, qc } = setup();
    await actions.markAllRead();
    expect(listOf(qc).items.find((n) => n.id === N3)!.readAt).toBe('2026-12-04T09:00:00.000Z');
  });

  it('does nothing when there is nothing unread, and not twice while running', async () => {
    const a = setup();
    a.qc.setQueryData(NOTIFICATION_KEYS.unread, 0);
    expect(await a.actions.markAllRead()).toBe('skipped');
    expect(a.fake.markAllRead).not.toHaveBeenCalled();

    let release!: () => void;
    const b = setup({ markAllRead: jest.fn(() => new Promise((r) => { release = () => r({ count: 2 }); })) });
    const first = b.actions.markAllRead();
    expect(await b.actions.markAllRead()).toBe('skipped');
    release(); await first;
    expect(b.fake.markAllRead).toHaveBeenCalledTimes(1);
  });

  it('API failure preserves the previous read state and badge', async () => {
    const { actions, qc } = setup({ markAllRead: jest.fn().mockRejectedValue(networkDown()) });
    await expect(actions.markAllRead()).rejects.toBeDefined();
    expect(listOf(qc)).toEqual(page());
    expect(unreadOf(qc)).toBe(2);
  });
});

describe('notification pure helpers', () => {
  it('applyRead never lets unread go below zero and counts only real changes', () => {
    const r = applyRead({ ...page(), unread: 0 }, [N1, N3, 'unknown'], AT);
    expect(r.changed).toBe(1);
    expect(r.page.unread).toBe(0);
  });
  it('applyAllRead marks all read', () => expect(applyAllRead(page(), AT).items.every((n) => n.readAt)).toBe(true));
  it('title falls back to a neutral label, never to payload guesses', () => {
    expect(titleOf({ id: 'x', subject: null, body: 'b', createdAt: AT })).toBe('Notification');
    expect(titleOf({ id: 'x', subject: '  ', body: 'b', createdAt: AT })).toBe('Notification');
  });
  it('badge caps at 99+', () => { expect(badgeText(7)).toBe('7'); expect(badgeText(100)).toBe('99+'); });
});

describe('notification bell rendering', () => {
  const render = (initialOpen: boolean, mutate?: (qc: ReturnType<typeof newClient>) => void) => {
    const qc = newClient();
    html(<NotificationBell initialOpen={initialOpen} />, qc); // first pass registers the queries
    mutate?.(qc);
    return html(<NotificationBell initialOpen={initialOpen} />, qc);
  };
  const isList = (k: readonly unknown[]) => k[1] === 'list';
  const isUnread = (k: readonly unknown[]) => k[1] === 'unread';
  const seeded = (qc: ReturnType<typeof newClient>) => { succeedQueries(qc, page(), isList); succeedQueries(qc, 2, isUnread); };

  it('closed: the bell is collapsed and no panel is rendered; open: it is expanded and the panel is a labelled dialog', () => {
    const closed = render(false, seeded);
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain('id="notification-panel"');
    const open = render(true, seeded);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('id="notification-panel"');
    expect(open).toContain('role="dialog"');
    expect(open).toContain('aria-controls="notification-panel"');
  });

  it('shows the unread count on the badge and in the button label; no badge at zero', () => {
    const m = render(false, seeded);
    expect(m).toContain('data-testid="notification-badge"');
    expect(m).toMatch(/aria-label="Notifications, 2 unread"/);
    const zero = render(false, (qc) => succeedQueries(qc, 0, isUnread));
    expect(zero).not.toContain('notification-badge');
    expect(zero).toMatch(/aria-label="Notifications"/);
  });

  it('lists title, body and timestamp for every notification, and distinguishes read from unread', () => {
    const m = render(true, seeded);
    for (const t of ['New Appointment', 'Asha booked for 09:30', 'Appointment cancelled', 'Payment received', 'Invoice paid']) expect(m).toContain(t);
    expect(m).toContain('dateTime="2026-12-05T08:00:00.000Z"');
    expect((m.match(/data-unread="true"/g) ?? []).length).toBe(2);
    expect((m.match(/data-unread="false"/g) ?? []).length).toBe(1);
    expect(m).toContain('2 unread');
    expect(m).toContain('Mark all as read');
  });

  it('after "Mark all as read" succeeds the panel shows everything read and the badge is gone', async () => {
    const qc = newClient();
    html(<NotificationBell initialOpen />, qc);
    seeded(qc);
    await createNotificationActions(qc, { list: jest.fn(), markRead: jest.fn(), markAllRead: jest.fn().mockResolvedValue({}) }).markAllRead();
    const m = html(<NotificationBell initialOpen />, qc);
    expect(m).not.toContain('data-unread="true"');
    expect(m).not.toContain('notification-badge');
    expect(m).toContain('0 unread');
  });

  it('loading: skeleton in the panel, no error, no empty message', () => {
    const m = render(true);
    expect(m).toContain('Loading notifications');
    expect(m).not.toContain('No notifications');
    expect(m).not.toContain('role="alert"');
  });

  it('empty: a successful empty list says so (and is not an error)', () => {
    const m = render(true, (qc) => succeedQueries(qc, { items: [], total: 0, unread: 0, page: 1, limit: 20 }, isList));
    expect(m).toContain('No notifications');
    expect(m).not.toContain('role="alert"');
  });

  it('failed list: error state with retry, never rendered as "No notifications"', () => {
    const m = render(true, (qc) => failQueries(qc, networkDown(), isList));
    expect(m).toContain('role="alert"');
    expect(m).toContain('Could not load notifications');
    expect(m).not.toContain('No notifications');
  });
});
