import Link from 'next/link';
import { bookPatientHref, telHref } from '@/lib/booking-entry';

const ACTION = 'flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 px-3 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-ring sm:min-h-[36px]';

/**
 * Receptionist shortcuts on a patient record. Call needs a dialable phone; Book appointment only for holders of
 * appointments:write (the API refuses booking for everyone else). Documents and Prescriptions are plain links to the existing
 * patient pages, which apply their own access rules.
 */
export function PatientQuickActions({ patientId, phone, canBook }: { patientId: string; phone?: string | null; canBook: boolean }) {
  const tel = telHref(phone);
  return (
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Quick actions">
      {tel && <a href={tel} className={ACTION}>Call</a>}
      {canBook && <Link href={bookPatientHref(patientId)} className={ACTION}>Book appointment</Link>}
      <Link href={`/patients/${patientId}/documents`} className={ACTION}>Documents</Link>
      <Link href={`/patients/${patientId}/prescriptions`} className={ACTION}>Prescriptions</Link>
    </div>
  );
}
