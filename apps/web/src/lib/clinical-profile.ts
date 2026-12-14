/**
 * Clinical profile helpers (SEC-02). Blood group, allergies and medical history are clinical data: the API requires
 * treatments:read to return them and treatments:write to change them (403 otherwise). These helpers only shape the
 * request; the UI gate is a convenience, the API remains the control.
 */
import type { QueryClient } from '@tanstack/react-query';
import { createSubmitGuard, describeApiError } from './api-error';

/** Display values accepted by the API DTO (apps/api patient.dto.ts BloodGroup). */
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
/** The ONLY keys a clinical-profile request may carry. */
export const CLINICAL_PAYLOAD_KEYS = ['bloodGroup', 'allergies', 'medicalHistory'] as const;

export interface ClinicalForm { bloodGroup?: string; allergies?: string; medicalHistory?: string }

const KEY_TO_DISPLAY: Record<string, string> = {
  A_POS: 'A+', A_NEG: 'A-', B_POS: 'B+', B_NEG: 'B-', AB_POS: 'AB+', AB_NEG: 'AB-', O_POS: 'O+', O_NEG: 'O-',
};
/** API rows carry the enum key (A_POS) or the display value; anything else (e.g. "unknown") means not recorded. */
export function bloodGroupLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  if ((BLOOD_GROUPS as readonly string[]).includes(value)) return value;
  return KEY_TO_DISPLAY[value] ?? '';
}

const list = (v: unknown): string => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : typeof v === 'string' ? v : '');

/** Initial form values from a patient row returned by GET /patients/:id (medical history is stored as `medicalConditions`). */
export function clinicalFormFrom(patient: Record<string, unknown> | null | undefined): Required<ClinicalForm> {
  return { bloodGroup: bloodGroupLabel(patient?.bloodGroup), allergies: list(patient?.allergies), medicalHistory: list(patient?.medicalConditions) };
}

/** A recorded blood group can only be changed to another value: the API has no "clear" value (DTO enum), so "Not recorded" must not be offered as a way to clear it. */
export const bloodGroupClearable = (patient: Record<string, unknown> | null | undefined): boolean => !bloodGroupLabel(patient?.bloodGroup);

/**
 * The API stores lists as arrays but accepts them as ONE comma-separated string. An existing entry that itself contains a
 * comma ("Sulfa (rash, hives)") cannot be re-submitted without being split into two entries, so such a list is locked
 * (read-only) in the form and never sent. Lists without such entries can be edited.
 */
export function clinicalLocks(patient: Record<string, unknown> | null | undefined): { allergies: boolean; medicalHistory: boolean } {
  const locked = (v: unknown) => Array.isArray(v) && v.some((x) => typeof x === "string" && x.includes(","));
  return { allergies: locked(patient?.allergies), medicalHistory: locked(patient?.medicalConditions) };
}

/**
 * PATCH /patients/:id body for the clinical form. Explicitly picks the three approved keys, so extra properties in the
 * form state (name, phone, clinicId, ...) can never be submitted. A blank allergies / medical history is sent (it clears
 * the list); a blank or unknown blood group is omitted (the API has no value for "clear").
 * `original` (the patient row the form was opened from) is REQUIRED: ONLY fields the user actually changed are included, and
 * a locked list (see clinicalLocks) is never included, so unchanged data is never rewritten or re-split. Without a usable
 * `original` nothing can be compared, so nothing is sent (fail closed; there is no "send everything" fallback).
 */
export function buildClinicalPayload(form: ClinicalForm & Record<string, unknown>, original: Record<string, unknown>): Partial<Record<(typeof CLINICAL_PAYLOAD_KEYS)[number], string>> {
  const out: Partial<Record<(typeof CLINICAL_PAYLOAD_KEYS)[number], string>> = {};
  if (!original || typeof original !== "object") return out;
  const was = clinicalFormFrom(original);
  const locks = clinicalLocks(original);
  const blood = bloodGroupLabel(typeof form.bloodGroup === "string" ? form.bloodGroup.trim() : "");
  if (blood && blood !== was.bloodGroup) out.bloodGroup = blood;
  if (typeof form.allergies === "string" && !locks.allergies && form.allergies.trim() !== was.allergies.trim()) out.allergies = form.allergies.trim();
  if (typeof form.medicalHistory === "string" && !locks.medicalHistory && form.medicalHistory.trim() !== was.medicalHistory.trim()) out.medicalHistory = form.medicalHistory.trim();
  return out;
}

/**
 * Refetches the patient after a save and REJECTS if the refetch fails. TanStack Query v5 `invalidateQueries` swallows
 * refetch errors unless `throwOnError: true` is passed, which would hide a failed refresh behind a "saved" state.
 * (Only an active observer, i.e. a mounted useQuery, is refetched.)
 */
export function refreshPatient(qc: QueryClient, patientId: string): Promise<void> {
  return qc.invalidateQueries({ queryKey: ['patient', patientId] }, { throwOnError: true });
}

/** `changed:false` = nothing differed, no request was sent. `refreshFailed` = the PATCH succeeded but the follow-up refetch threw (the saved values are not yet on screen). */
export type SaveResult = { ok: true; changed: boolean; refreshFailed?: boolean } | { ok: false; message: string };

/**
 * Sends the changed clinical fields. Failed PATCH -> {ok:false} and no refetch. Successful PATCH -> refetch via `onSaved`;
 * if that refetch throws the save is still reported as done (it was) with `refreshFailed`, never as a failed save.
 */
export async function saveClinicalProfile(
  patientId: string,
  form: ClinicalForm & Record<string, unknown>,
  deps: { update: (id: string, dto: Record<string, string>) => Promise<unknown>; onSaved: () => void | Promise<unknown>; original: Record<string, unknown> },
): Promise<SaveResult> {
  const payload = buildClinicalPayload(form, deps.original);
  if (Object.keys(payload).length === 0) return { ok: true, changed: false };
  try {
    await deps.update(patientId, payload);
  } catch (e) {
    return { ok: false, message: describeApiError(e, "Could not save the clinical profile") };
  }
  try { await deps.onSaved(); } catch { return { ok: true, changed: true, refreshFailed: true }; }
  return { ok: true, changed: true };
}

// ── Form state machine (pure; used by the component through useReducer and driven directly by the tests) ──

export const NO_CHANGES_MESSAGE = 'No changes to save.';
export const REFRESH_FAILED_MESSAGE = 'Saved, but the latest values could not be refreshed. Reload the patient to see them.';
export const SAVE_FAILED_MESSAGE = 'Could not save the clinical profile';

export interface ProfileState { editing: boolean; saving: boolean; error: string | null; notice: string | null; form: Required<ClinicalForm> }
export type ProfileAction =
  | { type: 'edit'; patient: Record<string, unknown> | null | undefined }
  | { type: 'cancel' }
  | { type: 'change'; field: keyof ClinicalForm; value: string }
  | { type: 'submit_start' }
  | { type: 'submit_done'; result: SaveResult }
  | { type: 'submit_threw' };

export const initialProfileState = (patient: Record<string, unknown> | null | undefined): ProfileState =>
  ({ editing: false, saving: false, error: null, notice: null, form: clinicalFormFrom(patient) });

export function profileReducer(s: ProfileState, a: ProfileAction): ProfileState {
  switch (a.type) {
    // A new editing session starts clean: no stale error, no stale notice, form re-read from the current patient.
    case 'edit': return { ...s, editing: true, saving: false, error: null, notice: null, form: clinicalFormFrom(a.patient) };
    case 'cancel': return { ...s, editing: false, error: null };
    case 'change': return { ...s, form: { ...s.form, [a.field]: a.value } };
    case 'submit_start': return { ...s, saving: true, error: null, notice: null };
    case 'submit_threw': return { ...s, saving: false, error: SAVE_FAILED_MESSAGE };
    case 'submit_done': {
      const r = a.result;
      if (!r.ok) return { ...s, saving: false, editing: true, error: r.message };                  // failed PATCH: stay open, show the error
      if (!r.changed) return { ...s, saving: false, editing: false, error: null, notice: NO_CHANGES_MESSAGE };
      return { ...s, saving: false, editing: false, error: null, notice: r.refreshFailed ? REFRESH_FAILED_MESSAGE : null };
    }
  }
}

/** One submission: ignored while another is in flight (double click), always ends with saving=false (submit_done or submit_threw). */
export async function submitClinicalForm(a: {
  guard: ReturnType<typeof createSubmitGuard>;
  patient: Record<string, unknown> & { id: string };
  getForm: () => ClinicalForm & Record<string, unknown>;
  update: (id: string, dto: Record<string, string>) => Promise<unknown>;
  refresh: () => void | Promise<unknown>;
  dispatch: (action: ProfileAction) => void;
}): Promise<void> {
  await a.guard.run(async () => {
    a.dispatch({ type: 'submit_start' });
    try {
      const result = await saveClinicalProfile(a.patient.id, a.getForm(), { update: a.update, onSaved: a.refresh, original: a.patient });
      a.dispatch({ type: 'submit_done', result });
    } catch {
      a.dispatch({ type: 'submit_threw' });
    }
  });
}
