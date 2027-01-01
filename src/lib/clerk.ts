/**
 * Clerk — pure, deterministic study suggestions.
 *
 * Looks at the study list, topic collections, recents and active quest state
 * (no AI required) and suggests what to study next. The Clerk can add a
 * suggested file to the study list via the same API the file preview uses.
 */
import type { DailyQuestState } from "./quests";
import type { FsEntry, StudyItem, VirtualCollection } from "../contracts/types";
import {
  isQuestDone,
  questProgress,
  type QuestmasterState,
} from "./questmaster";

export interface ClerkSuggestion {
  id: string;
  kind: "review" | "quest" | "continue" | "collection" | "recent" | "unread";
  title: string;
  reason: string;
  entry: FsEntry | null;
  collectionId: number | null;
  action: "add_study" | "preview" | "search" | "review";
  alreadyStudied: boolean;
  priority: number;
}

export interface ClerkInput {
  studyItems: readonly StudyItem[];
  collections: readonly VirtualCollection[];
  recents: readonly FsEntry[];
  /** All known files (recents, study items and indexed catalog). */
  catalog: readonly FsEntry[];
  questmaster?: QuestmasterState | null;
  daily?: DailyQuestState | null;
  /** Review cards due now (from src/lib/review.ts). */
  dueReviews?: number;
  limit?: number;
}

function sortStudyItems(items: readonly StudyItem[]): StudyItem[] {
  const order: Record<StudyItem["status"], number> = { doing: 0, todo: 1, done: 2 };
  return [...items].sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      b.updatedAt - a.updatedAt ||
      a.entry.name.localeCompare(b.entry.name) ||
      a.entryId - b.entryId,
  );
}

function addSuggestion(
  out: ClerkSuggestion[],
  seenEntries: Set<number>,
  suggestion: ClerkSuggestion,
): void {
  if (suggestion.entry) {
    if (seenEntries.has(suggestion.entry.id)) return;
    seenEntries.add(suggestion.entry.id);
  }
  out.push(suggestion);
}

/**
 * Build a short, deterministic list of "what next?" suggestions.
 * Ordered by priority, then de-duplicated by file so the Clerk never repeats
 * the same note twice.
 */
export function buildClerkSuggestions(input: ClerkInput): ClerkSuggestion[] {
  const limit = Math.max(1, input.limit ?? 4);
  const studyItems = sortStudyItems(input.studyItems);
  const studyById = new Map(input.studyItems.map((item) => [item.entryId, item]));
  const catalogById = new Map<number, FsEntry>();
  for (const entry of input.catalog) {
    if (entry.entryType === "file") catalogById.set(entry.id, entry);
  }
  for (const item of input.studyItems) {
    if (!catalogById.has(item.entryId)) catalogById.set(item.entryId, item.entry);
  }
  for (const recent of input.recents) {
    if (recent.entryType === "file" && !catalogById.has(recent.id)) {
      catalogById.set(recent.id, recent);
    }
  }

  const openStudy = studyItems.filter((item) => item.status !== "done");
  const doing = openStudy.find((item) => item.status === "doing") ?? null;
  const todo = openStudy.find((item) => item.status === "todo") ?? null;

  const candidates: FsEntry[] = [];
  const seenCandidate = new Set<number>();
  const pushCandidate = (entry: FsEntry | null | undefined) => {
    if (!entry || entry.entryType !== "file") return;
    if (seenCandidate.has(entry.id)) return;
    seenCandidate.add(entry.id);
    candidates.push(entry);
  };
  for (const recent of input.recents) pushCandidate(recent);
  const sortedCatalog = [...catalogById.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id - b.id,
  );
  for (const entry of sortedCatalog) pushCandidate(entry);

  const firstUnstudied = (): FsEntry | null => {
    for (const entry of candidates) {
      if (!studyById.has(entry.id)) return entry;
    }
    return null;
  };

  const out: ClerkSuggestion[] = [];
  const seenEntries = new Set<number>();

  // 0. Due spaced-review cards (research: docs/research/D06 §3.6).
  const dueReviews = Math.max(0, Math.floor(input.dueReviews ?? 0));
  if (dueReviews > 0) {
    out.push({
      id: "review:due",
      kind: "review",
      title: `Review ${dueReviews} due card${dueReviews === 1 ? "" : "s"}`,
      reason: "Spaced review keeps them fresh. Clear your due cards before they pile up.",
      entry: null,
      collectionId: null,
      action: "review",
      alreadyStudied: false,
      priority: 105,
    });
  }

  // 1. Active study quest from the Questmaster.
  if (input.questmaster && input.daily) {
    for (const quest of input.questmaster.active) {
      if (quest.kind !== "study" || isQuestDone(quest, input.daily)) continue;
      const inStudy = doing ?? todo;
      const entry = inStudy ? inStudy.entry : firstUnstudied();
      if (!entry) continue;
      const progress = Math.min(questProgress(quest, input.daily), quest.target);
      const already = studyById.has(entry.id);
      addSuggestion(out, seenEntries, {
        id: `quest:${quest.id}:${entry.id}`,
        kind: "quest",
        title: already ? `Continue ${entry.name}` : `Add ${entry.name}`,
        reason: `Quest “${quest.title}” is at ${progress}/${quest.target}. This keeps it moving.`,
        entry,
        collectionId: null,
        action: already ? "preview" : "add_study",
        alreadyStudied: already,
        priority: 100,
      });
      break;
    }
  }

  // 2. Continue the note already in progress, then the first to-study item.
  if (doing) {
    addSuggestion(out, seenEntries, {
      id: `continue:${doing.entryId}`,
      kind: "continue",
      title: `Continue ${doing.entry.name}`,
      reason: doing.note.trim()
        ? `Your note says: ${doing.note.trim()}`
        : "You already started this one — a few more minutes will finish it.",
      entry: doing.entry,
      collectionId: null,
      action: "preview",
      alreadyStudied: true,
      priority: 90,
    });
  } else if (todo) {
    addSuggestion(out, seenEntries, {
      id: `continue:${todo.entryId}`,
      kind: "continue",
      title: `Start ${todo.entry.name}`,
      reason: "It is next on your study list, waiting patiently.",
      entry: todo.entry,
      collectionId: null,
      action: "preview",
      alreadyStudied: true,
      priority: 85,
    });
  }

  // 3. A topic collection that still has an unstudied file.
  for (const collection of input.collections) {
    const total = collection.entryIds.length;
    if (total === 0) continue;
    const missing = collection.entryIds
      .map((id) => catalogById.get(id))
      .filter((entry): entry is FsEntry => Boolean(entry && !studyById.has(entry.id)));
    if (missing.length === 0) continue;
    const entry = missing[0];
    addSuggestion(out, seenEntries, {
      id: `collection:${collection.id}:${entry.id}`,
      kind: "collection",
      title: `Add ${entry.name}`,
      reason: `“${collection.title}” has ${missing.length} of ${total} file${total === 1 ? "" : "s"} not on your study list yet.`,
      entry,
      collectionId: collection.id,
      action: "add_study",
      alreadyStudied: false,
      priority: 70,
    });
  }

  // 4. Something recently opened but not saved for later.
  for (const recent of input.recents) {
    if (studyById.has(recent.id)) continue;
    addSuggestion(out, seenEntries, {
      id: `recent:${recent.id}`,
      kind: "recent",
      title: `Save ${recent.name} for later`,
      reason:
        "You opened this recently. Put it on your study list before it gets buried again.",
      entry: recent,
      collectionId: null,
      action: "add_study",
      alreadyStudied: false,
      priority: 60,
    });
    if (out.length >= limit + 3) break;
  }

  // 5. A deterministic catalog file not yet on the study list.
  const unstudied =
    candidates.find(
      (entry) => !studyById.has(entry.id) && !seenEntries.has(entry.id),
    ) ?? null;
  if (unstudied) {
    addSuggestion(out, seenEntries, {
      id: `unread:${unstudied.id}`,
      kind: "unread",
      title: `Study ${unstudied.name}`,
      reason: "This note is not on your study list yet. It looks like a good next page.",
      entry: unstudied,
      collectionId: null,
      action: "add_study",
      alreadyStudied: false,
      priority: 40,
    });
  }

  // 6. Empty library fallback: point at search.
  if (out.length === 0) {
    out.push({
      id: "search:fallback",
      kind: "unread",
      title: "Search for a note to study",
      reason:
        "Your library has no indexed files to suggest yet. Try searching or opening a folder.",
      entry: null,
      collectionId: null,
      action: "search",
      alreadyStudied: false,
      priority: 10,
    });
  }

  return out
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
    .slice(0, limit);
}
