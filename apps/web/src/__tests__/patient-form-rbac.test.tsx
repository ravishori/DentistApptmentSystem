/**
 * SEC-02: add-patient form and payload. Server-rendered markup plus pure functions (no DOM, no browser): the form hides
 * clinical fields as a convenience; the guarantee is the payload builder (client state cannot add a clinical field)
 * and the API's own 403 (apps/api patients-rbac.http.spec.ts). This is NOT browser verification.
 */
import * as React from 'react';
import { AddPatientModal } from '@/components/patients/add-patient-modal';
import { buildPatientPayload } from '@/lib/payloads';
import { hasPermission, patientFormAccess } from '@/lib/permissions';
import { html, newClient } from './helpers';

const noop = () => undefined;
const render = (role: string | undefined) => html(<AddPatientModal role={role} onClose={noop} onSuccess={noop} />, newClient());
const form = { fullName: 'Asha', phone: '9876543210', gender: 'FEMALE', dateOfBirth: '1990-05-01', bloodGroup: 'O+' };

describe('add-patient form visibility (convenience only)', () => {
  it.each(['receptionist', 'clinic_admin', 'super_admin'])('%s: blood group field is not rendered; date of birth is', (role) => {
    const m = render(role);
    expect(m).not.toContain('Blood Group');
    expect(m).toContain('Date of Birth');
  });
  it('dentist: the form component renders the blood group field when given the dentist role (clinical write permission)', () => {
    expect(render('dentist')).toContain('Blood Group');
  });
  it('an unknown or missing role gets no blood group field', () => {
    expect(render(undefined)).not.toContain('Blood Group');
    expect(render('intern')).not.toContain('Blood Group');
  });
});

describe('who may open patient creation', () => {
  it.each([['assistant', false], ['dentist', false], ['receptionist', true], ['clinic_admin', true], ['super_admin', true]])('%s → canCreate %p', (role, ok) => {
    expect(patientFormAccess(role).canCreate).toBe(ok);
  });
  it('blood group entry needs treatments:write; date of birth follows patients:write (demographic)', () => {
    expect(patientFormAccess('receptionist')).toEqual({ canCreate: true, canEnterBloodGroup: false, canEnterDateOfBirth: true });
    expect(patientFormAccess('dentist').canEnterBloodGroup).toBe(true);
    expect(patientFormAccess('clinic_admin').canEnterBloodGroup).toBe(false);
    expect(patientFormAccess('assistant')).toEqual({ canCreate: false, canEnterBloodGroup: false, canEnterDateOfBirth: false });
    for (const r of ['receptionist', 'clinic_admin', 'super_admin']) expect(hasPermission(r, 'patients:write')).toBe(true);
  });
});

describe('manipulated client state cannot submit a clinical field', () => {
  it('allowClinical:false removes bloodGroup even when the form state holds one; demographics (incl. dateOfBirth) are kept', () => {
    const p = buildPatientPayload(form, { allowClinical: false });
    expect(p).not.toHaveProperty('bloodGroup');
    expect(p.dateOfBirth).toBe('1990-05-01');
    expect(p.fullName).toBe('Asha');
  });
  it('allowClinical:true keeps bloodGroup (dentist path); default call is unchanged', () => {
    expect(buildPatientPayload(form, { allowClinical: true }).bloodGroup).toBe('O+');
    expect(buildPatientPayload(form).bloodGroup).toBe('O+');
  });
  it('the modal derives allowClinical from the role (source contract: it is never hard-coded true)', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../components/patients/add-patient-modal.tsx'), 'utf8');
    expect(src).toContain('patientFormAccess(role).canEnterBloodGroup');
    expect(src).toContain('allowClinical: canEditBlood');
  });
});
