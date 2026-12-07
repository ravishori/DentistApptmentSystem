'use client';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { appointmentsApi } from '@/lib/api';
import { createSubmitGuard } from '@/lib/api-error';
import { applyStatusChange } from '@/lib/appointment-status-flow';
import { nextStatusSteps, STATUS_STEP_LABEL, stepNeedsConfirmation, type StatusStep } from '@/lib/appointment-rules';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { DialogShell, ApptSummary } from './dialog-shell';

/**
 * Day-of-visit buttons for one appointment: Confirm, Start visit, Complete, No-show, offered only where the API's transition
 * table allows them and only to roles with appointments:write (`canWrite`). The API stays the authority: a refusal is shown and the
 * list refreshed by the caller. `busy` disables every button while a status request is in flight. No-show asks first.
 */
export function StatusActions({ appt, canWrite, busy = false, onStep, onAskNoShow, compact = false }: {
  appt: any; canWrite: boolean; busy?: boolean;
  onStep: (id: string, status: StatusStep) => void;
  onAskNoShow: (appt: any) => void;
  compact?: boolean;
}) {
  if (!canWrite) return null;
  const who = appt?.patient?.fullName ?? 'appointment';
  return (
    <>
      {nextStatusSteps(appt?.status).map((step) => {
        const primary = step === 'in_progress';
        const variant = step === 'completed' ? 'success' : step === 'no_show' ? 'outline' : primary ? 'default' : 'outline';
        return (
          <Button
            key={step} type="button" size="sm" variant={variant as any} disabled={busy}
            className={`h-8 text-xs ${compact ? 'px-2.5' : 'flex-1'} ${step === 'no_show' ? 'border-destructive/40 text-destructive' : ''}`}
            aria-label={`${STATUS_STEP_LABEL[step]} ${who}`}
            data-step={step}
            onClick={() => (stepNeedsConfirmation(step) ? onAskNoShow(appt) : onStep(appt.id, step))}
          >
            {STATUS_STEP_LABEL[step]}
          </Button>
        );
      })}
    </>
  );
}

/** Confirmation for marking a no-show (it cannot be undone from the UI). */
export function NoShowDialog({ appt, onClose }: { appt: any; onClose: () => void }) {
  const qc = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const guard = useRef<ReturnType<typeof createSubmitGuard>>();   // synchronous: state-based guards miss clicks that land in the same tick
  if (!guard.current) guard.current = createSubmitGuard();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void guard.current!.run(async () => {
      setServerError(null); setPending(true);
      try {
        const r = await applyStatusChange({ update: appointmentsApi.updateStatus, invalidate: (key) => qc.invalidateQueries({ queryKey: [key] }) }, appt.id, 'no_show', 'Could not mark the appointment as a no-show');
        if (r.ok) { toast.success('Marked as no-show'); onClose(); } else setServerError(r.message);
      } finally { setPending(false); }
    });
  };
  return (
    <DialogShell title="Mark as no-show?" description="Use this when the patient did not arrive. It cannot be undone from here." onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ApptSummary appt={appt} />
        {serverError && <Alert variant="destructive" title="Not updated">{serverError}</Alert>}
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={pending}>Keep appointment</Button>
          <Button type="submit" variant="destructive" className="flex-1" loading={pending}>Mark no-show</Button>
        </div>
      </form>
    </DialogShell>
  );
}
