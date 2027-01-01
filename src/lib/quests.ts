import { safeGet, safeSet } from "./storage";

export const QUESTS_KEY = "filequest.quests.v1";
export const QUESTS_EVENT = "filequest:daily-quests";

export type QuestEvent =
  | { type: "review_file"; entryId: number }
  | { type: "study_done"; entryId: number }
  | { type: "search" };

export type QuestId = "review" | "study" | "search";

/**
 * Final counters from the previous local day. Kept for one day so in-flight
 * Questmaster quests can carry their progress across midnight (see
 * `questmaster.ts::rebaseQuestsForDay`).
 */
export interface QuestCounts {
  review: number;
  study: number;
  search: number;
}

/** Daily goal progress. Today's counters reset when the local date changes. */
export interface DailyQuestState {
  day: string;
  reviewedFiles: number[];
  studyDone: number[];
  searches: number;
  /** Yesterday's final counters — present only on the day after a rollover. */
  previousCounts?: QuestCounts;
}

export interface QuestDefinition {
  id: QuestId;
  title: string;
  description: string;
  target: number;
}

export interface DailyQuest extends QuestDefinition {
  progress: number;
  done: boolean;
}

export const DAILY_QUESTS: readonly QuestDefinition[] = [
  {
    id: "review",
    title: "Review 3 files",
    description: "Preview three different files today.",
    target: 3,
  },
  {
    id: "study",
    title: "Finish 2 study items",
    description: "Mark two files as done on your study list.",
    target: 2,
  },
  {
    id: "search",
    title: "Search the library",
    description: "Run a search for a file or its text.",
    target: 1,
  },
];

/** Local calendar day as YYYY-MM-DD, so goals reset at local midnight. */
export function dayKey(now = Date.now()): string {
  const date = new Date(now);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function createEmptyQuestState(now = Date.now()): DailyQuestState {
  return { day: dayKey(now), reviewedFiles: [], studyDone: [], searches: 0 };
}

function uniqueIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const out: number[] = [];
  for (const id of value) {
    if (typeof id === "number" && Number.isFinite(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

function parsePreviousCounts(value: unknown): QuestCounts | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const raw = value as Record<string, unknown>;
  const num = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  return { review: num(raw.review), study: num(raw.study), search: num(raw.search) };
}

/**
 * Accept stored data for today. When the local day has changed, today's counters
 * start fresh but yesterday's final totals are remembered in `previousCounts`
 * so in-flight quests can be re-based instead of silently reset (goal-gradient
 * reset: Kivetz et al. 2006; research: docs/research/D02).
 */
export function normalizeQuestState(value: unknown, now = Date.now()): DailyQuestState {
  if (typeof value !== "object" || value === null) return createEmptyQuestState(now);
  const raw = value as Record<string, unknown>;
  const reviewedFiles = uniqueIds(raw.reviewedFiles);
  const studyDone = uniqueIds(raw.studyDone);
  const searches =
    typeof raw.searches === "number" && Number.isFinite(raw.searches)
      ? Math.max(0, Math.floor(raw.searches))
      : 0;
  const today = dayKey(now);
  if (raw.day !== today) {
    return {
      day: today,
      reviewedFiles: [],
      studyDone: [],
      searches: 0,
      previousCounts: {
        review: reviewedFiles.length,
        study: studyDone.length,
        search: searches,
      },
    };
  }
  const previous = parsePreviousCounts(raw.previousCounts);
  return {
    day: today,
    reviewedFiles,
    studyDone,
    searches,
    ...(previous ? { previousCounts: previous } : {}),
  };
}

export function applyQuestEvent(
  state: DailyQuestState,
  event: QuestEvent,
  now = Date.now(),
): DailyQuestState {
  const next = normalizeQuestState(state, now);
  if (event.type === "review_file") {
    if (!next.reviewedFiles.includes(event.entryId)) next.reviewedFiles.push(event.entryId);
  } else if (event.type === "study_done") {
    if (!next.studyDone.includes(event.entryId)) next.studyDone.push(event.entryId);
  } else {
    next.searches += 1;
  }
  return next;
}

export function listDailyQuests(state: DailyQuestState): DailyQuest[] {
  return DAILY_QUESTS.map((quest) => {
    const raw =
      quest.id === "review"
        ? state.reviewedFiles.length
        : quest.id === "study"
          ? state.studyDone.length
          : state.searches;
    const progress = Math.min(raw, quest.target);
    return { ...quest, progress, done: progress >= quest.target };
  });
}

export function countCompletedQuests(state: DailyQuestState): number {
  return listDailyQuests(state).filter((quest) => quest.done).length;
}

export function loadQuestState(now = Date.now()): DailyQuestState {
  const raw = safeGet(QUESTS_KEY);
  if (!raw) return createEmptyQuestState(now);
  try {
    return normalizeQuestState(JSON.parse(raw) as unknown, now);
  } catch {
    return createEmptyQuestState(now);
  }
}

export function saveQuestState(state: DailyQuestState): void {
  safeSet(QUESTS_KEY, JSON.stringify(state));
}

/** Record one real action, persist today's progress and tell open panels. */
export function recordQuestEvent(event: QuestEvent, now = Date.now()): DailyQuestState {
  const next = applyQuestEvent(loadQuestState(now), event, now);
  saveQuestState(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(QUESTS_EVENT));
  }
  return next;
}
