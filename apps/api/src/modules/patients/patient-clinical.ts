/**
 * Clinical information on patient routes (SEC-02 phase 1). Patient demographics need `patients:read`; the clinical
 * columns below need `treatments:read` (dentist; administrators only if the permission map explicitly grants it).
 * Keys are removed, never blanked: an empty allergy list must not look like "no allergies recorded".
 */
export const CLINICAL_RESTRICTED = 'clinicalRestricted' as const;

/** Patient columns that are clinical (allergies, medical history and the same class of free-text clinical data). */
export const CLINICAL_PATIENT_KEYS = ['allergies', 'medicalConditions', 'currentMedications', 'dentalNotes', 'bloodGroup'] as const;
/** Appointment fields nested in patient detail / timeline that carry clinical content (treatment lines included). */
export const CLINICAL_APPOINTMENT_KEYS = ['clinicalNotes', 'chiefComplaint', 'treatments'] as const;

/** DTO fields (UpdatePatientDto / CreatePatientDto) that write clinical columns. */
export const CLINICAL_DTO_FIELDS = ['allergies', 'medicalHistory', 'bloodGroup'] as const;

const without = <T extends Record<string, any>>(row: T, keys: readonly string[]): Record<string, any> => {
  const copy: Record<string, any> = { ...row };
  for (const k of keys) delete copy[k];
  return copy;
};
const stripAppointments = (list: unknown) =>
  Array.isArray(list) ? list.map((a) => without(a, CLINICAL_APPOINTMENT_KEYS)) : list;

/** A single patient row (create / update responses). */
export function redactClinicalRecord<T extends Record<string, any>>(patient: T) {
  return { ...without(patient, CLINICAL_PATIENT_KEYS), [CLINICAL_RESTRICTED]: true as const };
}

/** patients list — defence in depth: the service already selects no clinical column, but a future change must not leak one. */
export function redactClinicalList<T extends { items: Record<string, any>[] }>(result: T) {
  return { ...result, items: result.items.map((p) => without(p, CLINICAL_PATIENT_KEYS)), [CLINICAL_RESTRICTED]: true as const };
}

/** patients/:id — patient row plus the nested appointment list. */
export function redactClinicalDetail<T extends Record<string, any>>(patient: T) {
  const out = without(patient, CLINICAL_PATIENT_KEYS);
  if ('appointments' in patient) out.appointments = stripAppointments(patient.appointments);
  out[CLINICAL_RESTRICTED] = true;
  return out;
}

/** patients/:id/timeline — appointments lose clinical notes, complaint and treatment lines. */
export function redactClinicalTimeline<T extends { appointments?: unknown }>(timeline: T) {
  return { ...timeline, appointments: stripAppointments(timeline.appointments ?? []), [CLINICAL_RESTRICTED]: true as const };
}

/** True when the body tries to write a clinical field (a key that is present, even if empty). */
export function touchesClinicalFields(dto: Record<string, unknown>): boolean {
  return CLINICAL_DTO_FIELDS.some((k) => dto[k] !== undefined);
}

/** True when the body writes any non-clinical (demographic / administrative) field. */
export function touchesDemographicFields(dto: Record<string, unknown>): boolean {
  return Object.keys(dto).some((k) => dto[k] !== undefined && !(CLINICAL_DTO_FIELDS as readonly string[]).includes(k));
}
