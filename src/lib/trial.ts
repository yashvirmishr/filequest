/**
 * Trial of the First Note — a tiny first-run task list in the style of open
 * RPGs: the mentor gives one doable goal at a time, the world reacts, and the
 * player learns the core verbs by doing them instead of reading a tour.
 *
 * RESEARCH NOTE (docs/research/D10): the step order (note -> region -> villager)
 * asks for a note before the region that contains one. Put the prerequisite
 * first, keep one instruction surface at a time (first-run currently paints
 * ~9), and keep the last step unscored so the trial never feels like an exam.
 */
import { safeGet, safeSet } from "./storage";

export const TRIAL_KEY = "filequest.trial.v1";

export type TrialStepId = "note" | "region" | "villager";

export interface TrialState {
  note: boolean;
  region: boolean;
  villager: boolean;
  done: boolean;
  claimedAt: number | null;
}

export interface TrialStepDef {
  id: TrialStepId;
  label: string;
  hint: string;
}

export const TRIAL_STEPS: ReadonlyArray<TrialStepDef> = [
  {
    id: "note",
    label: "Open any note",
    hint: "Step into a building and press E on a book, or search with Tab.",
  },
  {
    id: "region",
    label: "Visit a building",
    hint: "Walk into a doorway on the campus to explore one of your folders.",
  },
  {
    id: "villager",
    label: "Talk to a villager",
    hint: "Find the Clerk, the Janitor or the Archivist and press E.",
  },
];

export function defaultTrial(): TrialState {
  return { note: false, region: false, villager: false, done: false, claimedAt: null };
}

export function parseTrial(raw: string | null): TrialState {
  const base = defaultTrial();
  if (!raw) return base;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return base;
    const value = parsed as Record<string, unknown>;
    const note = value.note === true;
    const region = value.region === true;
    const villager = value.villager === true;
    return {
      note,
      region,
      villager,
      done: value.done === true || (note && region && villager),
      claimedAt: typeof value.claimedAt === "number" ? value.claimedAt : null,
    };
  } catch {
    return base;
  }
}

export function loadTrial(): TrialState {
  return parseTrial(safeGet(TRIAL_KEY));
}

export function saveTrial(state: TrialState): void {
  safeSet(TRIAL_KEY, JSON.stringify(state));
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("filequest:trial"));
    }
  } catch {
    // Best effort.
  }
}

export interface TrialProgress {
  doneCount: number;
  total: number;
  complete: boolean;
  next: TrialStepDef | null;
}

export function trialProgress(state: TrialState): TrialProgress {
  const doneCount = TRIAL_STEPS.filter((step) => state[step.id]).length;
  const next = TRIAL_STEPS.find((step) => !state[step.id]) ?? null;
  return {
    doneCount,
    total: TRIAL_STEPS.length,
    complete: doneCount >= TRIAL_STEPS.length,
    next,
  };
}

/**
 * Tick one trial step. Returns the new state plus whether this call completed
 * the whole trial for the first time (so the UI can celebrate once).
 */
export function markTrialStep(step: TrialStepId): {
  state: TrialState;
  changed: boolean;
  completed: boolean;
} {
  const current = loadTrial();
  if (current[step]) {
    return { state: current, changed: false, completed: false };
  }
  const next: TrialState = { ...current, [step]: true };
  const complete = next.note && next.region && next.villager;
  const completed = complete && !current.done;
  next.done = complete;
  if (completed) next.claimedAt = Date.now();
  saveTrial(next);
  return { state: next, changed: true, completed };
}
