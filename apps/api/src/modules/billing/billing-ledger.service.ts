/**
 * BillingLedgerService: the ONLY writer of invoice payment state (paid_amount, balance_amount, status, paid_at)
 * and of patient.outstandingBalance changes caused by payments, refunds and cancellation.
 *
 * Every operation runs in ONE transaction that first takes a row lock on the invoice (SELECT ... FOR UPDATE, tenant-scoped).
 * Concurrent payments, refunds and cancellations of the same invoice are therefore serialised, and the idempotency check
 * (unique razorpay_payment_id) is made AFTER the lock so a concurrent replay sees the winner's row.
 *
 * Money that has genuinely been captured by the gateway is never discarded: if it cannot be settled against the invoice
 * (cancelled / refunded / draft / already paid invoice, or more than the balance) the payment row is still recorded and is
 * flagged for manual reconciliation in `gateway_response.reconciliation`, and the invoice is left UNCHANGED.
 * (No schema field is needed: payments.gateway_response is existing JSONB.)
 *
 * Replaces the database trigger sync_invoice_paid(), which cannot work (enum/text mismatch) and is removed by the
 * dated migration once every writer goes through this service.
 */
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MAX_AMOUNT_PAISE, MoneyError, paiseToDecimal, toPaise, toPaiseStrict } from '../../common/money';
import { CANCEL_LOCK_TIMEOUT_MS, CANCEL_TX_OPTIONS, releaseOrHoldPlanItems } from './invoice-plan-release';

type Tx = Prisma.TransactionClient;

/** Integer paise: all arithmetic is done on integers so 0.1 + 0.2 style drift cannot reach the database. Shared exact parser (common/money.ts). */
const paise = (v: unknown): number => toPaise(v);
const rupees = (p: number): number => p / 100;

/**
 * The canonical amount (WP-BILL-1A). A payment or refund amount is converted to integer paise EXACTLY ONCE, here, and rejected when it has more
 * than two decimals or is not a finite number. Every write that follows (payment row, invoice paid/balance, patient balance) is derived from
 * that one integer via `paiseToDecimal`, so the raw input can never disagree with the rounded value the ledger reasoned about.
 */
function canonicalPaise(v: unknown, label: string): number {
  let p: number;
  try { p = toPaiseStrict(v, label); } catch (e) { throw new BadRequestException(e instanceof MoneyError ? e.message : `${label} is invalid`); }
  if (p <= 0) throw new BadRequestException(`${label} must be greater than zero`);
  if (p > MAX_AMOUNT_PAISE) throw new BadRequestException(`${label} exceeds the maximum amount`);
  return p;
}

/** Invoice states that accept ordinary settlement. */
const SETTLEABLE = ['sent', 'overdue', 'partially_paid'] as const;

export type ReconciliationReason =
  | 'invoice_cancelled' | 'invoice_refunded' | 'invoice_draft' | 'invoice_already_paid'
  | 'overpayment' | 'refund_of_flagged_payment';

export const isReconciliationFlagged = (p: { gatewayResponse?: unknown }): boolean =>
  (p.gatewayResponse as any)?.reconciliation?.required === true;

export interface PaymentInput {
  clinicId:   string;
  invoiceId:  string;
  amount:     number;                    // rupees, > 0
  method:     string;                    // PaymentMethod
  /** 'manual' = staff entry (strictly validated, rejected with 400); 'gateway' = money already captured (never rejected, flagged). */
  source:     'manual' | 'gateway';
  razorpayOrderId?:   string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  transactionRef?: string;
  /** Request-level Idempotency-Key (manual payments). Same key + same invoice/amount/method = replay; anything else with that key = 409. */
  idempotencyKey?: string;
  notes?:     string;
  paidAt?:    Date;
  recordedById?: string;
}

export type PaymentResult =
  | { outcome: 'applied';        payment: any; status: string; balance: number; patientId: string }
  | { outcome: 'reconciliation'; payment: any; reason: ReconciliationReason; patientId: string }
  | { outcome: 'duplicate';      payment: any }
  | { outcome: 'ignored' };              // tenant mismatch / unknown invoice on a gateway event

export type RefundResult =
  | { outcome: 'applied' | 'reconciliation'; payment: any; invoiceId: string; patientId: string | null }
  | { outcome: 'duplicate' }
  | { outcome: 'rejected'; reason: string };

@Injectable()
export class BillingLedgerService {
  private readonly logger = new Logger(BillingLedgerService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Row-lock the invoice inside the tenant, then read it. Returns null if it does not exist in this clinic. */
  private async lockInvoice(tx: Tx, clinicId: string, invoiceId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id FROM invoices WHERE id = ${invoiceId}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`,
    );
    if (rows.length === 0) return null;
    return tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
  }

  // ── Payment ───────────────────────────────────────────────────────────────

  async recordPayment(input: PaymentInput): Promise<PaymentResult> {
    const amountP   = canonicalPaise(input.amount, 'Payment amount');
    const amountDec = paiseToDecimal(amountP);   // the ONE decimal form of this payment: payment row, invoice and patient balance all use it

    try {
      return await this.prisma.$transaction(async (tx) => {
        const invoice = await this.lockInvoice(tx, input.clinicId, input.invoiceId);
        if (!invoice) {
          if (input.source === 'manual') throw new NotFoundException('Invoice not found');
          this.logger.error(`Gateway payment ${input.razorpayPaymentId} for unknown/foreign invoice ${input.invoiceId}; ignored`);
          return { outcome: 'ignored' } as const;
        }

        // Idempotency AFTER the lock: a concurrent replay of the same gateway payment waits here, then finds the winner's row.
        if (input.razorpayPaymentId) {
          const existing = await tx.payment.findFirst({ where: { razorpayPaymentId: input.razorpayPaymentId } });
          if (existing) return { outcome: 'duplicate', payment: existing } as const;
        }

        // WP-BILL-2D: request-level idempotency key (works for cash too). Runs under the invoice lock, so concurrent replays on one invoice are serialised.
        // A key already used on another invoice is not serialised by this lock; the partial unique index (clinic_id, idempotency_key) is the backstop (P2002 -> 409).
        if (input.source === 'manual' && input.idempotencyKey) {
          const prior = await tx.payment.findFirst({ where: { clinicId: input.clinicId, idempotencyKey: input.idempotencyKey } });
          if (prior) {
            if (prior.invoiceId === input.invoiceId && prior.method === (input.method as any) && prior.amount.toFixed(2) === amountDec) {
              return { outcome: 'duplicate', payment: prior } as const;
            }
            throw new ConflictException('Idempotency-Key was already used for a different payment');
          }
        }

        // WP-BILL-2C: a manual payment that carries a transaction reference (UPI id, cheque number, card slip) is idempotent per invoice + method + reference:
        // a retried or double-submitted request finds the first row (after the same invoice lock) and is not recorded again. Payments WITHOUT a reference
        // (e.g. cash) cannot be told apart from two genuine equal payments; those are only deduplicated through an Idempotency-Key (WP-BILL-2D).
        if (input.source === 'manual' && input.transactionRef?.trim()) {
          const same = await tx.payment.findFirst({
            where: { clinicId: input.clinicId, invoiceId: input.invoiceId, method: input.method as any, transactionRef: input.transactionRef.trim(), status: 'success' },
          });
          if (same) return { outcome: 'duplicate', payment: same } as const;
        }

        const paidP    = paise(invoice.paidAmount);
        const totalP   = paise(invoice.totalAmount);
        const balanceP = paise(invoice.balanceAmount);
        const base = {
          clinicId: input.clinicId, invoiceId: input.invoiceId, patientId: invoice.patientId,
          amount: amountDec, method: input.method as any, status: 'success' as const,
          razorpayOrderId: input.razorpayOrderId, razorpayPaymentId: input.razorpayPaymentId, razorpaySignature: input.razorpaySignature,
          transactionRef: input.transactionRef?.trim() || input.transactionRef, idempotencyKey: input.source === 'manual' ? input.idempotencyKey : undefined, notes: input.notes, recordedById: input.recordedById,
          paidAt: input.paidAt ?? new Date(),
        };

        // Why this payment cannot be settled ordinarily (if any).
        let blocked: ReconciliationReason | null = null;
        if (invoice.status === 'cancelled') blocked = 'invoice_cancelled';
        else if (invoice.status === 'refunded') blocked = 'invoice_refunded';
        else if (invoice.status === 'draft') blocked = 'invoice_draft';
        else if (invoice.status === 'paid' || balanceP <= 0) blocked = 'invoice_already_paid';
        else if (amountP > balanceP) blocked = 'overpayment';

        if (blocked) {
          if (input.source === 'manual') {
            const msg: Record<ReconciliationReason, string> = {
              invoice_cancelled: 'Cannot record a payment on a cancelled invoice',
              invoice_refunded: 'Cannot record a payment on a refunded invoice',
              invoice_draft: 'Cannot record a payment on a draft invoice; send the invoice first',
              invoice_already_paid: 'Invoice is already fully paid',
              overpayment: `Amount ${amountDec} exceeds balance ${paiseToDecimal(balanceP)}`,
              refund_of_flagged_payment: '',
            };
            throw new BadRequestException(msg[blocked]);
          }
          // Captured money that cannot be applied: keep the row, flag it, leave invoice + patient balance untouched.
          const payment = await tx.payment.create({
            data: {
              ...base,
              notes: `RECONCILIATION REQUIRED (${blocked})${input.notes ? ` | ${input.notes}` : ''}`,
              gatewayResponse: { reconciliation: { required: true, reason: blocked, invoiceStatus: invoice.status, flaggedAt: new Date().toISOString() } },
            },
          });
          return { outcome: 'reconciliation', payment, reason: blocked, patientId: invoice.patientId } as const;
        }

        const newPaidP    = paidP + amountP;
        const newBalanceP = Math.max(0, totalP - newPaidP);
        const status      = newBalanceP === 0 ? 'paid' : 'partially_paid';

        const payment = await tx.payment.create({ data: base });
        await tx.invoice.update({
          where: { id: input.invoiceId },
          data: {
            paidAmount: paiseToDecimal(newPaidP), balanceAmount: paiseToDecimal(newBalanceP), status,
            ...(status === 'paid' && { paidAt: new Date() }),
          },
        });
        await tx.patient.update({ where: { id: invoice.patientId }, data: { outstandingBalance: { decrement: amountDec } } });
        return { outcome: 'applied', payment, status, balance: rupees(newBalanceP), patientId: invoice.patientId } as const;
      });
    } catch (err) {
      // Unique razorpay_payment_id lost a race outside the lock (should not happen; kept as a safety net).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && input.razorpayPaymentId) {
        this.logger.warn(`Duplicate payment ignored: ${input.razorpayPaymentId}`);
        const payment = await this.prisma.payment.findFirst({ where: { razorpayPaymentId: input.razorpayPaymentId } });
        return payment ? { outcome: 'duplicate', payment } : { outcome: 'ignored' };
      }
      // WP-BILL-2D follow-up: two requests racing the same Idempotency-Key on DIFFERENT invoices are not serialised by an invoice lock; the partial
      // unique index rejects the loser. That is a client conflict (409), never an unhandled 500. The transaction already rolled back, so nothing was written.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && input.source === 'manual' && input.idempotencyKey) {
        const prior = await this.prisma.payment.findFirst({ where: { clinicId: input.clinicId, idempotencyKey: input.idempotencyKey } });
        if (prior && prior.invoiceId === input.invoiceId && prior.method === (input.method as any) && prior.amount.toFixed(2) === amountDec) {
          return { outcome: 'duplicate', payment: prior } as const;
        }
        throw new ConflictException('Idempotency-Key was already used for a different payment');
      }
      throw err;
    }
  }

  // ── Refund ────────────────────────────────────────────────────────────────

  /**
   * Refund rows are negative payments with status 'refunded', razorpay_payment_id = the refund id (idempotency key) and
   * transaction_ref = the ORIGINAL razorpay payment id (the link used to cap cumulative refunds per payment).
   * Refund rows written before this service existed carry no link: for those only the invoice-level cap (refund <= paid) applies.
   */
  async recordRefund(p: { clinicId: string; razorpayRefundId: string; razorpayPaymentId: string; amountRefunded: number }): Promise<RefundResult> {
    let refundP: number;
    try { refundP = toPaiseStrict(p.amountRefunded, 'refund amount'); }
    catch (e) { return { outcome: 'rejected', reason: e instanceof MoneyError && /decimal places/.test(e.message) ? 'refund amount has more than 2 decimal places' : 'non-positive refund amount' }; }
    if (refundP <= 0 || refundP > MAX_AMOUNT_PAISE) return { outcome: 'rejected', reason: 'non-positive refund amount' };
    const refundDec = paiseToDecimal(refundP);   // canonical: refund row (negated), invoice and patient balance all derive from refundP

    const original = await this.prisma.payment.findFirst({ where: { razorpayPaymentId: p.razorpayPaymentId, clinicId: p.clinicId } });
    if (!original) return { outcome: 'rejected', reason: 'unknown original payment' };

    try {
      return await this.prisma.$transaction(async (tx) => {
        const invoice = await this.lockInvoice(tx, p.clinicId, original.invoiceId);
        if (!invoice) return { outcome: 'rejected', reason: 'invoice not found in clinic' } as const;

        const dup = await tx.payment.findFirst({ where: { razorpayPaymentId: p.razorpayRefundId } });
        if (dup) return { outcome: 'duplicate' } as const;

        const prior = await tx.payment.findMany({
          where: { clinicId: p.clinicId, invoiceId: original.invoiceId, status: 'refunded', transactionRef: p.razorpayPaymentId },
          select: { amount: true },
        });
        const alreadyRefundedP = prior.reduce((s, r) => s + Math.abs(paise(r.amount)), 0);
        if (refundP > paise(original.amount) - alreadyRefundedP) {
          return { outcome: 'rejected', reason: 'refund exceeds the refundable amount of the original payment' } as const;
        }

        const rowData = {
          clinicId: p.clinicId, invoiceId: original.invoiceId, patientId: original.patientId,
          amount: paiseToDecimal(-refundP), method: 'razorpay' as const, status: 'refunded' as const,
          razorpayOrderId: original.razorpayOrderId, razorpayPaymentId: p.razorpayRefundId,
          transactionRef: p.razorpayPaymentId, paidAt: new Date(), refundedAt: new Date(),
        };

        // Refund of money that was never applied to the invoice (flagged payment): record, flag, do not touch invoice/patient.
        if (isReconciliationFlagged(original)) {
          const payment = await tx.payment.create({
            data: { ...rowData, notes: 'RECONCILIATION REQUIRED (refund_of_flagged_payment)',
              gatewayResponse: { reconciliation: { required: true, reason: 'refund_of_flagged_payment', flaggedAt: new Date().toISOString() } } },
          });
          return { outcome: 'reconciliation', payment, invoiceId: original.invoiceId, patientId: original.patientId } as const;
        }

        const paidP = paise(invoice.paidAmount);
        if (refundP > paidP) return { outcome: 'rejected', reason: 'refund exceeds amount paid on invoice' } as const;
        const newPaidP = paidP - refundP;
        const totalP   = paise(invoice.totalAmount);
        const cancelled = invoice.status === 'cancelled';

        const payment = await tx.payment.create({ data: rowData });
        await tx.invoice.update({
          where: { id: original.invoiceId },
          data: cancelled
            ? { paidAmount: paiseToDecimal(newPaidP) }                    // cancelled stays cancelled; its outstanding balance was already released
            : {
                paidAmount: paiseToDecimal(newPaidP), balanceAmount: paiseToDecimal(Math.max(0, totalP - newPaidP)),
                status: newPaidP === 0 ? 'refunded' : 'partially_paid',
                paidAt: null,
              },
        });
        if (!cancelled && original.patientId) {
          await tx.patient.update({ where: { id: original.patientId }, data: { outstandingBalance: { increment: refundDec } } });
        }
        return { outcome: 'applied', payment, invoiceId: original.invoiceId, patientId: original.patientId } as const;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        this.logger.warn(`Duplicate refund ignored: ${p.razorpayRefundId}`);
        return { outcome: 'duplicate' };
      }
      throw err;
    }
  }

  // ── Cancel ────────────────────────────────────────────────────────────────

  /** Serialised with payments/refunds by the same row lock; a repeated cancel is rejected so the patient balance is released once. */
  async cancelInvoice(clinicId: string, invoiceId: string, actorId: string | null = null) {
    return this.prisma.$transaction(async (tx) => {
      // R-01 (D-20, D-26): the lock timeout is the first statement; the explicit Prisma options on this transaction are candidates pending gate G-9.
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${CANCEL_LOCK_TIMEOUT_MS}ms'`);
      const invoice = await this.lockInvoice(tx, clinicId, invoiceId);
      if (!invoice) throw new NotFoundException('Invoice not found');
      if (invoice.status === 'paid') throw new BadRequestException('Cannot cancel a paid invoice');
      if (invoice.status === 'cancelled') throw new BadRequestException('Invoice is already cancelled');
      await tx.invoice.update({ where: { id: invoiceId }, data: { status: 'cancelled' } });
      // Release the outstanding balance that was reserved when the invoice was created
      await tx.patient.update({ where: { id: invoice.patientId }, data: { outstandingBalance: { decrement: paiseToDecimal(paise(invoice.balanceAmount)) } } });
      // R-01 (OC-8 Option A, D-29): additive plan-item release/hold in the same transaction; reads and writes no money; a no-op for invoices with no linked plan item.
      await releaseOrHoldPlanItems(tx, { clinicId, invoice, actorId });
      return { success: true };
    }, CANCEL_TX_OPTIONS);
  }
}
