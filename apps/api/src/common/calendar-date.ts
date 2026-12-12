/**
 * Calendar-date helpers for PostgreSQL DATE columns (e.g. appointments.appointment_date).
 *
 * A DATE has no time zone. Prisma serialises a JS Date bound to it as its UTC calendar date, so a local-midnight Date in a zone
 * ahead of UTC (IST: 2026-12-05T18:30Z for 6 Dec) matches the PREVIOUS day. Use UTC-midnight values for these comparisons.
 * "Today" is the server's local calendar date (there is no per-clinic time zone setting); only the arithmetic is UTC.
 */
export interface CalendarRanges {
  /** UTC midnight of the server-local calendar date. */
  today: Date;
  /** First day of the current month (inclusive). */
  monthStart: Date;
  /** First day of the next month (exclusive upper bound of the current month). */
  nextMonthStart: Date;
  /** First day of the previous month (inclusive). The previous month ends before `monthStart` (exclusive). */
  prevMonthStart: Date;
}

export function calendarRanges(now: Date = new Date()): CalendarRanges {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();   // server-local calendar date
  return {
    today:          new Date(Date.UTC(y, m, d)),
    monthStart:     new Date(Date.UTC(y, m, 1)),
    nextMonthStart: new Date(Date.UTC(y, m + 1, 1)),   // Date.UTC normalises month 12 -> January of y+1
    prevMonthStart: new Date(Date.UTC(y, m - 1, 1)),   // and month -1 -> December of y-1
  };
}
