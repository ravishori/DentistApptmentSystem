/**
 * EhrService
 *
 * Manages the complete clinical record for a patient:
 *  - DentalChart  — one chart per patient; 32 tooth rows on first access
 *  - Tooth        — FDI-numbered; condition, surfaces, history
 *  - Visit        — clinical encounters with diagnoses, vitals, notes
 *  - Diagnosis    — linked to visits and individual teeth
 */

import {
  Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException, Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateVisitDto, UpdateVisitDto, DiagnosisItemDto } from './dto/create-visit.dto';
import { UpdateToothDto, BulkUpdateToothDto, AMENDMENT_REASON_MIN, AMENDMENT_REASON_MAX } from './dto/update-tooth.dto';
import { ALL_FDI, SUPPORTED_FDI, isSupportedFdi, isPrimaryFdi } from './fdi';
import { ClinicalActor, assertClinicalActor, assertClinicalPatientAccess, ownClinicalScope } from '../patients/clinical-access';

/** Roles that may be named as the dentist of a visit: the same set the prescription service accepts as a prescriber. */
const VISIT_DENTIST_ROLES = ['dentist', 'clinic_admin'] as const;
const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002';
/** The visit date is a calendar date: take its YYYY-MM-DD part (a full timestamp must not shift the day by the server zone). */
const calendarDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);

type ToothPatch = { condition: UpdateToothDto['condition']; affectedSurfaces?: UpdateToothDto['affectedSurfaces']; notes?: string; reason: string };

@Injectable()
export class EhrService {
  private readonly logger = new Logger(EhrService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ── Dental Chart ──────────────────────────────────────────────────────────

  /**
   * Returns the chart for a patient, creating it (with all 32 teeth, atomically with the chart row) if absent. Idempotent under
   * concurrency: the chart row is unique per patient, so the loser of a race gets a unique violation and reads the winner's chart.
   */
  async getOrCreateChart(clinicId: string, patientId: string, actor: ClinicalActor) {
    await this.assertPatient(clinicId, patientId, actor);   // R2-01d: relationship gate BEFORE anything is read or created
    const read = () => this.prisma.dentalChart.findUnique({ where: { patientId }, include: { teeth: { orderBy: { fdiNumber: 'asc' } } } });

    const existing = await read();
    if (existing) return existing;
    try {
      const created = await this.prisma.dentalChart.create({
        data: { clinicId, patientId, teeth: { createMany: { data: ALL_FDI.map((n) => ({ fdiNumber: n, clinicId })) } } },
        include: { teeth: { orderBy: { fdiNumber: 'asc' } } },
      });
      this.logger.log(`Dental chart created for patient ${patientId}`);
      return created;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const winner = await read();
      if (!winner) throw e;
      return winner;
    }
  }

  /** Update a single tooth's condition, surfaces, and notes. A reason is required; history keeps the superseded state, the reason, the actor and the time. */
  async updateTooth(clinicId: string, patientId: string, fdiNumber: number, dto: UpdateToothDto, actor: ClinicalActor) {
    this.assertFdi(fdiNumber);
    this.rejectUnsupported(dto);
    const chart = await this.getOrCreateChart(clinicId, patientId, actor);
    const [updated] = await this.prisma.$transaction((tx) => this.applyTeeth(tx, chart, [fdiNumber], dto, actor));
    this.logger.log(`Tooth ${fdiNumber} updated to ${dto.condition} for patient ${patientId}`);
    return updated;
  }

  /**
   * Bulk-update teeth to the same condition: deduplicated, bounded (1-32 valid FDI numbers), ONE transaction (all or none), teeth locked in
   * ascending FDI order so concurrent bulk updates cannot deadlock. `affectedSurfaces` is applied only when supplied.
   */
  async bulkUpdateTeeth(clinicId: string, patientId: string, dto: BulkUpdateToothDto, actor: ClinicalActor) {
    const fdis = [...new Set(dto.fdiNumbers ?? [])].sort((a, b) => a - b);
    if (!fdis.length || fdis.length > SUPPORTED_FDI.length) throw new BadRequestException(`fdiNumbers must list between 1 and ${SUPPORTED_FDI.length} teeth`);
    fdis.forEach((n) => this.assertFdi(n));
    const chart = await this.getOrCreateChart(clinicId, patientId, actor);
    return this.prisma.$transaction((tx) => this.applyTeeth(tx, chart, fdis, dto, actor));
  }

  /** Locks each tooth row (FOR UPDATE), then appends the PREVIOUS state to its history and writes the new one. Runs inside the caller's transaction. */
  private async applyTeeth(tx: Prisma.TransactionClient, chart: { id: string; clinicId: string; teeth: Array<{ id: string; fdiNumber: number }> }, fdis: number[], patch: ToothPatch, actor: ClinicalActor) {
    const reason = typeof patch.reason === 'string' ? patch.reason.trim() : '';
    if (reason.length < AMENDMENT_REASON_MIN || reason.length > AMENDMENT_REASON_MAX) throw new BadRequestException(`A reason of ${AMENDMENT_REASON_MIN}-${AMENDMENT_REASON_MAX} characters is required for every tooth amendment`);
    const out: unknown[] = [];
    for (const fdi of fdis) {
      let ref = chart.teeth.find((t) => t.fdiNumber === fdi);
      if (!ref && isPrimaryFdi(fdi)) {
        // CH-1: a chart is created with the 32 permanent teeth; a primary tooth gets its row the first time it is charted (mixed dentition).
        // skipDuplicates = ON CONFLICT DO NOTHING, so a concurrent first charting of the same tooth cannot abort this transaction.
        await tx.tooth.createMany({ data: [{ chartId: chart.id, clinicId: chart.clinicId, fdiNumber: fdi }], skipDuplicates: true });
        const made = await tx.tooth.findFirst({ where: { chartId: chart.id, clinicId: chart.clinicId, fdiNumber: fdi }, select: { id: true, fdiNumber: true } });
        if (made) ref = made;
      }
      if (!ref) throw new NotFoundException(`Tooth ${fdi} not found`);
      await tx.$queryRaw`SELECT id FROM teeth WHERE id = ${ref.id}::uuid AND clinic_id = ${chart.clinicId}::uuid FOR UPDATE`;
      const tooth = await tx.tooth.findFirst({ where: { id: ref.id, clinicId: chart.clinicId } });
      if (!tooth) throw new NotFoundException(`Tooth ${fdi} not found`);
      const historyEntry = { condition: tooth.condition, affectedSurfaces: tooth.affectedSurfaces ?? [], notes: tooth.notes, changedAt: new Date().toISOString(), changedById: actor.id, changedByRole: actor.role, reason };
      out.push(await tx.tooth.update({
        where: { id: tooth.id },
        data: {
          condition: patch.condition,
          ...(patch.affectedSurfaces !== undefined ? { affectedSurfaces: patch.affectedSurfaces } : {}),   // omitted -> preserved
          ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
          history: { push: historyEntry },
        },
      }));
    }
    return out;
  }

  // ── Visits ────────────────────────────────────────────────────────────────

  /**
   * Creates a visit. In ONE transaction: the dentist (active dentist/clinic admin of THIS clinic) and the appointment (this clinic and patient,
   * not already linked to a visit) are validated, the visit and its diagnoses are written, and the patient's lastVisitDate moves forward only
   * (conditional update: never to an earlier date). A second visit for the same appointment is a 409, also when two requests race.
   */
  async createVisit(clinicId: string, patientId: string, dto: CreateVisitDto, actor: ClinicalActor) {
    assertClinicalActor(actor);
    // D8: a dentist creates visits only under their own identity; a client-supplied other dentist id is refused before any read or write
    if (actor.role === 'dentist' && dto.dentistId !== actor.id) throw new ForbiddenException('Dentists can only create visits in their own name');
    await this.assertPatient(clinicId, patientId, actor);
    const visitDate = calendarDate(dto.visitDate);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const dentist = await tx.user.findFirst({ where: { id: dto.dentistId, clinicId, isActive: true, role: { in: [...VISIT_DENTIST_ROLES] } }, select: { id: true } });
        if (!dentist) throw new NotFoundException('Dentist not found in this clinic');

        if (dto.appointmentId) {
          const appt = await tx.appointment.findFirst({ where: { id: dto.appointmentId, clinicId, patientId }, select: { id: true } });
          if (!appt) throw new NotFoundException('Appointment not found');
          const linked = await tx.visit.findFirst({ where: { appointmentId: dto.appointmentId }, select: { id: true } });
          if (linked) throw new ConflictException('A visit already exists for this appointment');
        }

        const visit = await tx.visit.create({
          data: {
            clinicId, patientId, dentistId: dto.dentistId, appointmentId: dto.appointmentId, visitDate,
            chiefComplaint: dto.chiefComplaint, clinicalNotes: dto.clinicalNotes, vitalSigns: dto.vitalSigns as any,
            ...(dto.diagnoses?.length ? { diagnoses: { createMany: { data: dto.diagnoses.map((d) => this.diagnosisRow(clinicId, patientId, d)) } } } : {}),
          },
          include: {
            diagnoses: true, prescriptions: { include: { items: true } }, attachments: true,
            dentist: { select: { id: true, fullName: true, role: true } },
          },
        });

        // Monotonic: only moves lastVisitDate forward (a back-dated visit never lowers it).
        await tx.patient.updateMany({
          where: { id: patientId, clinicId, OR: [{ lastVisitDate: null }, { lastVisitDate: { lt: visitDate } }] },
          data: { lastVisitDate: visitDate },
        });
        return visit;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('A visit already exists for this appointment');
      throw e;
    }
  }

  /** Visit of THIS patient in THIS clinic; anything else (other clinic, other patient) is a 404. */
  async updateVisit(clinicId: string, patientId: string, visitId: string, dto: UpdateVisitDto, actor: ClinicalActor) {
    const visit = await this.prisma.visit.findFirst({ where: { id: visitId, clinicId, patientId, ...ownClinicalScope(actor) }, select: { id: true } });
    if (!visit) throw new NotFoundException('Visit not found');

    return this.prisma.visit.update({
      where: { id: visitId },
      data: { chiefComplaint: dto.chiefComplaint, clinicalNotes: dto.clinicalNotes, vitalSigns: dto.vitalSigns as any },
      include: { diagnoses: true, prescriptions: { include: { items: true } }, attachments: true },
    });
  }

  async getVisit(clinicId: string, patientId: string, visitId: string, actor: ClinicalActor) {
    const visit = await this.prisma.visit.findFirst({
      where:   { id: visitId, clinicId, patientId, ...ownClinicalScope(actor) },
      include: {
        diagnoses:    true,
        prescriptions: { where: ownClinicalScope(actor), include: { items: { orderBy: { sortOrder: 'asc' } } } },
        attachments:  true,
        dentist:      { select: { id: true, fullName: true, specialization: true, avatarUrl: true } },
      },
    });
    if (!visit) throw new NotFoundException('Visit not found');
    return visit;
  }

  /** Patient timeline: visits newest-first, paginated. page >= 1, 1 <= limit <= 50 (anything else is a 400, never a query error). */
  async getPatientTimeline(clinicId: string, patientId: string, page = 1, limit = 10, actor?: ClinicalActor) {
    if (!Number.isInteger(page) || page < 1 || page > 10_000) throw new BadRequestException('page must be an integer between 1 and 10000');
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new BadRequestException('limit must be an integer between 1 and 50');
    await this.assertPatient(clinicId, patientId, actor);

    const skip  = (page - 1) * limit;
    const where = { clinicId, patientId, ...ownClinicalScope(actor) };   // D6: a dentist's timeline is their own visits only
    const [items, total] = await Promise.all([
      this.prisma.visit.findMany({
        where, orderBy: [{ visitDate: 'desc' }, { createdAt: 'desc' }], skip, take: limit,
        include: {
          diagnoses:    true,
          prescriptions: { where: ownClinicalScope(actor), include: { items: { orderBy: { sortOrder: 'asc' } } } },
          attachments:  true,
          dentist:      { select: { id: true, fullName: true, specialization: true, avatarUrl: true } },
        },
      }),
      this.prisma.visit.count({ where }),
    ]);
    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /** Adds a validated diagnosis to a visit of this patient and clinic. */
  async addDiagnosis(clinicId: string, visitId: string, patientId: string, data: DiagnosisItemDto, actor: ClinicalActor) {
    const visit = await this.prisma.visit.findFirst({ where: { id: visitId, clinicId, patientId, ...ownClinicalScope(actor) }, select: { id: true } });
    if (!visit) throw new NotFoundException('Visit not found');
    return this.prisma.diagnosis.create({ data: { ...this.diagnosisRow(clinicId, patientId, data), visitId } });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** Explicit field picking: nothing outside the DTO's own fields can reach the row (no id, clinicId, patientId, visitId, toothId, createdAt from a body). */
  private diagnosisRow(clinicId: string, patientId: string, d: DiagnosisItemDto) {
    return { clinicId, patientId, toothFdi: d.fdiNumber ?? null, icdCode: d.icdCode, description: d.description, severity: d.severity };
  }

  private assertFdi(n: number) {
    if (!isSupportedFdi(n)) throw new BadRequestException(`FDI number ${n} is not a valid permanent (11-48) or primary (51-85) tooth`);
  }

  private rejectUnsupported(dto: { treatmentNote?: unknown }) {
    if (dto.treatmentNote !== undefined && dto.treatmentNote !== null && dto.treatmentNote !== '') {
      throw new BadRequestException('treatmentNote is not supported; use notes');
    }
  }

  private async assertPatient(clinicId: string, patientId: string, actor: ClinicalActor | undefined) {
    await assertClinicalPatientAccess(this.prisma as any, clinicId, patientId, actor);
  }
}
