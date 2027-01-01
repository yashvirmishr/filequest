/**
 * Janitor — pure, deterministic clutter detection and tidy-up persistence.
 *
 * The Janitor NEVER deletes, moves or renames user files. He only builds a
 * read-only tidy-up plan the student can walk through, mark items as handled
 * (persisted in localStorage) and preview.
 */
import type { DuplicateGroup, FsEntry } from "../contracts/types";
import { formatBytes } from "./format";
import { safeGet, safeSet } from "./storage";

export const JANITOR_HANDLED_KEY = "filequest.janitor.handled.v1";
export const DEFAULT_STALE_AFTER_DAYS = 180;
export const DEFAULT_HUGE_FILE_BYTES = 10 * 1024 * 1024;
const DAY_MS = 86_400_000;

export type ClutterKind = "duplicate" | "stale" | "huge" | "empty";

export interface ClutterItem {
  /** Stable id used to persist "handled" state. */
  id: string;
  kind: ClutterKind;
  title: string;
  detail: string;
  entryIds: number[];
  /** Entry to open in the file preview (the worst offender), if any. */
  previewEntryId: number | null;
  bytes: number;
  /** Higher means more urgent; used for deterministic ordering. */
  severity: number;
}

export interface TidyPlanInput {
  /** Every indexed file and folder known to the app. */
  entries: readonly FsEntry[];
  /** Duplicate groups from the existing duplicate detector. */
  duplicates?: readonly DuplicateGroup[];
  now?: number;
  staleAfterDays?: number;
  hugeBytes?: number;
}

export type HandledMap = Record<string, number>;

function pathOf(entry: FsEntry): string {
  return entry.relativePath || entry.name;
}

function listNames(entries: readonly FsEntry[], max = 3): string {
  const names = entries.map(pathOf);
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max} more`;
}

function duplicateItem(group: DuplicateGroup): ClutterItem | null {
  const entries = [...group.entries].sort(
    (a, b) => (b.fileSize ?? 0) - (a.fileSize ?? 0) || a.id - b.id,
  );
  if (entries.length === 0) return null;
  const primary = entries[0];
  const totalBytes =
    group.totalBytes ||
    entries.reduce((sum, entry) => sum + (entry.fileSize ?? 0), 0);
  const keepBytes = Math.min(...entries.map((entry) => entry.fileSize ?? 0));
  const reclaimable = Math.max(
    0,
    totalBytes - (Number.isFinite(keepBytes) ? keepBytes : 0),
  );
  const copies = entries.length;
  return {
    id: `duplicate:${group.contentHash || primary.id}`,
    kind: "duplicate",
    title: `${copies} copies of ${primary.name}`,
    detail: `Same text in ${listNames(entries)}. Keeping one copy could free about ${formatBytes(reclaimable)}.`,
    entryIds: entries.map((entry) => entry.id),
    previewEntryId: primary.id,
    bytes: totalBytes,
    severity: 1000 + copies * 100 + Math.min(900, totalBytes / 1024),
  };
}

function fileClutterItem(
  entry: FsEntry,
  now: number,
  staleAfterDays: number,
  hugeBytes: number,
): ClutterItem | null {
  if (entry.entryType !== "file") return null;
  const size = entry.fileSize ?? 0;
  const modified = entry.modifiedAt;
  const ageDays =
    modified != null && Number.isFinite(modified)
      ? Math.max(0, Math.floor((now - modified) / DAY_MS))
      : null;

  // A huge old file is reported once, as "huge" (the more urgent category).
  if (size >= hugeBytes) {
    return {
      id: `huge:${entry.id}`,
      kind: "huge",
      title: `Huge file: ${entry.name}`,
      detail: `${pathOf(entry)} weighs ${formatBytes(size)}. Preview it before deciding whether it is worth keeping.`,
      entryIds: [entry.id],
      previewEntryId: entry.id,
      bytes: size,
      severity: 500 + Math.min(900, (size / hugeBytes) * 100),
    };
  }
  if (ageDays != null && ageDays >= staleAfterDays) {
    return {
      id: `stale:${entry.id}`,
      kind: "stale",
      title: `Old note: ${entry.name}`,
      detail: `${pathOf(entry)} has not changed in ${ageDays} days. Maybe it belongs in an archive folder.`,
      entryIds: [entry.id],
      previewEntryId: entry.id,
      bytes: size,
      severity: 300 + Math.min(190, ageDays / 4),
    };
  }
  return null;
}

function emptyFolderItems(entries: readonly FsEntry[]): ClutterItem[] {
  const parentIds = new Set<number>();
  for (const entry of entries) {
    if (entry.parentId != null) parentIds.add(entry.parentId);
  }
  return entries
    .filter((entry) => entry.entryType === "folder" && !parentIds.has(entry.id))
    .map((folder) => ({
      id: `empty:${folder.id}`,
      kind: "empty" as const,
      title: `Empty folder: ${folder.relativePath || folder.name}`,
      detail: `${pathOf(folder)} has nothing inside it. You can leave it be or tidy it up yourself outside FileQuest.`,
      entryIds: [folder.id],
      previewEntryId: null,
      bytes: 0,
      severity: 200,
    }));
}

/** Build the deterministic, read-only tidy-up plan. */
export function buildTidyPlan(input: TidyPlanInput): ClutterItem[] {
  const now = input.now ?? Date.now();
  const staleAfterDays = input.staleAfterDays ?? DEFAULT_STALE_AFTER_DAYS;
  const hugeBytes = input.hugeBytes ?? DEFAULT_HUGE_FILE_BYTES;

  const items: ClutterItem[] = [];
  for (const group of input.duplicates ?? []) {
    const item = duplicateItem(group);
    if (item) items.push(item);
  }
  for (const entry of input.entries) {
    const item = fileClutterItem(entry, now, staleAfterDays, hugeBytes);
    if (item) items.push(item);
  }
  items.push(...emptyFolderItems(input.entries));

  return items.sort(
    (a, b) => b.severity - a.severity || a.id.localeCompare(b.id),
  );
}

export interface TidySummary {
  total: number;
  handled: number;
  remaining: number;
  duplicateCount: number;
  staleCount: number;
  hugeCount: number;
  emptyCount: number;
  reclaimableBytes: number;
}

export function summarizeTidyPlan(
  items: readonly ClutterItem[],
  handled: HandledMap = {},
): TidySummary {
  const summary: TidySummary = {
    total: items.length,
    handled: 0,
    remaining: 0,
    duplicateCount: 0,
    staleCount: 0,
    hugeCount: 0,
    emptyCount: 0,
    reclaimableBytes: 0,
  };
  for (const item of items) {
    if (handled[item.id] != null) summary.handled++;
    else {
      summary.remaining++;
      summary.reclaimableBytes += item.bytes;
    }
    if (item.kind === "duplicate") summary.duplicateCount++;
    else if (item.kind === "stale") summary.staleCount++;
    else if (item.kind === "huge") summary.hugeCount++;
    else summary.emptyCount++;
  }
  return summary;
}

/** The next unhandled item, preferring the highest severity. */
export function nextUnhandledItem(
  items: readonly ClutterItem[],
  handled: HandledMap,
  afterId?: string | null,
): ClutterItem | null {
  const start = afterId ? items.findIndex((item) => item.id === afterId) : -1;
  for (let step = 1; step <= items.length; step++) {
    const item = items[(start + step + items.length) % items.length];
    if (handled[item.id] == null) return item;
  }
  return null;
}

export function parseHandled(raw: string | null): HandledMap {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const out: HandledMap = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value) && id.length > 0) {
        out[id] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadJanitorHandled(): HandledMap {
  return parseHandled(safeGet(JANITOR_HANDLED_KEY));
}

export function saveJanitorHandled(map: HandledMap): void {
  safeSet(JANITOR_HANDLED_KEY, JSON.stringify(map));
}

/** Toggle handled state immutably, returning the next map (and persisting it). */
export function setClutterHandled(
  map: HandledMap,
  itemId: string,
  handled: boolean,
  now = Date.now(),
): HandledMap {
  const next: HandledMap = { ...map };
  if (handled) next[itemId] = now;
  else delete next[itemId];
  saveJanitorHandled(next);
  return next;
}

export const CLUTTER_LABEL: Record<ClutterKind, string> = {
  duplicate: "DUPLICATE",
  stale: "OLD NOTE",
  huge: "HUGE FILE",
  empty: "EMPTY FOLDER",
};
