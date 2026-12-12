/**
 * Dashboard 14-day appointment chart: personal for a dentist, explicitly clinic-wide otherwise; local calendar dates (no UTC
 * shift); all statuses counted; an incomplete API page is flagged, never presented as exact. Server rendering, no network.
 * dentistId is a convenience filter, not a security boundary.
 */
import * as React from 'react';
import { AppointmentsChart } from '@/components/dashboard/appointments-chart';
import DashboardPage from '@/app/(dashboard)/dashboard/page';
import { chartPlan, chartWindow, localISODate, bucketCounts, chartNotice, parseLocalDate, CHART_LIMIT } from '@/lib/appointment-chart';
import { failQueries, html, newClient, succeedQueries, unavailable503 } from './helpers';

const mockChart = jest.fn(() => new Promise(() => undefined));
jest.mock('@/lib/api', () => {
  const group = () => new Proxy({}, { get: (_t, p) => (p === 'then' ? undefined : jest.fn(() => new Promise(() => undefined))) });
  return new Proxy({ __esModule: true, TREATMENTS_API_AVAILABLE: false, analyticsApi: { appointmentChart: (...a: unknown[]) => mockChart(...(a as [])) } }, { get: (t: any, p: string) => (p in t ? t[p] : group()) });
});
let mockUser: { id?: string; fullName: string; role?: string } | null = { id: 'u1', fullName: 'T', role: 'clinic_admin' };
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: mockUser, tenant: { name: 'C' }, isLoading: false }) }));
afterEach(() => { mockUser = { id: 'u1', fullName: 'T', role: 'clinic_admin' }; jest.useRealTimers(); });

const isChart = (k: readonly unknown[]) => k[0] === 'appt-chart';
const row = (d: string, status = 'scheduled') => ({ appointmentDate: `${d}T00:00:00.000Z`, status });

describe('local date window', () => {
  it('14 consecutive local dates, oldest first, ending today', () => {
    const w = chartWindow(new Date(2026, 11, 5, 10, 0));
    expect(w).toHaveLength(14);
    expect(w[0]).toBe('2026-11-22');
    expect(w[13]).toBe('2026-12-05');
  });
  it('crosses month and year boundaries and a leap day', () => {
    expect(chartWindow(new Date(2026, 0, 3))[0]).toBe('2025-12-21');
    expect(chartWindow(new Date(2028, 2, 5))).toContain('2028-02-29');
  });
  // The old code used toISOString(): at 02:00 IST on 5 Dec (= 20:30 UTC on 4 Dec) it produced 4 Dec as "today".
  it('IST early morning: the last bucket is the LOCAL date, not the UTC date', () => {
    const local = new Date(2026, 11, 5, 2, 0, 0);            // 5 Dec 02:00 in whatever zone the machine uses
    expect(localISODate(local)).toBe('2026-12-05');
    expect(chartWindow(local)[13]).toBe('2026-12-05');
    const utcEvening = new Date('2026-12-04T20:30:00.000Z'); // the same instant in IST is 02:00 on 5 Dec
    const istParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(utcEvening);
    expect(istParts).toBe('2026-12-05');                      // the calendar date the user sees
    expect(utcEvening.toISOString().slice(0, 10)).toBe('2026-12-04'); // what UTC conversion would have used (the defect)
    // Whatever zone the test machine is in, the window follows that zone's calendar date for the same instant:
    expect(chartWindow(utcEvening)[13]).toBe(localISODate(utcEvening));
  });
  it('late evening local time stays on the same local date', () => {
    expect(chartWindow(new Date(2026, 11, 5, 23, 59))[13]).toBe('2026-12-05');
  });
  it('labels parse as local dates (no previous-day shift)', () => {
    const d = parseLocalDate('2026-12-05');
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 5]);
  });
});

describe('bucketCounts', () => {
  const w = chartWindow(new Date(2026, 11, 5));
  it('counts per day and counts every status', () => {
    const out = bucketCounts(w, [row('2026-12-05'), row('2026-12-05', 'cancelled'), row('2026-12-05', 'no_show'), row('2026-12-04', 'completed')]);
    expect(out.find((b) => b.date === '2026-12-05')!.count).toBe(3);
    expect(out.find((b) => b.date === '2026-12-04')!.count).toBe(1);
    expect(out).toHaveLength(14);
  });
  it('ignores rows outside the window and tolerates missing data', () => {
    expect(bucketCounts(w, [row('2026-11-21'), row('2026-12-06'), {} as never]).every((b) => b.count === 0)).toBe(true);
    expect(bucketCounts(w, undefined).every((b) => b.count === 0)).toBe(true);
  });
  it('uses the stored calendar date as-is (no timezone conversion)', () => {
    expect(bucketCounts(w, [{ appointmentDate: '2026-12-05T00:00:00.000Z' }]).find((b) => b.date === '2026-12-05')!.count).toBe(1);
  });
});

describe('chartNotice (completeness)', () => {
  it('flags an incomplete page and says the latest days are the ones missing', () => {
    const n = chartNotice(100, 137)!;
    expect(n).toContain('Partial data');
    expect(n).toContain('earliest 100 of 137');
    expect(n).toContain('latest days');
  });
  it('is silent for a complete result', () => {
    expect(chartNotice(100, 100)).toBeNull();
    expect(chartNotice(12, 12)).toBeNull();
    expect(chartNotice(0, undefined)).toBeNull();
  });
});

describe('chartPlan', () => {
  const now = new Date(2026, 11, 5, 9, 0);
  it('dentist: own dentistId, limit 100, local range, "My Appointments"', () => {
    expect(chartPlan({ id: 'd1', role: 'dentist' }, now)).toMatchObject({
      kind: 'run', title: 'My Appointments', scope: 'd1',
      params: { startDate: '2026-11-22', endDate: '2026-12-05', limit: CHART_LIMIT, dentistId: 'd1' },
    });
    expect(CHART_LIMIT).toBe(100);
  });
  it.each(['clinic_admin', 'receptionist', 'super_admin', 'assistant'])('%s: clinic-wide, no dentistId, "Appointments · Clinic-wide"', (role) => {
    const p = chartPlan({ id: 'x', role }, now, 't-1');
    expect(p).toMatchObject({ kind: 'run', title: 'Appointments · Clinic-wide', scope: 'clinic:t-1', params: { startDate: '2026-11-22', endDate: '2026-12-05', limit: 100 } });
    expect(p.kind === 'run' && 'dentistId' in p.params).toBe(false);
  });
  it('auth not ready: pending; dentist without id: explicit, never clinic-wide', () => {
    expect(chartPlan(null, now)).toEqual({ kind: 'pending' });
    expect(chartPlan({ id: 'u' }, now)).toEqual({ kind: 'pending' });
    expect(chartPlan({ role: 'dentist' }, now).kind).toBe('missing-dentist');
    expect(chartPlan({ id: '', role: 'dentist' }, now).kind).toBe('missing-dentist');
  });
});

describe('AppointmentsChart card', () => {
  const render = (mutate?: (qc: ReturnType<typeof newClient>) => void) => {
    const qc = newClient();
    html(<AppointmentsChart />, qc);
    mutate?.(qc);
    return { qc, m: html(<AppointmentsChart />, qc) };
  };
  const q0 = (qc: ReturnType<typeof newClient>) => qc.getQueryCache().getAll()[0];

  it('dentist: "My Appointments", all-statuses label, key carries the dentist id, request sends dentistId', () => {
    mockUser = { id: 'dent-1', fullName: 'Dr', role: 'dentist' };
    const { qc, m } = render();
    expect(m).toContain('My Appointments');
    expect(m).toContain('all statuses');
    expect(q0(qc).queryKey).toEqual(['appt-chart', expect.any(String), 'dent-1']);
    void (q0(qc).options.queryFn as () => unknown)();
    expect(mockChart).toHaveBeenLastCalledWith(expect.objectContaining({ dentistId: 'dent-1', limit: 100 }));
  });
  it.each(['clinic_admin', 'receptionist'])('%s: clinic-wide title and request without dentistId', (role) => {
    mockUser = { id: 'u2', fullName: 'X', role };
    const { qc, m } = render();
    expect(m).toContain('Appointments · Clinic-wide');
    expect(m).not.toContain('My Appointments');
    expect(q0(qc).queryKey[2]).toMatch(/^clinic:/);
    void (q0(qc).options.queryFn as () => unknown)();
    const sent = (mockChart.mock.calls.at(-1) as unknown[])[0] as Record<string, unknown>;
    expect('dentistId' in sent).toBe(false);
    expect(sent.limit).toBe(100);
  });
  it('auth not ready: loading, query disabled', () => {
    mockUser = null;
    const { qc, m } = render();
    expect(m).toContain('aria-busy="true"');
    expect(q0(qc).queryKey[2]).toBe('none');
    expect(q0(qc).observers.every((o) => o.options.enabled === false)).toBe(true);
  });
  it('dentist without an id: explicit message, nothing requested', () => {
    mockUser = { fullName: 'Dr', role: 'dentist' };
    const { qc, m } = render();
    expect(m).toContain('Could not identify your dentist account');
    expect(qc.getQueryCache().getAll().every((q) => q.queryKey[2] === 'none')).toBe(true);
  });
  it('complete result: no partial notice', () => {
    const { m } = render((qc) => succeedQueries(qc, { items: [row('2026-12-05')], total: 1 }, isChart));
    expect(m).not.toContain('Partial data');
  });
  it('more than 100 rows: partial notice from the API total', () => {
    const items = Array.from({ length: 100 }, () => row('2026-11-30'));
    const { m } = render((qc) => succeedQueries(qc, { items, total: 142 }, isChart));
    expect(m).toContain('Partial data');
    expect(m).toContain('earliest 100 of 142');
  });
  it('empty result renders the chart without an error or notice', () => {
    const { m } = render((qc) => succeedQueries(qc, { items: [], total: 0 }, isChart));
    expect(m).not.toContain('role="alert"');
    expect(m).not.toContain('Partial data');
  });
  it('a failed request is an error with retry, not an empty chart', () => {
    const { m } = render((qc) => failQueries(qc, unavailable503(), isChart));
    expect(m).toContain('role="alert"');
    expect(m).toContain('Could not load the chart');
    expect(m).toContain('Try again');
  });
});

describe('dashboard page', () => {
  it('mounts one chart; the Today\'s Appointments KPI is untouched', () => {
    mockUser = { id: 'dent-1', fullName: 'Dr', role: 'dentist' };
    const qc = newClient();
    html(<DashboardPage />, qc);
    succeedQueries(qc, { today: { appointments: 7, completed: 3, pending: 4 }, thisMonth: {}, totals: {} }, (k) => k[0] === 'dashboard-stats');
    const m = html(<DashboardPage />, qc);
    expect(m.match(/My Appointments/g)).toHaveLength(1);
    expect(m).toContain('3 completed · 4 pending');
  });
  it('clinic_admin sees the clinic-wide label', () => {
    expect(html(<DashboardPage />, newClient())).toContain('Appointments · Clinic-wide');
  });
});
