'use client';
import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { patientsApi } from '@/lib/api';
import { DocumentUploader } from '@/components/documents/DocumentUploader';
import { DocumentGallery }  from '@/components/documents/DocumentGallery';
import { PatientDocument }  from '@/components/documents/types';
import { ErrorState } from '@/components/ui/error-state';
import { useAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';

export default function DocumentsPage() {
  const { id: patientId } = useParams<{ id: string }>();

  const { user } = useAuth();
  const canWrite = hasPermission(user?.role, 'documents:write');

  const [patient,  setPatient]  = useState<any>(null);
  const [patientError, setPatientError] = useState<unknown>(undefined);
  const [total,    setTotal]    = useState(0);
  const [uploadedName, setUploadedName] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [showUpload, setShowUpload] = useState(false);

  const loadPatient = () => {
    setPatientError(undefined);
    patientsApi.findOne(patientId).then(setPatient).catch((e: unknown) => setPatientError(e ?? new Error('Request failed')));
  };
  useEffect(loadPatient, [patientId]);

  const handleUploaded = (doc: PatientDocument) => {
    setUploadedName(doc.fileName);
    setRefreshKey(k => k + 1); // reload the gallery from the server so the list is the truth, not a local guess
    setShowUpload(false);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-slate-500">
        <Link href="/patients" className="hover:text-slate-700">Patients</Link>
        <span>/</span>
        <Link href={`/patients/${patientId}/ehr`} className="hover:text-slate-700">
          {patient?.fullName ?? '…'}
        </Link>
        <span>/</span>
        <span className="text-slate-800 font-medium">Documents</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div>
          <h1 className="font-display text-display text-foreground">Documents</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {patient?.fullName}
            {total > 0 ? ` · ${total} file${total !== 1 ? 's' : ''}` : ''}
          </p>
        </div>

        {/* Mobile: Upload is a full-width primary action on top, the two links share the next row; sm+: one row as before */}
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          {/* Quick links to other patient tabs */}
          <Link
            href={`/patients/${patientId}/ehr`}
            className="flex-1 sm:flex-none flex items-center justify-center min-h-[44px] sm:min-h-0 px-3 py-2.5 sm:py-2 text-center text-xs text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-50"
          >
            EHR Chart
          </Link>
          <Link
            href={`/patients/${patientId}/prescriptions`}
            className="flex-1 sm:flex-none flex items-center justify-center min-h-[44px] sm:min-h-0 px-3 py-2.5 sm:py-2 text-center text-xs text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-50"
          >
            Prescriptions
          </Link>
          {canWrite && <button
            type="button"
            aria-expanded={showUpload}
            onClick={() => { setUploadedName(''); setShowUpload(s => !s); }}
            className="order-first sm:order-none w-full sm:w-auto justify-center flex items-center gap-2 min-h-[44px] sm:min-h-0 px-4 py-2.5 sm:py-2 text-sm font-medium text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
            </svg>
            {showUpload ? 'Cancel' : 'Upload'}
          </button>}
        </div>
      </div>

      {patientError !== undefined && (
        <ErrorState error={patientError} title="Could not load the patient" compact onRetry={loadPatient} />
      )}

      {!canWrite && (
        <p role="note" className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600">
          View only: your role can open documents but not upload, edit or delete them.
        </p>
      )}

      {uploadedName && (
        <p role="status" className="rounded-xl border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-800">
          Uploaded “{uploadedName}”.
        </p>
      )}

      {/* Storage stats strip */}
      <StorageStrip total={total} />

      {/* Upload panel */}
      {canWrite && showUpload && (
        <DocumentUploader
          patientId={patientId}
          onUploaded={handleUploaded}
        />
      )}

      {/* Gallery — passes newly uploaded docs as initialDocs so they appear immediately */}
      <DocumentGallery
        patientId={patientId}
        onTotalChange={setTotal}
        canWrite={canWrite}
        refreshKey={refreshKey}
      />
    </div>
  );
}

// ── Storage strip ──────────────────────────────────────────────────────────────

function StorageStrip({ total }: { total: number }) {
  const types = [
    { label: 'X-Ray',    icon: '🦷', color: 'bg-blue-500'   },
    { label: 'Reports',  icon: '📋', color: 'bg-purple-500' },
    { label: 'Rx',       icon: '💊', color: 'bg-green-500'  },
    { label: 'Lab',      icon: '🔬', color: 'bg-orange-500' },
    { label: 'Photos',   icon: '📸', color: 'bg-pink-500'   },
    { label: 'Other',    icon: '📄', color: 'bg-slate-400'  },
  ];

  return (
    <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
      {types.map(t => (
        <div key={t.label} className="bg-white rounded-xl border border-slate-200 px-3 py-3 flex items-center gap-2">
          <span className="text-xl">{t.icon}</span>
          <div>
            <p className="text-xs text-slate-500">{t.label}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
