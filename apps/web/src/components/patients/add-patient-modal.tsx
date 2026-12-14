'use client';
import { useId, useState } from 'react';
import { describeApiError } from '@/lib/api-error';
import { normalizePhone } from '@/lib/phone';
import { buildPatientPayload } from '@/lib/payloads';
import { patientsApi } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { ModalBehavior } from '@/components/ui/modal-behavior';
import { patientFormAccess } from '@/lib/permissions';

// ── Add Patient Modal ─────────────────────────────────────────────────────────
export function AddPatientModal({ role, onClose, onSuccess }: { role: string | undefined; onClose: () => void; onSuccess: () => void }) {
  // Blood group is clinical data: only roles holding treatments:write may enter it (the API rejects it otherwise with 403).
  const canEditBlood = patientFormAccess(role).canEnterBloodGroup;
  const [form, setForm] = useState({
    fullName: '', phone: '', email: '', dateOfBirth: '',
    gender: 'MALE', bloodGroup: '', address: '',
  });
  const uid = useId();
  const [saving, setSaving] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;                // double-submit protection
    const phone = normalizePhone(form.phone);
    if (!phone.ok) { setPhoneError(phone.message); return; }
    setSaving(true);
    try {
      await patientsApi.create(buildPatientPayload(form, { allowClinical: canEditBlood }));
      toast.success('Patient added successfully');
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(describeApiError(err, 'Failed to add patient'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Add New Patient" className="fixed inset-0 z-50 flex items-center justify-center p-4"><ModalBehavior onClose={onClose} />
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" aria-hidden="true" onClick={onClose} />
      <Card className="relative w-full max-w-lg shadow-2xl">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Add New Patient</CardTitle>
            <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600 transition-colors focus-visible:ring-2 focus-visible:ring-ring rounded">
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="label" htmlFor={`${uid}-name`}>Full Name *</label>
                <Input id={`${uid}-name`} value={form.fullName} onChange={(e) => set('fullName', e.target.value)}
                  placeholder="Patient full name" required />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-phone`}>Phone *</label>
                <Input id={`${uid}-phone`} value={form.phone} onChange={(e) => { set('phone', e.target.value); setPhoneError(null); }}
                  onBlur={() => { const c = normalizePhone(form.phone); if (!form.phone.trim()) return; if (c.ok) set('phone', c.value); else setPhoneError(c.message); }}
                  placeholder="+91 98765 43210" type="tel" inputMode="tel" autoComplete="off" required
                  error={!!phoneError} aria-describedby={phoneError ? 'add-patient-phone-error' : undefined} />
                {phoneError && <p id="add-patient-phone-error" role="alert" className="mt-1 text-xs text-red-600">{phoneError}</p>}
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-email`}>Email</label>
                <Input id={`${uid}-email`} value={form.email} onChange={(e) => set('email', e.target.value)}
                  type="email" placeholder="patient@email.com" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-dob`}>Date of Birth</label>
                <Input id={`${uid}-dob`} value={form.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)}
                  type="date" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-gender`}>Gender</label>
                <select id={`${uid}-gender`} className="input-base w-full" value={form.gender} onChange={(e) => set('gender', e.target.value)}>
                  <option value="MALE">Male</option>
                  <option value="FEMALE">Female</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              {canEditBlood && (<div>
                <label className="label" htmlFor={`${uid}-blood`}>Blood Group</label>
                <select id={`${uid}-blood`} className="input-base w-full" value={form.bloodGroup} onChange={(e) => set('bloodGroup', e.target.value)}>
                  <option value="">Unknown</option>
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                    <option key={bg} value={bg}>{bg}</option>
                  ))}
                </select>
              </div>)}
              <div className="col-span-2">
                <label className="label" htmlFor={`${uid}-address`}>Address</label>
                <Input id={`${uid}-address`} value={form.address} onChange={(e) => set('address', e.target.value)}
                  placeholder="Street, City, State" />
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <Button type="button" variant="outline" className="flex-1" onClick={onClose}>Cancel</Button>
              <Button type="submit" className="flex-1" loading={saving}>Add Patient</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
