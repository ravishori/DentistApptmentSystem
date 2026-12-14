/**
 * Invoice calculation policy (WP-BILL-1): integer paise, half-up per line, subtotal of rounded lines, invoice discount then tax,
 * CGST + SGST === tax. Pure unit tests: no database, no network.
 */
import { MAX_AMOUNT_PAISE, MoneyError } from '../../common/money';
import { calculateInvoice } from './invoice-calculation';

const it1 = (unitPrice: number | string, quantity = 1, discountPercent?: number) => ({ unitPrice, quantity, discountPercent });
const calc = (items: any[], discountPercent?: number, taxPercent: number | undefined = 18) => calculateInvoice({ items, discountPercent, taxPercent });

describe('regression: ordinary invoices keep their expected totals', () => {
  it('one line of 1000 at an explicit 18 % GST -> tax 180, total 1180, CGST 90 / SGST 90', () => {
    const c = calc([it1(1000)]);
    expect(c).toMatchObject({ subtotalPaise: 100000, discountPaise: 0, taxBp: 1800, taxPaise: 18000, totalPaise: 118000, cgstPaise: 9000, sgstPaise: 9000, igstPaise: 0 });
  });
  it('2 x 500 with a 10 % invoice discount -> subtotal 1000, discount 100, taxable 900, tax 162, total 1062', () => {
    const c = calc([it1(500, 2)], 10);
    expect(c).toMatchObject({ subtotalPaise: 100000, discountPaise: 10000, taxPaise: 16200, totalPaise: 106200, cgstPaise: 8100, sgstPaise: 8100 });
  });
  it('several lines with line discounts', () => {
    const c = calc([it1(1500, 1), it1(250, 4, 10), it1(99.5, 3)], 5, 12);
    // lines: 1500.00 + 900.00 + 298.50 = 2698.50; discount 5 % = 134.925 -> 134.93; taxable 2563.57; tax 12 % = 307.6284 -> 307.63
    expect(c.lines.map((l) => l.lineTotalPaise)).toEqual([150000, 90000, 29850]);
    expect(c).toMatchObject({ subtotalPaise: 269850, discountPaise: 13493, taxPaise: 30763, totalPaise: 256357 + 30763 });
  });
  it('whole-rupee inputs agree with the previous floating-point formula after rounding to paise', () => {
    const old = (items: { p: number; q: number }[], tax = 18) => {
      let sub = 0; for (const i of items) sub += i.q * i.p * (1 - 0 / 100);
      return Math.round((sub + (sub * tax) / 100) * 100);
    };
    let seed = 12345; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let k = 0; k < 2000; k++) {
      const items = Array.from({ length: 1 + rnd(4) }, () => ({ p: 1 + rnd(5000), q: 1 + rnd(5) }));
      expect(calc(items.map((i) => it1(i.p, i.q))).totalPaise).toBe(old(items));
    }
  });
});

describe('half-up rounding and decimal boundaries', () => {
  it('rounds each LINE half-up: 3 x 33.33 less 10 % = 89.991 -> 89.99', () => {
    expect(calc([it1(33.33, 3, 10)]).lines[0].lineTotalPaise).toBe(8999);
  });
  it('exactly one half of a paisa rounds up: 0.05 x 1 less 10 % = 0.045 -> 0.05', () => {
    expect(calc([it1(0.05, 1, 10)]).lines[0].lineTotalPaise).toBe(5);
    expect(calc([it1(0.5, 1, 10)]).lines[0].lineTotalPaise).toBe(45);          // 0.45 exact
  });
  it('the subtotal is the sum of ROUNDED lines (two lines of 0.045 are 0.05 + 0.05, not round(0.09))', () => {
    const c = calc([it1(0.05, 1, 10), it1(0.05, 1, 10)]);                        // each 0.045 -> 0.05
    expect(c.lines.map((l) => l.lineTotalPaise)).toEqual([5, 5]);
    expect(c.subtotalPaise).toBe(10);                                            // 0.10, not round(0.09) = 0.09
  });
  it('invoice discount rounds half-up on paise: 0.05 less 10 % -> discount 0.005 -> 0.01', () => {
    const c = calc([it1(0.5)], 1, 0);                                            // subtotal 0.50, 1 % = 0.005
    expect(c.discountPaise).toBe(1);
    expect(c.subtotalPaise - c.discountPaise).toBe(49);
  });
  it('tax rounds half-up: taxable 0.25 at 18 % = 0.045 -> 0.05', () => {
    const c = calc([it1(0.25)]);
    expect(c.taxPaise).toBe(5);
    expect(c.totalPaise).toBe(30);
  });
  it('0.1 + 0.2 style inputs are exact', () => {
    const c = calc([it1(0.1), it1(0.2)], 0, 0);
    expect(c.subtotalPaise).toBe(30);
    expect(c.totalPaise).toBe(30);
  });
});

describe('CGST + SGST reconciles to total tax exactly', () => {
  it('splits an odd paisa: the extra paisa goes to CGST (unchanged behaviour)', () => {
    const c = calc([it1(0.5)], 0, 10);                                           // tax 0.05 = 5 paise
    expect(c.taxPaise).toBe(5);
    expect([c.cgstPaise, c.sgstPaise]).toEqual([3, 2]);
  });
  it('holds for 20,000 pseudo-random invoices, and total = taxable + tax', () => {
    let seed = 99; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let k = 0; k < 20000; k++) {
      const items = Array.from({ length: 1 + rnd(5) }, () => ({ unitPrice: rnd(10_000_000) / 100, quantity: 1 + rnd(9), discountPercent: rnd(3001) / 100 }));
      const c = calculateInvoice({ items, discountPercent: rnd(2501) / 100, taxPercent: rnd(2801) / 100 });
      expect(c.cgstPaise + c.sgstPaise).toBe(c.taxPaise);
      expect(c.totalPaise).toBe(c.subtotalPaise - c.discountPaise + c.taxPaise);
      expect(c.subtotalPaise).toBe(c.lines.reduce((s, l) => s + l.lineTotalPaise, 0));
      expect(c.igstPaise).toBe(0);
    }
  });
  it('zero tax gives zero CGST and SGST', () => {
    const c = calc([it1(100)], 0, 0);
    expect([c.taxPaise, c.cgstPaise, c.sgstPaise]).toEqual([0, 0, 0]);
  });
});

describe('boundaries and rejected inputs', () => {
  it('a zero unit price gives a zero total and is REJECTED (no complimentary invoices)', () => {
    expect(() => calc([it1(0)])).toThrow(/zero/);
  });
  it('100 % discounts: a zero LINE is fine inside a non-zero invoice, but a zero invoice total is rejected', () => {
    expect(calc([it1(500, 1, 100), it1(100)]).lines[0].lineTotalPaise).toBe(0);
    expect(() => calc([it1(500, 1, 100)])).toThrow(/zero/);
    expect(() => calc([it1(500)], 100)).toThrow(/zero/);
  });
  it.each([
    ['an empty item array', () => calculateInvoice({ items: [] }), /at least one line item/],
    ['no item array', () => calculateInvoice({ items: undefined as any }), /at least one line item/],
    ['a negative unit price', () => calc([it1(-1)]), /unit price/],
    ['NaN as unit price', () => calc([it1(NaN)]), /unit price/],
    ['more than two decimals in the unit price', () => calc([it1(10.005)]), /at most 2 decimal places/],
    ['a text unit price', () => calc([it1('ten')]), /unit price/],
    ['a unit price above NUMERIC(10,2)', () => calc([it1(100_000_000)]), /out of range/],
    ['zero quantity', () => calc([it1(10, 0)]), /quantity/],
    ['a fractional quantity', () => calc([it1(10, 1.5)]), /quantity/],
    ['a negative quantity', () => calc([it1(10, -2)]), /quantity/],
    ['a quantity above INT', () => calc([it1(1, 2_147_483_648)]), /quantity/],
    ['a negative line discount', () => calc([it1(10, 1, -1)]), /discount/],
    ['a line discount above 100', () => calc([it1(10, 1, 100.01)]), /discount/],
    ['an over-precise line discount', () => calc([it1(10, 1, 12.345)]), /at most 2 decimal places/],
    ['an invoice discount above 100', () => calc([it1(10)], 101), /discount/],
    ['a negative tax rate', () => calc([it1(10)], 0, -1), /tax rate/],
    ['a tax rate above 28', () => calc([it1(10)], 0, 28.01), /tax rate/],
    ['an over-precise tax rate', () => calc([it1(10)], 0, 18.005), /at most 2 decimal places/],
  ])('rejects %s', (_n, fn, msg) => {
    expect(fn).toThrow(MoneyError);
    expect(fn).toThrow(msg as RegExp);
  });
  it('rejects a line that exceeds the NUMERIC(12,2) maximum', () => {
    expect(() => calc([it1(99_999_999.99, 101)])).toThrow(/exceeds the maximum invoice amount/);
  });
  it('rejects a subtotal that exceeds the maximum even though every line fits', () => {
    const big = it1(99_999_999.99, 100);                                          // 9,999,999,999.00 per line
    expect(() => calc([big, big])).toThrow(/subtotal exceeds/);
  });
  it('rejects a total that exceeds the maximum after tax', () => {
    expect(() => calc([it1(99_999_999.99, 100)], 0, 28)).toThrow(/total exceeds/);
  });
  it('accepts an amount just below the maximum (99,999,999.99 x 100 = 9,999,999,999.00)', () => {
    const c = calc([{ unitPrice: 99_999_999.99, quantity: 100 }], 0, 0);
    expect(c.totalPaise).toBe(999_999_999_900);
    expect(c.totalPaise).toBeLessThanOrEqual(MAX_AMOUNT_PAISE);
  });
  it.each([undefined, null, ''])('an omitted tax rate (%p) is rejected: no 18 % default and no silent 0 %', (tax) => {
    expect(() => calculateInvoice({ items: [it1(100)], taxPercent: tax as any })).toThrow(/tax rate is required/);
  });
  it('an explicit 0 % tax rate is accepted and stays 0', () => {
    expect(calc([it1(100)], undefined, 0).taxBp).toBe(0);
  });
});
