/**
 * EHR workflow rules (H2 Phase 2): validation, request payloads and submit helpers for visits, diagnoses and tooth edits.
 * Pure TypeScript (no React) so the tests drive it directly. The API stays the authority: every rule here mirrors the
 * backend DTOs in apps/api/src/modules/ehr/dto and only exists to give feedback before a request is sent.
 * Clinical data is dentist-only (SEC-02): `canViewClinical` / `canWriteClinical` decide what the UI offers; the API enforces it.
 */
import { describeApiError } from './api-error';
import { hasPermission } from './permissions';

/** Valid permanent-dentition FDI numbers (same list as the API's fdi.ts). */
export const ALL_FDI: readonly number[] = [
  11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28,
  31, 32, 33, 34, 35, 36, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48,
];
export const SEVERITIES = ['mild', 'moderate', 'severe'] as const;
export const LIMITS = { chiefComplaint: 1000, clinicalNotes: 10_000, description: 500, icdCode: 20, toothNotes: 1000, amendmentReasonMin: 3, amendmentReasonMax: 500 } as const;
const ICD = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const canViewClinical = (role: string | null | undefined) => hasPermission(role, 'treatments:read');
export const canWriteClinical = (role: string | null | undefined) => hasPermission(role, 'treatments:write');
export const NO_CLINICAL_ACCESS = 'Clinical records are available to dentists only.';

/** Local calendar date as YYYY-MM-DD (the visit date is a calendar date, not an instant). */
export const localDate = (d: Date = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isRealDate = (s: string) => { if (!DATE.test(s)) return false; const [y, m, d] = s.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };

export type Errors<K extends string> = Partial<Record<K, string>>;
export const hasErrors = (e: object) => Object.keys(e).length > 0;

// ── Visit ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface VisitForm { visitDate: string; chiefComplaint: string; clinicalNotes: string }
export const emptyVisitForm = (today = localDate()): VisitForm => ({ visitDate: today, chiefComplaint: '', clinicalNotes: '' });
export const visitFormFrom = (v: Record<string, any> | null | undefined): VisitForm => ({
  visitDate: v?.visitDate ? String(v.visitDate).slice(0, 10) : localDate(), chiefComplaint: v?.chiefComplaint ?? '', clinicalNotes: v?.clinicalNotes ?? '',
});

export function validateVisit(f: VisitForm, opts: { editing?: boolean; today?: string } = {}): Errors<keyof VisitForm> {
  const e: Errors<keyof VisitForm> = {};
  const today = opts.today ?? localDate();
  if (!opts.editing) {                                   // the date of an existing visit cannot be changed by the API
    if (!f.visitDate) e.visitDate = 'Choose the visit date.';
    else if (!isRealDate(f.visitDate)) e.visitDate = 'Enter a valid date.';
    else if (f.visitDate > today) e.visitDate = 'The visit date cannot be in the future.';
  }
  if (f.chiefComplaint.length > LIMITS.chiefComplaint) e.chiefComplaint = `Keep the complaint under ${LIMITS.chiefComplaint} characters.`;
  if (f.clinicalNotes.length > LIMITS.clinicalNotes) e.clinicalNotes = `Keep the notes under ${LIMITS.clinicalNotes} characters.`;
  return e;
}

/** POST body. Only the approved keys: clinic, patient and ids other than the dentist and appointment are never sent. */
export function buildVisitCreate(f: VisitForm, dentistId: string, appointmentId?: string) {
  return {
    dentistId, visitDate: f.visitDate,
    ...(f.chiefComplaint.trim() ? { chiefComplaint: f.chiefComplaint.trim() } : {}),
    ...(f.clinicalNotes.trim() ? { clinicalNotes: f.clinicalNotes.trim() } : {}),
    ...(appointmentId ? { appointmentId } : {}),
  };
}
/** PATCH body: only the fields that changed (an unchanged form sends nothing). */
export function buildVisitUpdate(f: VisitForm, original: Record<string, any>) {
  const was = visitFormFrom(original); const out: { chiefComplaint?: string; clinicalNotes?: string } = {};
  if (f.chiefComplaint.trim() !== was.chiefComplaint.trim()) out.chiefComplaint = f.chiefComplaint.trim();
  if (f.clinicalNotes.trim() !== was.clinicalNotes.trim()) out.clinicalNotes = f.clinicalNotes.trim();
  return out;
}

// ── Diagnosis ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface DiagnosisForm { description: string; fdiNumber: string; severity: string; icdCode: string }
export const emptyDiagnosisForm = (): DiagnosisForm => ({ description: '', fdiNumber: '', severity: '', icdCode: '' });

export function validateDiagnosis(f: DiagnosisForm): Errors<keyof DiagnosisForm> {
  const e: Errors<keyof DiagnosisForm> = {};
  const d = f.description.trim();
  if (!d) e.description = 'Describe the diagnosis.';
  else if (d.length > LIMITS.description) e.description = `Keep the description under ${LIMITS.description} characters.`;
  if (f.fdiNumber !== '' && !ALL_FDI.includes(Number(f.fdiNumber))) e.fdiNumber = 'Choose a valid tooth number (11–18, 21–28, 31–38, 41–48).';
  if (f.severity !== '' && !(SEVERITIES as readonly string[]).includes(f.severity)) e.severity = 'Choose mild, moderate or severe.';
  const icd = f.icdCode.trim();
  if (icd && (icd.length > LIMITS.icdCode || !ICD.test(icd))) e.icdCode = 'Use letters, digits, "." or "-" (up to 20 characters).';
  return e;
}
/** Body of POST …/diagnoses: exactly the DTO fields (the API ignores anything else). */
export function buildDiagnosis(f: DiagnosisForm) {
  return {
    description: f.description.trim(),
    ...(f.fdiNumber !== '' ? { fdiNumber: Number(f.fdiNumber) } : {}),
    ...(f.severity ? { severity: f.severity } : {}),
    ...(f.icdCode.trim() ? { icdCode: f.icdCode.trim() } : {}),
  };
}

// ── Tooth ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export function validateTooth(f: { notes?: string; reason?: string }): Errors<'notes' | 'reason'> {
  const errors: Errors<'notes' | 'reason'> = {};
  if ((f.notes ?? '').length > LIMITS.toothNotes) errors.notes = `Keep the notes under ${LIMITS.toothNotes} characters.`;
  const r = (f.reason ?? '').trim();
  if (r.length < LIMITS.amendmentReasonMin) errors.reason = `Enter the reason for this change (at least ${LIMITS.amendmentReasonMin} characters).`;
  else if (r.length > LIMITS.amendmentReasonMax) errors.reason = `Keep the reason under ${LIMITS.amendmentReasonMax} characters.`;
  return errors;
}

// ── Submit helpers (validation first; a failed validation sends NOTHING; a failed request is a message, never a success) ──
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; errors?: Record<string, string> };

export async function submitVisit(
  mode: { kind: 'create'; patientId: string; dentistId: string; appointmentId?: string } | { kind: 'edit'; patientId: string; visit: Record<string, any> },
  form: VisitForm,
  api: { createVisit: (p: string, d: any) => Promise<any>; updateVisit: (p: string, v: string, d: any) => Promise<any> },
  today?: string,
): Promise<Result<any>> {
  const errors = validateVisit(form, { editing: mode.kind === 'edit', today });
  if (hasErrors(errors)) return { ok: false, message: 'Please correct the highlighted fields.', errors: errors as Record<string, string> };
  try {
    if (mode.kind === 'create') return { ok: true, value: await api.createVisit(mode.patientId, buildVisitCreate(form, mode.dentistId, mode.appointmentId)) };
    const body = buildVisitUpdate(form, mode.visit);
    if (Object.keys(body).length === 0) return { ok: true, value: mode.visit };                    // nothing changed: nothing sent
    return { ok: true, value: await api.updateVisit(mode.patientId, mode.visit.id, body) };
  } catch (e) {
    return { ok: false, message: describeApiError(e, mode.kind === 'create' ? 'Could not save the visit' : 'Could not update the visit') };
  }
}

export async function submitDiagnosis(
  patientId: string, visitId: string, form: DiagnosisForm,
  api: { addDiagnosis: (p: string, v: string, d: any) => Promise<any> },
): Promise<Result<any>> {
  const errors = validateDiagnosis(form);
  if (hasErrors(errors)) return { ok: false, message: 'Please correct the highlighted fields.', errors: errors as Record<string, string> };
  try { return { ok: true, value: await api.addDiagnosis(patientId, visitId, buildDiagnosis(form)) }; }
  catch (e) { return { ok: false, message: describeApiError(e, 'Could not add the diagnosis') }; }
}

export async function submitTooth<T>(
  patientId: string, fdi: number, data: { condition: string; affectedSurfaces: string[]; notes?: string; reason: string },
  api: { updateTooth: (p: string, f: number, d: any) => Promise<T> },
): Promise<Result<T>> {
  const errors = validateTooth(data);
  if (hasErrors(errors)) return { ok: false, message: 'Please correct the highlighted fields.', errors: errors as Record<string, string> };
  try { return { ok: true, value: await api.updateTooth(patientId, fdi, { ...data, reason: data.reason.trim() }) }; }
  catch (e) { return { ok: false, message: describeApiError(e, 'Could not save the tooth') }; }
}

// ── Prescription ↔ visit ────────────────────────────────────────────────────────────────────────────────────────────
export interface VisitOption { id: string; label: string }
const fmtDate = (v: unknown) => { const s = String(v ?? '').slice(0, 10); return DATE.test(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : 'Unknown date'; };
/** Picker entries for ONE patient's visits (newest first, as the API returns them). */
export function visitOptions(items: Array<Record<string, any>> | null | undefined): VisitOption[] {
  return (items ?? []).filter((v) => v?.id).map((v) => ({ id: v.id, label: `${fmtDate(v.visitDate)}${v.chiefComplaint ? ` · ${String(v.chiefComplaint).slice(0, 60)}` : ''}` }));
}
/** The visit a prescription is linked to: only an id that belongs to the loaded list of THIS patient's visits; anything else means "no visit". */
export function linkedVisitId(selected: string | null | undefined, options: VisitOption[]): string | undefined {
  return selected && options.some((o) => o.id === selected) ? selected : undefined;
}
