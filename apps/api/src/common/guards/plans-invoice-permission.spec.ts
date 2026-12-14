/**
 * R-01 Step 2 (DE-R01-TDS-001 v1.6 section 5, D-01): the `plans:invoice` permission and its five-role matrix. The plan-to-invoice routes do not exist yet
 * (later steps); the route declaration `@RequirePermission('plans:read', 'plans:invoice')` is exercised here through the REAL guard and decorator on a probe
 * handler, so the future routes inherit a proven matrix. Existing billing permissions and unrelated role behaviour are pinned unchanged.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });

import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { PermissionsGuard, roleHasPermission, ROLE_PERMISSIONS, CLINICAL_PERMISSIONS, ADMIN_CLINICAL_GRANTS } from './permissions.guard';
import { RequirePermission } from '../decorators/permissions.decorator';

class Probe {
  @RequirePermission('plans:read', 'plans:invoice') invoice() { return 'ok'; }
  @RequirePermission('plans:read') read() { return 'ok'; }
}
const guard = new PermissionsGuard(new Reflector());
const run = (handler: string, role?: UserRole | string) => {
  const ctx: any = { getHandler: () => (Probe.prototype as any)[handler], getClass: () => Probe, switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }) };
  try { return guard.canActivate(ctx) ? 200 : 403; } catch (e) { if (e instanceof ForbiddenException) return 403; throw e; }
};

describe('plans:invoice five-role matrix', () => {
  // role, holds plans:invoice, route needing plans:read AND plans:invoice, route needing plans:read only
  it.each([
    [UserRole.dentist, true, 200, 200],
    [UserRole.receptionist, true, 200, 200],
    [UserRole.clinic_admin, true, 200, 200],
    [UserRole.super_admin, false, 403, 403],
    [UserRole.assistant, false, 403, 403],
  ])('%s: holds plans:invoice = %p; invoice route %p; plans:read-only route %p', (role, holds, invoiceRoute, readRoute) => {
    expect(roleHasPermission(role, 'plans:invoice')).toBe(holds);
    expect(run('invoice', role)).toBe(invoiceRoute);
    expect(run('read', role)).toBe(readRoute);
  });

  it('no user, an unknown role and an empty role are all 403 on the invoice route', () => {
    expect(run('invoice', undefined)).toBe(403);
    expect(run('invoice', 'nobody')).toBe(403);
    expect(run('invoice', '')).toBe(403);
  });

  it('plans:invoice is clinical: the administrator bypass does not cover it; only the explicit grant does', () => {
    expect(CLINICAL_PERMISSIONS).toContain('plans:invoice');
    expect(ADMIN_CLINICAL_GRANTS.clinic_admin).toContain('plans:invoice');
    expect(ADMIN_CLINICAL_GRANTS.super_admin).not.toContain('plans:invoice');
    // super_admin holds billing:write (non-clinical bypass) yet still cannot invoice: billing:write does not imply plans:invoice
    expect(roleHasPermission(UserRole.super_admin, 'billing:write')).toBe(true);
    expect(roleHasPermission(UserRole.super_admin, 'plans:invoice')).toBe(false);
  });

  it('plans:invoice is independent of plans:read: removing the clinic_admin grant denies the invoice route while the read route still works', () => {
    const saved = [...ADMIN_CLINICAL_GRANTS.clinic_admin];
    try {
      ADMIN_CLINICAL_GRANTS.clinic_admin.length = 0; ADMIN_CLINICAL_GRANTS.clinic_admin.push('plans:read');
      expect(run('invoice', UserRole.clinic_admin)).toBe(403);
      expect(run('read', UserRole.clinic_admin)).toBe(200);
    } finally { ADMIN_CLINICAL_GRANTS.clinic_admin.length = 0; ADMIN_CLINICAL_GRANTS.clinic_admin.push(...saved); }
    expect(run('invoice', UserRole.clinic_admin)).toBe(200);
  });
});

/** R-01 Step 5A (v1.8 5.3, D-16, D-28): plans:reconcile. Route declaration for the explicit release and reconciliation routes: plans:read AND plans:reconcile. */
class ReconcileProbe { @RequirePermission('plans:read', 'plans:reconcile') reconcile() { return 'ok'; } }
const runReconcile = (role?: UserRole | string) => {
  const ctx: any = { getHandler: () => (ReconcileProbe.prototype as any).reconcile, getClass: () => ReconcileProbe, switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }) };
  try { return guard.canActivate(ctx) ? 200 : 403; } catch (e) { if (e instanceof ForbiddenException) return 403; throw e; }
};
describe('plans:reconcile five-role matrix (D-16, D-28)', () => {
  it.each([
    [UserRole.dentist, true, 200],
    [UserRole.clinic_admin, true, 200],
    [UserRole.receptionist, false, 403],
    [UserRole.super_admin, false, 403],
    [UserRole.assistant, false, 403],
  ])('%s: holds plans:reconcile = %p; reconcile route %p', (role, holds, status) => {
    expect(roleHasPermission(role, 'plans:reconcile')).toBe(holds);
    expect(runReconcile(role)).toBe(status);
  });
  it('no user, an unknown role and an empty role are 403', () => {
    expect(runReconcile(undefined)).toBe(403); expect(runReconcile('nobody')).toBe(403); expect(runReconcile('')).toBe(403);
  });
  it('it is clinical: administrators hold it only through the explicit grant; plans:invoice and billing:write never imply it', () => {
    expect(CLINICAL_PERMISSIONS).toContain('plans:reconcile');
    expect(ADMIN_CLINICAL_GRANTS.clinic_admin).toContain('plans:reconcile');
    expect(ADMIN_CLINICAL_GRANTS.super_admin).not.toContain('plans:reconcile');
    expect(roleHasPermission(UserRole.receptionist, 'plans:invoice')).toBe(true);
    expect(roleHasPermission(UserRole.receptionist, 'billing:write')).toBe(true);
    expect(roleHasPermission(UserRole.receptionist, 'plans:reconcile')).toBe(false);
  });
  it('removing the administrator grant denies the route while plans:invoice still works', () => {
    const saved = [...ADMIN_CLINICAL_GRANTS.clinic_admin];
    try {
      ADMIN_CLINICAL_GRANTS.clinic_admin.length = 0; ADMIN_CLINICAL_GRANTS.clinic_admin.push('plans:read', 'plans:invoice');
      expect(runReconcile(UserRole.clinic_admin)).toBe(403);
      expect(run('invoice', UserRole.clinic_admin)).toBe(200);
    } finally { ADMIN_CLINICAL_GRANTS.clinic_admin.length = 0; ADMIN_CLINICAL_GRANTS.clinic_admin.push(...saved); }
    expect(runReconcile(UserRole.clinic_admin)).toBe(200);
  });
});

describe('existing permissions and unrelated role behaviour are unchanged', () => {
  const without = (set: Set<string>) => Array.from(set).filter((p) => p !== 'plans:invoice' && p !== 'plans:reconcile').sort();
  it('dentist keeps exactly its previous permissions plus plans:invoice (billing:read only; no billing:write)', () => {
    expect(without(ROLE_PERMISSIONS.dentist)).toEqual(['analytics:read', 'appointments:read', 'appointments:write', 'billing:read', 'clinicaldocs:write', 'documents:write', 'patients:read', 'plans:read', 'plans:write', 'treatments:read', 'treatments:write', 'whatsapp:read', 'whatsapp:send']);
    expect(roleHasPermission(UserRole.dentist, 'billing:write')).toBe(false);
  });
  it('receptionist keeps exactly its previous permissions plus plans:invoice (still no plans:write and no treatments:*)', () => {
    expect(without(ROLE_PERMISSIONS.receptionist)).toEqual(['analytics:read', 'appointments:read', 'appointments:write', 'billing:read', 'billing:write', 'clinicaldocs:write', 'documents:write', 'patients:read', 'patients:write', 'plans:read', 'whatsapp:read', 'whatsapp:send']);
    expect(roleHasPermission(UserRole.receptionist, 'plans:write')).toBe(false);
    expect(Array.from(ROLE_PERMISSIONS.receptionist).filter((p) => p.startsWith('treatments:'))).toEqual([]);
  });
  it('administrators gain exactly two clinical permissions (plans:invoice, plans:reconcile); they still hold no plans:write and no treatments:*', () => {
    expect(ADMIN_CLINICAL_GRANTS.clinic_admin).toEqual(['plans:read', 'plans:invoice', 'plans:reconcile']);
    expect(ADMIN_CLINICAL_GRANTS.super_admin).toEqual([]);
    for (const p of ['plans:write', 'treatments:read', 'treatments:write', 'clinicaldocs:write'] as const) expect(roleHasPermission(UserRole.clinic_admin, p)).toBe(false);
  });
  it('the assistant holds nothing new; the role matrix still lists only dentist and receptionist', () => {
    expect(roleHasPermission(UserRole.assistant, 'plans:invoice')).toBe(false);
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual(['dentist', 'receptionist']);
  });
});
