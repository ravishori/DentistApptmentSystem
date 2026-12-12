/**
 * Booking modal patient picker (PFSR D6): staff choose a patient by name/phone/code instead of pasting a UUID.
 * Server-rendered; typing/clicking are not exercised (no DOM here) — the pieces they drive are tested directly.
 */
import * as React from 'react';
import { PatientPicker, PatientSearchResults } from '@/components/appointments/patient-picker';
import { BookAppointmentModal } from '@/components/appointments/book-modal';
import { MIN_PATIENT_SEARCH_CHARS, patientOptionLabel, patientSearchTerm } from '@/lib/patient-picker';
import { buildBookingPayload } from '@/lib/payloads';
import { html, newClient, networkDown, unavailable503 } from './helpers';

const noop = () => undefined;
const asha = { id: 'p-asha', fullName: 'Asha Rao', phone: '+919800000001', patientCode: 'P-0042' };
const asha2 = { id: 'p-asha2', fullName: 'Asha Rao', phone: '+919800000002', patientCode: 'P-0099' };
const base = { term: 'asha', loading: false, items: [] as typeof asha[], onPick: noop, onRetry: noop };
const render = (p: Partial<React.ComponentProps<typeof PatientSearchResults>>) => html(<PatientSearchResults {...base} {...p} />, newClient());

describe('helpers', () => {
  it('label shows name and whatever else exists, so namesakes can be told apart', () => {
    expect(patientOptionLabel(asha)).toBe('Asha Rao · +919800000001 · P-0042');
    expect(patientOptionLabel(asha)).not.toBe(patientOptionLabel(asha2));
    expect(patientOptionLabel({ id: 'x', fullName: 'Ravi', phone: null, patientCode: '' })).toBe('Ravi');
  });
  it('R2-01c: a dentist result (id + name + own last appointment) is told apart by date only, never by phone or code', () => {
    const a = { id: 'p1', fullName: 'Asha Rao', lastAppointmentDate: '2026-11-03T00:00:00.000Z' };
    const b = { id: 'p2', fullName: 'Asha Rao', lastAppointmentDate: null };
    expect(patientOptionLabel(a)).toBe('Asha Rao · last seen 2026-11-03');
    expect(patientOptionLabel(b)).toBe('Asha Rao');
  });
  it('search text is trimmed; fewer than the minimum characters is not searched', () => {
    expect(patientSearchTerm('  asha ')).toBe('asha');
    expect(MIN_PATIENT_SEARCH_CHARS).toBe(2);
  });
  it('the booking payload carries the picked patient id (and still trims/limits as before)', () => {
    const p = buildBookingPayload({ patientId: asha.id, startTime: '09:30:00', type: 'consultation' }, 'd1', '2026-12-10');
    expect(p).toMatchObject({ patientId: 'p-asha', dentistId: 'd1', date: '2026-12-10', startTime: '09:30', type: 'consultation' });
  });
});

describe('PatientSearchResults', () => {
  it('asks for more characters instead of listing everyone', () => {
    expect(render({ term: 'a' })).toContain('Type at least 2 characters');
    expect(render({ term: '' })).toContain('Type at least 2 characters');
  });
  it('lists matches as 44px buttons with distinguishing details', () => {
    const m = render({ items: [asha, asha2] });
    expect(m).toContain('aria-label="Matching patients"');
    expect(m).toContain('P-0042');
    expect(m).toContain('P-0099');
    expect(m).toContain('min-h-[44px]');
  });
  it('a genuinely empty result says no match and points to adding the patient', () => {
    const m = render({});
    expect(m).toContain('No patient matches');
    expect(m).toContain('add the patient first');
    expect(m).not.toContain('role="alert"');
  });
  it('a failed search is an error with a reference and retry — never "No patient matches"', () => {
    for (const error of [unavailable503(), networkDown()]) {
      const m = render({ error });
      expect(m).toContain('Could not search patients');
      expect(m).toContain('role="alert"');
      expect(m).not.toContain('No patient matches');
    }
    expect(render({ error: unavailable503() })).toContain('req-ref-12345');
  });
  it('shows a searching status while loading (not the empty message)', () => {
    const m = render({ loading: true });
    expect(m).toContain('Searching');
    expect(m).not.toContain('No patient matches');
  });
});

describe('PatientPicker', () => {
  it('initially: a labelled search box and the hint; no results', () => {
    const m = html(<PatientPicker value={null} onChange={noop} />, newClient());
    expect(m).toContain('aria-label="Search patient"');
    expect(m).toContain('Type at least 2 characters');
    expect(m).not.toContain('Matching patients');
  });
  it('flags a missing choice accessibly', () => {
    const m = html(<PatientPicker value={null} onChange={noop} invalid />, newClient());
    expect(m).toContain('aria-invalid="true"');
    expect(m).toContain('Choose a patient from the results.');
  });
  it('once chosen: shows the patient with a Change control and no search box', () => {
    const m = html(<PatientPicker value={asha} onChange={noop} />, newClient());
    expect(m).toContain('Asha Rao · +919800000001 · P-0042');
    expect(m).toContain('aria-label="Change patient"');
    expect(m).not.toContain('aria-label="Search patient"');
  });
});

describe('booking modal', () => {
  it('asks for a patient by search — no UUID field any more', () => {
    const m = html(<BookAppointmentModal onClose={noop} defaultDate="2026-12-10" />, newClient());
    expect(m).toContain('Patient *');
    expect(m).toContain('aria-label="Search patient"');
    expect(m).not.toContain('Patient ID');
    expect(m).not.toContain('UUID');
    expect(m).toContain('Book Appointment');
  });
});
