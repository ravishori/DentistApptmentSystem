'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { appointmentsApi, patientsApi, usersApi } from '@/lib/api';
import { describeApiError } from '@/lib/api-error';
import { formatDentist } from '@/lib/utils';
import { buildBookingPayload } from '@/lib/payloads';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { X, Calendar, Clock } from 'lucide-react';
import { ModalBehavior } from '@/components/ui/modal-behavior';
import { PatientPicker } from './patient-picker';
import type { PickablePatient } from '@/lib/patient-picker';
import { prefillView } from '@/lib/booking-entry';
import { useAuth } from '@/lib/auth';

interface Props { onClose: () => void; defaultDate?: string; /** Patient to preselect (booking started from a patient record). Fetched through the clinic-scoped API. */ initialPatientId?: string; /** The link named a patient but the id was unusable; nothing is requested, a notice is shown. */ initialPatientInvalid?: boolean; }

const APPT_TYPES = [
  'consultation', 'cleaning', 'filling', 'extraction',
  'root_canal', 'crown', 'braces', 'followup', 'emergency',
];

export function BookAppointmentModal({ onClose, defaultDate, initialPatientId, initialPatientInvalid }: Props) {
  const qc = useQueryClient();
  const uid = useId();
  const { user } = useAuth();
  const [selectedDentist, setSelectedDentist] = useState('');
  const [selectedDate, setSelectedDate] = useState(defaultDate ?? '');
  const [patient, setPatient] = useState<PickablePatient | null>(null);
  const [patientMissing, setPatientMissing] = useState(false);
  const { register, handleSubmit, formState: { errors } } = useForm();

  // Preselect the patient once. The lookup is the ordinary clinic-scoped GET; if it fails (not found, no access, network) the
  // picker simply stays usable and an inline notice says so. A later manual choice is never overwritten.
  const prefillQ = useQuery({
    queryKey: ['patient', initialPatientId],
    queryFn: () => patientsApi.findOne(initialPatientId as string),
    enabled: !!initialPatientId,
  });
  const prefilled = useRef(false);
  const view = prefillView({ requestedId: initialPatientId, hasPatient: !!patient, alreadyApplied: prefilled.current, isLoading: prefillQ.isLoading, isError: prefillQ.isError, data: prefillQ.data });
  // The picker's search box unmounts when the patient is preselected; hand focus to the next required field (Dentist)
  // instead of letting it fall to <body>. Only when focus really was lost, so a user already typing elsewhere is left alone.
  const focusDentistNext = useRef(false);
  useEffect(() => {
    if (view.apply && !prefilled.current) { prefilled.current = true; focusDentistNext.current = true; setPatient(view.apply); }
  }, [view.apply]);
  useEffect(() => {
    if (!patient || !focusDentistNext.current) return;
    focusDentistNext.current = false;
    const a = document.activeElement;
    if (!a || a === document.body) document.getElementById(`${uid}-dentist`)?.focus();
  }, [patient, uid]);
  const prefillFailed = view.notice === 'failed' || (!!initialPatientInvalid && !initialPatientId && !patient);
  const prefillLoading = view.notice === 'loading';

  const { data: dentists } = useQuery({
    queryKey: ['dentists'],
    queryFn: usersApi.dentists,
  });

  const { data: slots, isLoading: slotsLoading } = useQuery({
    queryKey: ['slots', selectedDentist, selectedDate],
    queryFn: () => appointmentsApi.slots(selectedDentist, selectedDate),
    enabled: !!(selectedDentist && selectedDate),
  });

  const book = useMutation({
    mutationFn: (dto: any) => appointmentsApi.book(dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['appointments'] });
      qc.invalidateQueries({ queryKey: ['dashboard-stats'] });
      toast.success('Appointment booked! WhatsApp confirmation will be sent.');
      onClose();
    },
    onError: (e) => toast.error(describeApiError(e, 'Booking failed')),
  });

  const onSubmit = (data: any) => {
    // double-submit protection: ignore a second submit while the first request is still pending
    if (book.isPending) return;
    if (!patient) { setPatientMissing(true); return; }
    book.mutate(buildBookingPayload({ ...data, patientId: patient.id }, selectedDentist, selectedDate));
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Book Appointment" className="fixed inset-0 z-50 flex items-center justify-center p-4"><ModalBehavior onClose={onClose} />
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" aria-hidden="true" onClick={onClose} />
      <Card className="relative w-full max-w-lg shadow-2xl">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Book Appointment</CardTitle>
            <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600 transition-colors p-1 rounded hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-ring rounded">
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div role="group" aria-labelledby={`${uid}-patient`}>
              <span className="label" id={`${uid}-patient`}>Patient *</span>
              {prefillLoading && <p role="status" className="mb-1 text-xs text-muted-foreground">Loading the selected patient…</p>}
              {prefillFailed && <p role="status" className="mb-1 text-xs text-amber-700">Could not load that patient. Search for them below.</p>}
              <PatientPicker
                value={patient}
                onChange={(p) => { setPatient(p); setPatientMissing(false); }}
                invalid={patientMissing}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor={`${uid}-dentist`}>Dentist *</label>
                <select
                  id={`${uid}-dentist`}
                  className="input-base w-full"
                  value={selectedDentist}
                  onChange={(e) => setSelectedDentist(e.target.value)}
                  required
                >
                  <option value="">Select dentist</option>
                  {/* The API refuses a dentist booking into another dentist's slots (R2-01b), so a dentist is offered only themselves */}
                  {dentists?.filter((d: any) => user?.role !== 'dentist' || d.id === user.id).map((d: any) => (
                    <option key={d.id} value={d.id}>{formatDentist(d.fullName)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-date`}>Date *</label>
                <Input
                  id={`${uid}-date`}
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  required
                  icon={<Calendar className="w-3.5 h-3.5" />}
                />
              </div>
            </div>

            <div>
              <label className="label" htmlFor={`${uid}-slot`}>Time Slot *</label>
              <select
                id={`${uid}-slot`}
                {...register('startTime', { required: true })}
                className="input-base w-full"
              >
                <option value="">
                  {slotsLoading ? 'Loading slots…' : 'Choose a time slot'}
                </option>
                {slots?.map((s: any) => (
                  <option key={s.id} value={s.startTime}>
                    {s.startTime?.slice(0, 5)} – {s.endTime?.slice(0, 5)}
                  </option>
                ))}
              </select>
              {slots?.length === 0 && selectedDentist && selectedDate && !slotsLoading && (
                <p className="text-xs text-orange-500 mt-1">No available slots for this date</p>
              )}
            </div>

            <div>
              <label className="label" htmlFor={`${uid}-type`}>Appointment Type *</label>
              <select
                id={`${uid}-type`}
                {...register('type', { required: true })}
                className="input-base w-full"
              >
                {APPT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="label" htmlFor={`${uid}-complaint`}>Chief Complaint</label>
              <Input
                id={`${uid}-complaint`}
                {...register('chiefComplaint')}
                placeholder="e.g. Toothache upper right (optional)"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button type="button" variant="outline" className="flex-1" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" className="flex-1" loading={book.isPending} disabled={book.isPending}>
                Book Appointment
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
