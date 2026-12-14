/** Exact money helpers (WP-BILL-1). Pure unit tests: no database, no network. */
import { Prisma } from '@prisma/client';
import {
  MAX_AMOUNT_PAISE, MoneyError, basisPointsToDecimal, hasAtMostTwoDecimals, mulDivHalfUp, paiseToDecimal, toBasisPoints, toPaise, toPaiseStrict,
} from './money';

describe('toPaise (half-up, exact decimal parsing)', () => {
  it.each([
    [0, 0], [1, 100], [150, 15000], [0.01, 1], [0.1, 10], [0.29, 29], [1.1, 110], [19.99, 1999], [1234.5, 123450],
    ['12.34', 1234], ['0.00', 0], [' 7 ', 700], [99999999.99, 9999999999],
  ])('%p -> %p paise', (v, p) => expect(toPaise(v)).toBe(p));

  it('is not fooled by binary floating point: 1.005, 1.255 and 8.345 round half-up on their DECIMAL text', () => {
    expect(1.005 * 100).not.toBe(100.5);                 // documents why Math.round(v * 100) is unsafe
    expect(toPaise(1.005)).toBe(101);
    expect(toPaise(1.255)).toBe(126);
    expect(toPaise(8.345)).toBe(835);
    expect(toPaise('0.004')).toBe(0);
    expect(toPaise('0.005')).toBe(1);
  });

  it('accepts a Prisma Decimal (what the database returns), in plain notation', () => {
    expect(toPaise(new Prisma.Decimal('123.45'))).toBe(12345);
    expect(toPaise(new Prisma.Decimal('100'))).toBe(10000);
    expect(toPaise(new Prisma.Decimal('0.10'))).toBe(10);
    expect(toPaise(new Prisma.Decimal('9999999999.99'))).toBe(999_999_999_999);
    expect(toPaise(new Prisma.Decimal('1e-7'))).toBe(0);
  });

  it('accepts only finite numbers, plain decimal strings and Prisma Decimals (C2)', () => {
    for (const bad of [[5], ['5'], [], {}, { toString: () => '123.45' }, new Date(0), true, false, null, undefined, 5n, Symbol('x'), () => 5, new Prisma.Decimal(NaN), new Prisma.Decimal(Infinity)]) {
      expect(Number.isNaN(toPaise(bad))).toBe(true);
      expect(() => toPaiseStrict(bad)).toThrow(MoneyError);
      expect(() => toBasisPoints(bad)).toThrow(MoneyError);
    }
  });

  it('expands exponent-form numbers exactly instead of rounding them away', () => {
    expect(toPaise(1e2)).toBe(10000);
    expect(toPaise(1.5e1)).toBe(1500);
    expect(toPaise(1e-2)).toBe(1);
    expect(toPaise(5e-3)).toBe(1);                     // 0.005 -> half-up
    expect(toPaise(1e-7)).toBe(0);
    expect(toPaise(5e-324)).toBe(0);
    expect(Number.isNaN(toPaise(1e21))).toBe(true);    // expands exactly, then exceeds a safe integer of paise -> NaN
    expect(() => toPaiseStrict(1e-7)).toThrow(/at most 2 decimal places/);
    expect(() => toPaiseStrict(5e-324)).toThrow(/at most 2 decimal places/);
    expect(() => toPaiseStrict(5e-3)).toThrow(/at most 2 decimal places/);
    expect(toPaiseStrict(1e-2)).toBe(1);
    expect(toPaiseStrict(25e-1)).toBe(250);
  });

  it('rejects text in exponent form (strings must be plain decimals)', () => {
    for (const t of ['1e2', '1E-2', '5e-324', '0x10', '1_000', '1,000.50', ' ', '-', '+', '.', '1..2']) expect(Number.isNaN(toPaise(t))).toBe(true);
  });

  it.each([NaN, Infinity, -Infinity, 'abc', '', '1.2.3', null, undefined, {}, [], [5], true, '12,50'])('%p is not a finite decimal -> NaN', (v) => {
    expect(Number.isNaN(toPaise(v))).toBe(true);
  });

  it('handles negatives by magnitude (half away from zero), used only for refunds in the ledger', () => {
    expect(toPaise(-1.005)).toBe(-101);
    expect(toPaise(-150)).toBe(-15000);
  });

  it('returns NaN when the result is not a safe integer', () => {
    expect(Number.isNaN(toPaise('99999999999999999999'))).toBe(true);
  });
});

describe('toPaiseStrict', () => {
  it('accepts exact amounts of at most two decimals', () => {
    expect(toPaiseStrict(10.5)).toBe(1050);
    expect(toPaiseStrict('0.07')).toBe(7);
  });
  it.each([10.005, '0.001', 1.234])('rejects excess precision: %p', (v) => expect(() => toPaiseStrict(v, 'price')).toThrow(/at most 2 decimal places/));
  it.each([NaN, 'x', null])('rejects non-numbers: %p', (v) => expect(() => toPaiseStrict(v)).toThrow(MoneyError));
});

describe('hasAtMostTwoDecimals (request validators call this on untrusted input; it never throws)', () => {
  it.each([0, 1, 10, 10.5, 10.01, 99999999.99, 1e2, 1.5e1, 1e-2, 25e-1, -3.25])('%p -> true', (v) => expect(hasAtMostTwoDecimals(v)).toBe(true));
  it.each([10.005, 0.001, 1e-7, 5e-324, 5e-3, 1.234e-5, 123456789.123456789, NaN, Infinity, -Infinity, '10', [10], true, null, undefined, {}, 5n, Symbol('s')])('%p -> false', (v) => {
    expect(() => hasAtMostTwoDecimals(v)).not.toThrow();
    expect(hasAtMostTwoDecimals(v)).toBe(false);
  });
});

describe('toBasisPoints', () => {
  it.each([[0, 0], [18, 1800], [12.5, 1250], [0.01, 1], [100, 10000], ['5.25', 525]])('%p%% -> %p bp', (v, bp) => expect(toBasisPoints(v)).toBe(bp));
  it('rejects negative, above-maximum and over-precise percentages', () => {
    expect(() => toBasisPoints(-1)).toThrow(/between 0 and 100/);
    expect(() => toBasisPoints(100.01)).toThrow(/between 0 and 100/);
    expect(() => toBasisPoints(28.01, 'tax rate', 28)).toThrow(/between 0 and 28/);
    expect(() => toBasisPoints(12.345)).toThrow(/at most 2 decimal places/);
    expect(() => toBasisPoints('x')).toThrow(MoneyError);
  });
});

describe('mulDivHalfUp', () => {
  it('rounds exactly one half up, and below one half down', () => {
    expect(mulDivHalfUp(5, 1, 10)).toBe(1);      // 0.5  -> 1
    expect(mulDivHalfUp(4, 1, 10)).toBe(0);      // 0.4  -> 0
    expect(mulDivHalfUp(15, 1, 10)).toBe(2);     // 1.5  -> 2
    expect(mulDivHalfUp(25, 1, 10)).toBe(3);     // 2.5  -> 3 (half-up, not banker's)
    expect(mulDivHalfUp(1, 1, 2)).toBe(1);
    expect(mulDivHalfUp(3, 1, 2)).toBe(2);
    expect(mulDivHalfUp(0, 12345, 10000)).toBe(0);
  });
  it('is exact for products beyond 2^53', () => {
    const a = 999_999_999_999;                   // MAX_AMOUNT_PAISE
    expect(mulDivHalfUp(a, 10_000, 10_000)).toBe(a);
    expect(a * 10_000).toBeGreaterThan(Number.MAX_SAFE_INTEGER);
  });
  it('throws MoneyError when the result cannot be a safe integer', () => {
    expect(() => mulDivHalfUp(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 1)).toThrow(MoneyError);
  });
});

describe('formatting', () => {
  it.each([[0, '0.00'], [5, '0.05'], [100, '1.00'], [12345, '123.45'], [999_999_999_999, '9999999999.99'], [-250, '-2.50']])('%p paise -> %p', (p, s) => {
    expect(paiseToDecimal(p)).toBe(s);
  });
  it('round-trips with toPaise', () => {
    for (const p of [0, 1, 9, 10, 99, 100, 101, 12345, 99999999, MAX_AMOUNT_PAISE]) expect(toPaise(paiseToDecimal(p))).toBe(p);
  });
  it('refuses non-integer paise', () => { expect(() => paiseToDecimal(1.5)).toThrow(MoneyError); });
  it('formats basis points as a two-decimal percentage', () => { expect(basisPointsToDecimal(1250)).toBe('12.50'); expect(basisPointsToDecimal(1800)).toBe('18.00'); });
});
