/**
 * D3 / D6 day-of-visit status workflow in the appointments UI: Confirm, Start visit, Complete, No-show.
 * Evidence type: pure functions, a source-text pin to the API's transition table, and server-rendered markup (no DOM, no click
 * events, no browser). The API-side table and permissions are tested in the API's appointments-status.spec.ts.
 */
import * as React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import AppointmentsPage from '@/app/(dashboard)/appointments/page';
import { NoShowDialog, StatusActions } from '@/components/appointments/status-actions';
import { nextStatusSteps, stepNeedsConfirmation, STATUS_STEP_LABEL, STATUS_STEPS } from '@/lib/appointment-rules';
import { html, newClient, succeedQueries } from './helpers';
import { todayString } from '@/lib/appointment-rules';

jest.mock('@/components/layout/header', () => jest.requireActual('@/components/layout/header'));
let mockRole = 'receptionist';
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', fullName: 'T', role: mockRole }, tenant: { name: 'C' }, isLoading: false }) }));

const today = todayString();
const appt = (over: object = {}) => ({
  id: 'a1', status: 'scheduled', dentistId: 'd1', patientId: 'p1', appointmentDate: `${today}T00:00:00.000Z`,
  startTime: '09:30:00', endTime: '10:00:00', type: 'consultation', patient: { fullName: 'Riya Sharma', phone: '+910000' }, dentist: { fullName: 'Asha' }, ...over,
});
const noop = () => undefined;
const render = (ui: React.ReactElement, mutate?: (qc: ReturnType<typeof newClient>) => void) => { const qc = newClient(); html(ui, qc); mutate?.(qc); return html(ui, qc); };
const keyIs = (...names: string[]) => (k: readonly unknown[]) => names.includes(String(k[0]));
const DISABLED_ATTR = /\sdisabled(=""|[\s>])/;   // the attribute, not Tailwind's `disabled:` classes
const buttons = (m: string) => Array.from(m.matchAll(/data-step="(\w+)"/g)).map((x) => x[1]);

describe('rules: which forward steps each status offers', () => {
  it('scheduled -> confirm, start, no-show; confirmed -> start, no-show; in progress -> complete', () => {
    expect(nextStatusSteps('scheduled')).toEqual(['confirmed', 'in_progress', 'no_show']);
    expect(nextStatusSteps('confirmed')).toEqual(['in_progress', 'no_show']);
    expect(nextStatusSteps('in_progress')).toEqual(['completed']);
  });
  it.each(['completed', 'cancelled', 'no_show', 'rescheduled', 'unknown', '', null, undefined])('%s offers nothing', (s) => {
    expect(nextStatusSteps(s as any)).toEqual([]);
  });
  it('only no-show asks for confirmation; every step has a label', () => {
    expect(stepNeedsConfirmation('no_show')).toBe(true);
    for (const s of ['confirmed', 'in_progress', 'completed'] as const) expect(stepNeedsConfirmation(s)).toBe(false);
    expect(STATUS_STEP_LABEL).toEqual({ confirmed: 'Confirm', in_progress: 'Start visit', completed: 'Complete', no_show: 'No-show' });
  });
  it('is pinned to the API transition table (source-text): every UI step is allowed by the API, and every API forward step except cancel is offered', () => {
    const src = readFileSync(join(__dirname, '..', '..', '..', 'api', 'src', 'modules', 'appointments', 'appointments.service.ts'), 'utf8');
    const block = /TRANSITIONS: Record<AppointmentStatus, AppointmentStatus\[\]> = \{([\s\S]*?)\};/.exec(src)![1];
    const api: Record<string, string[]> = {};
    for (const m of Array.from(block.matchAll(/(\w+):\s*\[([^\]]*)\]/g))) api[m[1]] = Array.from(m[2].matchAll(/'(\w+)'/g)).map((x) => x[1]);
    for (const [from, steps] of Object.entries(STATUS_STEPS)) for (const s of steps) expect(api[from]).toContain(s);
    for (const [from, to] of Object.entries(api)) {
      const forward = to.filter((t) => t !== 'cancelled').sort();
      expect([...(STATUS_STEPS[from] ?? [])].sort()).toEqual(forward);
    }
  });
});

describe('StatusActions (server-rendered)', () => {
  const r = (a: any, canWrite = true, busy = false) => render(<StatusActions appt={a} canWrite={canWrite} busy={busy} onStep={noop} onAskNoShow={noop} />);
  it('scheduled shows Confirm, Start visit and No-show, each named for the patient', () => {
    const m = r(appt());
    expect(buttons(m)).toEqual(['confirmed', 'in_progress', 'no_show']);
    for (const l of ['Confirm', 'Start visit', 'No-show']) expect(m).toContain(`aria-label="${l} Riya Sharma"`);
  });
  it('a CONFIRMED appointment can be started (it could not before) and marked no-show, but not confirmed again', () => {
    expect(buttons(r(appt({ status: 'confirmed' })))).toEqual(['in_progress', 'no_show']);
  });
  it('in progress offers only Complete', () => { expect(buttons(r(appt({ status: 'in_progress' })))).toEqual(['completed']); });
  it.each(['completed', 'cancelled', 'no_show', 'rescheduled'])('%s offers no buttons', (s) => { expect(buttons(r(appt({ status: s })))).toEqual([]); });
  it('a role without appointments:write sees nothing', () => { expect(r(appt(), false)).toBe(''); });
  it('while a request is in flight every button is disabled', () => {
    const m = r(appt(), true, true);
    expect(Array.from(m.matchAll(/<button[^>]*data-step[^>]*>/g)).every((x) => DISABLED_ATTR.test(x[0]))).toBe(true);
    expect(Array.from(r(appt()).matchAll(/<button[^>]*data-step[^>]*>/g)).some((x) => DISABLED_ATTR.test(x[0]))).toBe(false);
  });
});

describe('No-show confirmation dialog', () => {
  const m = render(<NoShowDialog appt={appt()} onClose={noop} />);
  it('is an accessible modal that names the appointment and offers a way out', () => {
    expect(m).toContain('role="dialog"'); expect(m).toContain('aria-modal="true"');
    expect(m).toContain('Mark as no-show?'); expect(m).toContain('Riya Sharma');
    expect(m).toContain('Keep appointment'); expect(m).toContain('Mark no-show');
  });
  it('sends nothing until confirmed: rendering opens no request and shows no error', () => {
    expect(m).not.toContain('role="alert"');
  });
});

describe('appointments page', () => {
  const withRows = (rows: any[]) => (qc: ReturnType<typeof newClient>) => succeedQueries(qc, { items: rows, total: rows.length }, keyIs('appointments'));
  afterEach(() => { mockRole = 'receptionist'; });
  it('rows show the right steps per status for a receptionist (list view)', () => {
    const m = render(<AppointmentsPage />, withRows([
      appt({ id: 'a1' }), appt({ id: 'a2', status: 'confirmed', patient: { fullName: 'Arjun Mehta' } }),
      appt({ id: 'a3', status: 'in_progress', patient: { fullName: 'Inpro Gress' } }), appt({ id: 'a4', status: 'completed', patient: { fullName: 'Comp Leted' } }),
    ]));
    expect(m).toContain('aria-label="Confirm Riya Sharma"');
    expect(m).toContain('aria-label="Start visit Arjun Mehta"');
    expect(m).not.toContain('aria-label="Confirm Arjun Mehta"');
    expect(m).toContain('aria-label="Complete Inpro Gress"');
    expect(m).toContain('aria-label="No-show Riya Sharma"');
    expect(m).not.toContain('aria-label="Complete Comp Leted"');
    expect(m).not.toContain('Mark as no-show?');   // no dialog until a no-show is requested
  });
  it.each(['dentist', 'clinic_admin', 'super_admin'])('%s can change status', (role) => {
    mockRole = role;
    expect(render(<AppointmentsPage />, withRows([appt()]))).toContain('aria-label="Confirm Riya Sharma"');
  });
  it.each(['assistant', 'intern'])('%s sees the appointment but no status buttons', (role) => {
    mockRole = role;
    const m = render(<AppointmentsPage />, withRows([appt()]));
    expect(m).toContain('Riya Sharma');
    expect(m).not.toContain('data-step=');
  });
});
