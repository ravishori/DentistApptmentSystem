import { ForbiddenException } from '@nestjs/common';

/**
 * R2-01c: patient-record privacy policy (owner decisions D1-D4, O-8). The actor is ALWAYS the verified token's user.
 *   dentist                                  -> only patients with at least one appointment with THIS dentist, and only that dentist's
 *                                               appointments inside them; search is by name only; no contact data of other patients
 *   receptionist, clinic_admin, super_admin  -> clinic-wide operational access (existing clinical/financial redaction still applies)
 *   anything else                            -> denied (fail closed)
 * Every restriction is expressed as a Prisma `where` fragment so the database, not post-filtering, enforces it.
 */
export interface PatientActor { id: string; role: string }

const CLINIC_WIDE_ROLES = new Set(['receptionist', 'clinic_admin', 'super_admin']);

export function assertPatientActor(actor: PatientActor | null | undefined): asserts actor is PatientActor {
  if (!actor || typeof actor.id !== 'string' || !actor.id || typeof actor.role !== 'string'
      || !(actor.role === 'dentist' || CLINIC_WIDE_ROLES.has(actor.role))) {
    throw new ForbiddenException('Access denied');
  }
}

export const isDentistActor = (actor: PatientActor): boolean => actor.role === 'dentist';

/** `where` fragment: a dentist may reach only patients that have an appointment with them. Empty for clinic-wide roles. */
export function patientAccessScope(clinicId: string, actor: PatientActor | null | undefined) {
  assertPatientActor(actor);
  return isDentistActor(actor) ? { appointments: { some: { clinicId, dentistId: actor.id } } } : {};
}

/** `where` fragment for nested/queried appointments: a dentist sees only their own. Empty for clinic-wide roles. */
export function ownAppointmentScope(actor: PatientActor | null | undefined): { dentistId?: string } {
  assertPatientActor(actor);
  return isDentistActor(actor) ? { dentistId: actor.id } : {};
}

/** Phone, email, patient code and WhatsApp opt-in of OTHER patients (search, family) are for intake roles only. */
export function canSeeDirectoryContact(actor: PatientActor | null | undefined): boolean {
  assertPatientActor(actor);
  return !isDentistActor(actor);
}
