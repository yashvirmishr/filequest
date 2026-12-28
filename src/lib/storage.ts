import type { FsEntry } from "../contracts/types";

const RECENTS_KEY = "filequest.recents.v1";
const FAVOURITES_KEY = "filequest.favourites.v1";
const MAX_RECENTS = 10;
const MAX_FAVOURITES = 30;

export function safeGet(key: string): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSet(key: string, value: string): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Storage may be unavailable (private mode/quota) — recents/favourites are best-effort.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseEntry(value: unknown): FsEntry | null {
  if (!isRecord(value)) return null;
  const { id, name, entryType } = value;
  if (typeof id !== "number" || !Number.isFinite(id)) return null;
  if (typeof name !== "string" || name.length === 0) return null;
  if (entryType !== "file" && entryType !== "folder") return null;
  return {
    id,
    parentId: typeof value.parentId === "number" ? value.parentId : null,
    name,
    relativePath: typeof value.relativePath === "string" ? value.relativePath : name,
    absolutePath: typeof value.absolutePath === "string" ? value.absolutePath : "",
    extension: typeof value.extension === "string" ? value.extension : null,
    entryType,
    fileSize: typeof value.fileSize === "number" ? value.fileSize : null,
    modifiedAt: typeof value.modifiedAt === "number" ? value.modifiedAt : null,
  };
}

function loadList(key: string, max: number): FsEntry[] {
  const raw = safeGet(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: FsEntry[] = [];
    const seen = new Set<number>();
    for (const item of parsed) {
      const entry = parseEntry(item);
      if (!entry || seen.has(entry.id)) continue;
      seen.add(entry.id);
      out.push(entry);
      if (out.length >= max) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function loadRecents(): FsEntry[] {
  return loadList(RECENTS_KEY, MAX_RECENTS);
}

export function addRecent(entry: FsEntry): FsEntry[] {
  const next = [entry, ...loadRecents().filter((e) => e.id !== entry.id)].slice(0, MAX_RECENTS);
  safeSet(RECENTS_KEY, JSON.stringify(next));
  return next;
}

export function loadFavourites(): FsEntry[] {
  return loadList(FAVOURITES_KEY, MAX_FAVOURITES);
}

export function toggleFavouriteEntry(entry: FsEntry): FsEntry[] {
  const current = loadFavourites();
  const exists = current.some((e) => e.id === entry.id);
  const next = exists
    ? current.filter((e) => e.id !== entry.id)
    : [entry, ...current].slice(0, MAX_FAVOURITES);
  safeSet(FAVOURITES_KEY, JSON.stringify(next));
  return next;
}
