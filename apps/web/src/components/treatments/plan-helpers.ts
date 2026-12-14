/** Display helpers for treatment plans (WP-TP-1). The server is the only authority on totals; these are previews. */
import { parseApiError, type ApiErrorInfo } from '@/lib/api-error';
import { TAX_OPTIONS } from '@/lib/invoice-tax';

export const PERMANENT_TEETH = [
  18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28,
  48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38,
];
export const PRIMARY_TEETH = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 85, 84, 83, 82, 81, 71, 72, 73, 74, 75];
export const SURFACES = ['M', 'D', 'O', 'B', 'L', 'F'] as const;

/** Server decimal string (or number) -> "₹1,234.50". Always two decimals so paise are never hidden. */
export function inr(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '-';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

/** True for a string/number with at most two decimals and no exponent: the same rule the API enforces. */
export function isTwoDecimalAmount(v: string): boolean {
  return /^\d{1,8}(\.\d{1,2})?$/.test(v.trim());
}

/** Client PREVIEW of a line (integer paise, half-up). Labelled "estimate" in the UI; the server recalculates. */
export function previewLine(quantity: number, unitPrice: string, discountPct: string): number | null {
  if (!isTwoDecimalAmount(unitPrice) || !(Number.isInteger(quantity) && quantity >= 1)) return null;
  const d = discountPct.trim() === '' ? '0' : discountPct.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(d) || Number(d) > 100) return null;
  const toMinor = (s: string) => { const [i, f = ''] = s.split('.'); return Number(i) * 100 + Number((f + '00').slice(0, 2)); };
  const gross = toMinor(unitPrice) * quantity;
  return Math.floor((gross * (10000 - toMinor(d)) + 5000) / 10000);   // net rounded half-up (same as the server and the DB column)
}

export const minorToRupees = (minor: number) => (minor / 100).toFixed(2);

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', presented: 'Presented', accepted: 'Accepted', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled',
};

/** Which actions the UI offers for a status. The API enforces the same lifecycle; hiding a button never replaces that. */
export function planActions(status: string): Array<{ to: string; label: string; needsReason?: boolean }> {
  switch (status) {
    case 'draft': return [{ to: 'presented', label: 'Present to patient' }, { to: 'cancelled', label: 'Cancel plan' }];
    case 'presented': return [{ to: 'accepted', label: 'Record acceptance' }, { to: 'draft', label: 'Back to draft' }, { to: 'cancelled', label: 'Cancel plan' }];
    case 'accepted':
    case 'in_progress': return [{ to: 'cancelled', label: 'Cancel plan', needsReason: true }];
    default: return [];
  }
}

/** The patients list API answers `{ items, total, ... }` (found in the browser run: treating it as a bare array crashed the dialog). Accept both shapes. */
export function patientRows(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  const items = (data as { items?: unknown } | null | undefined)?.items;
  return Array.isArray(items) ? items : [];
}

// ── R-01 plan invoicing (WP-R01-FE-1; DE-R01-TDS-001 v1.9 sections 14.1 and 14.3) ────────────────────────────────────────────
// The server is the only authority on tax, discount, rounding and totals. Nothing below computes a payable amount.

export const INVOICE_MAX_ITEMS = 50;
export const INVOICE_NOTES_MAX = 1000;
export const GST_OPTIONS = TAX_OPTIONS;
/** Plan statuses whose completed items may be invoiced (TDS D-02). The API enforces the same rule (409 plan_not_billable). */
const BILLABLE_PLAN_STATUSES = new Set(['accepted', 'in_progress', 'completed']);

export interface InvoicingAccess { allowed: boolean; role?: string | null; userId?: string | null }

/** Whether to OFFER the invoice action on this plan. Convenience only: the API remains the authority (403 not_plan_owner). */
export function canInvoicePlan(access: InvoicingAccess | undefined, plan: any): boolean {
  if (!access?.allowed || !plan || !BILLABLE_PLAN_STATUSES.has(plan.status)) return false;
  if (access.role === 'dentist') return !!access.userId && plan.dentistId === access.userId;   // D-09: a dentist invoices only their own plans
  return true;
}

/** Completed, not yet linked to an invoice. Planned, cancelled and invoiced items are never eligible. */
export const isItemInvoiceable = (item: any): boolean => item?.status === 'completed' && !item?.invoiceId;
export const eligibleItems = (plan: any): any[] => (plan?.items ?? []).filter(isItemInvoiceable);

/** Counts for the progress line (cancelled items excluded). Counts only: no money is derived from them. */
export function invoiceProgress(plan: any): { completed: number; invoiced: number } {
  const live = (plan?.items ?? []).filter((i: any) => i.status !== 'cancelled');
  return { completed: live.filter((i: any) => i.status === 'completed').length, invoiced: live.filter((i: any) => !!i.invoiceId).length };
}

/** Selection problem to show, or null. A selection above the limit is reported, never truncated. */
export function selectionProblem(count: number): string | null {
  if (count > INVOICE_MAX_ITEMS) return `Select at most ${INVOICE_MAX_ITEMS} items per invoice (${count} selected). Invoice the rest in a second batch.`;
  return null;
}

/** Keep only selected ids that are still eligible (after a refetch an item may have been invoiced or changed). */
export const pruneSelection = (selected: ReadonlySet<string>, plan: any): Set<string> => {
  const ok = new Set(eligibleItems(plan).map((i: any) => i.id));
  return new Set(Array.from(selected).filter((id) => ok.has(id)));
};

/**
 * What to show next to a linked item. A payment is "held" only when the invoices endpoint reports a CANCELLED invoice with paidAmount > 0
 * (owner decision Q1). Where that endpoint hides the money (a dentist who does not own the invoice) the item shows "Invoice cancelled" only.
 */
export type InvoiceFacts = { status?: string; paidAmount?: string | number | null };
export function linkedInvoiceView(item: any, facts?: InvoiceFacts): { label: string; held: boolean } | null {
  if (!item?.invoiceId) return null;
  const status = String(facts?.status ?? item.invoiceStatus ?? '');
  const number = item.invoiceNumber ?? 'invoice';
  if (status === 'cancelled') {
    const paid = facts?.paidAmount;
    const held = paid !== undefined && paid !== null && Number(paid) > 0;
    return { label: held ? `${number} · invoice cancelled, payment held` : `${number} · invoice cancelled`, held };
  }
  return { label: status ? `${number} · ${status.replace(/_/g, ' ')}` : String(number), held: false };
}

/** Item subtotal in paise from SERVER line totals, for the dialog's labelled estimate. It is NOT the payable amount (no discount, no GST). */
export function lineTotalsMinor(items: any[]): number | null {
  let sum = 0;
  for (const i of items) {
    const s = String(i?.lineTotal ?? '').trim();
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
    const [w, f = ''] = s.split('.');
    sum += Number(w) * 100 + Number((f + '00').slice(0, 2));
  }
  return sum;
}

export interface InvoiceForm { itemIds: string[]; tax: number | ''; discount: string; dueDate: string; notes: string; acknowledge: boolean }
export interface InvoiceRequestBody { itemIds: string[]; taxPercent: number; discountPercent?: number; dueDate?: string; notes?: string; acknowledgeExistingInvoice?: boolean }

/** Validates the form and builds the request. GST must be chosen explicitly: there is no default and nothing is substituted. */
export function buildInvoiceRequest(f: InvoiceForm): { ok: true; body: InvoiceRequestBody } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const ids = Array.from(new Set(f.itemIds));
  if (ids.length === 0) errors.items = 'Select at least one item.';
  const sel = selectionProblem(ids.length); if (sel) errors.items = sel;
  if (typeof f.tax !== 'number' || !(GST_OPTIONS as readonly number[]).includes(f.tax)) errors.tax = 'Choose a GST rate (0% is a valid choice).';
  const d = f.discount.trim();
  if (d !== '' && (!/^\d{1,3}(\.\d{1,2})?$/.test(d) || Number(d) > 100)) errors.discount = 'Discount must be 0 to 100 with at most 2 decimals.';
  if (f.notes.length > INVOICE_NOTES_MAX) errors.notes = `Notes can be at most ${INVOICE_NOTES_MAX} characters.`;
  if (f.dueDate && Number.isNaN(new Date(f.dueDate).getTime())) errors.dueDate = 'Enter a valid due date.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: {
      itemIds: ids, taxPercent: f.tax as number,
      ...(d !== '' && { discountPercent: Number(d) }),
      ...(f.dueDate && { dueDate: f.dueDate }),
      ...(f.notes.trim() && { notes: f.notes.trim() }),
      ...(f.acknowledge && { acknowledgeExistingInvoice: true }),
    },
  };
}

/** Canonical form of a request. Two requests share an Idempotency-Key only if this string is identical (acknowledgement included). */
export function requestFingerprint(planId: string, b: InvoiceRequestBody): string {
  return JSON.stringify({ p: planId, i: [...b.itemIds].sort(), t: b.taxPercent, d: b.discountPercent ?? null, due: b.dueDate ?? null, n: b.notes ?? null, a: !!b.acknowledgeExistingInvoice });
}

export type InvoiceFailure = {
  /** uncertain: the request may have reached the server; the invoice may exist. Everything else is a definite refusal. */
  category: 'validation' | 'forbidden' | 'not_found' | 'duplicate' | 'stale' | 'busy' | 'idempotency' | 'uncertain' | 'conflict';
  code?: string; message: string;
  needsAcknowledgement?: boolean; retrySameKey?: boolean; refetch?: boolean; info: ApiErrorInfo;
};

const stripApiHint = (s: string) => s.replace(/;\s*repeat with acknowledgeExistingInvoice.*$/i, '').trim();

/**
 * Maps a failed request to what the user should see. VERIFIED CONTRACT (Gate A): a 409's envelope `error.code` is the generic CONFLICT;
 * the business code leads the message as `code: text` (service `conflict()`), so it is parsed from the message prefix. Unknown codes are
 * shown as an unresolved conflict, never as success and never as proof that nothing was created.
 */
export function classifyInvoiceError(err: unknown): InvoiceFailure {
  const info = parseApiError(err);
  const status = info.status;
  const prefix = /^([a-z][a-z0-9_]*):\s*([\s\S]*)$/.exec(info.message);
  const code = prefix?.[1]; const text = prefix?.[2] ?? info.message;
  const uncertain = (m: string): InvoiceFailure => ({ category: 'uncertain', message: m, retrySameKey: true, refetch: true, info });

  if (status === undefined || status >= 500) {
    return uncertain('We could not confirm whether the invoice was created (the connection or server failed). Retrying sends the same request and cannot create a duplicate.');
  }
  if (status === 400) return { category: 'validation', message: info.message, info };
  if (status === 401) return { category: 'forbidden', message: info.message, info };
  if (status === 403) return { category: 'forbidden', code, message: code === 'not_plan_owner' ? 'Only the treating dentist can invoice this plan.' : 'You do not have permission to invoice this plan.', refetch: true, info };
  if (status === 404) return { category: 'not_found', message: 'The plan or one of the items could not be found. It may have been changed; the plan has been reloaded.', refetch: true, info };
  if (status === 429) return { category: 'busy', message: info.message, retrySameKey: true, info };
  if (status === 409) {
    switch (code) {
      case 'possible_duplicate_billing':
        return { category: 'duplicate', code, message: stripApiHint(text), needsAcknowledgement: true, info };
      case 'items_not_billable': case 'items_already_invoiced': case 'plan_not_billable': case 'plan_changed': case 'appointment_already_invoiced':
        return { category: 'stale', code, message: `No invoice was created. ${stripApiHint(text)}`, refetch: true, info };
      case 'lock_timeout': case 'transaction_conflict': case 'transaction_timeout':
        return { category: 'busy', code, message: 'The plan is busy with another update. We could not confirm the result; retry sends the same request and cannot create a duplicate.', retrySameKey: true, refetch: true, info };
      case 'idempotency_key_conflict':
        return { category: 'idempotency', code, message: 'This request is already being processed. Wait a moment, then retry.', retrySameKey: true, refetch: true, info };
      case 'idempotency_key_reuse':
        return { category: 'idempotency', code, message: 'This request could not be matched to its earlier attempt. Reload the plan and check whether the invoice exists before trying again.', refetch: true, info };
      default:
        return { category: 'conflict', code, message: `The request conflicted with the current state of the plan, and the result could not be confirmed (${stripApiHint(text)}). Reload and check whether an invoice exists before trying again.`, refetch: true, info };
    }
  }
  return { category: 'conflict', code, message: info.message, refetch: true, info };
}

export type SubmitOutcome =
  | { kind: 'busy' }
  | { kind: 'success'; replayed: boolean; invoice: any; items: { planItemId: string; invoiceItemId: string | null }[] }
  | { kind: 'failure'; failure: InvoiceFailure; key: string };

/**
 * One instance per open dialog. Idempotency contract (Gate B, verified in treatment-invoicing.service.ts):
 *  - the server stores the key on the invoice only when it is created; a refused attempt leaves the key unused;
 *  - the same key with the same request replays the original invoice (HTTP 200, body `replayed: true`);
 *  - the same key with a different request is 409 idempotency_key_reuse.
 * So: one key per request payload, reused for retries of the IDENTICAL payload (timeouts, busy, unknown outcome), and a new key
 * whenever anything in the payload changes (including the duplicate-billing acknowledgement). Success is reported only for a 2xx.
 */
export class InvoiceSubmitter {
  private key: string | null = null;
  private fp: string | null = null;
  private inFlight = false;
  constructor(
    private readonly send: (planId: string, body: InvoiceRequestBody, key: string) => Promise<any>,
    private readonly newKey: () => string = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now()}-${Math.random().toString(36).slice(2, 12)}`),
  ) {}

  get pending() { return this.inFlight; }

  async submit(planId: string, body: InvoiceRequestBody): Promise<SubmitOutcome> {
    if (this.inFlight) return { kind: 'busy' };                    // double-click / double-submit guard
    const fp = requestFingerprint(planId, body);
    if (this.key === null || this.fp !== fp) { this.key = this.newKey(); this.fp = fp; }
    const key = this.key;
    this.inFlight = true;
    try {
      const data = await this.send(planId, body, key);
      if (!data || typeof data !== 'object' || !data.invoice) {
        return { kind: 'failure', key, failure: { category: 'uncertain', message: 'The server answered, but not with an invoice. We could not confirm the result; retrying sends the same request and cannot create a duplicate.', retrySameKey: true, refetch: true, info: parseApiError(null) } };
      }
      this.key = null; this.fp = null;                             // the next request (e.g. "invoice remaining items") gets a fresh key
      return { kind: 'success', replayed: data.replayed === true, invoice: data.invoice, items: Array.isArray(data.items) ? data.items : [] };
    } catch (e) {
      return { kind: 'failure', failure: classifyInvoiceError(e), key };
    } finally {
      this.inFlight = false;
    }
  }
}
