/**
 * Patient drawer quick actions (PFSR C1/D6, web): Call, Book appointment, Documents, Prescriptions, and the booking modal's
 * patient preselection. Server-rendered plus pure-function tests; effects, URL replacement and focus are covered by the
 * mock-browser pass recorded in the tracker (there is no DOM here).
 */
import * as React from 'react';
import { PatientQuickActions } from '@/components/patients/quick-actions';
import { BookAppointmentModal } from '@/components/appointments/book-modal';
import { BOOK_NEW_HREF, bookPatientHref, pathWithoutBookingParams, prefillView, preselectedPatient, readBookingPatientId, shouldOpenBooking, telHref } from '@/lib/booking-entry';
import { buildBookingPayload } from '@/lib/payloads';
import { hasPermission } from '@/lib/permissions';
import { failQueries, html, httpError, newClient, succeedQueries } from './helpers';

const ID = '44444444-4444-4444-8444-444444444444';
const patient = { id: ID, fullName: 'Asha Rao', phone: '+919876543210', patientCode: 'P-0042' };

describe('URL parameter helpers', () => {
  it('book href carries new=1 and an encoded patient id; plain booking href is unchanged', () => {
    expect(bookPatientHref(ID)).toBe(`/appointments?new=1&patientId=${ID}`);
    expect(bookPatientHref('a b&c')).toBe('/appointments?new=1&patientId=a%20b%26c');
    expect(BOOK_NEW_HREF).toBe('/appointments?new=1');
  });
  it.each([[ID, ID], ['  p-1 ', 'p-1'], ['abc123', 'abc123']])('reads a usable id %j', (raw, out) => expect(readBookingPatientId(raw)).toBe(out));
  it.each([[null], [undefined], [''], ['   '], ['../etc'], ['a/b'], ['a b'], ['<script>'], ['x'.repeat(65)], ['a?b=c']])('rejects an unusable id %j', (raw) => expect(readBookingPatientId(raw as never)).toBeNull());
  it('cleanup removes only the booking parameters and keeps unrelated ones', () => {
    expect(pathWithoutBookingParams('/appointments', `new=1&patientId=${ID}`)).toBe('/appointments');
    expect(pathWithoutBookingParams('/appointments', `new=1&patientId=${ID}&utm=x&view=week`)).toBe('/appointments?utm=x&view=week');
    expect(pathWithoutBookingParams('/appointments', 'view=week')).toBe('/appointments?view=week');
    expect(pathWithoutBookingParams('/appointments', '')).toBe('/appointments');
  });
  it('a role without appointments:write never opens the modal, with or without a patient id', () => {
    expect(shouldOpenBooking('1', hasPermission('assistant', 'appointments:write'))).toBe(false);
    expect(shouldOpenBooking('1', hasPermission('receptionist', 'appointments:write'))).toBe(true);
  });
});

describe('telHref', () => {
  it.each([['+91 98765-43210', 'tel:+919876543210'], ['098765 43210', 'tel:09876543210'], ['(+44) 20 7946 0958', 'tel:+442079460958']])('%j → %s', (p, out) => expect(telHref(p)).toBe(out));
  it.each([[null], [undefined], [''], ['   '], ['n/a'], ['12']])('no dialable number for %j', (p) => expect(telHref(p as never)).toBeNull());
});

describe('PatientQuickActions', () => {
  const render = (p: Partial<React.ComponentProps<typeof PatientQuickActions>> = {}) => html(<PatientQuickActions patientId={ID} phone="+91 98765 43210" canBook {...p} />, newClient());
  it('receptionist: all four actions with the right targets', () => {
    const m = render();
    expect(m).toContain('href="tel:+919876543210"');
    expect(m).toContain(`href="/appointments?new=1&amp;patientId=${ID}"`);
    expect(m).toContain(`href="/patients/${ID}/documents"`);
    expect(m).toContain(`href="/patients/${ID}/prescriptions"`);
  });
  it('without appointments:write there is no Book action but the other three remain', () => {
    const m = render({ canBook: false });
    expect(m).not.toContain('Book appointment'); expect(m).not.toContain('new=1');
    expect(m).toContain('Documents'); expect(m).toContain('Prescriptions'); expect(m).toContain('>Call<');
  });
  it('a patient without a phone number has no Call action (and no empty tel: link)', () => {
    for (const phone of [null, undefined, '', '  ']) {
      const m = render({ phone });
      expect(m).not.toContain('tel:'); expect(m).not.toContain('>Call<'); expect(m).toContain('Documents');
    }
  });
  it('touch targets are at least 44px below sm', () => expect(render()).toContain('min-h-[44px]'));
});

describe('preselectedPatient / prefillView', () => {
  it('accepts exactly the requested patient and keeps only picker fields', () => {
    expect(preselectedPatient({ ...patient, email: 'x@y.z', outstandingBalance: 500 }, ID)).toEqual({ id: ID, fullName: 'Asha Rao', phone: '+919876543210', patientCode: 'P-0042' });
  });
  it.each([[null], [undefined], [{}], [{ id: 'other', fullName: 'X' }], [{ id: ID }], [{ id: ID, fullName: '  ' }], ['str'], [[]]])('refuses %j', (raw) => expect(preselectedPatient(raw, ID)).toBeNull());

  const base = { requestedId: ID, hasPatient: false, alreadyApplied: false, isLoading: false, isError: false, data: undefined as unknown };
  it('applies the fetched patient', () => expect(prefillView({ ...base, data: patient })).toMatchObject({ apply: { id: ID }, notice: null }));
  it('shows loading while fetching, never applying', () => expect(prefillView({ ...base, isLoading: true })).toEqual({ apply: null, notice: 'loading' }));
  it('failed lookup → notice, nothing applied', () => expect(prefillView({ ...base, isError: true })).toEqual({ apply: null, notice: 'failed' }));
  it('a response for a different or malformed patient is a failure, not a preselection', () => {
    expect(prefillView({ ...base, data: { id: 'someone-else', fullName: 'X' } })).toEqual({ apply: null, notice: 'failed' });
    expect(prefillView({ ...base, data: {} })).toEqual({ apply: null, notice: 'failed' });
  });
  it('applies at most once: not again after it was applied, and never over a hand-picked patient', () => {
    expect(prefillView({ ...base, data: patient, alreadyApplied: true })).toEqual({ apply: null, notice: null });
    expect(prefillView({ ...base, data: patient, hasPatient: true })).toEqual({ apply: null, notice: null });
  });
  it('no requested id → nothing to do', () => expect(prefillView({ ...base, requestedId: undefined, data: patient })).toEqual({ apply: null, notice: null }));
});

describe('booking modal rendering', () => {
  const modal = (qc = newClient()) => html(<BookAppointmentModal onClose={() => undefined} initialPatientId={ID} />, qc);
  it('while the patient loads: a status note and a usable picker', () => {
    const m = modal();
    expect(m).toContain('Loading the selected patient'); expect(m).toContain('aria-label="Search patient"');
  });
  it('a failed lookup (403/404/503/network) shows the inline notice and keeps the picker usable', () => {
    for (const err of [httpError(404, {}), httpError(403, {}), httpError(503, {}), { isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error', request: {} }]) {
      const qc = newClient(); modal(qc);
      failQueries(qc, err, (k) => k[0] === 'patient');
      const m = modal(qc);
      expect(m).toContain('Could not load that patient'); expect(m).toContain('aria-label="Search patient"'); expect(m).not.toContain('data-testid="selected-patient"');
    }
  });
  it('a lookup that returns another patient is treated as failed, not preselected', () => {
    const qc = newClient(); modal(qc);
    succeedQueries(qc, { id: 'someone-else', fullName: 'Someone Else' }, (k) => k[0] === 'patient');
    const m = modal(qc);
    expect(m).toContain('Could not load that patient'); expect(m).not.toContain('Someone Else');
  });
  it('an unusable id in the link shows the same notice, requests nothing, and keeps the picker', () => {
    const qc = newClient();
    const m = html(<BookAppointmentModal onClose={() => undefined} initialPatientInvalid />, qc);
    expect(m).toContain('Could not load that patient'); expect(m).toContain('aria-label="Search patient"');
    expect(qc.getQueryCache().getAll().filter((q) => q.queryKey[0] === 'patient' && q.state.fetchStatus !== 'idle')).toHaveLength(0);
  });
  it('without initialPatientId nothing is fetched or announced', () => {
    const m = html(<BookAppointmentModal onClose={() => undefined} />, newClient());
    expect(m).not.toContain('Loading the selected patient'); expect(m).not.toContain('Could not load that patient');
  });
});

describe('booking payload is unchanged', () => {
  it('buildBookingPayload still sends exactly the same fields', () => {
    expect(buildBookingPayload({ patientId: ID, startTime: '09:00:00', type: 'root_canal', chiefComplaint: '  ', estimatedCost: '' }, '55555555-5555-4555-8555-555555555555', '2031-06-16'))
      .toEqual({ patientId: ID, dentistId: '55555555-5555-4555-8555-555555555555', date: '2031-06-16', startTime: '09:00', type: 'root_canal', bookedVia: 'web' });
  });
  it('the modal still builds its request only through buildBookingPayload with the chosen patient id', () => {
    const src = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../components/appointments/book-modal.tsx'), 'utf8');
    expect(src).toContain('buildBookingPayload({ ...data, patientId: patient.id }, selectedDentist, selectedDate)');
  });
});
