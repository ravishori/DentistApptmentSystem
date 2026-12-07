import {
  Injectable, NotFoundException, BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateInvoiceDto, FilterInvoicesDto } from './dto/billing.dto';
import { RecordManualPaymentDto } from './dto/manual-payment.dto';
import { Prisma } from '@prisma/client';
import { BillingLedgerService } from './billing-ledger.service';
import { unflaggedPaymentWhere } from './reconciliation';
import { BillingActor, assertBillingActor, invoiceOwnerScope } from './billing-privacy';

@Injectable()
export class BillingService {

  constructor(
    private readonly prisma:  PrismaService,
    private readonly config:  ConfigService,
    private readonly emitter: EventEmitter2,
    private readonly ledger:  BillingLedgerService,
  ) {}

  private async nextInvoiceNumber(clinicId: string): Promise<string> {
    const year  = new Date().getFullYear();
    const count = await this.prisma.invoice.count({ where: { clinicId } });
    return `INV-${year}-${String(count + 1).padStart(5, '0')}`;
  }

  // ── Create invoice ────────────────────────────────────────────────────────

  async create(clinicId: string, dto: CreateInvoiceDto) {
    const patient = await this.prisma.patient.findFirst({
      where: { id: dto.patientId, clinicId },
    });
    if (!patient) throw new NotFoundException('Patient not found');

    // O-8 D1: ownership. Appointment-linked: the appointment (same clinic AND same patient) supplies the dentist. Manual: only an explicit,
    // validated dentist of this clinic. Never inferred from the patient or from who is creating the invoice. Otherwise NULL (no owner).
    let ownerId: string | null = null;
    if (dto.appointmentId) {
      const appt = await this.prisma.appointment.findFirst({ where: { id: dto.appointmentId, clinicId, patientId: dto.patientId }, select: { dentistId: true } });
      if (!appt) throw new NotFoundException('Appointment not found');
      if (dto.dentistId && dto.dentistId !== appt.dentistId) throw new BadRequestException('dentistId does not match the dentist of the appointment');
      ownerId = appt.dentistId;
    } else if (dto.dentistId) {
      const dentist = await this.prisma.user.findFirst({ where: { id: dto.dentistId, clinicId, isActive: true, role: { in: ['dentist', 'clinic_admin'] } }, select: { id: true } });
      if (!dentist) throw new NotFoundException('Dentist not found');
      ownerId = dentist.id;
    }

    const invoiceNumber = await this.nextInvoiceNumber(clinicId);

    // Calculate line totals and subtotal
    let subtotal = 0;
    const lines = dto.items.map((item) => {
      const lineTotal = item.quantity * item.unitPrice * (1 - (item.discountPercent ?? 0) / 100);
      subtotal += lineTotal;
      return {
        description:     item.description,
        toothNumber:     item.toothNumber,
        quantity:        item.quantity,
        unitPrice:       item.unitPrice,
        discountPercent: item.discountPercent ?? 0,
        lineTotal,
      };
    });

    const discountPercent = dto.discountPercent ?? 0;
    const discountAmount  = subtotal * discountPercent / 100;
    const taxPercent      = dto.taxPercent ?? 18;
    const taxableAmount   = subtotal - discountAmount;
    const taxAmount       = taxableAmount * taxPercent / 100;
    const totalAmount     = taxableAmount + taxAmount;
    // Split GST: CGST + SGST for intra-state; IGST for inter-state (default intra-state)
    const cgst = Math.round(taxAmount / 2 * 100) / 100;
    const sgst = Math.round((taxAmount - cgst) * 100) / 100;

    const invoice = await this.prisma.invoice.create({
      data: {
        clinicId,
        invoiceNumber,
        patientId:      dto.patientId,
        appointmentId:  dto.appointmentId,
        dentistId:      ownerId,
        invoiceDate:    new Date(),
        dueDate:        dto.dueDate ? new Date(dto.dueDate) : undefined,
        subtotal,
        discountPercent,
        discountAmount,
        taxPercent,
        taxAmount,
        cgst,
        sgst,
        igst:          0,
        totalAmount,
        paidAmount:    0,
        balanceAmount: totalAmount,
        notes:         dto.notes,
        status:        'draft',
        items: { create: lines },
      },
      include: {
        items:   true,
        patient: { select: { id: true, fullName: true, phone: true } },
      },
    });

    // Update patient outstanding balance
    await this.prisma.patient.update({
      where: { id: dto.patientId },
      data:  { outstandingBalance: { increment: totalAmount } },
    });

    return invoice;
  }

  // ── List invoices ─────────────────────────────────────────────────────────

  async findAll(clinicId: string, dto: FilterInvoicesDto, actor: BillingActor) {
    assertBillingActor(actor);
    const { status, patientId, page = 1, limit = 20 } = dto;
    const skip = (page - 1) * limit;

    const where: Prisma.InvoiceWhereInput = {
      clinicId,
      ...(status    && { status }),
      ...(patientId && { patientId }),
      ...invoiceOwnerScope(actor),   // R2-01d: a dentist sees only invoices of their own appointments (spread last)
    };

    const [items, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        include: { patient: { select: { id: true, fullName: true, phone: true } } },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.invoice.count({ where }),
    ]);

    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  // ── Single invoice ────────────────────────────────────────────────────────

  async findOne(clinicId: string, id: string, actor: BillingActor) {
    assertBillingActor(actor);
    const invoice = await this.prisma.invoice.findFirst({
      where:   { id, clinicId, ...invoiceOwnerScope(actor) },
      include: {
        items:    true,
        patient:  { select: { id: true, fullName: true, phone: true, email: true } },
        payments: { orderBy: { paidAt: 'desc' } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  // ── Stats ─────────────────────────────────────────────────────────────────

  async stats(clinicId: string) {
    const now       = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const unflagged = await unflaggedPaymentWhere(this.prisma, clinicId);
    const [thisMonthRevenue, outstanding, paidCount, pendingCount] = await Promise.all([
      this.prisma.payment.aggregate({
        where:  { clinicId, ...unflagged, status: 'success', paidAt: { gte: monthStart } },
        _sum:   { amount: true },
      }),
      this.prisma.invoice.aggregate({
        where:  { clinicId, status: { in: ['sent', 'partially_paid'] } },
        _sum:   { balanceAmount: true },
      }),
      this.prisma.invoice.count({ where: { clinicId, status: 'paid' } }),
      this.prisma.invoice.count({
        where: { clinicId, status: { in: ['draft', 'sent', 'partially_paid'] } },
      }),
    ]);

    return {
      thisMonth:    Number(thisMonthRevenue._sum.amount ?? 0),
      outstanding:  Number(outstanding._sum.balanceAmount ?? 0),
      paidCount,
      pendingCount,
    };
  }

  // ── Record manual payment ─────────────────────────────────────────────────

  async recordManualPayment(
    clinicId: string,
    invoiceId: string,
    dto: RecordManualPaymentDto,
    userId?: string,
  ) {
    // All validation (draft/cancelled/refunded/paid, overpayment), the payment row, the invoice update and the patient balance
    // happen in one locked transaction inside the ledger service.
    const r = await this.ledger.recordPayment({
      clinicId, invoiceId, source: 'manual', amount: dto.amount, method: dto.method,
      transactionRef: dto.transactionRef, notes: dto.notes,
      paidAt: dto.paidAt ? new Date(dto.paidAt) : undefined, recordedById: userId,
    });
    if (r.outcome !== 'applied') throw new BadRequestException('Payment could not be applied');

    this.emitter.emit('payment.manual', { invoiceId, clinicId, amount: dto.amount, method: dto.method });
    return { success: true, newBalance: r.balance, status: r.status };
  }

  // ── Cancel invoice ────────────────────────────────────────────────────────

  async cancel(clinicId: string, invoiceId: string) {
    return this.ledger.cancelInvoice(clinicId, invoiceId);
  }
}
