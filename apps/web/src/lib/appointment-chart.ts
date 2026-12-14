/**
 * Dashboard 14-day appointment chart. Data comes from the ordinary list endpoint (`GET /appointments`, ordered by
 * appointmentDate then startTime ASCENDING, `limit` capped at 100, `total` = every matching row), counted in the browser.
 * Days are LOCAL calendar dates (never `toISOString()`, which shifts the date for users ahead of UTC, e.g. IST in the early
 * morning). All statuses are counted. `dentistId` is a convenience filter, not a security boundary.
 */
export const CHART_DAYS = 14;
export const CHART_LIMIT = 100;

const pad = (n: number) => String(n).padStart(2, '0');
/** Local calendar date as YYYY-MM-DD. */
export const localISODate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The last `days` local calendar dates, oldest first; the final entry is today (local). */
export function chartWindow(now: Date, days = CHART_DAYS): string[] {
  return Array.from({ length: days }, (_, i) => localISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i))));
}

export interface ChartUser { id?: string | null; role?: string | null }
export type ChartPlan =
  | { kind: 'pending' }
  | { kind: 'missing-dentist'; title: string }
  | { kind: 'run'; title: string; scope: string; params: { startDate: string; endDate: string; limit: number; dentistId?: string } };

export const DENTIST_TITLE = 'My Appointments';
export const CLINIC_TITLE = 'Appointments · Clinic-wide';
export const CHART_SUBTITLE = 'Last 14 days · all statuses';

export function chartPlan(user: ChartUser | null | undefined, now: Date, tenantId?: string | null): ChartPlan {
  if (!user || !user.role) return { kind: 'pending' };           // identity unknown: request nothing
  const w = chartWindow(now);
  const range = { startDate: w[0], endDate: w[w.length - 1], limit: CHART_LIMIT };
  if (user.role === 'dentist') {
    if (!user.id) return { kind: 'missing-dentist', title: DENTIST_TITLE };   // never fall back to the clinic-wide list
    return { kind: 'run', title: DENTIST_TITLE, scope: user.id, params: { ...range, dentistId: user.id } };
  }
  return { kind: 'run', title: CLINIC_TITLE, scope: `clinic:${tenantId ?? '-'}`, params: range };
}

/** Count rows per day of the window (any status). Rows outside the window are ignored; missing rows are never invented. */
export function bucketCounts(window: string[], items: { appointmentDate?: string | null }[] | undefined) {
  const counts = new Map(window.map((d) => [d, 0] as [string, number]));
  for (const a of items ?? []) {
    const k = String(a?.appointmentDate ?? '').slice(0, 10);   // @db.Date: the stored calendar date, no timezone conversion
    if (counts.has(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return Array.from(counts, ([date, count]) => ({ date, count }));
}

/** Set when the API holds more rows than were returned. Rows are oldest-first, so the LATEST days are the ones cut off. */
export function chartNotice(returned: number, total: number | undefined): string | null {
  return typeof total === 'number' && total > returned
    ? `Partial data: counts cover the earliest ${returned} of ${total} appointments, so the latest days are under-counted.`
    : null;
}

/** Parse a YYYY-MM-DD bucket label as a LOCAL date (`new Date('2026-12-05')` is UTC midnight and can render as the previous day). */
export function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
