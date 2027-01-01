import { dayKey, loadQuestState, type DailyQuestState } from "./quests";
import { safeGet, safeSet } from "./storage";

export const QUESTMASTER_KEY = "filequest.questmaster.v1";

/** At most this many quests can be tracked at once (economy guard). */
export const MAX_ACTIVE_QUESTS = 3;

export type QuestKind = "review" | "study" | "search";

export interface QuestmasterQuest {
  id: string;
  title: string;
  description: string;
  kind: QuestKind;
  target: number;
  reward: number;
  createdAt: number;
  issuedBy: "questmaster" | "player";
  /**
   * The daily counter value when the quest was accepted. Progress is counted
   * from here (research: docs/research/D08, `filequest-game-economy`), so a
   * quest can never complete from actions that happened before it existed.
   * Absent on legacy saves — treated as 0.
   */
  baseline?: number;
  /** Local day key the baseline belongs to (`startQuest` sets it). */
  baselineDay?: string;
  /** Unix epoch ms when the player announced completion (absent on legacy saves). */
  completedAt?: number;
}

export interface QuestmasterState {
  credits: number;
  active: QuestmasterQuest[];
  completed: QuestmasterQuest[];
  /** Unix epoch ms of the last conversation with the Questmaster. */
  lastTalk?: number;
  /** Unix epoch ms of the last delivered check-in. */
  lastCheckIn?: number;
  /** Id of the last delivered check-in suggestion, to avoid back-to-back repeats. */
  lastCheckInId?: string | null;
  /** Progress signature captured when the last check-in was delivered. */
  lastCheckInProgress?: string | null;
  /** Number of check-ins delivered so far, used for deterministic rotation. */
  checkInCount?: number;
  /** Quest id → local day key it was last paid on, so a quest pays once per day. */
  claimed?: Record<string, string>;
}

export function emptyQuestmasterState(): QuestmasterState {
  return {
    credits: 0,
    active: [],
    completed: [],
    lastTalk: 0,
    lastCheckIn: 0,
    lastCheckInId: null,
    lastCheckInProgress: null,
    checkInCount: 0,
    claimed: {},
  };
}

export function loadQuestmasterState(now = Date.now()): QuestmasterState {
  const raw = safeGet(QUESTMASTER_KEY);
  if (!raw) return emptyQuestmasterState();
  try {
    const parsed = JSON.parse(raw) as Partial<QuestmasterState>;
    const state: QuestmasterState = {
      credits: typeof parsed.credits === "number" ? parsed.credits : 0,
      active: Array.isArray(parsed.active) ? parsed.active : [],
      completed: Array.isArray(parsed.completed) ? parsed.completed : [],
      lastTalk: typeof parsed.lastTalk === "number" ? parsed.lastTalk : 0,
      lastCheckIn: typeof parsed.lastCheckIn === "number" ? parsed.lastCheckIn : 0,
      lastCheckInId: typeof parsed.lastCheckInId === "string" ? parsed.lastCheckInId : null,
      lastCheckInProgress:
        typeof parsed.lastCheckInProgress === "string" ? parsed.lastCheckInProgress : null,
      checkInCount: typeof parsed.checkInCount === "number" ? parsed.checkInCount : 0,
      claimed: parseClaimed(parsed.claimed),
    };
    // Carry an in-flight quest across midnight instead of silently resetting it
    // (research: docs/research/D02, goal-gradient reset — Kivetz et al. 2006).
    const rebased = rebaseQuestsForDay(state, loadQuestState(now));
    if (rebased !== state) saveQuestmasterState(rebased);
    return rebased;
  } catch {
    return emptyQuestmasterState();
  }
}

export function saveQuestmasterState(state: QuestmasterState): void {
  safeSet(QUESTMASTER_KEY, JSON.stringify(state));
}

/** Only well-formed string→string pairs survive a storage round-trip. */
function parseClaimed(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) return {};
  const out: Record<string, string> = {};
  for (const [id, day] of Object.entries(value as Record<string, unknown>)) {
    if (typeof day === "string" && day.length > 0) out[id] = day;
  }
  return out;
}

/**
 * Today's ABSOLUTE counter for a quest kind. This is only the raw source number;
 * quests compare it against their own baseline so one action never completes
 * several quests at once.
 */
export function questCounter(kind: QuestKind, daily: DailyQuestState): number {
  if (kind === "review") return daily.reviewedFiles.length;
  if (kind === "study") return daily.studyDone.length;
  return daily.searches;
}

/**
 * Progress for a quest = counter − baseline captured at accept time.
 *
 * RESEARCH NOTE (docs/research/D08,D02): the old absolute progress let every
 * quest of a kind complete from the same actions and paid repeatedly
 * (≈20✦ per three clicks). Baseline + per-day claim record close that loop.
 * Credits should track learning events (recall), not clicks.
 */
export function questProgress(quest: QuestmasterQuest, daily: DailyQuestState): number {
  // Baseline may be negative: `rebaseQuestsForDay` stores carried progress as a
  // negative baseline so a quest keeps its progress across midnight.
  const raw = quest.baseline;
  const baseline = typeof raw === "number" && Number.isFinite(raw) ? Math.floor(raw) : 0;
  return Math.max(0, questCounter(quest.kind, daily) - baseline);
}

export function isQuestDone(quest: QuestmasterQuest, daily: DailyQuestState): boolean {
  return questProgress(quest, daily) >= quest.target;
}

/**
 * Prepare a quest for the active list: stamp it and capture today's counter so
 * progress only counts actions taken after this moment.
 */
export function startQuest(
  quest: QuestmasterQuest,
  daily: DailyQuestState,
  now = Date.now(),
): QuestmasterQuest {
  return {
    ...quest,
    createdAt: now,
    baseline: questCounter(quest.kind, daily),
    baselineDay: daily.day,
  };
}

/**
 * Re-anchor active quests to today's counters. If a quest was accepted on an
 * earlier day, its progress since then is carried forward (baseline becomes
 * negative) so an in-flight quest never restarts at 0/5 after midnight.
 * Pure and idempotent for the current day.
 */
export function rebaseQuestsForDay(
  state: QuestmasterState,
  daily: DailyQuestState,
): QuestmasterState {
  let changed = false;
  const active = (state.active ?? []).map((quest) => {
    if (quest.baselineDay === daily.day) return quest;
    changed = true;
    const baseline = Math.max(0, Math.floor(quest.baseline ?? 0));
    const prior = daily.previousCounts;
    const carried =
      quest.baselineDay && prior
        ? Math.max(0, (prior[quest.kind] ?? 0) - baseline)
        : 0;
    return {
      ...quest,
      baseline: carried > 0 ? -carried : 0,
      baselineDay: daily.day,
    };
  });
  return changed ? { ...state, active } : state;
}

/** True when this quest id has already been paid today (day key is local date). */
export function isClaimedToday(
  state: QuestmasterState,
  questId: string,
  now = Date.now(),
): boolean {
  return (state.claimed ?? {})[questId] === dayKey(now);
}

/** Record that a quest was paid today, so `announce` can never pay twice. */
export function markClaimed(
  state: QuestmasterState,
  questId: string,
  now = Date.now(),
): QuestmasterState {
  return { ...state, claimed: { ...(state.claimed ?? {}), [questId]: dayKey(now) } };
}

/**
 * Two pre-made quests the Questmaster offers today. Deterministic for a given
 * day and daily state, so the same day always offers the same pair.
 */
export function preMadeQuests(daily: DailyQuestState): QuestmasterQuest[] {
  const seed = Number(daily.day.replaceAll("-", "")) || 0;
  const reviewed = daily.reviewedFiles.length;

  // Targets are always "this many from now" — the baseline captured by
  // startQuest makes the description honest. Never `studied + 1`-style targets,
  // which made a fresh quest complete immediately.
  const first: QuestmasterQuest =
    reviewed < 3
      ? {
          id: "qm-read-3",
          title: "Turn three pages",
          description: "From now on, open and read three different notes.",
          kind: "review",
          target: 3,
          reward: 15,
          createdAt: 0,
          issuedBy: "questmaster",
        }
      : {
          id: "qm-read-5",
          title: "Deep reading",
          description: "From now on, open and read five different notes.",
          kind: "review",
          target: 5,
          reward: 20,
          createdAt: 0,
          issuedBy: "questmaster",
        };

  const second: QuestmasterQuest =
    seed % 2 === 0
      ? {
          id: "qm-study-2",
          title: "Seal two notes",
          description: "Finish two notes on your study list.",
          kind: "study",
          target: 2,
          reward: 20,
          createdAt: 0,
          issuedBy: "questmaster",
        }
      : {
          id: "qm-search-1",
          title: "Ask the library",
          description: "Search your notes for something you want to remember.",
          kind: "search",
          target: 1,
          reward: 10,
          createdAt: 0,
          issuedBy: "questmaster",
        };

  return [first, second];
}

export interface ParsedPlayerQuest {
  title: string;
  description: string;
  kind: QuestKind;
  target: number;
  reward: number;
  /** A short follow-up question if the request is too vague to turn into a quest. */
  followUp: string | null;
}

const COUNT_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function textNumber(input: string): number | null {
  const digits = input.match(/\d+/);
  if (digits) {
    const n = Number(digits[0]);
    if (Number.isFinite(n) && n > 0 && n <= 20) return n;
  }
  for (const [word, n] of Object.entries(COUNT_WORDS)) {
    if (new RegExp(`\\b${word}\\b`, "i").test(input)) return n;
  }
  return null;
}

/**
 * Turn a typed request into a quest, purely offline and deterministically.
 * This is the fallback path when no AI provider is enabled.
 */
export function parsePlayerQuest(input: string, followUps = 0): ParsedPlayerQuest {
  const text = input.trim().replace(/\s+/g, " ");
  const lower = text.toLowerCase();
  const count = textNumber(lower) ?? 2;

  const wantsStudy = /\b(study|revise|revision|learn|memor|finish|seal|mark)\b/.test(lower);
  const wantsSearch = /\b(search|find|look\s+for|research|explore)\b/.test(lower);

  // Too short or unclear: ask one short follow-up (max two in the UI).
  if (text.length < 8 && followUps < 2) {
    return {
      title: "",
      description: "",
      kind: "review",
      target: 2,
      reward: 10,
      followUp: "Tell me a little more - what do you want to study today?",
    };
  }

  if (wantsStudy && followUps === 0 && !textNumber(lower) && !/\bnote|file|page|topic|chapter\b/i.test(lower)) {
    return {
      title: "",
      description: "",
      kind: "study",
      target: 1,
      reward: 15,
      followUp: "Which notes should we finish - and how many?",
    };
  }

  const kind: QuestKind = wantsStudy ? "study" : wantsSearch ? "search" : "review";
  const target = kind === "search" ? Math.max(1, Math.min(count, 3)) : Math.max(1, Math.min(count, 10));
  const short = text.length > 70 ? `${text.slice(0, 67)}…` : text;
  return {
    title: short,
    description:
      kind === "study"
        ? `Finish ${target} note${target === 1 ? "" : "s"} on your study list.`
        : kind === "search"
          ? `Run ${target} search${target === 1 ? "" : "es"} for notes on this.`
          : `Open ${target} note${target === 1 ? "" : "s"} related to this.`,
    kind,
    target,
    reward: 10 + target * 5,
    followUp: null,
  };
}

/** How often the Questmaster may repeat a check-in without new progress. */
export const CHECK_IN_INTERVAL_MS = 30 * 60 * 1000;

/** How long a finished quest still counts as "recently finished". */
export const RECENT_COMPLETION_MS = 72 * 60 * 60 * 1000;

/** Minimal view of a study-list item, so this module stays UI/API agnostic. */
export interface StudyListSnapshotItem {
  title?: string;
  status?: string;
  note?: string | null;
}

/** Minimal knowledge snapshot passed in when available. */
export interface KnowledgeSnapshot {
  totalFound: number;
  latestTopic?: string | null;
}

export interface CheckInContext {
  daily: DailyQuestState;
  /** Unix epoch ms; defaults to Date.now(). */
  now?: number;
  studyItems?: readonly StudyListSnapshotItem[];
  knowledge?: KnowledgeSnapshot;
  /** Review cards due now (from src/lib/review.ts). Omit when unknown. */
  dueReviews?: number;
}

export type CheckInKind =
  | "active"
  | "review"
  | "completed"
  | "study"
  | "knowledge"
  | "daily"
  | "welcome";

export interface CheckInSuggestion {
  id: string;
  kind: CheckInKind;
  text: string;
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

function latestCompleted(state: QuestmasterState): QuestmasterQuest | null {
  const completed = state.completed ?? [];
  return completed.length > 0 ? completed[completed.length - 1] : null;
}

/**
 * Pure, deterministic check-in candidates for the player's current state.
 * Ordered so callers can rotate through them without repeating one twice in a row.
 */
export function checkInCandidates(
  state: QuestmasterState,
  context: CheckInContext,
): CheckInSuggestion[] {
  const { daily, studyItems, knowledge } = context;
  const now = context.now ?? Date.now();
  const out: CheckInSuggestion[] = [];

  for (const quest of state.active ?? []) {
    const progress = Math.min(questProgress(quest, daily), quest.target);
    if (progress >= quest.target) {
      out.push({
        id: `done:${quest.id}`,
        kind: "active",
        text: `You've finished "${quest.title}". Tell me, and I'll seal the credit for it.`,
      });
    } else if (progress > 0) {
      out.push({
        id: `active:${quest.id}`,
        kind: "active",
        text: `"${quest.title}" is coming along: ${progress} of ${quest.target}. One more step and it's done.`,
      });
    } else {
      out.push({
        id: `active:${quest.id}`,
        kind: "active",
        text: `"${quest.title}" is still waiting for its first step. ${quest.description}`,
      });
    }
  }

  // Due spaced-review cards come before everything except a nearly finished
  // quest (research: docs/research/D06 §3.6 — surface due reviews through
  // Questmaster check-ins).
  const dueReviews = Math.max(0, Math.floor(context.dueReviews ?? 0));
  if (dueReviews > 0) {
    out.push({
      id: "review:due",
      kind: "review",
      text: `You have ${pluralize(dueReviews, "review card")} due right now. Shall we clear them before they pile up?`,
    });
  }

  const lastDone = latestCompleted(state);
  if (lastDone) {
    const doneAt = lastDone.completedAt;
    const isRecent = doneAt === undefined || now - doneAt <= RECENT_COMPLETION_MS;
    if (isRecent) {
      out.push({
        id: `completed:${lastDone.id}`,
        kind: "completed",
        text: `You sealed "${lastDone.title}" not long ago. Shall we find the next thread?`,
      });
    } else {
      const total = state.completed.length;
      out.push({
        id: "completed:history",
        kind: "completed",
        text: `You've sealed ${pluralize(total, "quest")} so far. Your record is growing nicely.`,
      });
    }
  }

  if (studyItems) {
    const pending = studyItems.filter((item) => (item.status ?? "todo") !== "done");
    if (pending.length > 0) {
      const firstTitle = pending[0].title?.trim() || "your next note";
      out.push({
        id: "study:pending",
        kind: "study",
        text: `Your study list still holds ${pluralize(pending.length, "note")}, starting with "${firstTitle}". Shall we finish one together?`,
      });
    } else if (studyItems.length > 0) {
      out.push({
        id: "study:clear",
        kind: "study",
        text: `Your study list is clear - ${pluralize(studyItems.length, "note")} sealed. Want to add something new?`,
      });
    } else {
      out.push({
        id: "study:empty",
        kind: "study",
        text: "Your study list is empty. Pick a note you want to finish and I'll keep watch.",
      });
    }
  }

  if (knowledge) {
    const total = Math.max(0, Math.floor(knowledge.totalFound || 0));
    const topic = knowledge.latestTopic?.trim();
    if (total > 0 && topic) {
      out.push({
        id: "knowledge:topic",
        kind: "knowledge",
        text: `You've gathered ${pluralize(total, "knowledge piece")}; ${topic} is the freshest. Want to grow the village further?`,
      });
    } else if (total > 0) {
      out.push({
        id: "knowledge:count",
        kind: "knowledge",
        text: `You've gathered ${pluralize(total, "knowledge piece")} so far. Each one makes the village a little brighter.`,
      });
    } else {
      out.push({
        id: "knowledge:empty",
        kind: "knowledge",
        text: "No knowledge pieces yet. Open a note and bring something back for the village.",
      });
    }
  }

  const reviewed = daily.reviewedFiles.length;
  const studied = daily.studyDone.length;
  if (reviewed > 0 || studied > 0 || daily.searches > 0) {
    const bits: string[] = [];
    if (reviewed > 0) bits.push(`${pluralize(reviewed, "note")} read`);
    if (studied > 0) bits.push(`${pluralize(studied, "study item")} sealed`);
    if (daily.searches > 0) bits.push(`${pluralize(daily.searches, "search", "searches")} run`);
    out.push({
      id: `daily:progress:${daily.day}`,
      kind: "daily",
      text: `Today you've logged ${joinList(bits)}. Keep the momentum?`,
    });
  } else {
    out.push({
      id: `daily:start:${daily.day}`,
      kind: "daily",
      text: "Today's pages are still blank. One note is enough to begin.",
    });
  }

  out.push({
    id: "welcome",
    kind: "welcome",
    text: "Ah, traveller. Your notes are waiting, and today's pages are blank. What shall we do?",
  });

  return out;
}

/**
 * A stable signature of meaningful progress. When it changes (a quest step,
 * study list or knowledge count), a check-in is due even before the interval.
 */
export function checkInProgressSignature(
  state: QuestmasterState,
  context: CheckInContext,
): string {
  const { daily, studyItems, knowledge } = context;
  const active = (state.active ?? [])
    .map((quest) => {
      const progress = Math.min(questProgress(quest, daily), quest.target);
      return `${quest.id}:${progress}/${quest.target}`;
    })
    .join(",");
  const lastDone = latestCompleted(state);
  const studyPending = studyItems
    ? studyItems.filter((item) => (item.status ?? "todo") !== "done").length
    : -1;
  const studyTotal = studyItems ? studyItems.length : -1;
  const knowledgeTotal = knowledge
    ? Math.max(0, Math.floor(knowledge.totalFound || 0))
    : -1;
  const dueReviews =
    context.dueReviews === undefined
      ? -1
      : Math.max(0, Math.floor(context.dueReviews));
  return [
    daily.day,
    `r${daily.reviewedFiles.length}`,
    `s${daily.studyDone.length}`,
    `q${daily.searches}`,
    `a:${active}`,
    `c${state.completed.length}:${lastDone?.id ?? ""}`,
    `st${studyPending}/${studyTotal}`,
    `k${knowledgeTotal}`,
    `rv${dueReviews}`,
  ].join("|");
}

/** True when the Questmaster should open with a contextual check-in. */
export function isCheckInDue(state: QuestmasterState, context: CheckInContext): boolean {
  const now = context.now ?? Date.now();
  const last = state.lastCheckIn ?? 0;
  if (last <= 0) return true;
  if ((state.lastCheckInProgress ?? null) !== checkInProgressSignature(state, context)) {
    return true;
  }
  return now - last >= CHECK_IN_INTERVAL_MS;
}

/** Deterministically pick a candidate, rotating and never repeating back-to-back. */
export function selectCheckIn(
  state: QuestmasterState,
  context: CheckInContext,
): CheckInSuggestion {
  const candidates = checkInCandidates(state, context);
  const count = candidates.length;
  const start = Math.max(0, Math.floor(state.checkInCount ?? 0)) % count;
  let pick = candidates[start];
  if (count > 1 && pick.id === state.lastCheckInId) {
    pick = candidates[(start + 1) % count];
  }
  return pick;
}

/** Pure state update for marking a check-in as delivered. */
export function applyCheckIn(
  state: QuestmasterState,
  suggestion: CheckInSuggestion,
  context: CheckInContext,
): QuestmasterState {
  const now = context.now ?? Date.now();
  return {
    ...state,
    lastTalk: now,
    lastCheckIn: now,
    lastCheckInId: suggestion.id,
    lastCheckInProgress: checkInProgressSignature(state, context),
    checkInCount: Math.max(0, Math.floor(state.checkInCount ?? 0)) + 1,
  };
}

/** Pure state update for recording that the dialogue was opened. */
export function touchLastTalk(state: QuestmasterState, now = Date.now()): QuestmasterState {
  return { ...state, lastTalk: now };
}

/** Reads the live daily state so the dialogue can show real progress. */
export function currentDailyState(): DailyQuestState {
  return loadQuestState();
}
