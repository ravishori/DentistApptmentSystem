/**
 * Role → permission matrix as the UI sees it. This is a COPY of `ROLE_PERMISSIONS` in
 * apps/api/src/common/guards/permissions.guard.ts (the API is the authority and enforces it; this only decides what
 * to show). `permissions-matrix.test.ts` fails if the two drift apart. Hiding a control never replaces the API check.
 */
export type Permission =
  | 'patients:read' | 'patients:write'
  | 'appointments:read' | 'appointments:write' | 'appointments:manage'
  | 'billing:read' | 'billing:write'
  | 'treatments:read' | 'treatments:write'
  | 'plans:read' | 'plans:write' | 'plans:invoice' | 'plans:reconcile' | 'catalog:manage'
  | 'documents:write' | 'clinicaldocs:write'
  | 'whatsapp:send' | 'whatsapp:read' | 'whatsapp:broadcast'
  | 'analytics:read'
  | 'clinic:write'
  | 'users:write';

export const ROLE_PERMISSIONS: Record<string, ReadonlySet<Permission>> = {
  dentist: new Set<Permission>([
    'patients:read',
    'appointments:read', 'appointments:write',
    'treatments:read', 'treatments:write',
    'plans:read', 'plans:write', 'plans:invoice', 'plans:reconcile',
    'documents:write', 'clinicaldocs:write',
    'billing:read',
    'whatsapp:send',
    'whatsapp:read',
    'analytics:read',
  ]),
  receptionist: new Set<Permission>([
    'patients:read', 'patients:write',
    'appointments:read', 'appointments:write',
    'plans:read', 'plans:invoice',
    'billing:read', 'billing:write',
    'documents:write', 'clinicaldocs:write',
    'whatsapp:send',
    'whatsapp:read',
    'analytics:read',
  ]),
};

/**
 * Clinical permissions are not covered by the owner/admin bypass (SEC-02): administrators hold them only if listed in
 * ADMIN_CLINICAL_GRANTS, which mirrors the API constant of the same name. OWNER DECISION PENDING: both are empty.
 */
export const CLINICAL_PERMISSIONS: readonly Permission[] = ['treatments:read', 'treatments:write', 'clinicaldocs:write', 'plans:read', 'plans:write', 'plans:invoice', 'plans:reconcile'];
export const ADMIN_CLINICAL_GRANTS: Readonly<Record<string, Permission[]>> = Object.freeze({
  super_admin: [] as Permission[],
  clinic_admin: ['plans:read', 'plans:invoice', 'plans:reconcile'] as Permission[],
});

/** What the add-patient form may offer. Convenience only: the API enforces the same rules (403 on a clinical field without treatments:write, 403 on create without patients:write). */
export function patientFormAccess(role: string | null | undefined) {
  return {
    canCreate: hasPermission(role, 'patients:write'),
    canEnterBloodGroup: hasPermission(role, 'treatments:write'),   // blood group is clinical (SEC-02)
    canEnterDateOfBirth: hasPermission(role, 'patients:write'),    // date of birth is demographic
  };
}

/** True when the role holds the permission (owners/admins hold every non-clinical permission; unknown or missing roles hold none). */
export function hasPermission(role: string | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  if (role === 'super_admin' || role === 'clinic_admin') {
    return CLINICAL_PERMISSIONS.includes(permission) ? ADMIN_CLINICAL_GRANTS[role].includes(permission) : true;
  }
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}
