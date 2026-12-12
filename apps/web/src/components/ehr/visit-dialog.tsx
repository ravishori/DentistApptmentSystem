'use client';
import { useRef, useState } from 'react';
import { ehrApi } from '@/lib/api';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/appointments/dialog-shell';
import { LIMITS, emptyVisitForm, localDate, submitVisit, validateVisit, visitFormFrom, type VisitForm } from '@/lib/ehr';

/**
 * Create (visit date, complaint, notes) or edit (complaint, notes; the date of an existing visit is fixed) a visit.
 * Opened only for dentists (treatments:write); the API enforces that. Validation runs before any request; a double
 * submit sends one request; a failure stays in the dialog with the form intact.
 */
export function VisitDialog({ patientId, dentistId, visit, onClose, onSaved, initial }: {
  patientId: string; dentistId: string; visit?: Record<string, any>; onClose: () => void; onSaved: () => void | Promise<unknown>;
  initial?: { form?: VisitForm; submitted?: boolean; serverError?: string };   // test seam
}) {
  const editing = !!visit;
  const [form, setForm] = useState<VisitForm>(initial?.form ?? (visit ? visitFormFrom(visit) : emptyVisitForm()));
  const [submitted, setSubmitted] = useState(initial?.submitted ?? false);
  const [serverError, setServerError] = useState<string | null>(initial?.serverError ?? null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const errors = validateVisit(form, { editing });
  const shown = submitted ? errors : {};
  const set = (k: keyof VisitForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    setSubmitted(true); setServerError(null);
    inFlight.current = true; setSaving(true);
    try {
      const r = await submitVisit(editing ? { kind: 'edit', patientId, visit: visit! } : { kind: 'create', patientId, dentistId }, form, ehrApi);
      if (!r.ok) { if (!r.errors) setServerError(r.message); return; }
      try { await onSaved(); } catch { /* the save succeeded; the refreshed list shows its own error state */ }
      onClose();
    } finally { inFlight.current = false; setSaving(false); }
  };

  return (
    <DialogShell title={editing ? 'Edit visit' : 'New visit'} description={editing ? 'Update the complaint and clinical notes.' : 'Record a clinical visit for this patient.'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate aria-label={editing ? 'Edit visit' : 'New visit'}>
        <FormField label="Visit date" required error={shown.visitDate} hint={editing ? 'The date of an existing visit cannot be changed.' : undefined}>
          <Input type="date" value={form.visitDate} onChange={set('visitDate')} max={localDate()} disabled={editing} />
        </FormField>
        <FormField label="Chief complaint" error={shown.chiefComplaint}>
          <Input value={form.chiefComplaint} onChange={set('chiefComplaint')} maxLength={LIMITS.chiefComplaint} placeholder="e.g. Pain in lower right molar" />
        </FormField>
        <FormField label="Clinical notes" error={shown.clinicalNotes}>
          <Textarea value={form.clinicalNotes} onChange={set('clinicalNotes')} maxLength={LIMITS.clinicalNotes} rows={5} placeholder="Findings, procedure, advice…" />
        </FormField>
        {serverError && <Alert variant="destructive" title="Not saved">{serverError}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" loading={saving}>{editing ? 'Save changes' : 'Save visit'}</Button>
        </div>
      </form>
    </DialogShell>
  );
}
