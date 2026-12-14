'use client';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ehrApi } from '@/lib/api';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { linkedVisitId, visitOptions, type VisitOption } from '@/lib/ehr';

/** Query key shared with the EHR timeline so a new visit appears here without a reload. */
export const patientVisitsKey = (patientId: string) => ['ehr-visits', patientId] as const;

/**
 * Visit picker for the prescription builder: lists THIS patient's recent visits (the EHR timeline endpoint is scoped to
 * the patient and clinic by the API) and reports the choice. "No visit" is always available; a failed load is an error
 * with retry (never an empty list). Rendered only for roles that may read clinical records.
 */
export function VisitPicker({ patientId, value, onChange }: { patientId: string; value: string; onChange: (visitId: string) => void }) {
  const q = useQuery({ queryKey: patientVisitsKey(patientId), queryFn: () => ehrApi.getTimeline(patientId, 1, 50), enabled: !!patientId });
  const loaded = q.data !== undefined;
  const options: VisitOption[] = visitOptions(q.data?.items);
  const effective = linkedVisitId(value, options) ?? '';
  // A visit id that is not one of THIS patient's visits (stale or tampered link) is dropped, never sent with the prescription.
  useEffect(() => { if (loaded && value && !effective) onChange(''); }, [loaded, value, effective, onChange]);
  if (q.data === undefined && q.isError) return <ErrorState compact title="Could not load visits" error={q.error} onRetry={() => { void q.refetch(); }} retrying={q.isFetching} />;
  if (q.data === undefined) return <Skeleton className="h-10 w-full" aria-busy="true" />;
  return (
    <div className="space-y-1.5">
      <label htmlFor="rx-visit" className="label">Link to a visit</label>
      <select id="rx-visit" value={effective} onChange={(e) => onChange(e.target.value)} className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground">
        <option value="">No visit (standalone prescription)</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {options.length === 0 && <p className="text-xs text-muted-foreground">No visits recorded yet. Record a visit in the EHR first to link a prescription to it.</p>}
    </div>
  );
}
