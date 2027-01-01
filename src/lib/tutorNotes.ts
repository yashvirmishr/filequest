import type { FilePreview, FsEntry } from "../contracts/types";
import type { LessonSource } from "./lesson";

/** Notes a tutor can actually read: plain-text formats, listed first. */
export const TEXT_NOTE_EXT = new Set([
  "md",
  "markdown",
  "txt",
  "rst",
  "org",
  "csv",
  "json",
  "log",
]);

export function isTextNote(file: Pick<FsEntry, "extension">): boolean {
  return TEXT_NOTE_EXT.has((file.extension ?? "").toLowerCase());
}

/**
 * The notes a tutor will open: plain-text notes first, then whatever else is
 * on the shelf, capped so a huge folder cannot stall the lesson screen.
 */
export function tutorBatch(files: readonly FsEntry[], limit = 8): FsEntry[] {
  return [...files.filter(isTextNote), ...files.filter((f) => !isTextNote(f))].slice(0, limit);
}

/**
 * Read the text of each note in the batch. Notes that are empty, binary or
 * unreadable are dropped so the lesson never asks a question about nothing.
 */
export async function loadTutorSources(
  batch: readonly FsEntry[],
  readPreview: (entryId: number) => Promise<FilePreview>,
): Promise<LessonSource[]> {
  const rows = await Promise.all(
    batch.map(async (file) => {
      try {
        const preview = await readPreview(file.id);
        const text = preview.kind === "error" ? "" : (preview.text ?? "");
        return { entryId: file.id, name: file.name, text };
      } catch {
        return { entryId: file.id, name: file.name, text: "" };
      }
    }),
  );
  return rows.filter((row) => row.text.trim().length > 0);
}
