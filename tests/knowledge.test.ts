import { beforeAll, describe, expect, it } from "vitest";
import { mockApi } from "../src/lib/mockApi";
import type { FsEntry } from "../src/contracts/types";

const ROOT = "C:/School";

let allFiles: FsEntry[] = [];
let folderEntry: FsEntry;

beforeAll(async () => {
  await mockApi.clear_index();
  await mockApi.scan_directory(ROOT);

  const walk = async (parentId: number | null) => {
    const kids = await mockApi.get_directory_tree(parentId);
    for (const entry of kids) {
      if (entry.entryType === "file") allFiles.push(entry);
      else {
        if (!folderEntry) folderEntry = entry;
        await walk(entry.id);
      }
    }
  };
  await walk(null);
  expect(allFiles.length).toBeGreaterThan(0);
}, 15_000);

describe("knowledge loop (mock)", () => {
  it("marks a note found once and returns the same piece on later opens", async () => {
    const note = allFiles.find((f) => f.name === "Titration_Report.docx") ?? allFiles[0];

    const first = await mockApi.mark_file_found(note.id);
    expect(first.isNew).toBe(true);
    expect(first.piece.entryId).toBe(note.id);
    expect(first.piece.entry.name).toBe(note.name);
    expect(first.piece.text.length).toBeGreaterThan(0);
    expect(first.piece.topic.length).toBeGreaterThan(0);
    expect(first.piece.foundAt).toBeGreaterThan(0);
    expect(first.topic).toBe(first.piece.topic);
    expect(first.topicFound).toBeGreaterThanOrEqual(1);
    expect(first.topicTotal).toBeGreaterThanOrEqual(first.topicFound);

    const second = await mockApi.mark_file_found(note.id);
    expect(second.isNew).toBe(false);
    expect(second.piece.foundAt).toBe(first.piece.foundAt);
    expect(second.piece.text).toBe(first.piece.text);
    expect(second.piece.topic).toBe(first.piece.topic);
  });

  it("groups found pieces by topic in the journal and progress", async () => {
    const note = allFiles.find((f) => f.name === "Calculus_Notes.pdf") ?? allFiles[1];
    const result = await mockApi.mark_file_found(note.id);
    expect(result.isNew).toBe(true);

    const journal = await mockApi.get_knowledge_journal();
    expect(journal.totalFound).toBe(2);
    const section = journal.topics.find(
      (t) => t.title.toLowerCase() === result.topic.toLowerCase(),
    );
    expect(section).toBeDefined();
    expect(section!.pieces.some((p) => p.entryId === note.id)).toBe(true);
    expect(section!.found).toBe(section!.pieces.length);
    expect(section!.total).toBeGreaterThanOrEqual(section!.found);

    const progress = await mockApi.get_topic_progress();
    expect(progress.length).toBe(journal.topics.length);
    for (const topic of journal.topics) {
      const row = progress.find((p) => p.title === topic.title);
      expect(row).toBeDefined();
      expect(row!.found).toBe(topic.found);
      expect(row!.total).toBe(topic.total);
    }
  });

  it("rejects folders and unknown entries", async () => {
    await expect(mockApi.mark_file_found(folderEntry.id)).rejects.toThrow(/Only files/);
    await expect(mockApi.mark_file_found(999_999)).rejects.toThrow(/not found/);
  });

  it("clears pieces together with the index", async () => {
    await mockApi.clear_index();
    const journal = await mockApi.get_knowledge_journal();
    expect(journal.totalFound).toBe(0);
    expect(journal.topics).toEqual([]);
    expect(await mockApi.get_topic_progress()).toEqual([]);
  });
});
