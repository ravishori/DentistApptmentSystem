'use client';
import React, { useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ehrApi, patientsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDentist } from '@/lib/utils';
import { hasPermission } from '@/lib/permissions';
import { canViewClinical, canWriteClinical, NO_CLINICAL_ACCESS } from '@/lib/ehr';
import { DentalChart } from '@/components/dental-chart/DentalChart';
import { DentalChart as ChartType } from '@/components/dental-chart/types';
import { QueryBoundary } from '@/components/ui/query-boundary';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { VisitDialog } from '@/components/ehr/visit-dialog';
import { DiagnosisDialog } from '@/components/ehr/diagnosis-dialog';

export default function EhrPage() {
  const { id: patientId } = useParams<{ id: string }>();
  const { user } = useAuth();
  // Clinical records are dentist-only (SEC-02). Other roles get an explanation and NO request is made (the API would answer 403).
  if (!canViewClinical(user?.role)) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <div role="alert" className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="font-display text-xl text-foreground">Clinical records</h1>
          <p className="mt-2 text-sm text-slate-600">{NO_CLINICAL_ACCESS}</p>
          <Link href="/patients" className="mt-4 inline-block text-sm font-medium text-blue-600 hover:underline">Back to patients</Link>
        </div>
      </div>
    );
  }
  return <EhrContent patientId={patientId} role={user?.role} userId={user?.id ?? ''} />;
}

function EhrContent({ patientId, role, userId }: { patientId: string; role?: string; userId: string }) {
  const qc = useQueryClient();
  const canWrite = canWriteClinical(role);
  const [page, setPage] = useState(1);
  const params = useSearchParams();
  const [activeTab, setActiveTab] = useState<'chart' | 'timeline'>(params?.get('tab') === 'timeline' ? 'timeline' : 'chart');   // deep link: ?tab=timeline
  const [visitDialog, setVisitDialog] = useState<null | 'new' | Record<string, any>>(null);
  const [diagnosisFor, setDiagnosisFor] = useState<string | null>(null);

  const patient  = useQuery({ queryKey: ['patient', patientId], queryFn: () => patientsApi.findOne(patientId) });
  const chart    = useQuery({ queryKey: ['ehr-chart', patientId], queryFn: () => ehrApi.getChart(patientId) as Promise<ChartType> });
  const timeline = useQuery({ queryKey: ['ehr-timeline', patientId, page], queryFn: () => ehrApi.getTimeline(patientId, page, 10), placeholderData: (prev: any) => prev });

  // After a save: refetch the timeline and the prescription visit list; REJECTS if the refetch fails so the caller does not claim a fresh view.
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ['ehr-timeline', patientId] }, { throwOnError: true }),
    qc.invalidateQueries({ queryKey: ['ehr-visits', patientId] }),
  ]);

  const totalPages = timeline.data?.pages ?? 1;
  // The patient could not be loaded (not found, other clinic, server error): offer nothing that acts on that patient.
  const patientFailed = patient.data === undefined && patient.isError;
  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <nav className="flex items-center gap-2 text-sm text-slate-500">
        <Link href="/patients" className="hover:text-slate-700">Patients</Link>
        <span>/</span>
        <Link href={`/patients/${patientId}/ehr`} className="hover:text-slate-700">{patient.data?.fullName ?? 'Patient'}</Link>
        <span>/</span>
        <span className="text-slate-800 font-medium">EHR</span>
      </nav>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {patient.data === undefined && patient.isError ? (
            <ErrorState compact title="Could not load the patient" error={patient.error} onRetry={() => { void patient.refetch(); }} retrying={patient.isFetching} />
          ) : patient.data === undefined ? (
            <Skeleton className="h-10 w-64" aria-busy="true" />
          ) : (
            <>
              <h1 className="font-display text-display text-foreground">{patient.data.fullName}</h1>
              <p className="text-sm text-slate-500 mt-0.5">
                {patient.data.age ? `${patient.data.age} yrs · ` : ''}
                {patient.data.gender ? `${patient.data.gender.charAt(0).toUpperCase() + patient.data.gender.slice(1)} · ` : ''}
                {patient.data.patientCode}
              </p>
            </>
          )}
        </div>
        <div className="flex gap-2">
          {!patientFailed && canWrite && <Button type="button" onClick={() => setVisitDialog('new')}>New visit</Button>}
          {!patientFailed && hasPermission(role, 'plans:read') && <Link href={`/treatments?patientId=${patientId}`} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50">Treatment plans</Link>}
          {!patientFailed && <Link href={`/patients/${patientId}/prescriptions`} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors">Prescriptions</Link>}
        </div>
      </div>

      {!patientFailed && (
      <div role="tablist" aria-label="EHR sections" className="flex gap-1 bg-slate-100 p-1 rounded-xl w-fit max-w-full overflow-x-auto">
        {(['chart', 'timeline'] as const).map(tab => (
          <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} onClick={() => setActiveTab(tab)}
            className={`px-5 py-2 text-sm font-medium rounded-lg transition-all ${activeTab === tab ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
            {tab === 'chart' ? 'Dental Chart' : 'Visit Timeline'}
          </button>
        ))}
      </div>
      )}

      {!patientFailed && activeTab === 'chart' && (
        <QueryBoundary query={chart} errorTitle="Could not load the dental chart" isEmpty={(c) => !c?.teeth?.length}
          empty={<div role="status" className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">No dental chart data is available for this patient yet.</div>}
          loading={<Skeleton className="h-64 w-full" aria-busy="true" />}>
          {(c) => <DentalChart key={c.id} patientId={patientId} chart={c} readOnly={!canWrite} onChartUpdated={(u) => qc.setQueryData(['ehr-chart', patientId], u)} />}
        </QueryBoundary>
      )}

      {!patientFailed && activeTab === 'timeline' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-500">{timeline.data ? `${timeline.data.total ?? 0} visit${timeline.data.total === 1 ? '' : 's'}` : ''}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => { void timeline.refetch(); }} disabled={timeline.isFetching}>Refresh</Button>
          </div>
          <QueryBoundary query={timeline} errorTitle="Could not load the visit timeline" isEmpty={(t) => !t?.items?.length}
            empty={
              <div className="text-center py-16 text-slate-500">
                <p className="font-medium">No visits recorded yet</p>
                {canWrite && <p className="mt-1 text-sm">Use “New visit” to record the first one.</p>}
              </div>
            }
            loading={<Skeleton className="h-40 w-full" aria-busy="true" />}>
            {(t) => (
              <>
                {t.items.map((visit: any, i: number) => (
                  <VisitCard key={visit.id} visit={visit} isFirst={i === 0} patientId={patientId} canWrite={canWrite}
                    onEdit={() => setVisitDialog(visit)} onAddDiagnosis={() => setDiagnosisFor(visit.id)} />
                ))}
                {totalPages > 1 && (
                  <div className="flex justify-center gap-2 pt-2">
                    <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-slate-50">← Prev</button>
                    <span className="px-3 py-1.5 text-sm text-slate-500">{page} / {totalPages}</span>
                    <button type="button" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-slate-50">Next →</button>
                  </div>
                )}
              </>
            )}
          </QueryBoundary>
        </div>
      )}

      {canWrite && visitDialog && (
        <VisitDialog patientId={patientId} dentistId={userId} visit={visitDialog === 'new' ? undefined : visitDialog}
          onClose={() => setVisitDialog(null)} onSaved={async () => { setActiveTab('timeline'); setPage(1); await refresh(); }} />
      )}
      {canWrite && diagnosisFor && (
        <DiagnosisDialog patientId={patientId} visitId={diagnosisFor} onClose={() => setDiagnosisFor(null)} onSaved={refresh} />
      )}
    </div>
  );
}

function VisitCard({ visit, isFirst, patientId, canWrite, onEdit, onAddDiagnosis }: {
  visit: any; isFirst: boolean; patientId: string; canWrite: boolean; onEdit: () => void; onAddDiagnosis: () => void;
}) {
  const [expanded, setExpanded] = useState(isFirst);

  const date = new Date(visit.visitDate).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <button
        onClick={() => setExpanded(e => !e)}
        className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-slate-50 transition-colors"
      >
        <div className="flex items-center gap-4">
          <div className="w-10 h-10 bg-blue-50 rounded-xl flex items-center justify-center flex-shrink-0">
            <svg className="w-5 h-5 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </div>
          <div>
            <p className="font-semibold text-slate-800">{date}</p>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatDentist(visit.dentist?.fullName)}
              {visit.chiefComplaint ? ` · ${visit.chiefComplaint}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {visit.diagnoses?.length > 0 && (
            <span className="text-xs bg-red-50 text-red-600 px-2 py-0.5 rounded-full font-medium">
              {visit.diagnoses.length} Dx
            </span>
          )}
          {visit.prescriptions?.length > 0 && (
            <span className="text-xs bg-green-50 text-green-600 px-2 py-0.5 rounded-full font-medium">
              {visit.prescriptions.length} Rx
            </span>
          )}
          <svg
            className={`w-4 h-4 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-100 px-5 py-4 space-y-4">
          {visit.chiefComplaint && (
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Chief Complaint</p>
              <p className="text-sm text-slate-700">{visit.chiefComplaint}</p>
            </div>
          )}
          {/* Clinical notes */}
          {visit.clinicalNotes && (
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Clinical Notes</p>
              <p className="text-sm text-slate-700">{visit.clinicalNotes}</p>
            </div>
          )}

          {/* Diagnoses */}
          {visit.diagnoses?.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Diagnoses</p>
              <div className="space-y-1.5">
                {visit.diagnoses.map((d: any) => (
                  <div key={d.id} className="flex items-start gap-2 text-sm">
                    <span className="mt-0.5 w-1.5 h-1.5 rounded-full bg-red-400 flex-shrink-0" />
                    <span className="text-slate-700">{d.description}</span>
                    {d.toothFdi && (
                      <span className="text-xs text-slate-400">(Tooth {d.toothFdi})</span>
                    )}
                    {d.icdCode && <span className="text-xs text-slate-400">{d.icdCode}</span>}
                    {d.severity && (
                      <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${
                        d.severity === 'severe' ? 'bg-red-100 text-red-700' :
                        d.severity === 'moderate' ? 'bg-orange-100 text-orange-700' :
                        'bg-yellow-100 text-yellow-700'
                      }`}>{d.severity}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Prescriptions */}
          {visit.prescriptions?.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Prescriptions</p>
              <div className="space-y-1">
                {visit.prescriptions.map((rx: any) => (
                  <div key={rx.id} className="flex items-center justify-between text-sm bg-slate-50 rounded-lg px-3 py-2">
                    <span className="text-slate-700">
                      {rx.items?.length} medicine{rx.items?.length !== 1 ? 's' : ''}
                    </span>
                    <span className="text-xs text-slate-400">
                      Rx# {rx.id.slice(-8).toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Vitals */}
          {visit.vitalSigns && Object.keys(visit.vitalSigns).length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Vitals</p>
              <div className="flex flex-wrap gap-3">
                {visit.vitalSigns.bloodPressureSystolic && (
                  <span className="text-xs bg-purple-50 text-purple-700 px-2 py-1 rounded-lg">
                    BP {visit.vitalSigns.bloodPressureSystolic}/{visit.vitalSigns.bloodPressureDiastolic}
                  </span>
                )}
                {visit.vitalSigns.pulse && (
                  <span className="text-xs bg-red-50 text-red-700 px-2 py-1 rounded-lg">
                    Pulse {visit.vitalSigns.pulse} bpm
                  </span>
                )}
                {visit.vitalSigns.temperature && (
                  <span className="text-xs bg-orange-50 text-orange-700 px-2 py-1 rounded-lg">
                    Temp {visit.vitalSigns.temperature}°C
                  </span>
                )}
              </div>
            </div>
          )}

          {canWrite && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              <Button type="button" size="sm" variant="outline" onClick={onEdit}>Edit visit</Button>
              <Button type="button" size="sm" variant="outline" onClick={onAddDiagnosis}>Add diagnosis</Button>
              <Link href={`/patients/${patientId}/prescriptions?visit=${visit.id}&new=1`} className="inline-flex items-center rounded-lg border border-input px-3 py-1.5 text-sm font-medium hover:bg-accent">Write prescription</Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
