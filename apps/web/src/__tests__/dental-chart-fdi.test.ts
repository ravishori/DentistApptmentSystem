/** CH-1: web FDI helpers agree with the API rules (apps/api/src/modules/ehr/fdi.ts). Pure functions. */
import {
  UPPER_RIGHT, UPPER_LEFT, LOWER_LEFT, LOWER_RIGHT, PRIMARY_UPPER_RIGHT, PRIMARY_UPPER_LEFT, PRIMARY_LOWER_LEFT, PRIMARY_LOWER_RIGHT,
  isPermanentFdi, isPrimaryFdi, isSupportedFdi, dentitionOf, quadrantOf, positionOf,
} from '@/components/dental-chart/types';

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const PERM = [...range(11, 18), ...range(21, 28), ...range(31, 38), ...range(41, 48)];
const PRIM = [...range(51, 55), ...range(61, 65), ...range(71, 75), ...range(81, 85)];

describe('FDI helpers (web)', () => {
  it('existing permanent quadrant constants are unchanged', () => {
    expect(UPPER_RIGHT).toEqual([18, 17, 16, 15, 14, 13, 12, 11]); expect(UPPER_LEFT).toEqual(range(21, 28));
    expect(LOWER_LEFT).toEqual(range(31, 38)); expect(LOWER_RIGHT).toEqual([48, 47, 46, 45, 44, 43, 42, 41]);
  });
  it('primary quadrants hold exactly the 20 primary teeth', () => {
    expect([...PRIMARY_UPPER_RIGHT, ...PRIMARY_UPPER_LEFT, ...PRIMARY_LOWER_LEFT, ...PRIMARY_LOWER_RIGHT].sort((a, b) => a - b)).toEqual(PRIM);
  });
  it.each(PERM)('%i is permanent', (n) => { expect(isPermanentFdi(n)).toBe(true); expect(isPrimaryFdi(n)).toBe(false); expect(dentitionOf(n)).toBe('permanent'); });
  it.each(PRIM)('%i is primary', (n) => { expect(isPrimaryFdi(n)).toBe(true); expect(isPermanentFdi(n)).toBe(false); expect(dentitionOf(n)).toBe('primary'); });
  it.each([0, 10, 19, 20, 29, 30, 39, 40, 49, 50, 56, 60, 66, 70, 76, 80, 86, 99, 11.5, NaN, '11', null, undefined])('%p is not supported', (v) => {
    expect(isSupportedFdi(v)).toBe(false); expect(dentitionOf(v)).toBeNull(); expect(quadrantOf(v)).toBeNull(); expect(positionOf(v)).toBeNull();
  });
  it.each([[16, 1, 6], [55, 5, 5], [61, 6, 1], [74, 7, 4], [82, 8, 2]])('%i: quadrant %i position %i', (n, q, p) => { expect(quadrantOf(n)).toBe(q); expect(positionOf(n)).toBe(p); });
  it('mixed dentition: permanent and primary teeth can coexist in one chart list', () => {
    const teeth = [{ fdiNumber: 16 }, { fdiNumber: 54 }, { fdiNumber: 11 }, { fdiNumber: 85 }];
    expect(teeth.map((t) => dentitionOf(t.fdiNumber))).toEqual(['permanent', 'primary', 'permanent', 'primary']);
  });
});
