import { describe, expect, it } from "vitest";
import type { FsEntry } from "../src/contracts/types";
import {
  KIND_META,
  baseName,
  displayExtension,
  errorMessage,
  fileKindFromExtension,
  fileKindFromName,
  formatBytes,
  formatDate,
  formatDateTime,
  kindForEntry,
  kindFromApi,
  truncateMiddle,
} from "../src/lib/format";

function entry(overrides: Partial<FsEntry>): FsEntry {
  return {
    id: 1,
    parentId: null,
    name: "file.txt",
    relativePath: "file.txt",
    absolutePath: "C:/School/file.txt",
    extension: "txt",
    entryType: "file",
    fileSize: 100,
    modifiedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("fileKindFromExtension", () => {
  it("maps known extensions case-insensitively and strips leading dot", () => {
    expect(fileKindFromExtension("pdf")).toBe("document");
    expect(fileKindFromExtension(".PNG")).toBe("image");
    expect(fileKindFromExtension("MP3")).toBe("audio");
    expect(fileKindFromExtension("mp4")).toBe("video");
    expect(fileKindFromExtension("zip")).toBe("archive");
    expect(fileKindFromExtension("TS")).toBe("code");
  });

  it("falls back to other for unknown or missing extensions", () => {
    expect(fileKindFromExtension(null)).toBe("other");
    expect(fileKindFromExtension(undefined)).toBe("other");
    expect(fileKindFromExtension("")).toBe("other");
    expect(fileKindFromExtension("xyz")).toBe("other");
  });
});

describe("fileKindFromName", () => {
  it("derives the kind from the trailing extension", () => {
    expect(fileKindFromName("Chemistry IA.pdf")).toBe("document");
    expect(fileKindFromName("diagram.PNG")).toBe("image");
    expect(fileKindFromName("notes.ts")).toBe("code");
    expect(fileKindFromName("archive.zip")).toBe("archive");
  });

  it("ignores dots in parent folders and handles names without extensions", () => {
    expect(fileKindFromName("C:/School/v1.2/README")).toBe("other");
    expect(fileKindFromName("C:\\School\\v1.2\\photo.jpg")).toBe("image");
    expect(fileKindFromName("noext")).toBe("other");
    expect(fileKindFromName(".gitignore")).toBe("other");
    expect(fileKindFromName("trailing.")).toBe("other");
    expect(fileKindFromName("")).toBe("other");
  });
});

describe("kindForEntry", () => {
  it("returns folder for folders regardless of extension", () => {
    expect(kindForEntry(entry({ entryType: "folder", extension: "pdf" }))).toBe("folder");
  });

  it("uses extension for files", () => {
    expect(kindForEntry(entry({ extension: "png" }))).toBe("image");
    expect(kindForEntry(entry({ extension: null }))).toBe("other");
  });
});

describe("kindFromApi", () => {
  it("normalizes valid API kinds", () => {
    expect(kindFromApi("DOCUMENT")).toBe("document");
    expect(kindFromApi("folder")).toBe("folder");
    expect(kindFromApi("unknown-kind")).toBeNull();
    expect(kindFromApi(null)).toBeNull();
    expect(kindFromApi("")).toBeNull();
  });
});

describe("KIND_META", () => {
  it("has metadata for every kind", () => {
    const kinds = [
      "document",
      "image",
      "audio",
      "video",
      "archive",
      "code",
      "other",
      "folder",
    ] as const;
    for (const kind of kinds) {
      expect(KIND_META[kind].label.length).toBeGreaterThan(0);
      expect(KIND_META[kind].glyph.length).toBeGreaterThan(0);
      expect(KIND_META[kind].bg).toMatch(/^#[0-9a-f]{6}$/i);
      expect(KIND_META[kind].fg).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe("formatBytes", () => {
  it("formats bytes across unit thresholds", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(1024 * 1024)).toBe("1.00 MB");
    expect(formatBytes(10 * 1024 * 1024)).toBe("10.0 MB");
    expect(formatBytes(150 * 1024 * 1024)).toBe("150 MB");
  });

  it("handles missing and invalid values", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(undefined)).toBe("—");
    expect(formatBytes(Number.NaN)).toBe("—");
  });
});

describe("formatDate / formatDateTime", () => {
  const ts = Date.UTC(2026, 4, 18, 12, 0, 0);

  it("formats valid timestamps into non-empty strings", () => {
    expect(formatDate(ts)).not.toBe("—");
    expect(formatDate(ts).length).toBeGreaterThan(0);
    expect(formatDateTime(ts)).toContain("·");
  });

  it("returns dash for missing or invalid timestamps", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(Number.NaN)).toBe("—");
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime(Number.NaN)).toBe("—");
  });
});

describe("displayExtension", () => {
  it("shows Folder for folders", () => {
    expect(displayExtension(entry({ entryType: "folder", extension: null }))).toBe("Folder");
  });

  it("shows extension with dot or No extension", () => {
    expect(displayExtension(entry({ extension: "pdf" }))).toBe(".pdf");
    expect(displayExtension(entry({ extension: null }))).toBe("No extension");
  });
});

describe("truncateMiddle", () => {
  it("keeps short strings unchanged", () => {
    expect(truncateMiddle("hello", 10)).toBe("hello");
  });

  it("truncates long strings with ellipsis in the middle", () => {
    expect(truncateMiddle("abcdefghij", 7)).toBe("ab...ij");
    expect(truncateMiddle("abcdefghij", 3)).toBe("abc");
  });
});

describe("errorMessage", () => {
  it("extracts readable messages", () => {
    expect(errorMessage(null)).toBe("Something went wrong.");
    expect(errorMessage(undefined)).toBe("Something went wrong.");
    expect(errorMessage("boom")).toBe("boom");
    expect(errorMessage(new Error("bad thing"))).toBe("bad thing");
    expect(errorMessage({ code: 42 })).toBe('{"code":42}');
  });
});

describe("baseName", () => {
  it("extracts the trailing name for both slash styles", () => {
    expect(baseName("C:/School/Maths/IA")).toBe("IA");
    expect(baseName("C:\\School\\Maths\\")).toBe("Maths");
    expect(baseName("plain")).toBe("plain");
  });
});
