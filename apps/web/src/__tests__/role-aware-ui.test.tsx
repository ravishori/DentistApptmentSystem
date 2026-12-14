/**
 * Role-aware UI (PFSR L3): controls the API would refuse are not offered.
 *  - the web copy of the permission matrix cannot drift from the API's (parsed straight from the API source);
 *  - navigation hides only Billing, and only for roles without billing:read;
 *  - the appointments and billing pages show their write actions only to roles holding the write permission.
 * Server-rendered with seeded query results (no browser). The API still enforces every permission.
 */
import * as React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import AppointmentsPage from '@/app/(dashboard)/appointments/page';
import BillingPage from '@/app/(dashboard)/billing/page';
import { NAV, navFor } from '@/components/layout/nav-items';
import { ROLE_PERMISSIONS, hasPermission, CLINICAL_PERMISSIONS, ADMIN_CLINICAL_GRANTS } from '@/lib/permissions';
import { html, newClient, succeedQueries } from './helpers';
import { todayString } from '@/lib/appointment-rules';

jest.mock('@/components/layout/header', () => jest.requireActual('@/components/layout/header'));
let mockRole = 'clinic_admin';
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', fullName: 'T', role: mockRole }, tenant: { name: 'C' }, isLoading: false }) }));
afterEach(() => { mockRole = 'clinic_admin'; });

describe('permission matrix: web copy equals the API source', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../../api/src/common/guards/permissions.guard.ts'), 'utf8');
  const block = (role: string) => {
    const m = src.match(new RegExp(`${role}:\\s*new Set<Permission>\\(\\[([\\s\\S]*?)\\]\\)`));
    if (!m) throw new Error(`could not find ${role} in the API matrix`);
    return Array.from(m[1].matchAll(/'([a-z]+:[a-z]+)'/g)).map((x) => x[1]).sort();
  };
  it.each(['dentist', 'receptionist'])('%s permissions are identical', (role) => {
    expect(Array.from(ROLE_PERMISSIONS[role]).sort()).toEqual(block(role));
  });
  it('the API still defines exactly these two restricted roles in the matrix', () => {
    const roles = Array.from(src.matchAll(/^\s{2}([a-z_]+):\s*new Set<Permission>/gm)).map((m) => m[1]).sort();
    expect(roles).toEqual(Object.keys(ROLE_PERMISSIONS).sort());
  });
  it('clinical permission handling (admins are not a clinical bypass) mirrors the API source', () => {
    const list = src.match(/CLINICAL_PERMISSIONS:\s*readonly Permission\[\]\s*=\s*\[([\s\S]*?)\]/);
    expect(list).not.toBeNull();
    expect(Array.from(list![1].matchAll(/'([a-z]+:[a-z]+)'/g)).map((x) => x[1]).sort()).toEqual([...CLINICAL_PERMISSIONS].sort());
    for (const role of ['super_admin', 'clinic_admin']) {
      const g = src.match(new RegExp(role + ':\\s*\\[([^\\]]*)\\]\\s*as Permission\\[\\]'));
      expect(g).not.toBeNull();
      expect(Array.from(g![1].matchAll(/'([a-z]+:[a-z]+)'/g)).map((x) => x[1]).sort()).toEqual([...ADMIN_CLINICAL_GRANTS[role]].sort());
    }
  });
  it('administrators hold every non-clinical permission but no clinical one (SEC-02 owner decision pending)', () => {
    for (const r of ['super_admin', 'clinic_admin']) {
      expect(hasPermission(r, 'treatments:read')).toBe(false);
      expect(hasPermission(r, 'treatments:write')).toBe(false);
    }
  });
  it('receptionists hold no clinical permission; dentists hold both', () => {
    expect(hasPermission('receptionist', 'treatments:read')).toBe(false);
    expect(hasPermission('dentist', 'treatments:read')).toBe(true);
    expect(hasPermission('dentist', 'treatments:write')).toBe(true);
  });
  it('admins hold every non-clinical permission; unknown, empty and missing roles hold nothing', () => {
    for (const r of ['super_admin', 'clinic_admin']) expect(hasPermission(r, 'billing:write')).toBe(true);
    for (const r of ['assistant', 'nobody', '', null, undefined]) expect(hasPermission(r as never, 'appointments:read')).toBe(false);
  });
});

describe('navigation by role', () => {
  const labels = (role?: string | null) => navFor(role).map((n) => n.label);
  it('pages needing a permission are filtered (Billing: billing:read, Patients: patients:read, Treatments: plans:read since WP-TP-1)', () => {
    const all = NAV.map((n) => n.label);
    expect(labels('dentist')).toEqual(all);
    expect(labels('super_admin')).toEqual(all.filter((l) => l !== 'Treatments'));              // no routine access to patient clinical details
    for (const role of ['clinic_admin', 'receptionist']) expect(labels(role)).toEqual(all);    // plans:read (WP-TP-1)
    // R2-01d (D1): analytics:read now guards every analytics route, so an assistant is not offered Dashboard or Reports either
    expect(labels('assistant')).toEqual(all.filter((l) => !['Billing', 'Patients', 'Treatments', 'Dashboard', 'Reports'].includes(l)));
  });
  it('an unknown or missing role also loses Billing, Patients, Treatments, Dashboard and Reports (nothing is granted by default) but keeps the other destinations', () => {
    for (const role of ['mystery', undefined, null]) {
      expect(labels(role)).not.toContain('Billing');
      expect(labels(role)).not.toContain('Patients');
      expect(labels(role)).not.toContain('Treatments');
      expect(labels(role)).not.toContain('Dashboard');
      expect(labels(role)).not.toContain('Reports');
      expect(labels(role)).toContain('Appointments');
    }
  });
});

describe('appointments page: write actions follow appointments:write', () => {
  const today = todayString();
  const row = { id: 'a1', status: 'scheduled', dentistId: 'd1', patientId: 'p1', appointmentDate: `${today}T00:00:00.000Z`, startTime: '09:30:00', endTime: '10:00:00', type: 'consultation', patient: { fullName: 'Riya Sharma', phone: '+910000' }, dentist: { fullName: 'Asha' } };
  const render = (role: string, rows: object[]) => {
    mockRole = role;
    const qc = newClient();
    html(<AppointmentsPage />, qc);
    succeedQueries(qc, { items: rows, total: rows.length }, (k) => String(k[0]) === 'appointments');
    return html(<AppointmentsPage />, qc);
  };
  it.each(['clinic_admin', 'super_admin', 'receptionist', 'dentist'])('%s sees New Appointment and the row actions', (role) => {
    const m = render(role, [row]);
    expect(m).toContain('aria-label="New appointment"');
    expect(m).toContain('aria-label="Reschedule Riya Sharma"');
    expect(m).toContain('aria-label="Cancel Riya Sharma"');
    expect(m).toContain('>Start visit<');
  });
  it('assistant (no appointments:write) sees the appointment but none of the controls the API would refuse', () => {
    const m = render('assistant', [row]);
    expect(m).toContain('Riya Sharma');
    for (const gone of ['aria-label="New appointment"', 'aria-label="Reschedule Riya Sharma"', 'aria-label="Cancel Riya Sharma"', '>Start visit<', '>Complete<', '>No-show<']) expect(m).not.toContain(gone);
  });
  it('assistant gets no "Book one" shortcut on an empty day either', () => {
    expect(render('assistant', []).includes('Book one')).toBe(false);
    expect(render('receptionist', []).includes('Book one')).toBe(true);
  });
});

describe('billing page: write actions follow billing:write', () => {
  const render = (role: string, rows: object[] = []) => {
    mockRole = role;
    const qc = newClient();
    html(<BillingPage />, qc);
    succeedQueries(qc, { items: rows, total: rows.length, page: 1, limit: 20 }, (k) => String(k[0]) === 'invoices');
    return html(<BillingPage />, qc);
  };
  it.each(['clinic_admin', 'super_admin', 'receptionist'])('%s sees New Invoice and the first-invoice shortcut', (role) => {
    const m = render(role);
    expect(m).toContain('New Invoice');
    expect(m).toContain('Create first invoice');
  });
  it('dentist can view billing (billing:read) but is not offered New Invoice or the first-invoice shortcut', () => {
    const m = render('dentist');
    expect(m).not.toContain('New Invoice');
    expect(m).not.toContain('Create first invoice');
    expect(m).toContain('No invoices yet');
  });
});
