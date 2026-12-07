/**
 * Dashboard schedule card: a dentist sees "My Schedule" (own dentistId); every other role keeps the clinic-wide list;
 * nothing is requested until the user is known; failure is never an empty day. Server rendering with seeded query results.
 * dentistId is a convenience filter, not a security boundary (the API scopes by clinic).
 */
import * as React from 'react';
import DashboardPage from '@/app/(dashboard)/dashboard/page';
import { TodaySchedule } from '@/components/dashboard/today-schedule';
import { schedulePlan, scheduleNotice, SCHEDULE_LIMIT } from '@/lib/dashboard-schedule';
import { defaultDentistFilter } from '@/lib/appointment-filters';
import { failQueries, html, newClient, succeedQueries, unavailable503 } from './helpers';

// Same inert API as setup.tsx, except appointmentsApi.list is ONE stable jest.fn so the request parameters can be inspected.
const mockList = jest.fn(() => new Promise(() => undefined));
jest.mock('@/lib/api', () => {
  const group = () => new Proxy({}, { get: (_t, p) => (p === 'then' ? undefined : jest.fn(() => new Promise(() => undefined))) });
  return new Proxy({ __esModule: true, TREATMENTS_API_AVAILABLE: false, appointmentsApi: { list: (...a: unknown[]) => mockList(...(a as [])) } }, { get: (t: any, p: string) => (p in t ? t[p] : group()) });
});
let mockUser: { id?: string; fullName: string; role?: string } | null = { id: 'u1', fullName: 'T', role: 'clinic_admin' };
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: mockUser, tenant: { name: 'C' }, isLoading: false }) }));
afterEach(() => { mockUser = { id: 'u1', fullName: 'T', role: 'clinic_admin' }; });

const DATE = '2026-12-05';
const isSched = (k: readonly unknown[]) => k[0] === 'today-schedule';
const appt = (id: string, name: string) => ({ id, startTime: '09:00:00', endTime: '09:30:00', type: 'check_up', status: 'scheduled', patient: { fullName: name }, dentist: { fullName: 'Dr A' } });

describe('schedulePlan', () => {
  it('dentist: own dentistId, limit 8, title "My Schedule"', () => {
    const p = schedulePlan({ id: 'd1', role: 'dentist' }, DATE);
    expect(p).toMatchObject({ kind: 'run', title: 'My Schedule', scope: 'd1', personal: true, params: { date: DATE, limit: SCHEDULE_LIMIT, dentistId: 'd1' } });
    expect(SCHEDULE_LIMIT).toBe(8);
  });
  it.each(['clinic_admin', 'receptionist', 'super_admin', 'assistant'])('%s: clinic-wide, no dentistId, original title', (role) => {
    const p = schedulePlan({ id: 'u9', role }, DATE, 't-1');
    expect(p).toMatchObject({ kind: 'run', title: "Today's Schedule", scope: 'clinic:t-1', personal: false, params: { date: DATE, limit: 8 } });
    expect(p.kind === 'run' && 'dentistId' in p.params).toBe(false);
  });
  it('query scopes differ by dentist id and from the clinic scope', () => {
    const s = (u: { id: string; role: string }) => (schedulePlan(u, DATE) as { scope: string }).scope;
    expect(new Set([s({ id: 'd1', role: 'dentist' }), s({ id: 'd2', role: 'dentist' }), s({ id: 'x', role: 'clinic_admin' })]).size).toBe(3);
  });
  it('no user / no role (auth not ready): pending, nothing to request', () => {
    expect(schedulePlan(null, DATE)).toEqual({ kind: 'pending' });
    expect(schedulePlan(undefined, DATE)).toEqual({ kind: 'pending' });
    expect(schedulePlan({ id: 'u1' }, DATE)).toEqual({ kind: 'pending' });
  });
  it('a dentist without an id is explicit, never the clinic list', () => {
    expect(schedulePlan({ role: 'dentist' }, DATE).kind).toBe('missing-dentist');
    expect(schedulePlan({ id: '', role: 'dentist' }, DATE).kind).toBe('missing-dentist');
  });
});

describe('scheduleNotice', () => {
  it('uses the API total only when it exceeds what is shown', () => {
    expect(scheduleNotice(8, 23)).toBe('Showing 8 of 23 appointments');
    expect(scheduleNotice(8, 8)).toBeNull();
    expect(scheduleNotice(3, 3)).toBeNull();
    expect(scheduleNotice(0, undefined)).toBeNull();
  });
});

describe('TodaySchedule card', () => {
  const render = (mutate?: (qc: ReturnType<typeof newClient>) => void) => {
    const qc = newClient();
    html(<TodaySchedule />, qc);
    mutate?.(qc);
    return { qc, m: html(<TodaySchedule />, qc) };
  };
  const keys = (qc: ReturnType<typeof newClient>) => qc.getQueryCache().getAll().map((q) => q.queryKey);

  it('dentist: titled "My Schedule", query key carries the dentist id', () => {
    mockUser = { id: 'dent-1', fullName: 'Dr', role: 'dentist' };
    const { qc, m } = render();
    expect(m).toContain('My Schedule');
    expect(m).not.toContain("Today&#x27;s Schedule");
    expect(keys(qc)[0]).toEqual(['today-schedule', expect.any(String), 'dent-1']);
  });
  it('dentist: the request sends dentistId and limit 8', async () => {
    mockUser = { id: 'dent-1', fullName: 'Dr', role: 'dentist' };
    const { qc } = render();
    const q = qc.getQueryCache().getAll()[0];
    void (q.options.queryFn as () => unknown)();
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ dentistId: 'dent-1', limit: 8 }));
  });
  it.each(['clinic_admin', 'receptionist'])('%s: clinic-wide request (no dentistId) and the original title', (role) => {
    mockUser = { id: 'u2', fullName: 'X', role };
    const { qc, m } = render();
    expect(m).toContain('Today&#x27;s Schedule');
    expect(m).not.toContain('My Schedule');
    expect(keys(qc)[0]).toEqual(['today-schedule', expect.any(String), expect.stringMatching(/^clinic:/)]);
    void (qc.getQueryCache().getAll()[0].options.queryFn as () => unknown)();
    const sent = (mockList.mock.calls.at(-1) as unknown[])[0] as Record<string, unknown>;
    expect(sent).toEqual({ date: expect.any(String), limit: 8 });
    expect('dentistId' in sent).toBe(false);
  });
  it('auth not ready: shows loading, and the query is disabled (no request can fire)', () => {
    mockUser = null;
    const { qc, m } = render();
    expect(m).toContain('aria-busy="true"');
    expect(m).not.toContain('No appointments today');
    const q = qc.getQueryCache().getAll()[0];
    expect(q.queryKey[2]).toBe('none');
    expect(q.observers.every((o) => o.options.enabled === false)).toBe(true);
  });
  it('a dentist without an id shows an explicit message, not the clinic list or an empty day', () => {
    mockUser = { fullName: 'Dr', role: 'dentist' };
    const { qc, m } = render();
    expect(m).toContain('Could not identify your dentist account');
    expect(m).not.toContain('No appointments today');
    expect(qc.getQueryCache().getAll().every((q) => q.queryKey[2] === 'none')).toBe(true);
  });
  it('loaded rows render; more than 8 shows "Showing 8 of N appointments"', () => {
    const rows = Array.from({ length: 8 }, (_, i) => appt(`a${i}`, `Patient ${i}`));
    const { m } = render((qc) => succeedQueries(qc, { items: rows, total: 23 }, isSched));
    expect(m).toContain('Patient 0');
    expect(m).toContain('Patient 7');
    expect(m).toContain('Showing 8 of 23 appointments');
  });
  it('8 or fewer: no notice', () => {
    const { m } = render((qc) => succeedQueries(qc, { items: [appt('a', 'Only One')], total: 1 }, isSched));
    expect(m).toContain('Only One');
    expect(m).not.toContain('Showing');
  });
  it('empty day keeps the existing message', () => {
    const { m } = render((qc) => succeedQueries(qc, { items: [], total: 0 }, isSched));
    expect(m).toContain('No appointments today');
    expect(m).not.toContain('role="alert"');
  });
  it('a failed request is an error with retry, never "No appointments today"', () => {
    const { m } = render((qc) => failQueries(qc, unavailable503(), isSched));
    expect(m).toContain('role="alert"');
    expect(m).toContain('Could not load the schedule');
    expect(m).toContain('Try again');
    expect(m).not.toContain('No appointments today');
  });
  it('"View all" still links to /appointments', () => {
    mockUser = { id: 'dent-1', fullName: 'Dr', role: 'dentist' };
    expect(render().m).toContain('href="/appointments"');
  });
  it('the appointments page opens a dentist on their own column (clinic-wide for others)', () => {
    expect(defaultDentistFilter({ id: 'dent-1', role: 'dentist' })).toBe('dent-1');
    expect(defaultDentistFilter({ id: 'u2', role: 'receptionist' })).toBe('all');
  });
});

describe('dashboard page keeps its other content', () => {
  it('KPI "Today\'s Appointments" is unchanged for a dentist, and the card is mounted once', () => {
    mockUser = { id: 'dent-1', fullName: 'Dr', role: 'dentist' };
    const qc = newClient();
    html(<DashboardPage />, qc);
    succeedQueries(qc, { today: { appointments: 7, completed: 3, pending: 4 }, thisMonth: {}, totals: {} }, (k) => k[0] === 'dashboard-stats');
    const m = html(<DashboardPage />, qc);
    expect(m).toContain('Today&#x27;s Appointments');   // clinic-wide KPI title untouched
    expect(m).toContain('3 completed · 4 pending');
    expect(m.match(/My Schedule/g)).toHaveLength(1);
  });
  it('a clinic_admin still gets "Today\'s Schedule" on the page', () => {
    expect(html(<DashboardPage />, newClient())).toContain('Today&#x27;s Schedule');
  });
});
