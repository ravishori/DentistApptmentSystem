import { ForbiddenException } from '@nestjs/common';

/**
 * The single appointment/scheduling privacy policy (R2-01 / R2-01b, owner decisions O-8, D-6).
 *
 * The caller is ALWAYS the verified token's user (never request input). Every function here takes the actor as a REQUIRED
 * argument and fails closed: a missing actor, an unknown role or a missing ownership id never grants access.
 *   dentist       -> own appointments / own schedule only
 *   receptionist, clinic_admin, super_admin -> clinic-wide (always inside the token's clinic; the callers add clinicId to every query)
 *   anything else (assistant, intern, unknown) -> denied
 */
export interface SchedulingActor { id: string; role: string }

const CLINIC_WIDE_ROLES = new Set(['receptionist', 'clinic_admin', 'super_admin']);

/** Roles that may see staff contact details and manage any dentist inside their own clinic. */
export const isClinicAdminRole = (role?: string) => role === 'clinic_admin' || role === 'super_admin';

/** Throws 403 unless the actor is an identified user with a role this policy knows. */
export function assertActor(actor: SchedulingActor | null | undefined): asserts actor is SchedulingActor {
  if (!actor || typeof actor.id !== 'string' || !actor.id || typeof actor.role !== 'string'
      || !(actor.role === 'dentist' || CLINIC_WIDE_ROLES.has(actor.role))) {
    throw new ForbiddenException('Access denied');
  }
}

/** Extra Prisma `where` fragment that confines a dentist to their own appointments; empty for clinic-wide roles. */
export function appointmentOwnerScope(actor: SchedulingActor | null | undefined): { dentistId?: string } {
  assertActor(actor);
  return actor.role === 'dentist' ? { dentistId: actor.id } : {};
}

/**
 * D-6: a dentist manages (and books into) only their own schedule. Same-clinic violations are 403; the caller has already
 * proven the target exists in the caller's clinic where that matters (a cross-clinic id is a 404 before this runs).
 */
export function assertOwnsDentist(actor: SchedulingActor | null | undefined, dentistId: string | null | undefined): void {
  assertActor(actor);
  if (actor.role === 'dentist' && (!dentistId || actor.id !== dentistId)) {
    throw new ForbiddenException('Dentists can only manage their own schedule');
  }
}

/** A dentist sees patient identity only on their own appointments. Clinic-wide roles see all; invalid actors see none. */
export function canSeePatient(actor: SchedulingActor | null | undefined, appointmentDentistId: string | null | undefined): boolean {
  try { assertActor(actor); } catch { return false; }
  return actor.role !== 'dentist' || (!!appointmentDentistId && actor.id === appointmentDentistId);
}

/**
 * Minimum non-identifying shape of an appointment that belongs to another dentist: occupancy only. Nothing
 * free-text or patient-related (no patient, notes, reason, complaint, phone or ids) survives.
 */
export function toOccupancy<T extends Record<string, any>>(a: T) {
  return {
    id: a.id, dentistId: a.dentistId, chairId: a.chairId ?? null,
    appointmentDate: a.appointmentDate, startTime: a.startTime, endTime: a.endTime, status: a.status,
    ...(a.dentist !== undefined && { dentist: a.dentist }),
    ...(a.chair !== undefined && { chair: a.chair }),
    patient: null,
  };
}

/** Applies the dentist-only redaction to a list of appointments (full row for own, occupancy for others). */
export function redactAppointments<T extends Record<string, any>>(actor: SchedulingActor | null | undefined, rows: T[]) {
  return rows.map(a => (canSeePatient(actor, a.dentistId) ? a : toOccupancy(a)));
}

/**
 * R2-01b: the response to a booking carries only what the caller already chose: the patient's id and name. A dentist's
 * booking response never includes phone, patient code or WhatsApp opt-in; receptionists/admins keep their intake response.
 */
export function bookingResponse<T extends Record<string, any>>(actor: SchedulingActor | null | undefined, appt: T): T {
  assertActor(actor);
  if (actor.role !== 'dentist' || !appt?.patient) return appt;
  return { ...appt, patient: { id: appt.patient.id, fullName: appt.patient.fullName } };
}
