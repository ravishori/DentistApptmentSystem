'use client';
import React, { useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { prescriptionsApi, patientsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { canViewClinical, canWriteClinical, NO_CLINICAL_ACCESS } from '@/lib/ehr';
import { PrescriptionBuilder } from '@/components/prescriptions/PrescriptionBuilder';
import { PrescriptionPreview } from '@/components/prescriptions/PrescriptionPreview';
import { VisitPicker } from '@/components/ehr/visit-picker';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';

export default function PrescriptionsPage() {
  const { id: patientId } = useParams<{ id: string }>();
  const { user } = useAuth();
  // Prescriptions are clinical records (SEC-02): dentist-only. Other roles get an explanation and NO request is made.
  if (!canViewClinical(user?.role)) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <div role="alert" className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="font-display text-xl text-foreground">Prescriptions</h1>
          <p className="mt-2 text-sm text-slate-600">{NO_CLINICAL_ACCESS}</p>
          <Link href="/patients" className="mt-4 inline-block text-sm font-medium text-blue-600 hover:underline">Back to patients</Link>
        </div>
      </div>
    );
  }
  return <PrescriptionsContent patientId={patientId} canWrite={canWriteClinical(user?.role)} />;
}

function PrescriptionsContent({ patientId, canWrite }: { patientId: string; canWrite: boolean }) {
  const qc = useQueryClient();
  const params = useSearchParams();
  const [page, setPage] = useState(1);
  // Arriving from a visit card (?visit=<id>&new=1) opens the builder already linked to that visit.
  const [showBuilder, setShowBuilder] = useState(canWrite && params?.get('new') === '1');
  const [visitId, setVisitId] = useState(params?.get('visit') ?? '');

  const patient = useQuery({ queryKey: ['patient', patientId], queryFn: () => patientsApi.findOne(patientId) });
  const rx = useQuery({ queryKey: ['prescriptions', patientId, page], queryFn: () => prescriptionsApi.list(patientId, page, 10), placeholderData: (prev: any) => prev });
  const rxList: any[] = rx.data?.items ?? [];
  const total: number = rx.data?.total ?? 0;

  const handleCreated = () => {
    setShowBuilder(false); setVisitId('');
    void qc.invalidateQueries({ queryKey: ['prescriptions', patientId] });
    // the visit timeline shows Rx counts per visit: refresh it
    void qc.invalidateQueries({ queryKey: ['ehr-timeline', patientId] });
    void qc.invalidateQueries({ queryKey: ['ehr-visits', patientId] });
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      <nav className="flex items-center gap-2 text-sm text-slate-500">
        <Link href="/patients" className="hover:text-slate-700">Patients</Link>
        <span>/</span>
        <Link href={`/patients/${patientId}/ehr`} className="hover:text-slate-700">{patient.data?.fullName ?? 'Patient'}</Link>
        <span>/</span>
        <Link href={`/patients/${patientId}/ehr`} className="hover:text-slate-700">EHR</Link>
        <span>/</span>
        <span className="text-slate-800 font-medium">Prescriptions</span>
      </nav>

      <div className="flex items-start justify-between">
        <div>
          <h1 className="font-display text-display text-foreground">Prescriptions</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {patient.data?.fullName}{rx.data ? ` · ${total} prescription${total !== 1 ? 's' : ''}` : ''}
          </p>
        </div>
        {canWrite && !showBuilder && (
          <button type="button" onClick={() => setShowBuilder(true)} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors">
            New Prescription
          </button>
        )}
      </div>

      {canWrite && showBuilder && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <VisitPicker patientId={patientId} value={visitId} onChange={setVisitId} />
          </div>
          <PrescriptionBuilder patientId={patientId} visitId={visitId || undefined} onCreated={handleCreated} onCancel={() => setShowBuilder(false)} />
        </div>
      )}

      {rx.data === undefined && rx.isError ? (
        <ErrorState title="Could not load prescriptions" error={rx.error} onRetry={() => { void rx.refetch(); }} retrying={rx.isFetching} />
      ) : rx.data === undefined ? (
        <Skeleton className="h-32 w-full" aria-busy="true" />
      ) : rxList.length === 0 && !showBuilder ? (
        <div className="text-center py-16 text-slate-400">
          <p className="font-medium">No prescriptions yet</p>
          {canWrite && <button type="button" onClick={() => setShowBuilder(true)} className="mt-3 text-sm text-blue-600 hover:text-blue-700 font-medium">Create first prescription →</button>}
        </div>
      ) : (
        <div className="space-y-4">
          {rxList.map(r => (
            <PrescriptionPreview key={r.id} patientId={patientId} prescription={r} />
          ))}
        </div>
      )}

      {/* Pagination */}
      {total > 10 && (
        <div className="flex justify-center gap-2 pt-2">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-slate-50"
          >← Prev</button>
          <span className="px-3 py-1.5 text-sm text-slate-500">
            {page} / {Math.ceil(total / 10)}
          </span>
          <button
            onClick={() => setPage(p => p + 1)}
            disabled={page >= Math.ceil(total / 10)}
            className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-slate-50"
          >Next →</button>
        </div>
      )}
    </div>
  );
}
