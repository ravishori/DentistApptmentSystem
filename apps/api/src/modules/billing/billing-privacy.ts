import { ForbiddenException } from '@nestjs/common';

/**
 * R2-01c (D2/D8): `billing:read` is permission to see MONEY, not patient contact details. Invoice, package-enrollment and
 * insurance-claim responses embed the patient's phone (and email); only intake/admin roles keep them. Everyone else
 * (a dentist, any unknown role) receives the same response with `phone` and `email` removed from every nested `patient`.
 * Keys are removed, not blanked. Only plain objects and arrays are walked, so Dates and Prisma Decimals pass through untouched.
 */
const CONTACT_ROLES = new Set(['receptionist', 'clinic_admin', 'super_admin']);
const CONTACT_KEYS = ['phone', 'email'] as const;

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;

function walk(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(walk);
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'patient' && isPlain(v)) {
      const p: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v)) if (!(CONTACT_KEYS as readonly string[]).includes(pk)) p[pk] = walk(pv);
      out[k] = p;
    } else out[k] = walk(v);
  }
  return out;
}

export function redactBillingContact<T>(role: string | undefined, value: T): T {
  return role && CONTACT_ROLES.has(role) ? value : (walk(value) as T);
}

// ── R2-01d (D3/D4): invoice ownership ─────────────────────────────────────────────────────────────────────────────────
/**
 * An invoice belongs to the dentist of its appointment (`invoice.appointment.dentistId`). Invoices without an appointment (manual
 * or package invoices) have NO provable dentist owner and are hidden from dentists (fail closed). `createdById` is never inferred
 * as ownership. Clinic-wide roles are unrestricted inside their clinic. Unknown roles or a missing actor are refused.
 */
export interface BillingActor { id: string; role: string }

export function assertBillingActor(actor: BillingActor | null | undefined): asserts actor is BillingActor {
  if (!actor || typeof actor.id !== 'string' || !actor.id || !(actor.role === 'dentist' || CONTACT_ROLES.has(actor.role))) {
    throw new ForbiddenException('Access denied');
  }
}

export const isDentistBilling = (actor: BillingActor): boolean => actor.role === 'dentist';

/** Prisma `where` fragment for `invoice`: confines a dentist to invoices they own (explicit dentistId, or legacy via their appointment). Spread it LAST. */
export function invoiceOwnerScope(actor: BillingActor | null | undefined): { OR?: object[] } {
  assertBillingActor(actor);
  // O-8 D1: an explicit owner wins; a historical invoice with NO explicit owner is attributed to its appointment's dentist (provable). Manual invoices with
  // no owner match neither branch and stay hidden. NOTE: callers must spread this where no other OR is present, or wrap it in AND.
  return isDentistBilling(actor) ? { OR: [{ dentistId: actor.id }, { dentistId: null, appointment: { is: { dentistId: actor.id } } }] } : {};
}
