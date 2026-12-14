/**
 * R-01 Step 5A (DE-R01-TDS-001 v1.8 sections 7.2, 11.2, 11.7; D-05, D-18, D-21, D-29): the treatment-plan side effect of cancelling an invoice.
 *
 * Runs INSIDE the cancel transaction, after the existing invoice and patient updates, so cancellation and release/hold commit or roll back together.
 * It reads and writes no money. Only the plan item's invoice link and one append-only audit row per plan are written.
 *
 * Release rule (one sentence): items are released only when the invoice has paid amount zero, has never been refunded (status not `refunded` and no
 * refund row) and carries no flagged-payment row of any kind. In every other case the items stay linked and an `items_held` audit row records why.
 * A refund never causes a release (D-21); a flagged payment never causes an automatic release (D-18).
 *
 * Lock order (7.2): the caller holds the invoice lock and has updated the patient; this helper then locks the plans (ascending id), then the items (ascending id).
 * An invoice with no linked plan item (every manual invoice) returns before taking any lock or writing anything, so the manual path is unchanged.
 */
import { Prisma } from '@prisma/client';
import { toPaise } from '../../common/money';

type Tx = Prisma.TransactionClient;

/** Candidate values only (D-26): confirmed or replaced, with owner approval, by gate G-9. Never substituted silently. */
export const CANCEL_LOCK_TIMEOUT_MS = 5000;
export const CANCEL_TX_OPTIONS = { maxWait: 5000, timeout: 20000 } as const;

export type HoldReason = 'refunded_invoice' | 'payment_held' | 'unresolved_flagged_payment';

export interface PlanReleaseOutcome {
  released: boolean;
  /** Every reason that applies (empty when released). The first is the primary reason recorded in the audit event. */
  reasons: HoldReason[];
  itemIds: string[];
}

const isFlagged = (p: { gatewayResponse?: unknown }): boolean => (p.gatewayResponse as any)?.reconciliation?.required === true;

/**
 * @param invoice  the invoice as read under its row lock BEFORE the cancel update (paid amount and status as they were)
 * @param actorId  the cancelling user, or null for a system cancellation
 */
export async function releaseOrHoldPlanItems(
  tx: Tx,
  p: { clinicId: string; invoice: { id: string; invoiceNumber: string; status: string; paidAmount: unknown; patientId: string }; actorId: string | null },
): Promise<PlanReleaseOutcome> {
  const { clinicId, invoice, actorId } = p;
  const linked = await tx.treatmentPlanItem.findMany({
    where: { invoiceItem: { is: { invoiceId: invoice.id } }, treatmentPlan: { clinicId } },
    select: { id: true, treatmentPlanId: true },
    orderBy: { id: 'asc' },
  });
  if (linked.length === 0) return { released: false, reasons: [], itemIds: [] };

  const planIds = [...new Set(linked.map((l) => l.treatmentPlanId))].sort();
  const itemIds = linked.map((l) => l.id);   // already ascending

  // Canonical order after the invoice and patient locks: plans (ascending id), then items (ascending id).
  await tx.$queryRaw(Prisma.sql`SELECT id FROM treatment_plans WHERE id = ANY(${planIds}::uuid[]) AND clinic_id = ${clinicId}::uuid ORDER BY id FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT id FROM treatment_plan_items WHERE id = ANY(${itemIds}::uuid[]) ORDER BY id FOR UPDATE`);

  const payments = await tx.payment.findMany({ where: { clinicId, invoiceId: invoice.id }, select: { status: true, amount: true, gatewayResponse: true } });
  const refunded = invoice.status === 'refunded' || payments.some((x) => x.status === 'refunded');   // D-29: status OR at least one refund record
  const flagged = payments.some(isFlagged);                                                         // any flagged row, resolved or not (D-05, D-18)
  const paidHeld = toPaise(invoice.paidAmount) > 0;

  const reasons: HoldReason[] = [];
  if (refunded) reasons.push('refunded_invoice');
  if (paidHeld) reasons.push('payment_held');
  if (flagged) reasons.push('unresolved_flagged_payment');
  const release = reasons.length === 0;

  if (release) {
    const upd = await tx.treatmentPlanItem.updateMany({ where: { id: { in: itemIds }, invoiceItem: { is: { invoiceId: invoice.id } } }, data: { invoiceItemId: null } });
    if (upd.count !== itemIds.length) throw new Error(`release_count_mismatch: expected ${itemIds.length} linked item(s), updated ${upd.count}`);
  }

  for (const planId of planIds) {
    const ids = linked.filter((l) => l.treatmentPlanId === planId).map((l) => l.id);
    await tx.auditLog.create({
      data: {
        clinicId, userId: actorId, action: 'update', entityType: 'treatment_plan', entityId: planId,
        meta: {
          event: release ? 'items_released' : 'items_held',
          patientId: invoice.patientId, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber,
          itemIds: ids, trigger: 'invoice_cancelled', actor: actorId ? 'user' : 'system cancellation',
          ...(release ? {} : { reason: reasons[0], reasons }),
        } as Prisma.InputJsonValue,
      },
    });
  }
  return { released: release, reasons, itemIds };
}
