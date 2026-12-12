/**
 * Invoice amount calculation in integer paise (WP-BILL-1). Pure: no database, no clock, no floating-point money.
 *
 * POLICY (preserves the order of the previous implementation; only the rounding points are new):
 *   1. LINE      = round_half_up( unit_price x quantity x (100 % - line_discount %) )           -> whole paise, per line
 *   2. SUBTOTAL  = sum of the ROUNDED line amounts
 *   3. DISCOUNT  = round_half_up( SUBTOTAL x invoice_discount % )                               -> whole paise
 *      TAXABLE   = SUBTOTAL - DISCOUNT
 *   4. TAX       = round_half_up( TAXABLE x tax % )                                              -> whole paise. The tax rate is REQUIRED (owner decision
 *                  2026-12-12: no hardcoded 18 %, no silent 0 %); an omitted rate is rejected. Per-clinic tax configuration is a separate future feature.
 *   5. TOTAL     = TAXABLE + TAX                (no rounding of the total to the rupee). A TOTAL of 0 is REJECTED (no complimentary invoices until a
 *                  separately approved workflow and audit trail exist).
 *   6. CGST      = round_half_up( TAX / 2 )     (the odd paisa, if any, goes to CGST: unchanged from before)
 *      SGST      = TAX - CGST                   => CGST + SGST === TAX exactly
 *      IGST      = 0                            (intra-state treatment is the existing default; inter-state/IGST is NOT implemented here)
 * Percentages carry at most two decimals (basis points). Every stored amount must fit NUMERIC(12,2); unit prices NUMERIC(10,2).
 * Invalid input throws MoneyError (the service maps it to HTTP 400); nothing is clamped or silently corrected.
 */
import {
  MAX_AMOUNT_PAISE, MAX_UNIT_PRICE_PAISE, MoneyError, mulDivHalfUp, toBasisPoints, toPaiseStrict,
} from '../../common/money';

/** Maximum tax rate accepted for invoice creation (matches the DTO and the previous API contract). */
export const MAX_TAX_PERCENT = 28;
/** `invoice_items.quantity` is a 32-bit integer. */
export const MAX_QUANTITY = 2_147_483_647;

export interface InvoiceCalcItem {
  quantity: number;
  unitPrice: number | string;
  discountPercent?: number | string | null;
}

export interface InvoiceCalcInput {
  items: InvoiceCalcItem[];
  discountPercent?: number | string | null;
  taxPercent?: number | string | null;
}

export interface InvoiceCalcLine {
  quantity: number;
  unitPricePaise: number;
  discountBp: number;
  lineTotalPaise: number;
}

export interface InvoiceCalculation {
  lines: InvoiceCalcLine[];
  subtotalPaise: number;
  discountBp: number;
  discountPaise: number;
  taxBp: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: 0;
  totalPaise: number;
}

const BP = 10_000;
const within = (p: number, label: string): number => {
  if (!Number.isSafeInteger(p) || p < 0 || p > MAX_AMOUNT_PAISE) throw new MoneyError(`${label} exceeds the maximum invoice amount`);
  return p;
};

export function calculateInvoice(input: InvoiceCalcInput): InvoiceCalculation {
  if (!Array.isArray(input.items) || input.items.length === 0) throw new MoneyError('an invoice needs at least one line item');

  const lines: InvoiceCalcLine[] = input.items.map((item, i) => {
    const n = i + 1;
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      throw new MoneyError(`line ${n}: quantity must be a whole number from 1 to ${MAX_QUANTITY}`);
    }
    const unitPricePaise = toPaiseStrict(item.unitPrice, `line ${n}: unit price`);
    if (unitPricePaise < 0 || unitPricePaise > MAX_UNIT_PRICE_PAISE) throw new MoneyError(`line ${n}: unit price is out of range`);
    const discountBp = toBasisPoints(item.discountPercent ?? 0, `line ${n}: discount`);
    const lineTotalPaise = within(mulDivHalfUp(unitPricePaise * 1, item.quantity * (BP - discountBp), BP), `line ${n}`);
    return { quantity: item.quantity, unitPricePaise, discountBp, lineTotalPaise };
  });

  // Sum of rounded lines. Each term is <= MAX_AMOUNT_PAISE, so the running sum stays exactly representable until the range check.
  let subtotalPaise = 0;
  for (const l of lines) subtotalPaise = within(subtotalPaise + l.lineTotalPaise, 'subtotal');

  const discountBp = toBasisPoints(input.discountPercent ?? 0, 'discount');
  if (input.taxPercent === undefined || input.taxPercent === null || input.taxPercent === '') throw new MoneyError('tax rate is required (0 to 28 percent)');
  const taxBp = toBasisPoints(input.taxPercent, 'tax rate', MAX_TAX_PERCENT);

  const discountPaise = mulDivHalfUp(subtotalPaise, discountBp, BP);
  const taxablePaise = subtotalPaise - discountPaise;
  const taxPaise = mulDivHalfUp(taxablePaise, taxBp, BP);
  const totalPaise = within(taxablePaise + taxPaise, 'total');
  if (totalPaise === 0) throw new MoneyError('an invoice total of zero is not allowed');
  const cgstPaise = mulDivHalfUp(taxPaise, 1, 2);
  const sgstPaise = taxPaise - cgstPaise;

  return { lines, subtotalPaise, discountBp, discountPaise, taxBp, taxPaise, cgstPaise, sgstPaise, igstPaise: 0, totalPaise };
}
