/** All valid FDI numbers for permanent dentition (11-18, 21-28, 31-38, 41-48). Shared by the DTOs and the service. */
export const ALL_FDI: readonly number[] = [
  11, 12, 13, 14, 15, 16, 17, 18,
  21, 22, 23, 24, 25, 26, 27, 28,
  31, 32, 33, 34, 35, 36, 37, 38,
  41, 42, 43, 44, 45, 46, 47, 48,
];

// ── CH-1: per-tooth dentition (FDI / ISO 3950, two-digit notation) ────────────────────────────────────────────────────
// Dentition is a property of each TOOTH, derived from its FDI number: a patient's chart may hold permanent and primary teeth together
// (mixed dentition). No chart-level mode and no database column is involved. `ALL_FDI` above is unchanged (the 32 permanent teeth that a new
// chart is created with); primary teeth rows are created when first charted (see EhrService).

export type Dentition = 'permanent' | 'primary';

/** The 32 permanent teeth (alias of ALL_FDI, same array). */
export const PERMANENT_FDI: readonly number[] = ALL_FDI;
/** The 20 primary (deciduous) teeth: 51–55, 61–65, 71–75, 81–85. */
export const PRIMARY_FDI: readonly number[] = [
  51, 52, 53, 54, 55,
  61, 62, 63, 64, 65,
  71, 72, 73, 74, 75,
  81, 82, 83, 84, 85,
];
/** Every supported tooth number (32 permanent + 20 primary). */
export const SUPPORTED_FDI: readonly number[] = [...PERMANENT_FDI, ...PRIMARY_FDI];

const PERMANENT_SET: ReadonlySet<number> = new Set(PERMANENT_FDI);
const PRIMARY_SET: ReadonlySet<number> = new Set(PRIMARY_FDI);

export const isPermanentFdi = (n: unknown): n is number => typeof n === 'number' && PERMANENT_SET.has(n);
export const isPrimaryFdi = (n: unknown): n is number => typeof n === 'number' && PRIMARY_SET.has(n);
export const isSupportedFdi = (n: unknown): n is number => isPermanentFdi(n) || isPrimaryFdi(n);

/** Dentition of a tooth, or null when the number is not a supported FDI number. */
export const dentitionOf = (n: unknown): Dentition | null => (isPermanentFdi(n) ? 'permanent' : isPrimaryFdi(n) ? 'primary' : null);

/** FDI quadrant: 1 upper right, 2 upper left, 3 lower left, 4 lower right (permanent); 5, 6, 7, 8 for the primary equivalents. Null if unsupported. */
export const quadrantOf = (n: unknown): number | null => (isSupportedFdi(n) ? Math.floor(n / 10) : null);

/** Position within the quadrant, counted from the midline (1 = central incisor). Null if unsupported. */
export const positionOf = (n: unknown): number | null => (isSupportedFdi(n) ? n % 10 : null);

/** Arch the tooth belongs to. */
export const archOf = (n: unknown): 'upper' | 'lower' | null => {
  const q = quadrantOf(n);
  return q === null ? null : q === 1 || q === 2 || q === 5 || q === 6 ? 'upper' : 'lower';
};

/** Anterior (incisors and canines: positions 1–3) vs posterior (premolars and molars). Primary teeth: positions 1–3 are incisors and the canine, 4–5 molars. Null if unsupported. */
export const isAnteriorFdi = (n: unknown): boolean | null => {
  const p = positionOf(n);
  return p === null ? null : p <= 3;
};
