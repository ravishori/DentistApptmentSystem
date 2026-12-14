/**
 * Outcome of POST /billing/payments/verify (Razorpay checkout callback).
 * The server answers HTTP 200 for an AUTHORIZED-but-not-captured payment with { success: false, pending: true } and books nothing,
 * so an HTTP 2xx alone is NOT proof of payment: the UI may only show "paid" when the server confirms the booking (success === true).
 */
export type PaymentOutcome = 'paid' | 'pending' | 'failed';

export function paymentOutcome(body: unknown): PaymentOutcome {
  // The API wraps responses as { success, data: <payload> }; accept the payload itself too.
  const root: any = body && typeof body === 'object' ? body : {};
  const p: any = 'data' in root ? root.data : root;   // an envelope without a payload is never a confirmation
  if (!p || typeof p !== 'object') return 'failed';
  if (p.success === true) return 'paid';
  if (p.pending === true) return 'pending';
  return 'failed';
}

export const PENDING_PAYMENT_MESSAGE =
  'Your payment was authorised but has not been captured yet. The invoice will update automatically once the payment is captured. Please do not pay again.';
