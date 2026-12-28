import { loadQuestState, type DailyQuestState } from "./quests";
import { safeGet, safeSet } from "./storage";

export const QUESTMASTER_KEY = "filequest.questmaster.v1";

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
}

export interface QuestmasterState {
  credits: number;
  active: QuestmasterQuest[];
  completed: QuestmasterQuest[];
}

export function emptyQuestmasterState(): QuestmasterState {
  return { credits: 0, active: [], completed: [] };
}

export function loadQuestmasterState(): QuestmasterState {
  const raw = safeGet(QUESTMASTER_KEY);
  if (!raw) return emptyQuestmasterState();
  try {
    const parsed = JSON.parse(raw) as Partial<QuestmasterState>;
    return {
      credits: typeof parsed.credits === "number" ? parsed.credits : 0,
      active: Array.isArray(parsed.active) ? parsed.active : [],
      completed: Array.isArray(parsed.completed) ? parsed.completed : [],
    };
  } catch {
    return emptyQuestmasterState();
  }
}

export function saveQuestmasterState(state: QuestmasterState): void {
  safeSet(QUESTMASTER_KEY, JSON.stringify(state));
}

/** Today's progress number for a quest kind, straight from the daily state. */
export function questProgress(kind: QuestKind, daily: DailyQuestState): number {
  if (kind === "review") return daily.reviewedFiles.length;
  if (kind === "study") return daily.studyDone.length;
  return daily.searches;
}

export function isQuestDone(quest: QuestmasterQuest, daily: DailyQuestState): boolean {
  return questProgress(quest.kind, daily) >= quest.target;
}

/**
 * Two pre-made quests the Questmaster offers today. Deterministic for a given
 * day and daily state, so the same day always offers the same pair.
 */
export function preMadeQuests(daily: DailyQuestState): QuestmasterQuest[] {
  const seed = Number(daily.day.replaceAll("-", "")) || 0;
  const reviewed = daily.reviewedFiles.length;
  const studied = daily.studyDone.length;

  const first: QuestmasterQuest =
    reviewed < 3
      ? {
          id: "qm-read-3",
          title: "Turn three pages",
          description: "Open and read three different notes today.",
          kind: "review",
          target: 3,
          reward: 15,
          createdAt: 0,
          issuedBy: "questmaster",
        }
      : {
          id: "qm-read-5",
          title: "Deep reading",
          description: "Open five different notes today.",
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
          description: studied === 0 ? "Finish two notes on your study list." : "Finish another note on your study list.",
          kind: "study",
          target: studied + 1,
          reward: 20,
          createdAt: 0,
          issuedBy: "questmaster",
        }
      : {
          id: "qm-search-1",
          title: "Ask the library",
          description: "Search your notes for something you want to remember.",
          kind: "search",
          target: daily.searches + 1,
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

/** Reads the live daily state so the dialogue can show real progress. */
export function currentDailyState(): DailyQuestState {
  return loadQuestState();
}
