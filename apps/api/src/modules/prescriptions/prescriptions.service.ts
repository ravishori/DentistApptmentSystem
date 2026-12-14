/**
 * PrescriptionsService
 *
 * Manages prescriptions and prescription templates.
 * PDF generation is delegated to PdfService.
 */

import {
  Injectable, NotFoundException, ForbiddenException, Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreatePrescriptionDto, CreateTemplateDto,
} from './dto/create-prescription.dto';
import { PdfService } from './pdf.service';
import { ClinicalActor, assertClinicalActor, assertClinicalPatientAccess, ownClinicalScope } from '../patients/clinical-access';

@Injectable()
export class PrescriptionsService {
  private readonly logger = new Logger(PrescriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pdf:    PdfService,
  ) {}

  // ── Prescriptions ─────────────────────────────────────────────────────────

  async create(clinicId: string, patientId: string, dto: CreatePrescriptionDto, actor: { id: string; role: string }) {
    assertClinicalActor(actor);
    // A dentist can only issue prescriptions in their own name (no attributing one to a colleague's registration number).
    if (actor.role === 'dentist' && dto.dentistId !== actor.id) {
      throw new ForbiddenException('A dentist can only issue prescriptions in their own name');
    }

    await assertClinicalPatientAccess(this.prisma as any, clinicId, patientId, actor);   // R2-01d: relationship gate (clinic-scoped 404)

    if (dto.visitId) {
      const visit = await this.prisma.visit.findFirst({
        where: { id: dto.visitId, clinicId, patientId, ...ownClinicalScope(actor) },   // a dentist links only their own visit
      });
      if (!visit) throw new NotFoundException('Visit not found');
    }

    // The prescriber and the template must belong to THIS clinic; the prescriber must be an active dentist/clinic admin.
    const prescriber = await this.prisma.user.findFirst({
      where:  { id: dto.dentistId, clinicId, isActive: true, role: { in: ['dentist', 'clinic_admin'] } },
      select: { id: true },
    });
    if (!prescriber) throw new NotFoundException('Dentist not found');
    if (dto.templateId) await this.getTemplate(clinicId, dto.templateId);

    const prescription = await this.prisma.prescription.create({
      data: {
        clinicId,
        patientId,
        visitId:    dto.visitId,
        dentistId:  dto.dentistId,
        templateId: dto.templateId,
        notes:      dto.notes,
        items: {
          createMany: {
            data: dto.items.map((item, i) => ({
              medicineName: item.medicineName,
              dosage:       item.dosage,
              frequency:    item.frequency,
              duration:     item.duration,
              instructions: item.instructions,
              quantity:     item.quantity,
              sortOrder:    item.sortOrder ?? i,
            })),
          },
        },
      },
      include: {
        items:   { orderBy: { sortOrder: 'asc' } },
        patient: { select: { fullName: true, phone: true, dateOfBirth: true, age: true } },
        dentist: { select: { fullName: true, specialization: true, registrationNumber: true } },
      },
    });
    const clinic = await this.prisma.clinic.findUniqueOrThrow({
      where:  { id: clinicId },
      select: { name: true, address: true, phone: true },
    });

    this.logger.log(`Prescription created: ${prescription.id} for patient ${patientId}`);
    return { ...prescription, clinic };
  }

  async findAll(clinicId: string, patientId: string, page = 1, limit = 20, actor?: ClinicalActor) {
    await assertClinicalPatientAccess(this.prisma as any, clinicId, patientId, actor);
    const skip  = (page - 1) * limit;
    const where = { clinicId, patientId, ...ownClinicalScope(actor) };   // D6: a dentist lists only their own prescriptions

    const [items, total] = await Promise.all([
      this.prisma.prescription.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        skip,
        take: limit,
        include: {
          items:   { orderBy: { sortOrder: 'asc' } },
          dentist: { select: { fullName: true, specialization: true } },
        },
      }),
      this.prisma.prescription.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  /** A prescription id alone never authorizes access: clinic, patient (from the route) and, for a dentist, ownership must all match. */
  async findOne(clinicId: string, patientId: string, id: string, actor?: ClinicalActor) {
    assertClinicalActor(actor);
    const rx = await this.prisma.prescription.findFirst({
      where:   { id, clinicId, patientId, ...ownClinicalScope(actor) },
      include: {
        items:   { orderBy: { sortOrder: 'asc' } },
        patient: { select: { fullName: true, phone: true, dateOfBirth: true, age: true, gender: true } },
        dentist: { select: { fullName: true, specialization: true, registrationNumber: true, qualification: true } },
      },
    });
    if (!rx) throw new NotFoundException('Prescription not found');
    const clinic = await this.prisma.clinic.findUniqueOrThrow({
      where:  { id: clinicId },
      select: { name: true, address: true, phone: true, email: true, gstNumber: true },
    });
    return { ...rx, clinic };
  }

  /** Generate a PDF and optionally persist the URL to the record. */
  async generatePdf(clinicId: string, patientId: string, rxId: string, actor?: ClinicalActor): Promise<Buffer> {
    const rx = await this.findOne(clinicId, patientId, rxId, actor);   // authorize BEFORE any PDF is built
    const pdfBuffer = await this.pdf.generatePrescriptionPdf(rx as any);

    // Store the URL if you later upload to S3 (stub — wire up S3Service to save pdfUrl)
    this.logger.log(`PDF generated for prescription ${rxId}`);

    return pdfBuffer;
  }

  // ── Templates ─────────────────────────────────────────────────────────────

  async createTemplate(clinicId: string, dto: CreateTemplateDto) {
    return this.prisma.prescriptionTemplate.create({
      data: {
        clinicId,
        name:        dto.name,
        description: dto.description,
        items:       dto.items as any,
      },
    });
  }

  async listTemplates(clinicId: string) {
    return this.prisma.prescriptionTemplate.findMany({
      where:   { clinicId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async getTemplate(clinicId: string, id: string) {
    const t = await this.prisma.prescriptionTemplate.findFirst({
      where: { id, clinicId },
    });
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }

  async deleteTemplate(clinicId: string, id: string) {
    await this.getTemplate(clinicId, id);
    return this.prisma.prescriptionTemplate.update({
      where: { id },
      data:  { isActive: false },
    });
  }
}
