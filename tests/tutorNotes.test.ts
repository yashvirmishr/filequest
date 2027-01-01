import { describe, expect, it } from "vitest";
import type { FilePreview, FsEntry } from "../src/contracts/types";
import { isTextNote, loadTutorSources, tutorBatch } from "../src/lib/tutorNotes";

function note(id: number, name: string, extension: string): FsEntry {
  return {
    id,
    parentId: 1,
    name,
    relativePath: `School/Mathematics/${name}`,
    entryType: "file",
    extension,
    size: 100,
    modifiedAt: 0,
    isHidden: false,
    isSymlink: false,
    isVirtual: false,
    depth: 2,
  } as unknown as FsEntry;
}

describe("tutor notes", () => {
  it("recognises plain-text note extensions", () => {
    expect(isTextNote({ extension: "MD" })).toBe(true);
    expect(isTextNote({ extension: "txt" })).toBe(true);
    expect(isTextNote({ extension: "pdf" })).toBe(false);
    expect(isTextNote({ extension: null })).toBe(false);
  });

  it("puts plain-text notes first and caps the batch", () => {
    const files = [
      note(1, "slides.pdf", "pdf"),
      note(2, "report.docx", "docx"),
      note(3, "notes.md", "md"),
      note(4, "thesis.pdf", "pdf"),
      note(5, "rules.txt", "txt"),
    ];
    const batch = tutorBatch(files, 3);
    expect(batch.map((f) => f.name)).toEqual(["notes.md", "rules.txt", "slides.pdf"]);
  });

  it("drops notes with no readable text", async () => {
    const files = [
      note(1, "notes.md", "md"),
      note(2, "binary.pdf", "pdf"),
      note(3, "broken.txt", "txt"),
    ];
    const previews: Record<number, FilePreview> = {
      1: { entryId: 1, kind: "text", text: "A derivative is a rate of change.", truncated: false, imageDataUrl: null, message: null },
      2: { entryId: 2, kind: "binary", text: null, truncated: false, imageDataUrl: null, message: null },
      3: { entryId: 3, kind: "error", text: null, truncated: false, imageDataUrl: null, message: "gone" },
    };
    const sources = await loadTutorSources(files, async (id) => previews[id]);
    expect(sources).toHaveLength(1);
    expect(sources[0].name).toBe("notes.md");
    expect(sources[0].text).toContain("derivative");
  });

  it("keeps going when one preview throws", async () => {
    const files = [note(1, "notes.md", "md"), note(2, "bad.txt", "txt")];
    const sources = await loadTutorSources(files, async (id) => {
      if (id === 2) throw new Error("nope");
      return {
        entryId: 1,
        kind: "text",
        text: "Integration is the reverse of differentiation.",
        truncated: false,
        imageDataUrl: null,
        message: null,
      } as FilePreview;
    });
    expect(sources.map((s) => s.entryId)).toEqual([1]);
  });
});
