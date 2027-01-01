/**
 * District unlock progress — a client-side mirror of the Rust `DISTRICTS`
 * table in `src-tauri/src/world.rs`.
 *
 * The backend owns the plots, tiles and objects; this module only answers the
 * HUD question "what does the next district need?" in the same threshold
 * order. Keep the thresholds in sync with `world.rs` (`DISTRICTS`).
 */

export interface DistrictInfo {
  key: string;
  name: string;
  /** Knowledge pieces needed for the plot to develop. */
  threshold: number;
  blurb: string;
}

/**
 * Same order and thresholds as `world::DISTRICTS`.
 *
 * RESEARCH NOTE (docs/research/D01,D08,D09): thresholds count **recalled**
 * notes (at least one correct practice answer), not opened files — ten empty
 * files must not unlock the whole campus. The HUD is fed `totalRecalled` from
 * the journal; keep this mirror and `world.rs::DISTRICTS` + its tests in sync.
 */
export const DISTRICTS: readonly DistrictInfo[] = [
  {
    key: "meadow-commons",
    name: "Meadow Commons",
    threshold: 1,
    blurb: "A sunny commons where the first note blossoms into a gathering place.",
  },
  {
    key: "autumn-grove",
    name: "Autumn Grove",
    threshold: 3,
    blurb: "A russet grove of leaf-strewn paths and warm reading lamps.",
  },
  {
    key: "lakeside-landing",
    name: "Lakeside Landing",
    threshold: 6,
    blurb: "A quiet wooden landing beside the water for slow afternoon study.",
  },
  {
    key: "frostpeak-terrace",
    name: "Frostpeak Terrace",
    threshold: 10,
    blurb: "A bright stone terrace on the snowy ridge above the campus.",
  },
];

export interface DistrictProgress {
  /** How many plots have developed. */
  unlocked: number;
  total: number;
  /** The next plot to open, or null when every district is built. */
  next: DistrictInfo | null;
  /** Whole knowledge pieces still needed for the next district. */
  piecesToNext: number;
  /** Short HUD line, never empty. */
  hint: string;
}

/**
 * How far the village has grown, plus the one-line HUD nudge for the next
 * district. Pure and total: a negative or fractional piece count is coerced.
 */
export function districtProgress(knowledgePieces: number): DistrictProgress {
  const total = DISTRICTS.length;
  const found = Number.isFinite(knowledgePieces)
    ? Math.max(0, Math.floor(knowledgePieces))
    : 0;
  const unlocked = DISTRICTS.filter((d) => found >= d.threshold).length;
  const next = DISTRICTS.find((d) => found < d.threshold) ?? null;

  if (!next) {
    return {
      unlocked: total,
      total,
      next: null,
      piecesToNext: 0,
      hint: "Every district is built. The village is complete.",
    };
  }

  const piecesToNext = Math.max(1, next.threshold - found);
  const unit = piecesToNext === 1 ? "note" : "notes";
  return {
    unlocked,
    total,
    next,
    piecesToNext,
    hint: `Next district: ${next.name} — ${piecesToNext} more recalled ${unit}`,
  };
}
