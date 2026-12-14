import { SetMetadata } from '@nestjs/common';

/**
 * Permission tokens follow the pattern  resource:action
 *
 * Examples:
 *   patients:read      — view patient list / detail
 *   patients:write     — create / update patients
 *   appointments:read
 *   appointments:write — book / cancel / reschedule
 *   appointments:manage — generate slots (admin-only op)
 *   billing:read
 *   billing:write      — create invoices, send payment links
 *   treatments:read
 *   treatments:write
 *   whatsapp:send
 *   whatsapp:read      — read WhatsApp conversations and message history (patient PHI)
 *   whatsapp:broadcast
 *   analytics:read
 *   clinic:write       — update clinic settings
 *   users:write        — invite / deactivate staff
 */
export type Permission =
  | 'patients:read'    | 'patients:write'
  | 'appointments:read'| 'appointments:write' | 'appointments:manage'
  | 'billing:read'     | 'billing:write'
  | 'treatments:read'  | 'treatments:write'
  | 'plans:read'       | 'plans:write'       // WP-TP-1: treatment plans (clinical, administrators read-only via ADMIN_CLINICAL_GRANTS)
  | 'plans:reconcile'                        // R-01 Step 5A (DE-R01-TDS-001 v1.8 section 5.3, D-16/D-28): reconcile and release plan items against invoices. Clinic administrators and the responsible dentist only; never implied by plans:invoice or billing:*
  | 'plans:invoice'                          // R-01 (DE-R01-TDS-001 v1.6 section 5): invoice completed plan items. Deliberately separate from billing:* and plans:write; never implies either
  | 'catalog:manage'                         // WP-TP-1: clinic procedure catalog (non-clinical; administrators)
  | 'documents:write'      // O-8 D2: upload / edit / delete patient documents (administrative types)
  | 'clinicaldocs:write'    // O-8 D2: ADDITIONALLY required for clinical document types (xray, report, lab_result, prescription, photo). Never implies reading them.
  | 'whatsapp:send'    | 'whatsapp:read' | 'whatsapp:broadcast'
  | 'analytics:read'
  | 'clinic:write'
  | 'users:write';

export const PERMISSIONS_KEY = 'permissions';
export const ANY_PERMISSIONS_KEY = 'permissionsAny';

/** Declare one or more permissions required to access a route. */
export const RequirePermission = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

/**
 * Declare that the caller needs AT LEAST ONE of these permissions (the route is then narrowed field-by-field in the
 * controller). Used where one route serves two kinds of caller, e.g. PATCH /patients/:id (demographics vs clinical fields).
 */
export const RequireAnyPermission = (...permissions: Permission[]) =>
  SetMetadata(ANY_PERMISSIONS_KEY, permissions);
