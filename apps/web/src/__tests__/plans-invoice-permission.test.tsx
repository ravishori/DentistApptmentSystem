/**
 * R-01 Step 2 (DE-R01-TDS-001 v1.6 section 5, D-01): the web mirror of `plans:invoice`. The API is the authority; this only decides what to show.
 * Parity with the API source is also enforced by the drift tests in role-aware-ui.test.tsx; this file pins the five-role result and the unchanged
 * billing permissions.
 */
import { hasPermission, ROLE_PERMISSIONS, CLINICAL_PERMISSIONS, ADMIN_CLINICAL_GRANTS } from '@/lib/permissions';

describe('plans:reconcile web mirror (five roles; D-16, D-28)', () => {
  it.each([['dentist', true], ['clinic_admin', true], ['receptionist', false], ['super_admin', false], ['assistant', false]])('%s → plans:reconcile = %p', (role, expected) => {
    expect(hasPermission(role, 'plans:reconcile')).toBe(expected);
  });
  it('unknown, empty and missing roles hold nothing; it is clinical with the single administrator grant', () => {
    for (const r of ['nobody', '', null, undefined]) expect(hasPermission(r as never, 'plans:reconcile')).toBe(false);
    expect(CLINICAL_PERMISSIONS).toContain('plans:reconcile');
    expect(ADMIN_CLINICAL_GRANTS.clinic_admin).toContain('plans:reconcile');
    expect(ADMIN_CLINICAL_GRANTS.super_admin).toEqual([]);
  });
});

describe('plans:invoice web mirror (five roles)', () => {
  it.each([
    ['dentist', true],
    ['receptionist', true],
    ['clinic_admin', true],
    ['super_admin', false],
    ['assistant', false],
  ])('%s → plans:invoice = %p', (role, expected) => {
    expect(hasPermission(role, 'plans:invoice')).toBe(expected);
  });

  it('unknown, empty and missing roles hold nothing', () => {
    for (const r of ['nobody', '', null, undefined]) expect(hasPermission(r as never, 'plans:invoice')).toBe(false);
  });

  it('it is clinical: administrators hold it only through the explicit grant, and super_admin has none', () => {
    expect(CLINICAL_PERMISSIONS).toContain('plans:invoice');
    expect(ADMIN_CLINICAL_GRANTS.clinic_admin).toEqual(['plans:read', 'plans:invoice', 'plans:reconcile']);
    expect(ADMIN_CLINICAL_GRANTS.super_admin).toEqual([]);
    expect(hasPermission('super_admin', 'billing:write')).toBe(true);     // billing:write does not imply plans:invoice
    expect(hasPermission('super_admin', 'plans:invoice')).toBe(false);
  });

  it('billing and plan-edit permissions are unchanged', () => {
    expect(hasPermission('dentist', 'billing:read')).toBe(true);
    expect(hasPermission('dentist', 'billing:write')).toBe(false);
    expect(hasPermission('receptionist', 'billing:write')).toBe(true);
    expect(hasPermission('receptionist', 'plans:write')).toBe(false);
    expect(hasPermission('clinic_admin', 'plans:write')).toBe(false);
    expect(Array.from(ROLE_PERMISSIONS.receptionist).filter((p) => p.startsWith('treatments:'))).toEqual([]);
  });
});
