import { describe, expect, it } from "vitest";
import type {
  FsEntry,
  StudyItem,
  VirtualCollection,
} from "../src/contracts/types";
import { buildClerkSuggestions } from "../src/lib/clerk";
import type { DailyQuestState } from "../src/lib/quests";
import type { QuestmasterState } from "../src/lib/questmaster";

function file(id: number, name: string): FsEntry {
  return {
    id,
    parentId: null,
    name,
    relativePath: `school/${name}`,
    absolutePath: `C:/school/${name}`,
    extension: "pdf",
    entryType: "file",
    fileSize: 2048,
    modifiedAt: 1_700_000_000_000 + id,
  };
}

function studyItem(entry: FsEntry, status: StudyItem["status"], note = ""): StudyItem {
  return {
    entryId: entry.id,
    entry,
    status,
    note,
    createdAt: 1,
    updatedAt: 1,
  };
}

const A = file(1, "A_Calculus.pdf");
const B = file(2, "B_Biology.pdf");
const C = file(3, "C_Chemistry.pdf");
const D = file(4, "D_Draft.pdf");

const daily: DailyQuestState = {
  day: "2026-12-28",
  reviewedFiles: [],
  studyDone: [],
  searches: 0,
};

const questmaster: QuestmasterState = {
  credits: 0,
  active: [
    {
      id: "qm-study-2",
      title: "Seal two notes",
      description: "Finish two notes on your study list.",
      kind: "study",
      target: 2,
      reward: 20,
      createdAt: 0,
      issuedBy: "questmaster",
    },
  ],
  completed: [],
};

const collections: VirtualCollection[] = [
  {
    id: 7,
    title: "Cell Biology",
    description: "Mitosis and membranes",
    entryIds: [B.id, C.id],
    model: "mock",
    createdAt: 1,
  },
];

describe("clerk suggestions", () => {
  it("prioritises an active study quest using the current study item", () => {
    const result = buildClerkSuggestions({
      studyItems: [studyItem(A, "doing", "finish chapter 2")],
      collections,
      recents: [D],
      catalog: [A, B, C, D],
      questmaster,
      daily,
      limit: 4,
    });
    expect(result[0].kind).toBe("quest");
    expect(result[0].entry?.id).toBe(A.id);
    expect(result[0].action).toBe("preview");
    expect(result[0].reason).toContain("0/2");
    expect(result[0].alreadyStudied).toBe(true);
  });

  it("suggests a collection file, a recent file and an unstudied catalog file", () => {
    const result = buildClerkSuggestions({
      studyItems: [],
      collections,
      recents: [D],
      catalog: [A, B, C, D],
      limit: 5,
    });
    const kinds = result.map((s) => s.kind);
    expect(kinds).toEqual(["collection", "recent", "unread"]);
    expect(result[0].entry?.id).toBe(B.id);
    expect(result[0].action).toBe("add_study");
    expect(result[0].reason).toContain("2 of 2");
    expect(result[1].entry?.id).toBe(D.id);
    expect(result[2].action).toBe("add_study");
    // Deterministic across repeated calls.
    const again = buildClerkSuggestions({
      studyItems: [],
      collections,
      recents: [D],
      catalog: [A, B, C, D],
      limit: 5,
    });
    expect(again.map((s) => s.id)).toEqual(result.map((s) => s.id));
  });

  it("respects the limit and never repeats a file", () => {
    const result = buildClerkSuggestions({
      studyItems: [studyItem(A, "doing")],
      collections,
      recents: [A, D],
      catalog: [A, B, C, D],
      limit: 2,
    });
    expect(result).toHaveLength(2);
    const ids = result.map((s) => s.entry?.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(result[0].kind).toBe("continue");
    expect(result[0].entry?.id).toBe(A.id);
  });

  it("falls back to search when the library is empty", () => {
    const result = buildClerkSuggestions({
      studyItems: [],
      collections: [],
      recents: [],
      catalog: [],
    });
    expect(result).toHaveLength(1);
    expect(result[0].action).toBe("search");
    expect(result[0].entry).toBeNull();
  });
});

describe("clerk due review nudge", () => {
  it("puts due review cards first and hides the nudge when none are due", () => {
    const base = {
      studyItems: [studyItem(A, "doing", "finish chapter 2")],
      collections,
      recents: [D],
      catalog: [A, B, C, D],
      questmaster,
      daily,
      limit: 4,
    };
    const due = buildClerkSuggestions({ ...base, dueReviews: 3 });
    expect(due[0].kind).toBe("review");
    expect(due[0].action).toBe("review");
    expect(due[0].entry).toBeNull();
    expect(due[0].title).toContain("3 due cards");
    expect(due[0].reason).toMatch(/spaced review/i);
    // The study quest is still offered, just after the due cards.
    expect(due.some((s) => s.kind === "quest")).toBe(true);

    const none = buildClerkSuggestions({ ...base, dueReviews: 0 });
    expect(none.some((s) => s.kind === "review")).toBe(false);
    expect(none[0].kind).toBe("quest");
    expect(buildClerkSuggestions(base).some((s) => s.kind === "review")).toBe(false);
  });

  it("says card in the singular for one due card and works alone", () => {
    const result = buildClerkSuggestions({
      studyItems: [],
      collections: [],
      recents: [],
      catalog: [],
      dueReviews: 1,
      limit: 4,
    });
    expect(result[0].kind).toBe("review");
    expect(result[0].title).toContain("1 due card");
    expect(result[0].title).not.toContain("cards");
  });
});
