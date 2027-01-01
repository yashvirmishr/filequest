import { describe, expect, it } from "vitest";
import type { DuplicateGroup, FsEntry } from "../src/contracts/types";
import {
  buildTidyPlan,
  nextUnhandledItem,
  parseHandled,
  setClutterHandled,
  summarizeTidyPlan,
} from "../src/lib/janitor";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 0, 1);
const MB = 1024 * 1024;

function entry(overrides: Partial<FsEntry> & { id: number }): FsEntry {
  return {
    parentId: null,
    name: `file-${overrides.id}.pdf`,
    relativePath: `school/file-${overrides.id}.pdf`,
    absolutePath: `C:/school/file-${overrides.id}.pdf`,
    extension: "pdf",
    entryType: "file",
    fileSize: 1024,
    modifiedAt: NOW - 10 * DAY,
    ...overrides,
  };
}

const entries: FsEntry[] = [
  entry({ id: 1, name: "Old_Notes.pdf", relativePath: "school/Old_Notes.pdf", modifiedAt: NOW - 220 * DAY }),
  entry({ id: 2, name: "Huge_Lecture.mp4", extension: "mp4", relativePath: "school/Huge_Lecture.mp4", fileSize: 12 * MB, modifiedAt: NOW - 240 * DAY }),
  entry({ id: 3, name: "Fresh.pdf", relativePath: "school/Fresh.pdf", modifiedAt: NOW - 5 * DAY }),
  entry({ id: 4, name: "Chem_Copy_A.pdf", relativePath: "school/Chem_Copy_A.pdf", fileSize: 3 * MB }),
  entry({ id: 5, name: "Chem_Copy_B.pdf", relativePath: "school/backup/Chem_Copy_B.pdf", fileSize: 3 * MB }),
  entry({ id: 6, name: "Empty", relativePath: "school/Empty", extension: null, entryType: "folder", fileSize: null, modifiedAt: NOW - 5 * DAY }),
  entry({ id: 7, name: "Full", relativePath: "school/Full", extension: null, entryType: "folder", fileSize: null, modifiedAt: NOW - 5 * DAY }),
  entry({ id: 8, name: "Inside.pdf", parentId: 7, relativePath: "school/Full/Inside.pdf" }),
];

const duplicates: DuplicateGroup[] = [
  {
    contentHash: "abc123",
    entries: [entries[3], entries[4]],
    totalBytes: 6 * MB,
  },
];

describe("janitor tidy plan", () => {
  it("finds duplicates, huge files, stale notes and empty folders deterministically", () => {
    const plan = buildTidyPlan({ entries, duplicates, now: NOW });
    expect(plan.map((item) => item.kind)).toEqual([
      "duplicate",
      "huge",
      "stale",
      "empty",
    ]);
    expect(plan.map((item) => item.id)).toEqual([
      "duplicate:abc123",
      "huge:2",
      "stale:1",
      "empty:6",
    ]);
    // A huge old file is reported once, as huge (not also as stale).
    expect(plan.filter((item) => item.entryIds.includes(2))).toHaveLength(1);
    expect(plan.find((item) => item.id === "empty:6")?.title).toContain("Empty");
    // The non-empty folder is not flagged.
    expect(plan.some((item) => item.entryIds.includes(7))).toBe(false);
    // Preview targets point at the worst file.
    expect(plan.find((item) => item.kind === "duplicate")?.previewEntryId).toBe(4);
    expect(plan.find((item) => item.kind === "stale")?.previewEntryId).toBe(1);
  });

  it("summarises handled items and reclaimable space", () => {
    const plan = buildTidyPlan({ entries, duplicates, now: NOW });
    const handled = setClutterHandled({}, plan[0].id, true, 42);
    expect(handled).toEqual({ [plan[0].id]: 42 });
    const summary = summarizeTidyPlan(plan, handled);
    expect(summary.total).toBe(4);
    expect(summary.handled).toBe(1);
    expect(summary.remaining).toBe(3);
    expect(summary.duplicateCount).toBe(1);
    expect(summary.hugeCount).toBe(1);
    expect(summary.staleCount).toBe(1);
    expect(summary.emptyCount).toBe(1);
    expect(summary.reclaimableBytes).toBeGreaterThan(0);
    const undone = setClutterHandled(handled, plan[0].id, false, 43);
    expect(undone).toEqual({});
  });

  it("walks to the next unhandled item and parses stored state safely", () => {
    const plan = buildTidyPlan({ entries, duplicates, now: NOW });
    const handled = { [plan[0].id]: 1 };
    expect(nextUnhandledItem(plan, handled)?.id).toBe(plan[1].id);
    expect(nextUnhandledItem(plan, {}, plan[0].id)?.id).toBe(plan[1].id);
    expect(parseHandled("not json")).toEqual({});
    expect(parseHandled('{"a":1,"b":"x","c":null}')).toEqual({ a: 1 });
    expect(parseHandled("[1,2]")).toEqual({});
  });

  it("returns an empty plan for a clean library", () => {
    const clean = [
      entry({ id: 20, name: "Fresh.pdf", modifiedAt: NOW - DAY }),
      entry({ id: 21, name: "Full", extension: null, entryType: "folder", fileSize: null }),
      entry({ id: 22, name: "Inside.pdf", parentId: 21 }),
    ];
    expect(buildTidyPlan({ entries: clean, now: NOW })).toEqual([]);
  });
});
