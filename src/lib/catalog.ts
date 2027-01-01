import type { FsEntry } from "../contracts/types";
import { api } from "./api";

/**
 * Bounded breadth-first walk over the indexed directory tree.
 * Used by the Janitor (clutter scan) and Clerk (study suggestions).
 */
export async function loadAllEntries(limit = 2000): Promise<FsEntry[]> {
  const out: FsEntry[] = [];
  const queue: Array<number | null> = [null];
  const visited = new Set<number>();
  const seen = new Set<number>();
  let head = 0;
  while (head < queue.length && out.length < limit) {
    const parentId = queue[head++];
    if (parentId != null && visited.has(parentId)) continue;
    let children: FsEntry[];
    try {
      children = await api.get_directory_tree(parentId);
    } catch {
      continue;
    }
    for (const entry of children) {
      if (out.length >= limit) break;
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      out.push(entry);
      if (entry.entryType === "folder" && !visited.has(entry.id)) {
        queue.push(entry.id);
      }
    }
  }
  return out;
}
