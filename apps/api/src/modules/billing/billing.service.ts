import {
  Injectable, NotFoundException, BadRequestException, ConflictException,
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
import { calculateInvoice } from './invoice-calculation';
import { MoneyError, basisPointsToDecimal, paiseToDecimal } from '../../common/money';

/** Prepared, validated input for `BillingService.createInvoiceInTx`. */
export interface CreateInvoiceInTxInput {
  patientId:      string;
  appointmentId?: string | null;
  dentistId:      string | null;
  dueDate?:       string | Date;
  notes?:         string;
  calc:           ReturnType<typeof calculateInvoice>;
  /** R-01 Step 4: stored with the invoice by the plan-to-invoice path only (both set or both absent; CHECK invoices_idempotency_pair_chk). Manual invoices pass neither. */
  idempotencyKey?:     string;
  requestFingerprint?: string;
  lines: {
    description:     string;
    toothNumber?:    string;
    quantity:        number;
    unitPrice:       string;
    discountPercent: string;
    lineTotal:       string;
    /** R-01 Step 4: set by the plan path so the created lines can be matched back to their plan items; the manual path passes neither. */
    procedureId?:    string | null;
    sortOrder?:      number;
  }[];
}

@Injectable()
export class BillingService {

  constructor(
    private readonly prisma:  PrismaService,
    private readonly config:  ConfigService,
    private readonly emitter: EventEmitter2,
    private readonly ledger:  BillingLedgerService,
  ) {}

  /**
   * WP-BILL-2B: next INV-YYYY-NNNNN for this clinic and calendar year, from the per-clinic counter table. ONE atomic upsert: the conflict row lock
   * serialises concurrent creations in the same clinic until the surrounding transaction ends, so numbers are unique and gap-free per commit, and a
   * rolled-back invoice also rolls its number back. Must run inside the invoice-creation transaction (`tx`).
   */
  private async allocateInvoiceNumber(tx: Prisma.TransactionClient, clinicId: string): Promise<string> {
    const year = new Date().getFullYear();
    const rows = await tx.$queryRaw<{ last_number: number }[]>(
      Prisma.sql`INSERT INTO invoice_counters (clinic_id, year, last_number) VALUES (${clinicId}::uuid, ${year}::smallint, 1)
                 ON CONFLICT (clinic_id, year) DO UPDATE SET last_number = invoice_counters.last_number + 1
                 RETURNING last_number`,
    );
    return `INV-${year}-${String(rows[0].last_number).padStart(5, '0')}`;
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

    // WP-BILL-1: integer-paise calculation (see invoice-calculation.ts for the rounding policy). Invalid money input is a 400, never a silent fix.
    let calc: ReturnType<typeof calculateInvoice>;
    try {
      calc = calculateInvoice({ items: dto.items, discountPercent: dto.discountPercent, taxPercent: dto.taxPercent });
    } catch (e) {
      if (e instanceof MoneyError) throw new BadRequestException(e.message);
      throw e;
    }
    const dec = paiseToDecimal;   // exact two-decimal strings: Prisma passes them to NUMERIC(_,2) unchanged
    const lines = dto.items.map((item, i) => ({
      description:     item.description,
      toothNumber:     item.toothNumber,
      quantity:        calc.lines[i].quantity,
      unitPrice:       dec(calc.lines[i].unitPricePaise),
      discountPercent: basisPointsToDecimal(calc.lines[i].discountBp),
      lineTotal:       dec(calc.lines[i].lineTotalPaise),
    }));

    // WP-BILL-2A: invoice header, line items, the patient's outstanding balance and the invoice number are ONE transaction: all succeed or none do.
    // The transaction body is `createInvoiceInTx` (R-01 Step 1, DE-R01-TDS-001 v1.6 section 14.2), shared with the future plan-to-invoice path.
    return this.prisma.$transaction((tx) => this.createInvoiceInTx(tx, clinicId, {
      patientId:     dto.patientId,
      appointmentId: dto.appointmentId,
      dentistId:     ownerId,
      dueDate:       dto.dueDate,
      notes:         dto.notes,
      calc,
      lines,
    }));
  }

  /**
   * Post-validation body of invoice creation, to run INSIDE the caller's transaction (`tx`). Behaviour is exactly that of the former inline body of
   * `create` (pinned by billing-create-characterisation.spec.ts): the patient row is locked (tenant-scoped) first, so concurrent invoices for one
   * patient serialise their balance updates; the counter upsert then serialises numbering per clinic; the invoice and lines are inserted; and the
   * patient's outstanding balance is increased by the total. Lock order is always patient -> counter; payments lock invoice -> patient, and a new
   * invoice is invisible to them until commit, so no cycle exists. The caller validates the patient, ownership and money input BEFORE opening the
   * transaction and supplies the prepared `calc` and `lines`.
   */
  async createInvoiceInTx(tx: Prisma.TransactionClient, clinicId: string, input: CreateInvoiceInTxInput) {
    const dec = paiseToDecimal;
    const totalAmount = dec(input.calc.totalPaise);

    const locked = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id FROM patients WHERE id = ${input.patientId}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`,
    );
    if (locked.length === 0) throw new NotFoundException('Patient not found');

    const invoiceNumber = await this.allocateInvoiceNumber(tx, clinicId);

    const invoice = await tx.invoice.create({
      data: {
        clinicId,
        invoiceNumber,
        patientId:      input.patientId,
        appointmentId:  input.appointmentId,
        dentistId:      input.dentistId,
        invoiceDate:    new Date(),
        dueDate:        input.dueDate ? new Date(input.dueDate) : undefined,
        subtotal:       dec(input.calc.subtotalPaise),
        discountPercent: basisPointsToDecimal(input.calc.discountBp),
        discountAmount: dec(input.calc.discountPaise),
        taxPercent:     basisPointsToDecimal(input.calc.taxBp),
        taxAmount:      dec(input.calc.taxPaise),
        cgst:           dec(input.calc.cgstPaise),
        sgst:           dec(input.calc.sgstPaise),
        igst:          '0.00',
        totalAmount,
        paidAmount:    '0.00',
        balanceAmount: totalAmount,
        notes:         input.notes,
        status:        'draft',
        idempotencyKey:     input.idempotencyKey,
        requestFingerprint: input.requestFingerprint,
        items: { create: input.lines },
      },
      include: {
        items:   true,
        patient: { select: { id: true, fullName: true, phone: true } },
      },
    });

    const bumped = await tx.patient.updateMany({
      where: { id: input.patientId, clinicId },
      data:  { outstandingBalance: { increment: totalAmount } },
    });
    if (bumped.count !== 1) throw new NotFoundException('Patient not found');   // rolls the whole transaction back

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
    idempotencyKey?: string,
  ) {
    // All validation (draft/cancelled/refunded/paid, overpayment), the payment row, the invoice update and the patient balance
    // happen in one locked transaction inside the ledger service.
    const r = await this.ledger.recordPayment({
      clinicId, invoiceId, source: 'manual', amount: dto.amount, method: dto.method,
      transactionRef: dto.transactionRef, idempotencyKey, notes: dto.notes,
      paidAt: dto.paidAt ? new Date(dto.paidAt) : undefined, recordedById: userId,
    });
    if (r.outcome === 'duplicate') {
      // Idempotent retry (same Idempotency-Key, or same transaction reference on this invoice): report the current state, record nothing, emit nothing.
      const cur = await this.prisma.invoice.findFirst({ where: { id: invoiceId, clinicId }, select: { balanceAmount: true, status: true } });
      return { success: true, duplicate: true, newBalance: cur ? Number(cur.balanceAmount) : undefined, status: cur?.status };
    }
    if (r.outcome !== 'applied') throw new BadRequestException('Payment could not be applied');

    this.emitter.emit('payment.manual', { invoiceId, clinicId, amount: dto.amount, method: dto.method });
    return { success: true, newBalance: r.balance, status: r.status };
  }

  // ── Cancel invoice ────────────────────────────────────────────────────────

  async cancel(clinicId: string, invoiceId: string, actorId: string | null = null) {
    try {
      return await this.ledger.cancelInvoice(clinicId, invoiceId, actorId);
    } catch (e) {
      // D-30: a lock timeout (SQLSTATE 55P03, including when Prisma wraps it) on the cancellation path is a retryable 409. Mapped here only; the global classifier is untouched.
      const code = e instanceof Prisma.PrismaClientKnownRequestError ? String((e.meta as { code?: unknown } | undefined)?.code ?? /Code:\s*`?(\w{5})/.exec(e.message)?.[1] ?? '') : '';
      // R-01 G-1 / D1: a real deadlock (SQLSTATE 40P01) is retryable too. Prisma surfaces it as PrismaClientUnknownRequestError whose SQLSTATE is only inside the message text
      // (`code: "40P01"`), so it is matched there as well as in meta.code. Cancellation path only; no retry is attempted and the transaction has already rolled back.
      if (code === '40P01' || (e instanceof Error && /\b40P01\b|deadlock detected/i.test(e.message))) {
        throw new ConflictException('invoice_busy: the invoice was being updated by another request at the same moment; nothing was changed, retry shortly');
      }
      if (code === '55P03' || (e instanceof Error && /lock timeout|55P03/i.test(e.message))) {
        throw new ConflictException('invoice_busy: the invoice is being updated by another request; nothing was changed, retry shortly');
      }
      throw e;
    }
  }
}
