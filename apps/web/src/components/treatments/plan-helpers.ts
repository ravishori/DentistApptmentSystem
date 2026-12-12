/** Display helpers for treatment plans (WP-TP-1). The server is the only authority on totals; these are previews. */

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
