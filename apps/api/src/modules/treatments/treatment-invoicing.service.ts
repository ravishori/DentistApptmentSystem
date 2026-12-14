import { createHash } from 'crypto';
import {
  Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException, HttpException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/types/request.types';
import { MoneyError, toBasisPoints, paiseToDecimal, basisPointsToDecimal } from '../../common/money';
import { BillingService } from '../billing/billing.service';
import { calculateInvoice } from '../billing/invoice-calculation';
import { InvoicePlanItemsDto } from './dto/invoice-plan.dto';

type Tx = Prisma.TransactionClient;

/** Plan statuses whose completed items may be invoiced (DE-R01-TDS-001 v1.6 section 4, D-02). */
const BILLABLE_PLAN_STATUSES = new Set(['accepted', 'in_progress', 'completed']);

/**
 * D-10 (provisional): the lock wait inside the transaction. Prisma's interactive transaction `timeout` must stay ABOVE it so a lock wait ends with
 * PostgreSQL's own lock-timeout error (mapped to 409 below) rather than a Prisma P2028 transaction timeout. Final values are validated at G-1.
 */
export const INVOICING_LOCK_TIMEOUT_MS = 5_000;
export const INVOICING_TX_OPTIONS = { maxWait: 5_000, timeout: 20_000 } as const;

/** The global error classifier shows only the message of a 409; the stable machine code therefore leads the message. */
const conflict = (code: string, text: string) => new ConflictException(`${code}: ${text}`);

export interface PlanInvoiceResult {
  replayed: boolean;
  invoice: Record<string, unknown>;
  items: { planItemId: string; invoiceItemId: string | null }[];
}

@Injectable()
export class TreatmentInvoicingService {
  constructor(private readonly prisma: PrismaService, private readonly billing: BillingService) {}

  // -- helpers -----------------------------------------------------------------------------------------------

  /** Deterministic fingerprint of the canonical request (section 9): plan, sorted item ids, tax and discount in basis points, due date, notes. */
  static fingerprint(planId: string, itemIds: string[], taxBp: number, discountBp: number, dueDate: string | undefined, notes: string | undefined): string {
    const canonical = JSON.stringify({
      plan: planId,
      items: [...itemIds].sort(),
      taxBp,
      discountBp,
      dueDate: dueDate ? new Date(dueDate).toISOString() : null,
      notes: notes?.trim() ? notes.trim() : null,
    });
    return createHash('sha256').update(canonical).digest('hex');
  }

  private summary(inv: any): Record<string, unknown> {
    return {
      id: inv.id, invoiceNumber: inv.invoiceNumber, status: inv.status, patientId: inv.patientId, dentistId: inv.dentistId,
      appointmentId: inv.appointmentId, invoiceDate: inv.invoiceDate, dueDate: inv.dueDate,
      subtotal: inv.subtotal, discountPercent: inv.discountPercent, discountAmount: inv.discountAmount,
      taxPercent: inv.taxPercent, taxAmount: inv.taxAmount, cgst: inv.cgst, sgst: inv.sgst,
      totalAmount: inv.totalAmount, paidAmount: inv.paidAmount, balanceAmount: inv.balanceAmount,
    };
  }

  /** Maps database-level failures to the approved HTTP behaviour (section 7.3, 13.3). Everything else is rethrown unchanged. */
  private translate(e: unknown): never {
    if (e instanceof HttpException) throw e;
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      const target = `${JSON.stringify(e.meta ?? {})} ${e.message}`;
      if (e.code === 'P2002') {
        if (/appointment_id/.test(target)) throw conflict('appointment_already_invoiced', 'the appointment already has an invoice');
        if (/idempotency_key/.test(target)) throw conflict('idempotency_key_conflict', 'this Idempotency-Key was used concurrently for another request');
        if (/invoice_item_id/.test(target)) throw conflict('items_already_invoiced', 'one or more items were invoiced by another request');
        throw conflict('conflict', 'a record with these values already exists');
      }
      const sqlstate = String((e.meta as { code?: unknown } | undefined)?.code ?? /Code:\s*`?(\w{5})/.exec(e.message)?.[1] ?? '');
      if (sqlstate === '55P03' || /lock timeout/i.test(e.message)) throw conflict('lock_timeout', 'the plan or patient is busy; retry with the same Idempotency-Key');
      if (sqlstate === '40P01' || sqlstate === '40001' || e.code === 'P2034') throw conflict('transaction_conflict', 'the change conflicted with another update; retry with the same Idempotency-Key');
      if (e.code === 'P2028') throw conflict('transaction_timeout', 'the request took too long; retry with the same Idempotency-Key');
    }
    if (e instanceof Error && /lock timeout|deadlock detected/i.test(e.message)) {
      throw conflict('lock_timeout', 'the plan or patient is busy; retry with the same Idempotency-Key');
    }
    throw e;
  }

  // -- POST /treatments/:id/invoice -------------------------------------------------------------------------

  async invoiceItems(clinicId: string, user: AuthenticatedUser, planId: string, dto: InvoicePlanItemsDto, idempotencyKey: string): Promise<PlanInvoiceResult> {
    let taxBp: number; let discountBp: number;
    try {
      taxBp = toBasisPoints(dto.taxPercent, 'tax rate', 28);
      discountBp = toBasisPoints(dto.discountPercent ?? 0, 'discount', 100);
    } catch (e) {
      if (e instanceof MoneyError) throw new BadRequestException(e.message);
      throw e;
    }
    const fingerprint = TreatmentInvoicingService.fingerprint(planId, dto.itemIds, taxBp, discountBp, dto.dueDate, dto.notes);

    // Step 1 (no lock): the plan, clinic-scoped. Another clinic's plan is a 404, never revealed.
    const first = await this.prisma.treatmentPlan.findFirst({ where: { id: planId, clinicId }, select: { id: true, patientId: true, dentistId: true } });
    if (!first) throw new NotFoundException('Treatment plan not found');
    // D-09: a dentist invoices only their own plans.
    if (user.role === 'dentist' && first.dentistId !== user.id) throw new ForbiddenException('not_plan_owner: dentists can invoice only their own treatment plans');

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;   // INVOICING_LOCK_TIMEOUT_MS (a SET LOCAL value cannot be bound as a parameter)

        // Canonical lock order (section 7.2): patient, plan, items (ascending id), counter (inside createInvoiceInTx).
        const pat = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM patients WHERE id = ${first.patientId}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`);
        if (pat.length === 0) throw new NotFoundException('Patient not found');
        const lockedPlan = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM treatment_plans WHERE id = ${planId}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`);
        if (lockedPlan.length === 0) throw new NotFoundException('Treatment plan not found');
        const plan = await tx.treatmentPlan.findFirst({ where: { id: planId, clinicId }, select: { id: true, patientId: true, dentistId: true, status: true } });
        if (!plan) throw new NotFoundException('Treatment plan not found');
        if (plan.patientId !== first.patientId) throw conflict('plan_changed', 'the plan changed while the request was running; retry');
        if (!BILLABLE_PLAN_STATUSES.has(plan.status)) throw conflict('plan_not_billable', `a ${plan.status} plan cannot be invoiced (only accepted, in progress or completed plans)`);

        // Idempotency (section 9), checked under the patient lock.
        const existing = await tx.invoice.findFirst({ where: { clinicId, idempotencyKey } });
        if (existing) {
          if (existing.requestFingerprint !== fingerprint) throw conflict('idempotency_key_reuse', 'this Idempotency-Key was already used for a different request');
          const links = await tx.treatmentPlanItem.findMany({ where: { invoiceItem: { is: { invoiceId: existing.id } } }, select: { id: true, invoiceItemId: true }, orderBy: { id: 'asc' } });
          return { replayed: true, invoice: this.summary(existing), items: links.map((l) => ({ planItemId: l.id, invoiceItemId: l.invoiceItemId })) };
        }

        // Items: lock in ascending id order; every id must belong to THIS plan (else 404, indistinguishable from unknown).
        const ids = [...new Set(dto.itemIds)].sort();
        const locked = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`SELECT id FROM treatment_plan_items WHERE treatment_plan_id = ${planId}::uuid AND id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`);
        if (locked.length !== ids.length) throw new NotFoundException('Plan item not found');
        const rows = await tx.treatmentPlanItem.findMany({
          where: { id: { in: ids }, treatmentPlanId: planId },
          include: { invoiceItem: { select: { invoice: { select: { id: true, invoiceNumber: true } } } } },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        });
        const problems: string[] = [];
        for (const r of rows) {
          if (r.invoiceItemId) problems.push(`${r.id} already invoiced on ${r.invoiceItem?.invoice?.invoiceNumber ?? 'an invoice'}`);
          else if (r.status !== 'completed') problems.push(`${r.id} is ${r.status}, not completed`);
        }
        if (problems.length) throw conflict('items_not_billable', problems.slice(0, 5).join('; ') + (problems.length > 5 ? `; and ${problems.length - 5} more` : ''));

        // Duplicate-visit check and appointment association (sections 12.3 and 13): any invoice of any status counts.
        const apptIds = [...new Set(rows.map((r) => r.completedApptId).filter((x): x is string => !!x))];
        const apptInvoices = apptIds.length
          ? await tx.invoice.findMany({ where: { clinicId, appointmentId: { in: apptIds } }, select: { appointmentId: true, invoiceNumber: true } })
          : [];
        if (apptInvoices.length && !dto.acknowledgeExistingInvoice) {
          throw conflict('possible_duplicate_billing', `an appointment of these items already has invoice ${[...new Set(apptInvoices.map((i) => i.invoiceNumber))].slice(0, 5).join(', ')}; repeat with acknowledgeExistingInvoice to continue`);
        }
        let appointmentId: string | null = null;
        let ownerMismatch = false;
        if (apptIds.length === 1 && rows.every((r) => r.completedApptId === apptIds[0]) && apptInvoices.length === 0) {
          const appt = await tx.appointment.findFirst({ where: { id: apptIds[0], clinicId, patientId: plan.patientId }, select: { id: true, dentistId: true } });
          if (appt) { appointmentId = appt.id; ownerMismatch = appt.dentistId !== plan.dentistId; }
        }

        // Snapshot lines from the locked rows (the request carries no money) and the existing calculator (integer paise, half-up).
        let calc: ReturnType<typeof calculateInvoice>;
        try {
          calc = calculateInvoice({
            items: rows.map((r) => ({ quantity: r.quantity, unitPrice: r.unitPrice.toString(), discountPercent: r.discountPct.toString() })),
            discountPercent: basisPointsToDecimal(discountBp),
            taxPercent: basisPointsToDecimal(taxBp),
          });
        } catch (e) {
          if (e instanceof MoneyError) throw new BadRequestException(e.message);
          throw e;
        }
        const lines = rows.map((r, i) => ({
          description: r.description,
          toothNumber: r.toothNumber ?? undefined,
          quantity: calc.lines[i].quantity,
          unitPrice: paiseToDecimal(calc.lines[i].unitPricePaise),
          discountPercent: basisPointsToDecimal(calc.lines[i].discountBp),
          lineTotal: paiseToDecimal(calc.lines[i].lineTotalPaise),
          procedureId: r.procedureId,
          sortOrder: i,
        }));

        const invoice = await this.billing.createInvoiceInTx(tx, clinicId, {
          patientId: plan.patientId, appointmentId, dentistId: plan.dentistId,
          dueDate: dto.dueDate, notes: dto.notes, calc, lines, idempotencyKey, requestFingerprint: fingerprint,
        });

        // Link each plan item to its own line (conditional update: exactly one row each, or the whole transaction rolls back).
        const byOrder = [...invoice.items].sort((a, b) => a.sortOrder - b.sortOrder);
        if (byOrder.length !== rows.length) throw new ConflictException('plan_invoice_mismatch: line count differs from item count');
        const pairs: { planItemId: string; invoiceItemId: string }[] = [];
        for (let i = 0; i < rows.length; i++) {
          const upd = await tx.treatmentPlanItem.updateMany({ where: { id: rows[i].id, invoiceItemId: null, status: 'completed' }, data: { invoiceItemId: byOrder[i].id } });
          if (upd.count !== 1) throw conflict('items_already_invoiced', `item ${rows[i].id} could not be linked`);
          pairs.push({ planItemId: rows[i].id, invoiceItemId: byOrder[i].id });
        }

        await tx.auditLog.create({
          data: {
            clinicId, userId: user.id, action: 'update', entityType: 'treatment_plan', entityId: planId,
            meta: {
              event: 'items_invoiced', patientId: plan.patientId, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, pairs,
              totals: { subtotal: invoice.subtotal.toString(), tax: invoice.taxAmount.toString(), total: invoice.totalAmount.toString() },
              taxPercent: basisPointsToDecimal(taxBp), discountPercent: basisPointsToDecimal(discountBp),
              idempotencyKey, acknowledgedExistingInvoice: !!dto.acknowledgeExistingInvoice && apptInvoices.length > 0,
              appointmentId, ...(ownerMismatch && { ownerMismatch: true }), actorRole: user.role,
            } as Prisma.InputJsonValue,
          },
        });

        return { replayed: false, invoice: this.summary(invoice), items: pairs };
      }, INVOICING_TX_OPTIONS);
    } catch (e) {
      return this.translate(e);
    }
  }

  // -- GET /treatments/:id/invoices --------------------------------------------------------------------------

  /** Invoices created from (or linked to) this plan. Invoice number and status are visible to every plan reader; money only to non-dentists and to a dentist for invoices they own. */
  async listInvoices(clinicId: string, user: AuthenticatedUser, planId: string) {
    const plan = await this.prisma.treatmentPlan.findFirst({ where: { id: planId, clinicId }, select: { id: true } });
    if (!plan) throw new NotFoundException('Treatment plan not found');
    const links = await this.prisma.treatmentPlanItem.findMany({
      where: { treatmentPlanId: planId, invoiceItemId: { not: null } },
      select: { id: true, description: true, invoiceItem: { select: { id: true, invoice: true } } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    const byInvoice = new Map<string, any>();
    for (const l of links) {
      const inv = l.invoiceItem?.invoice;
      if (!inv || inv.clinicId !== clinicId) continue;
      const showMoney = user.role !== 'dentist' || inv.dentistId === user.id;
      if (!byInvoice.has(inv.id)) {
        byInvoice.set(inv.id, {
          id: inv.id, invoiceNumber: inv.invoiceNumber, status: inv.status, invoiceDate: inv.invoiceDate,
          ...(showMoney && { totalAmount: inv.totalAmount, paidAmount: inv.paidAmount, balanceAmount: inv.balanceAmount }),
          items: [] as { planItemId: string; invoiceItemId: string; description: string }[],
        });
      }
      byInvoice.get(inv.id).items.push({ planItemId: l.id, invoiceItemId: l.invoiceItem!.id, description: l.description });
    }
    return { items: [...byInvoice.values()] };
  }
}
