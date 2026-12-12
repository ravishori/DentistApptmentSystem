import {
  Injectable, CanActivate, ExecutionContext, ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { PERMISSIONS_KEY, ANY_PERMISSIONS_KEY, Permission } from '../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthenticatedUser } from '../types/request.types';

/**
 * Permission matrix per role.
 *
 * super_admin and clinic_admin bypass all checks (handled below).
 * dentist and receptionist each have a specific whitelist.
 */
export const ROLE_PERMISSIONS: Record<string, Set<Permission>> = {
  dentist: new Set<Permission>([
    'patients:read',
    'appointments:read', 'appointments:write',
    'treatments:read',   'treatments:write',
    'documents:write',   'clinicaldocs:write',
    'billing:read',
    'whatsapp:send',
    'whatsapp:read',
    'analytics:read',
  ]),

  receptionist: new Set<Permission>([
    'patients:read',     'patients:write',
    'appointments:read', 'appointments:write',
    'billing:read',      'billing:write',
    'documents:write',   'clinicaldocs:write',   // front-desk scanning workflow; upload only, reading clinical documents still needs treatments:read
    'whatsapp:send',
    'whatsapp:read',
    'analytics:read',
  ]),
};

/**
 * Clinical permissions (SEC-02 phase 1): clinical information is NOT covered by the owner/admin bypass. super_admin and
 * clinic_admin hold every NON-clinical permission, but hold a clinical permission only if it is listed here.
 * OWNER DECISION PENDING: both lists are empty, so administrators have no clinical access (EHR, visits, diagnoses,
 * prescriptions, allergies, medical history). Add entries only on an explicit owner decision.
 */
export const CLINICAL_PERMISSIONS: readonly Permission[] = ['treatments:read', 'treatments:write', 'clinicaldocs:write'];
export const ADMIN_CLINICAL_GRANTS: Readonly<Record<string, Permission[]>> = Object.freeze({
  super_admin: [] as Permission[],
  clinic_admin: [] as Permission[],
});

/** True when the role holds the permission (owners/admins hold every non-clinical permission; unknown roles hold none). */
export function roleHasPermission(role: UserRole | string | undefined, permission: Permission): boolean {
  if (!role) return false;
  if (role === UserRole.super_admin || role === UserRole.clinic_admin) {
    return CLINICAL_PERMISSIONS.includes(permission) ? ADMIN_CLINICAL_GRANTS[role].includes(permission) : true;
  }
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, targets);
    const anyOf    = this.reflector.getAllAndOverride<Permission[]>(ANY_PERMISSIONS_KEY, targets);

    // No @RequirePermission() / @RequireAnyPermission() — pass through to RolesGuard
    if (!required?.length && !anyOf?.length) return true;

    // @Public() routes (payment-checkout callback, webhooks) are unauthenticated by design: they carry no user,
    // so a class-level permission must not be evaluated (it used to crash with a TypeError → HTTP 500).
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
    if (isPublic) return true;

    const user: AuthenticatedUser | undefined = ctx.switchToHttp().getRequest().user;
    if (!user) throw new ForbiddenException('Authentication required');

    // Admins are NOT a blanket bypass: roleHasPermission() resolves every permission, and clinical permissions only
    // through the explicit ADMIN_CLINICAL_GRANTS list (SEC-02).
    const missing = (required ?? []).filter((p) => !roleHasPermission(user.role, p));
    if (missing.length > 0) {
      throw new ForbiddenException(`Role '${user.role}' lacks permission: ${missing.join(', ')}`);
    }
    if (anyOf?.length && !anyOf.some((p) => roleHasPermission(user.role, p))) {
      throw new ForbiddenException(`Role '${user.role}' lacks permission: one of ${anyOf.join(', ')}`);
    }
    return true;
  }
}
