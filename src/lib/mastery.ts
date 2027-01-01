/**
 * Knowledge mastery ladder — one honest scale for "how well is this note known?"
 *
 * Research: docs/research/D01, D06 and `CLAIMS_LEDGER.md` rows 1–4.
 * Opening a note is only **seen**; practice answers on it provide recall
 * evidence. Nothing here rewards clicking.
 *
 *   Seen        the note was opened (a knowledge piece exists)
 *   Recognised  at least one correct practice answer
 *   Recalled    two or more correct answers
 *   Retained    two or more correct answers spread over at least a day
 *   (Used        explaining/using it in a new context — not measured yet)
 */
export type MasteryLevel = "seen" | "recognised" | "recalled" | "retained";

export interface RecallEvidence {
  foundAt: number;
  recallCount: number;
  firstRecalledAt: number | null;
  lastRecalledAt: number | null;
}

/** A day between two correct recalls is what makes "recalled" become "retained". */
export const RETENTION_GAP_MS = 24 * 60 * 60 * 1000;

export function masteryLevel(piece: RecallEvidence): MasteryLevel {
  if (piece.recallCount <= 0) return "seen";
  const first = piece.firstRecalledAt ?? piece.foundAt;
  const last = piece.lastRecalledAt ?? first;
  if (piece.recallCount >= 2 && last - first >= RETENTION_GAP_MS) return "retained";
  if (piece.recallCount >= 2) return "recalled";
  return "recognised";
}

export const MASTERY_LEVEL_LABEL: Record<MasteryLevel, string> = {
  seen: "Seen",
  recognised: "Recognised",
  recalled: "Recalled",
  retained: "Retained",
};

/** How many distinct notes have at least one correct recall. */
export function recalledCount(pieces: readonly RecallEvidence[]): number {
  return pieces.filter((piece) => piece.recallCount > 0).length;
}
