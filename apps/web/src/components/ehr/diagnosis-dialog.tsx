'use client';
import { useRef, useState } from 'react';
import { ehrApi } from '@/lib/api';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/appointments/dialog-shell';
import { ALL_FDI, LIMITS, SEVERITIES, emptyDiagnosisForm, submitDiagnosis, validateDiagnosis, type DiagnosisForm } from '@/lib/ehr';

const SELECT = 'flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground aria-[invalid=true]:border-destructive';

/** Adds one diagnosis to a visit. Fields mirror the API DTO exactly (description required; tooth, severity and ICD code optional). */
export function DiagnosisDialog({ patientId, visitId, onClose, onSaved, initial }: {
  patientId: string; visitId: string; onClose: () => void; onSaved: () => void | Promise<unknown>;
  initial?: { form?: DiagnosisForm; submitted?: boolean; serverError?: string };   // test seam
}) {
  const [form, setForm] = useState<DiagnosisForm>(initial?.form ?? emptyDiagnosisForm());
  const [submitted, setSubmitted] = useState(initial?.submitted ?? false);
  const [serverError, setServerError] = useState<string | null>(initial?.serverError ?? null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const shown = submitted ? validateDiagnosis(form) : {};
  const set = (k: keyof DiagnosisForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    setSubmitted(true); setServerError(null);
    inFlight.current = true; setSaving(true);
    try {
      const r = await submitDiagnosis(patientId, visitId, form, ehrApi);
      if (!r.ok) { if (!r.errors) setServerError(r.message); return; }
      try { await onSaved(); } catch { /* saved; the refreshed list shows its own error state */ }
      onClose();
    } finally { inFlight.current = false; setSaving(false); }
  };

  return (
    <DialogShell title="Add diagnosis" description="Record a diagnosis for this visit." onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate aria-label="Add diagnosis">
        <FormField label="Diagnosis" required error={shown.description}>
          <Input value={form.description} onChange={set('description')} maxLength={LIMITS.description} placeholder="e.g. Dental caries" />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Tooth (FDI)" error={shown.fdiNumber}>
            <select value={form.fdiNumber} onChange={set('fdiNumber')} className={SELECT}>
              <option value="">No specific tooth</option>
              {ALL_FDI.map((n) => <option key={n} value={String(n)}>{n}</option>)}
            </select>
          </FormField>
          <FormField label="Severity" error={shown.severity}>
            <select value={form.severity} onChange={set('severity')} className={SELECT}>
              <option value="">Not specified</option>
              {SEVERITIES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>
          </FormField>
        </div>
        <FormField label="ICD code" hint="Optional, e.g. K02.1" error={shown.icdCode}>
          <Input value={form.icdCode} onChange={set('icdCode')} maxLength={LIMITS.icdCode} />
        </FormField>
        {serverError && <Alert variant="destructive" title="Not saved">{serverError}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" loading={saving}>Add diagnosis</Button>
        </div>
      </form>
    </DialogShell>
  );
}
