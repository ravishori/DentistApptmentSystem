import { ForbiddenException, NotFoundException } from '@nestjs/common';

/**
 * R2-01d (D6/D7/D8): the clinical-record authorization policy shared by EHR, visits, diagnoses, prescriptions and documents.
 * The actor is ALWAYS the verified token's user. Two independent controls:
 *
 *  1. PATIENT RELATIONSHIP (the shared dental chart, and the gate in front of everything else). A dentist reaches a patient's
 *     clinical area only if the patient has an appointment, a visit or a prescription with THIS dentist, or is still UNASSIGNED
 *     (no appointment, no visit, no prescription with anyone: a newly registered patient). The unassigned rule is what lets a
 *     dentist start the first clinical encounter without a circular "needs an existing appointment" dependency; once any other
 *     dentist has a relationship, the patient is no longer open to the rest.
 *  2. RECORD OWNERSHIP. Visits, diagnoses (through their visit), prescriptions and visit-attached documents belong to the dentist
 *     named on them; a dentist reads and changes only their own.
 *
 * Clinical permissions (`treatments:*`) are enforced by the controllers. Administrators are not given clinical access by this
 * module (owner decision D10): if the permission map ever grants it, they are clinic-wide here. Everything else fails closed.
 */
export interface ClinicalActor { id: string; role: string }

export function assertClinicalActor(actor: ClinicalActor | null | undefined): asserts actor is ClinicalActor {
  if (!actor || typeof actor.id !== 'string' || !actor.id || !['dentist', 'clinic_admin', 'super_admin'].includes(actor.role)) {
    throw new ForbiddenException('Access denied');
  }
}

/** Minimal client surface the gate needs (kept structural so a transaction client works too). */
interface GateClient {
  patient: { findFirst(args: any): Promise<any> };
  appointment: { findFirst(args: any): Promise<any> };
  visit: { findFirst(args: any): Promise<any> };
  prescription: { findFirst(args: any): Promise<any> };
}

/**
 * Patient gate for a clinical request. 404 when the patient is not in the caller's clinic, or (for a dentist) when the patient
 * already has a clinical relationship with someone else and none with this dentist. Every check is a clinic-scoped Prisma query;
 * nothing about the patient is returned before the gate passes.
 */
export async function assertClinicalPatientAccess(db: GateClient, clinicId: string, patientId: string, actor: ClinicalActor | null | undefined): Promise<void> {
  assertClinicalActor(actor);
  const patient = await db.patient.findFirst({ where: { id: patientId, clinicId }, select: { id: true } });
  if (!patient) throw new NotFoundException('Patient not found');
  if (actor.role !== 'dentist') return;
  const mine = { clinicId, patientId, dentistId: actor.id }; const anyone = { clinicId, patientId };
  const sel = { select: { id: true } };
  const [a, v, r] = await Promise.all([
    db.appointment.findFirst({ where: mine, ...sel }), db.visit.findFirst({ where: mine, ...sel }), db.prescription.findFirst({ where: mine, ...sel }),
  ]);
  if (a || v || r) return;
  const [oa, ov, or] = await Promise.all([
    db.appointment.findFirst({ where: anyone, ...sel }), db.visit.findFirst({ where: anyone, ...sel }), db.prescription.findFirst({ where: anyone, ...sel }),
  ]);
  if (!oa && !ov && !or) return;   // unassigned: a newly registered patient; the first clinical encounter creates the relationship
  throw new NotFoundException('Patient not found');
}

/** Record ownership fragment for visits and prescriptions (both carry `dentistId`). Empty for clinic-wide roles. */
export function ownClinicalScope(actor: ClinicalActor | null | undefined): { dentistId?: string } {
  assertClinicalActor(actor);
  return actor.role === 'dentist' ? { dentistId: actor.id } : {};
}

/** Document types that are clinical content: they need `treatments:read` (and the relationship gate for dentists). */
export const CLINICAL_DOCUMENT_TYPES = ['xray', 'report', 'lab_result', 'prescription', 'photo'] as const;
export const isClinicalDocumentType = (t: string | null | undefined): boolean => (CLINICAL_DOCUMENT_TYPES as readonly string[]).includes(t ?? '');
