/** GST rate choices on the invoice form. There is deliberately NO default selection: the clinic must pick a rate (0 % is a valid explicit choice). */
export const TAX_OPTIONS = [0, 5, 12, 18, 28] as const;
export type TaxSelection = number | '';

/** The tax rate to send, or null when nothing was selected (the form must not submit). */
export function taxPercentForSubmit(sel: TaxSelection): number | null {
  return typeof sel === 'number' && Number.isFinite(sel) && sel >= 0 && sel <= 28 ? sel : null;
}

/** A package's own tax rate pre-selects only when the package actually has one; otherwise the user must choose. */
export function taxSelectionFromPackage(rate: unknown): TaxSelection {
  if (rate === null || rate === undefined || rate === '') return '';
  const n = Number(rate);
  return Number.isFinite(n) && n >= 0 && n <= 28 ? n : '';
}
