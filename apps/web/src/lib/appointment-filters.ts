/**
 * Query parameters and client-side filtering for the appointments page. The parameter NAMES are the API's
 * (`FilterAppointmentsDto`: date, startDate, endDate, dentistId, status, limit); the API has no free-text `search`,
 * so patient search is applied to the day's rows in the browser.
 */
export interface DayListInput { date: string; status?: string; dentistId?: string }
export interface WeekInput { startDate: string; endDate: string; dentistId?: string }

const chosen = (v?: string) => (v && v !== 'all' ? v : undefined);

export function dayListParams({ date, status, dentistId }: DayListInput) {
  return { date, status: chosen(status), dentistId: chosen(dentistId), limit: 50 };
}

export function weekParams({ startDate, endDate, dentistId }: WeekInput) {
  return { startDate, endDate, dentistId: chosen(dentistId), limit: 100 }; // the API caps `limit` at 100 (200 was refused with a 400)
}

/** A signed-in dentist starts on their own column; everyone else sees the whole clinic. */
export function defaultDentistFilter(user?: { id?: string; role?: string } | null): string {
  return user?.role === 'dentist' && user.id ? user.id : 'all';
}

interface Row { patient?: { fullName?: string | null; phone?: string | null } | null }

/** Case-insensitive match on patient name or phone; blank search returns the rows unchanged. */
export function filterBySearch<T extends Row>(rows: T[] | undefined, term: string): T[] {
  const list = rows ?? [];
  const q = term.trim().toLowerCase();
  if (!q) return list;
  return list.filter((r) => `${r.patient?.fullName ?? ''} ${r.patient?.phone ?? ''}`.toLowerCase().includes(q));
}

/**
 * The calendar day of an appointment row as a LOCAL date (no timezone shift), or null when the row has no usable date.
 * The API returns `appointmentDate` ("2026-12-10T00:00:00.000Z"); older callers used `date`. The week grid previously read
 * only `date` and crashed on real rows.
 */
export function appointmentDay(a: { appointmentDate?: string | null; date?: string | null } | null | undefined): Date | null {
  const raw = a?.appointmentDate ?? a?.date;
  const m = typeof raw === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(raw) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** Shown when the API holds more rows than one request returns (limit caps at 100), so staff never read a partial list as complete. */
export function truncationNotice(shown: number, total: number): string | null {
  return total > shown ? `Showing the first ${shown} of ${total} appointments.` : null;
}
