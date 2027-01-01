/**
 * Local spaced review — Leitner-style boxes with Anki-style ratings.
 *
 * Every flashcard or quiz question carries a box (0..4) and a due time.
 * When you review an item you rate it:
 *   Again -> back to box 0, due again in 10 minutes
 *   Hard  -> stays in its box, due after that box's interval (1 day for new)
 *   Good  -> moves up one box
 *   Easy  -> moves up two boxes
 * Box intervals: 0, 1, 3, 7, 16 days. A correct rating never pulls a future
 * due date earlier. Everything is stored in localStorage on this device.
 */
import { safeGet, safeSet } from "./storage";

export const DECKS_KEY = "filequest.decks.v1";
export const INTERVALS_DAYS: readonly number[] = [0, 1, 3, 7, 16];
export const MAX_BOX = INTERVALS_DAYS.length - 1;
export const RELEARN_MS = 10 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type ReviewRating = "again" | "hard" | "good" | "easy";
export const RATINGS: readonly ReviewRating[] = ["again", "hard", "good", "easy"];

export interface ReviewItem {
  id: string;
  /** Entry of the note this item came from (null when the note could not be linked). */
  entryId: number | null;
  kind: "card" | "quiz";
  /** Card front, or the quiz question. */
  prompt: string;
  /** Card back. Empty for quiz items (the answer is one of the options). */
  answer: string;
  /** Quiz options; empty for plain cards. */
  options: string[];
  /** Index of the correct quiz option. */
  answerIndex: number;
  /** Short line shown after answering a quiz question. */
  explanation: string;
  box: number;
  dueAt: number;
  createdAt: number;
  lastReviewedAt: number | null;
  lastRating: ReviewRating | null;
  reviews: number;
  lapses: number;
}

export interface NoteDeck {
  id: string;
  /** Entry of the saved markdown note this deck came from. */
  entryId: number | null;
  title: string;
  kind: "note" | "link";
  sourceUrl: string | null;
  folder: string;
  notePath: string | null;
  createdAt: number;
  items: ReviewItem[];
}

export interface ReviewSchedule {
  box: number;
  dueAt: number;
  intervalDays: number;
  lapses: number;
}

export interface DueReview {
  deckId: string;
  deckTitle: string;
  item: ReviewItem;
}

/** Binary grade contract: 0 = missed, 1 = recalled. */
export function grade(rating: ReviewRating): 0 | 1 {
  return rating === "again" ? 0 : 1;
}

/** Next box and due time for an item after a rating. */
export function scheduleReview(
  prev: Pick<ReviewItem, "box" | "dueAt" | "lapses"> | null,
  rating: ReviewRating,
  now = Date.now(),
): ReviewSchedule {
  const current = prev ? Math.min(MAX_BOX, Math.max(0, prev.box)) : 0;
  const lapses = (prev?.lapses ?? 0) + (rating === "again" ? 1 : 0);

  if (rating === "again") {
    return { box: 0, dueAt: now + RELEARN_MS, intervalDays: 0, lapses };
  }

  let box: number;
  if (rating === "hard") {
    // No promotion, but a new item still leaves the "due now" pile for a day.
    box = current === 0 ? 0 : current;
  } else if (rating === "good") {
    box = Math.min(MAX_BOX, current + 1);
  } else {
    box = Math.min(MAX_BOX, current + 2);
  }

  const intervalDays = Math.max(1, INTERVALS_DAYS[box]);
  let dueAt = now + intervalDays * DAY_MS;
  // A correct rating never makes a review due earlier than it already was.
  if (prev && prev.dueAt > dueAt) dueAt = prev.dueAt;
  return { box, dueAt, intervalDays, lapses };
}

/** Short label for a rating button, e.g. "10 min", "1 day", "3 days". */
export function intervalLabel(dueAt: number, now = Date.now()): string {
  const ms = Math.max(0, dueAt - now);
  if (ms < 60 * 60 * 1000) {
    return `${Math.max(1, Math.ceil(ms / 60000))} min`;
  }
  const days = Math.max(1, Math.round(ms / DAY_MS));
  return days === 1 ? "1 day" : `${days} days`;
}

/** What each rating would schedule for this item, for the rating buttons. */
export function ratingScheduleLabel(
  prev: Pick<ReviewItem, "box" | "dueAt" | "lapses"> | null,
  rating: ReviewRating,
  now = Date.now(),
): string {
  const next = scheduleReview(prev, rating, now);
  return intervalLabel(next.dueAt, now);
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Short calendar date: "5 Jan", or "5 Jan 2028" in another year. */
export function formatDueDate(dueAt: number, now = Date.now()): string {
  const date = new Date(dueAt);
  const current = new Date(now);
  const base = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === current.getFullYear()
    ? base
    : `${base} ${date.getFullYear()}`;
}

/** Friendly due label: "Due now", "In 20 min", "Tomorrow", "In 3 days", "5 Jan". */
export function formatDueLabel(dueAt: number, now = Date.now()): string {
  const diff = dueAt - now;
  if (diff <= 0) return "Due now";
  if (diff < DAY_MS) {
    const mins = Math.ceil(diff / 60000);
    if (mins < 60) return `In ${mins} min`;
    const hours = Math.ceil(diff / 3600000);
    // 23.9 h is close enough to a full day to read as "Tomorrow".
    if (hours < 23) return `In ${hours} h`;
  }
  const days = Math.round(diff / DAY_MS);
  if (days <= 1) return "Tomorrow";
  if (days < 14) return `In ${days} days`;
  return formatDueDate(dueAt, now);
}

export function makeReviewItem(
  input: {
    id: string;
    entryId?: number | null;
    kind: "card" | "quiz";
    prompt: string;
    answer?: string;
    options?: string[];
    answerIndex?: number;
    explanation?: string;
  },
  now = Date.now(),
): ReviewItem {
  return {
    id: input.id,
    entryId: input.entryId ?? null,
    kind: input.kind,
    prompt: input.prompt,
    answer: input.answer ?? "",
    options: input.options ? [...input.options] : [],
    answerIndex: input.answerIndex ?? 0,
    explanation: input.explanation ?? "",
    box: 0,
    dueAt: now,
    createdAt: now,
    lastReviewedAt: null,
    lastRating: null,
    reviews: 0,
    lapses: 0,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseItem(raw: unknown): ReviewItem | null {
  if (!isRecord(raw)) return null;
  const { id, kind, prompt } = raw;
  if (typeof id !== "string" || id.length === 0) return null;
  if (kind !== "card" && kind !== "quiz") return null;
  if (typeof prompt !== "string") return null;
  const options = Array.isArray(raw.options)
    ? raw.options.filter((o): o is string => typeof o === "string")
    : [];
  const answerIndex =
    typeof raw.answerIndex === "number" && Number.isFinite(raw.answerIndex)
      ? Math.min(Math.max(0, Math.floor(raw.answerIndex)), Math.max(0, options.length - 1))
      : 0;
  return {
    id,
    entryId:
      typeof raw.entryId === "number" && Number.isFinite(raw.entryId)
        ? raw.entryId
        : null,
    kind,
    prompt,
    answer: typeof raw.answer === "string" ? raw.answer : "",
    options,
    answerIndex,
    explanation: typeof raw.explanation === "string" ? raw.explanation : "",
    box:
      typeof raw.box === "number" && Number.isFinite(raw.box)
        ? Math.min(MAX_BOX, Math.max(0, Math.floor(raw.box)))
        : 0,
    dueAt: typeof raw.dueAt === "number" && Number.isFinite(raw.dueAt) ? raw.dueAt : 0,
    createdAt:
      typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt)
        ? raw.createdAt
        : 0,
    lastReviewedAt:
      typeof raw.lastReviewedAt === "number" && Number.isFinite(raw.lastReviewedAt)
        ? raw.lastReviewedAt
        : null,
    lastRating: RATINGS.includes(raw.lastRating as ReviewRating)
      ? (raw.lastRating as ReviewRating)
      : null,
    reviews:
      typeof raw.reviews === "number" && Number.isFinite(raw.reviews)
        ? Math.max(0, Math.floor(raw.reviews))
        : 0,
    lapses:
      typeof raw.lapses === "number" && Number.isFinite(raw.lapses)
        ? Math.max(0, Math.floor(raw.lapses))
        : 0,
  };
}

/** Parse saved decks, dropping malformed entries. */
export function parseDecks(raw: string | null): NoteDeck[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: NoteDeck[] = [];
    for (const entry of parsed) {
      if (!isRecord(entry)) continue;
      if (typeof entry.id !== "string" || entry.id.length === 0) continue;
      if (typeof entry.title !== "string") continue;
      const items = Array.isArray(entry.items)
        ? entry.items.map(parseItem).filter((it): it is ReviewItem => it !== null)
        : [];
      out.push({
        id: entry.id,
        entryId:
          typeof entry.entryId === "number" && Number.isFinite(entry.entryId)
            ? entry.entryId
            : null,
        title: entry.title,
        kind: entry.kind === "link" ? "link" : "note",
        sourceUrl: typeof entry.sourceUrl === "string" ? entry.sourceUrl : null,
        folder: typeof entry.folder === "string" ? entry.folder : "Inbox",
        notePath: typeof entry.notePath === "string" ? entry.notePath : null,
        createdAt:
          typeof entry.createdAt === "number" && Number.isFinite(entry.createdAt)
            ? entry.createdAt
            : 0,
        items,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function loadDecks(): NoteDeck[] {
  return parseDecks(safeGet(DECKS_KEY));
}

export function saveDecks(decks: readonly NoteDeck[]): void {
  safeSet(DECKS_KEY, JSON.stringify(decks));
}

/** Add a deck (replacing any deck with the same id) and persist it. */
export function addDeck(deck: NoteDeck): NoteDeck[] {
  const rest = loadDecks().filter((d) => d.id !== deck.id);
  const next = [deck, ...rest];
  saveDecks(next);
  return next;
}

/** Rate one item, save the new box/due date and return the updated item. */
export function rateItem(
  deckId: string,
  itemId: string,
  rating: ReviewRating,
  now = Date.now(),
): ReviewItem | null {
  const decks = loadDecks();
  const deck = decks.find((d) => d.id === deckId);
  const item = deck?.items.find((it) => it.id === itemId);
  if (!deck || !item) return null;
  const next = scheduleReview(item, rating, now);
  item.box = next.box;
  item.dueAt = next.dueAt;
  item.lapses = next.lapses;
  item.reviews += 1;
  item.lastReviewedAt = now;
  item.lastRating = rating;
  saveDecks(decks);
  return item;
}

/** Items due at or before `now`, oldest first. */
export function dueReviewItems(
  decks: readonly NoteDeck[],
  now = Date.now(),
  deckId?: string | null,
): DueReview[] {
  const due: DueReview[] = [];
  for (const deck of decks) {
    if (deckId && deck.id !== deckId) continue;
    for (const item of deck.items) {
      if (item.dueAt <= now) {
        due.push({ deckId: deck.id, deckTitle: deck.title, item });
      }
    }
  }
  due.sort((a, b) => a.item.dueAt - b.item.dueAt);
  return due;
}

export function countDue(now = Date.now()): number {
  return dueReviewItems(loadDecks(), now).length;
}

/** Earliest upcoming review for a set of items, or null when empty. */
export function nextReviewAt(items: readonly ReviewItem[]): number | null {
  let min: number | null = null;
  for (const item of items) {
    if (min === null || item.dueAt < min) min = item.dueAt;
  }
  return min;
}

/** Earliest review for this deck that is still in the future (or its next due). */
export function deckNextReview(deck: NoteDeck, now = Date.now()): number | null {
  const upcoming = deck.items.filter((it) => it.dueAt > now);
  if (upcoming.length > 0) {
    return nextReviewAt(upcoming) ?? nextReviewAt(deck.items);
  }
  return nextReviewAt(deck.items);
}

/** Correct answer text for a quiz item, or the card back. */
export function answerFor(item: ReviewItem): string {
  if (item.kind === "quiz") {
    return item.options[item.answerIndex] ?? item.answer;
  }
  return item.answer;
}

/** The file name at the end of a path (handles both / and \\). */
export function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
}

/** Pick the saved note's index entry from search results after a rescan. */
export function pickNoteEntry(
  notePath: string,
  hits: ReadonlyArray<{ id: number; name: string; entryType: string; absolutePath: string }>,
): { id: number } | null {
  const name = fileNameFromPath(notePath).toLowerCase();
  if (!name) return null;
  const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
  const target = norm(notePath);
  const files = hits.filter(
    (e) => e.entryType === "file" && e.name.toLowerCase() === name,
  );
  return files.find((e) => norm(e.absolutePath) === target) ?? files[0] ?? null;
}

export interface RecallAttempt {
  entryId: number;
  correct: boolean;
}

/**
 * What to send to `record_recall` when an item is rated, or null when the
 * deck is not linked to a note. Cards count as recalled for Hard/Good/Easy;
 * quiz items use the objective answer they picked.
 */
export function recallAttemptFor(
  item: Pick<ReviewItem, "kind" | "entryId" | "answerIndex">,
  rating: ReviewRating,
  pickedOption: number | null = null,
): RecallAttempt | null {
  if (item.entryId == null) return null;
  const correct =
    item.kind === "quiz"
      ? pickedOption !== null && pickedOption === item.answerIndex
      : grade(rating) === 1;
  return { entryId: item.entryId, correct };
}

/** Minimal API surface needed to store one recall attempt. */
export interface RecallApi {
  record_recall(entryId: number, correct: boolean): Promise<unknown>;
}

/**
 * Save recall evidence for one rated review item on its source note.
 * The caller refreshes the journal/world (the `filequest:recall` event).
 */
export async function recordReviewAttempt(
  api: RecallApi,
  item: Pick<ReviewItem, "kind" | "entryId" | "answerIndex">,
  rating: ReviewRating,
  pickedOption: number | null = null,
): Promise<RecallAttempt | null> {
  const attempt = recallAttemptFor(item, rating, pickedOption);
  if (!attempt) return null;
  await api.record_recall(attempt.entryId, attempt.correct);
  return attempt;
}
