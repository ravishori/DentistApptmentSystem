/** CH-1: FDI / ISO 3950 helpers. Pure functions: no database, no Nest. */
import {
  ALL_FDI, PERMANENT_FDI, PRIMARY_FDI, SUPPORTED_FDI, isPermanentFdi, isPrimaryFdi, isSupportedFdi, dentitionOf, quadrantOf, positionOf, archOf, isAnteriorFdi,
} from './fdi';

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const PERM = [...range(11, 18), ...range(21, 28), ...range(31, 38), ...range(41, 48)];
const PRIM = [...range(51, 55), ...range(61, 65), ...range(71, 75), ...range(81, 85)];
const INVALID: unknown[] = [0, 1, 10, 19, 20, 29, 30, 39, 40, 49, 50, 56, 60, 66, 70, 76, 80, 86, 90, 99, 100, 111, -11, 11.5, NaN, Infinity, '11', '51', null, undefined, {}, [], [11], true];

describe('tables', () => {
  it('ALL_FDI is unchanged: the 32 permanent teeth, in order', () => { expect(ALL_FDI).toEqual(PERM); expect(ALL_FDI).toHaveLength(32); });
  it('PERMANENT_FDI is the same list as ALL_FDI', () => { expect(PERMANENT_FDI).toBe(ALL_FDI); });
  it('PRIMARY_FDI is exactly the 20 primary teeth', () => { expect([...PRIMARY_FDI]).toEqual(PRIM); expect(PRIMARY_FDI).toHaveLength(20); });
  it('SUPPORTED_FDI is the 52 teeth with no duplicates', () => { expect(SUPPORTED_FDI).toHaveLength(52); expect(new Set(SUPPORTED_FDI).size).toBe(52); expect([...SUPPORTED_FDI].sort((a, b) => a - b)).toEqual([...PERM, ...PRIM].sort((a, b) => a - b)); });
});

describe('validation', () => {
  it.each(PERM)('permanent %i: permanent, not primary, supported', (n) => { expect(isPermanentFdi(n)).toBe(true); expect(isPrimaryFdi(n)).toBe(false); expect(isSupportedFdi(n)).toBe(true); });
  it.each(PRIM)('primary %i: primary, not permanent, supported', (n) => { expect(isPrimaryFdi(n)).toBe(true); expect(isPermanentFdi(n)).toBe(false); expect(isSupportedFdi(n)).toBe(true); });
  it.each(INVALID.map((v) => [String(v === undefined ? 'undefined' : typeof v === 'object' ? JSON.stringify(v) : v), v]))('invalid value %s is rejected everywhere', (_l, v) => {
    expect(isPermanentFdi(v)).toBe(false); expect(isPrimaryFdi(v)).toBe(false); expect(isSupportedFdi(v)).toBe(false);
    expect(dentitionOf(v)).toBeNull(); expect(quadrantOf(v)).toBeNull(); expect(positionOf(v)).toBeNull(); expect(archOf(v)).toBeNull(); expect(isAnteriorFdi(v)).toBeNull();
  });
});

describe('dentition, quadrant, position, arch, anterior/posterior', () => {
  it.each(PERM)('%i -> permanent', (n) => expect(dentitionOf(n)).toBe('permanent'));
  it.each(PRIM)('%i -> primary', (n) => expect(dentitionOf(n)).toBe('primary'));
  it.each([[11, 1, 1], [18, 1, 8], [21, 2, 1], [28, 2, 8], [31, 3, 1], [38, 3, 8], [41, 4, 1], [48, 4, 8], [51, 5, 1], [55, 5, 5], [61, 6, 1], [65, 6, 5], [71, 7, 1], [75, 7, 5], [81, 8, 1], [85, 8, 5]])(
    '%i: quadrant %i, position %i', (n, q, p) => { expect(quadrantOf(n)).toBe(q); expect(positionOf(n)).toBe(p); });
  it.each([[11, 'upper'], [28, 'upper'], [31, 'lower'], [48, 'lower'], [51, 'upper'], [65, 'upper'], [71, 'lower'], [85, 'lower']])('%i is in the %s arch', (n, a) => expect(archOf(n)).toBe(a));
  it.each([[11, true], [12, true], [13, true], [14, false], [16, false], [18, false], [41, true], [43, true], [44, false], [51, true], [53, true], [54, false], [55, false], [83, true], [84, false]])(
    '%i anterior = %s', (n, a) => expect(isAnteriorFdi(n)).toBe(a));
  it('the four primary quadrants mirror the permanent ones (quadrant + 4)', () => { for (const n of PRIM) expect(quadrantOf(n)! - 4).toBe(quadrantOf(n - 40)); });
});
