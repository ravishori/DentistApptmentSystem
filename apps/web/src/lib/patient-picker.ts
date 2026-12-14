/** Pure helpers for the booking modal's patient picker. */
export const MIN_PATIENT_SEARCH_CHARS = 2;

export interface PickablePatient { id: string; fullName: string; phone?: string | null; patientCode?: string | null; lastAppointmentDate?: string | null }

/** Trimmed search text; anything shorter than the minimum is not searched (avoids listing the whole clinic). */
export const patientSearchTerm = (raw: string) => raw.trim();

/** "Asha Rao · +91… · P-0042" — name always, the rest only when present, so staff can tell namesakes apart. */
export function patientOptionLabel(p: PickablePatient): string {
  // Dentists receive id + name + the date of their own last appointment with the patient (R2-01c): that date tells namesakes apart.
  const seen = p.lastAppointmentDate ? `last seen ${String(p.lastAppointmentDate).slice(0, 10)}` : null;
  return [p.fullName, p.phone, p.patientCode, seen].filter((x) => x && String(x).trim()).join(' · ');
}
