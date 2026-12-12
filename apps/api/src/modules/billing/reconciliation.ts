/**
 * Reconciliation-flagged payments (see BillingLedgerService): money captured by the gateway that was NOT applied to an invoice
 * (cancelled / refunded / draft / already-paid invoice, or overpayment) and the refunds of such payments. They are recorded
 * (never deleted) with `gateway_response.reconciliation.required = true` and must NOT be counted as invoice revenue or refunds.
 *
 * Exclusion is done with a positive lookup + `notIn` (Prisma) or `IS DISTINCT FROM` (raw SQL), because a negated JSON-path filter
 * is NULL (= row dropped) for every payment whose gateway_response is NULL or has no `reconciliation` key.
 */
import { Prisma } from '@prisma/client';

export const FLAG_PATH = ['reconciliation', 'required'];

/** Raw-SQL predicate (payments columns unqualified, or pass an alias-less context): true for every NON-flagged payment. */
export const UNFLAGGED_PAYMENT_SQL = Prisma.sql`((gateway_response #>> '{reconciliation,required}') IS DISTINCT FROM 'true')`;

/** Prisma `where` fragment that excludes the clinic's flagged payments. Spread/AND it into a payment query for that clinic. */
export async function unflaggedPaymentWhere(
  db: { payment: { findMany: (args: any) => Promise<{ id: string }[]> } },
  clinicId: string,
): Promise<Prisma.PaymentWhereInput> {
  const flagged = await db.payment.findMany({
    where: { clinicId, gatewayResponse: { path: FLAG_PATH, equals: true } },
    select: { id: true },
  });
  return flagged.length ? { id: { notIn: flagged.map((r) => r.id) } } : {};
}
