/**
 * Exact money arithmetic (WP-BILL-1). Amounts are INTEGER PAISE (1 rupee = 100 paise); percentages are INTEGER BASIS POINTS
 * (1 % = 100 bp, so 18 % = 1800 and 12.5 % = 1250). No floating-point value is ever used to add, multiply or divide money.
 *
 * Rounding rule used everywhere in this module: HALF-UP (a fraction of exactly one half rounds away from zero; all amounts handled by
 * the invoice calculator are non-negative). Divisions are done once, on integers, with `divRoundHalfUp`.
 *
 * Intermediate products can exceed Number.MAX_SAFE_INTEGER (unit price x quantity x basis points), so they are computed with BigInt and
 * converted back to a Number only after the result has been checked to be a safe integer.
 */

import { Prisma } from '@prisma/client';

/** Largest amount that fits NUMERIC(12,2): 9,999,999,999.99 rupees. Used as the ceiling for every stored invoice amount. */
export const MAX_AMOUNT_PAISE = 999_999_999_999;
/** Largest unit price that fits NUMERIC(10,2): 99,999,999.99 rupees. */
export const MAX_UNIT_PRICE_PAISE = 9_999_999_999;

export class MoneyError extends Error {
  constructor(message: string) { super(message); this.name = 'MoneyError'; }
}

const DECIMAL = /^([+-])?(\d*)(?:\.(\d*))?$/;
const EXPONENT_FORM = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/;

/**
 * Exact plain-decimal expansion of a JavaScript number's shortest text form ("1e-7" -> "0.0000001", "1.5e1" -> "15"). No rounding:
 * the value the client sent is the value that is checked. Returns null for an exponent too large to be a monetary amount.
 */
function expandExponent(text: string): string | null {
  const m = EXPONENT_FORM.exec(text);
  if (!m) return /e/i.test(text) ? null : text;
  const exp = Number(m[4]);
  if (!Number.isInteger(exp) || Math.abs(exp) > 400) return null;
  const digits = m[2] + (m[3] ?? '');
  const point = m[2].length + exp;                       // where the decimal point falls inside `digits`
  let plain: string;
  if (point <= 0) plain = `0.${'0'.repeat(-point)}${digits}`;
  else if (point >= digits.length) plain = digits + '0'.repeat(point - digits.length);
  else plain = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return m[1] + plain;
}

/**
 * The ONLY accepted monetary input types: a finite number, a plain decimal string ("12.50"; no exponent, no thousands separators), or a
 * Prisma Decimal. Arrays, objects, booleans, null/undefined, bigint, NaN and +/-Infinity are rejected (null), never coerced.
 */
function toPlainText(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? expandExponent(String(value)) : null;
  if (typeof value === 'string') return value.trim();
  if (Prisma.Decimal.isDecimal(value)) return (value as Prisma.Decimal).toFixed();   // plain notation, never an exponent
  return null;
}

/**
 * Parse a supported decimal input into an integer scaled by 10^scale, rounding half-up on the magnitude. Exact: the decimal digits are read
 * from the text form, never multiplied as a float. Returns null when the value is not a supported, plain, finite decimal.
 */
function parseScaled(value: unknown, scale: number): { scaled: bigint; exact: boolean } | null {
  const text = toPlainText(value);
  if (text === null) return null;
  const m = DECIMAL.exec(text);
  if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return null;
  const neg = m[1] === '-';
  const intPart = m[2] === '' ? '0' : m[2];
  const frac = m[3] ?? '';
  const kept = (frac + '0'.repeat(scale)).slice(0, scale);
  const rest = frac.slice(scale);
  let scaled = BigInt(intPart + kept);
  const exact = /^0*$/.test(rest);
  if (!exact && rest.charCodeAt(0) >= 53) scaled += 1n;   // first dropped digit >= 5 -> half-up
  return { scaled: neg ? -scaled : scaled, exact };
}

const toSafeNumber = (b: bigint): number => {
  const n = Number(b);
  return Number.isSafeInteger(n) ? n : NaN;
};

/**
 * Rupees (number | numeric string | Decimal) -> integer paise, half-up. NaN when the input is not a finite decimal (callers test with
 * Number.isFinite, as the billing ledger always has). Values with more than two decimals are rounded; use `toPaiseStrict` to reject them.
 */
export function toPaise(value: unknown): number {
  const p = parseScaled(value, 2);
  return p ? toSafeNumber(p.scaled) : NaN;
}

/** Like `toPaise`, but throws MoneyError for anything that is not an exact amount of at most two decimal places. */
export function toPaiseStrict(value: unknown, label = 'amount'): number {
  const p = parseScaled(value, 2);
  if (!p) throw new MoneyError(`${label} must be a number`);
  if (!p.exact) throw new MoneyError(`${label} must have at most 2 decimal places`);
  const n = toSafeNumber(p.scaled);
  if (!Number.isFinite(n)) throw new MoneyError(`${label} is out of range`);
  return n;
}

/** Percentage (e.g. 12.5) -> integer basis points (1250). At most two decimals, within [0, maxPercent]; throws MoneyError otherwise. */
export function toBasisPoints(value: unknown, label = 'percentage', maxPercent = 100): number {
  const p = parseScaled(value, 2);
  if (!p) throw new MoneyError(`${label} must be a number`);
  if (!p.exact) throw new MoneyError(`${label} must have at most 2 decimal places`);
  const bp = toSafeNumber(p.scaled);
  if (!Number.isFinite(bp) || bp < 0 || bp > maxPercent * 100) throw new MoneyError(`${label} must be between 0 and ${maxPercent}`);
  return bp;
}

/** floor((a * b) / d) rounded HALF-UP, all in BigInt; a, b >= 0, d > 0. */
export function mulDivHalfUp(a: number, b: number, d: number): number {
  const num = BigInt(a) * BigInt(b);
  const den = BigInt(d);
  const q = (2n * num + den) / (2n * den);
  const n = toSafeNumber(q);
  if (!Number.isFinite(n)) throw new MoneyError('amount is out of range');
  return n;
}

/**
 * True when `value` is a finite number whose exact value has at most two decimal places (exponent form included: 1e2 and 1e-2 pass, 1e-7 and
 * 5e-324 do not). Never throws: this is what the request validators call on untrusted input.
 */
export function hasAtMostTwoDecimals(value: unknown): boolean {
  try {
    if (typeof value !== 'number') return false;
    const p = parseScaled(value, 2);
    return p !== null && p.exact;
  } catch {
    return false;
  }
}

/** Integer paise -> the two-decimal string the database accepts for NUMERIC(_,2) (exact; never a float). */
export function paiseToDecimal(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new MoneyError('amount is not an integer number of paise');
  const neg = paise < 0;
  const a = Math.abs(paise);
  const s = `${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

/** Integer basis points -> a two-decimal percentage string (1250 -> "12.50"). */
export const basisPointsToDecimal = (bp: number): string => paiseToDecimal(bp);

/** Integer paise -> rupees as a Number (for display / legacy numeric fields only; never feed the result back into arithmetic). */
export const paiseToRupees = (paise: number): number => paise / 100;
