import type { Route } from 'next';
/**
 * One shared way to start a booking from anywhere in the app (dashboard button, command palette): go to the
 * appointments page with `?new=1`, which opens the booking modal there. Only holders of appointments:write are offered it
 * (the API refuses booking for everyone else).
 */
export const BOOK_NEW_PARAM = 'new';
export const BOOK_NEW_HREF = `/appointments?${BOOK_NEW_PARAM}=1`;

/** Should the appointments page open the booking modal for this query value and role capability? */
export function shouldOpenBooking(param: string | null | undefined, canWrite: boolean): boolean {
  return canWrite && param === '1';
}

/** Temporary parameter that preselects a patient when a booking is started from a patient record. */
export const BOOK_PATIENT_PARAM = 'patientId';

/** `/appointments?new=1&patientId=<id>`: the id is encoded; it is only ever used to ask the clinic-scoped API for that patient. */
export const bookPatientHref = (patientId: string) => `${BOOK_NEW_HREF}&${BOOK_PATIENT_PARAM}=${encodeURIComponent(patientId)}` as Route;

/** A usable patient id from the URL, or null (blank, too long, or any character outside letters, digits and dashes). */
export function readBookingPatientId(param: string | null | undefined): string | null {
  const v = (param ?? '').trim();
  return /^[A-Za-z0-9-]{1,64}$/.test(v) ? v : null;
}

/** The query string left after removing only the booking parameters (unrelated parameters survive), as a path to `replace` to. */
export function pathWithoutBookingParams(pathname: string, search: string): Route {
  const p = new URLSearchParams(search);
  p.delete(BOOK_NEW_PARAM); p.delete(BOOK_PATIENT_PARAM);
  const rest = p.toString();
  return (rest ? `${pathname}?${rest}` : pathname) as Route;
}

/** What the picker needs from a fetched patient; null unless it is really the requested patient (no id mismatch, has a name). */
export function preselectedPatient(raw: unknown, requestedId: string): { id: string; fullName: string; phone?: string | null; patientCode?: string | null } | null {
  const r = raw as { id?: unknown; fullName?: unknown; phone?: unknown; patientCode?: unknown } | null | undefined;
  if (!r || r.id !== requestedId || typeof r.fullName !== 'string' || !r.fullName.trim()) return null;
  return {
    id: r.id, fullName: r.fullName,
    phone: typeof r.phone === 'string' ? r.phone : null,
    patientCode: typeof r.patientCode === 'string' ? r.patientCode : null,
  };
}

/** A `tel:` target from a stored phone ("+91 98765-43210" → "+919876543210"); null when nothing dialable remains. */
export function telHref(phone: string | null | undefined): string | null {
  const d = (phone ?? '').replace(/[^\d+]/g, '');
  return /^\+?\d{5,}$/.test(d) ? `tel:${d}` : null;
}

export type PrefillView =
  | { apply: null; notice: 'loading' | 'failed' | null }
  | { apply: NonNullable<ReturnType<typeof preselectedPatient>>; notice: null };

/**
 * What the booking modal does about a requested patient, as a pure function of its current state: apply the fetched patient
 * exactly once (never after one was applied or chosen by hand), show "loading" while fetching, "failed" when the lookup
 * errored or returned something that is not that patient. The picker stays usable in every case.
 */
export function prefillView(s: { requestedId?: string; hasPatient: boolean; alreadyApplied: boolean; isLoading: boolean; isError: boolean; data: unknown }): PrefillView {
  if (!s.requestedId || s.hasPatient || s.alreadyApplied) return { apply: null, notice: null };
  if (s.isLoading) return { apply: null, notice: 'loading' };
  if (s.isError || s.data === undefined) return { apply: null, notice: s.isError ? 'failed' : null };
  const p = preselectedPatient(s.data, s.requestedId);
  return p ? { apply: p, notice: null } : { apply: null, notice: 'failed' };
}
