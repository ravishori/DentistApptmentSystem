'use client';
import { useReducer, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { patientsApi } from '@/lib/api';
import { createSubmitGuard } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import {
  BLOOD_GROUPS, bloodGroupClearable, bloodGroupLabel, clinicalFormFrom, clinicalLocks, initialProfileState, profileReducer,
  refreshPatient, submitClinicalForm, type ProfileState,
} from '@/lib/clinical-profile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Clinical profile (blood group, allergies, medical history). Rendered only for roles holding treatments:read; editable
 * only with treatments:write. The API returns these fields and accepts changes only for those permissions, so this gate
 * is a convenience, not the control. All state transitions live in `profileReducer` / `submitClinicalForm`
 * (lib/clinical-profile.ts), which the tests drive directly. `onSaved` (refetch) and `initialState` are test seams.
 * Only changed fields are sent; a list containing an entry with a comma is read-only (it cannot be re-submitted without
 * being split); a recorded blood group cannot be cleared (the API has no clear value).
 */
export function ClinicalProfile({ patient, role, onSaved, initialEditing = false, initialState }: {
  patient: Record<string, any> | undefined; role: string | undefined; onSaved?: () => void | Promise<unknown>;
  initialEditing?: boolean; initialState?: Partial<ProfileState>;
}) {
  const qc = useQueryClient();
  const [state, dispatch] = useReducer(profileReducer, patient, (p) => ({ ...initialProfileState(p), editing: initialEditing, ...initialState }));
  const guard = useRef<ReturnType<typeof createSubmitGuard>>();
  if (!guard.current) guard.current = createSubmitGuard();

  if (!patient || !hasPermission(role, 'treatments:read')) return null;
  const canEdit = hasPermission(role, 'treatments:write');
  const view = clinicalFormFrom(patient);
  const locks = clinicalLocks(patient);
  const clearable = bloodGroupClearable(patient);
  const refresh = onSaved ?? (() => refreshPatient(qc, patient.id));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitClinicalForm({ guard: guard.current!, patient: patient as Record<string, unknown> & { id: string }, getForm: () => state.form, update: patientsApi.update, refresh, dispatch });
  };

  return (
    <section aria-label="Clinical profile" className="rounded-xl border border-slate-100 p-3 space-y-2 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-900">Clinical Profile</h3>
        {canEdit && !state.editing && (
          <Button type="button" size="sm" variant="outline" onClick={() => dispatch({ type: 'edit', patient })}>Edit</Button>
        )}
      </div>
      {state.notice && <p role="status" className="text-xs text-amber-700">{state.notice}</p>}
      {!state.editing || !canEdit ? (
        <dl className="space-y-1 text-slate-600">
          <div><dt className="text-[11px] text-slate-400">Blood group</dt><dd>{bloodGroupLabel(patient.bloodGroup) || 'Not recorded'}</dd></div>
          <div><dt className="text-[11px] text-slate-400">Allergies</dt><dd>{view.allergies || 'None recorded'}</dd></div>
          <div><dt className="text-[11px] text-slate-400">Medical history</dt><dd>{view.medicalHistory || 'None recorded'}</dd></div>
        </dl>
      ) : (
        <form onSubmit={submit} className="space-y-2">
          <div>
            <label className="label" htmlFor="cp-blood">Blood group</label>
            <select id="cp-blood" className="input-base w-full" value={state.form.bloodGroup} onChange={(e) => dispatch({ type: 'change', field: 'bloodGroup', value: e.target.value })}>
              <option value="" disabled={!clearable}>Not recorded</option>
              {BLOOD_GROUPS.map((bg) => <option key={bg} value={bg}>{bg}</option>)}
            </select>
            {!clearable && <p className="mt-1 text-[11px] text-slate-400">A recorded blood group cannot be cleared here; it can only be changed to another value.</p>}
          </div>
          <div>
            <label className="label" htmlFor="cp-allergies">Allergies (comma separated)</label>
            <Input id="cp-allergies" value={state.form.allergies} disabled={locks.allergies} onChange={(e) => dispatch({ type: 'change', field: 'allergies', value: e.target.value })} />
            {locks.allergies && <p className="mt-1 text-[11px] text-slate-400">An existing entry contains a comma, so this list cannot be edited here without splitting it.</p>}
          </div>
          <div>
            <label className="label" htmlFor="cp-history">Medical history (comma separated)</label>
            <Input id="cp-history" value={state.form.medicalHistory} disabled={locks.medicalHistory} onChange={(e) => dispatch({ type: 'change', field: 'medicalHistory', value: e.target.value })} />
            {locks.medicalHistory && <p className="mt-1 text-[11px] text-slate-400">An existing entry contains a comma, so this list cannot be edited here without splitting it.</p>}
          </div>
          {state.error && <p role="alert" className="text-xs text-red-600">{state.error}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" className="flex-1" onClick={() => dispatch({ type: 'cancel' })}>Cancel</Button>
            <Button type="submit" size="sm" className="flex-1" loading={state.saving}>Save</Button>
          </div>
        </form>
      )}
    </section>
  );
}
