import { describe, expect, it } from "vitest";
import {
  answerFor,
  DAY_MS,
  deckNextReview,
  dueReviewItems,
  fileNameFromPath,
  formatDueDate,
  formatDueLabel,
  grade,
  intervalLabel,
  loadDecks,
  makeReviewItem,
  nextReviewAt,
  parseDecks,
  pickNoteEntry,
  RATINGS,
  RELEARN_MS,
  ratingScheduleLabel,
  recallAttemptFor,
  recordReviewAttempt,
  scheduleReview,
  type NoteDeck,
} from "../src/lib/review";
import { buildNoteDraft, draftToItems, quizDraftValid } from "../src/lib/noteDeck";
import { mockApi } from "../src/lib/mockApi";
import { districtProgress } from "../src/lib/districts";
import { masteryLevel } from "../src/lib/mastery";

describe("review scheduler", () => {
  const now = Date.UTC(2027, 0, 2, 10, 0, 0);
  const base = { box: 0, dueAt: now, lapses: 0 };

  it("moves up the ladder on Good and never past the top box", () => {
    let state = scheduleReview(null, "good", now);
    expect(state.box).toBe(1);
    expect(state.dueAt).toBe(now + 1 * DAY_MS);
    state = scheduleReview(state, "good", now);
    expect(state.box).toBe(2);
    expect(state.dueAt).toBe(now + 3 * DAY_MS);
    state = scheduleReview(state, "good", now);
    expect(state.box).toBe(3);
    expect(state.dueAt).toBe(now + 7 * DAY_MS);
    state = scheduleReview(state, "good", now);
    expect(state.box).toBe(4);
    expect(state.dueAt).toBe(now + 16 * DAY_MS);
    state = scheduleReview(state, "good", now);
    expect(state.box).toBe(4);
    expect(state.dueAt).toBe(now + 16 * DAY_MS);
  });

  it("handles Again (reset, short retry), Hard (hold box) and Easy (skip a box)", () => {
    const again = scheduleReview({ box: 3, dueAt: now, lapses: 1 }, "again", now);
    expect(again.box).toBe(0);
    expect(again.dueAt).toBe(now + RELEARN_MS);
    expect(again.lapses).toBe(2);

    const hardExisting = scheduleReview({ box: 2, dueAt: now, lapses: 0 }, "hard", now);
    expect(hardExisting.box).toBe(2);
    expect(hardExisting.dueAt).toBe(now + 3 * DAY_MS);

    const hardNew = scheduleReview(null, "hard", now);
    expect(hardNew.box).toBe(0);
    expect(hardNew.dueAt).toBe(now + 1 * DAY_MS);

    const easy = scheduleReview(base, "easy", now);
    expect(easy.box).toBe(2);
    expect(easy.dueAt).toBe(now + 3 * DAY_MS);
    expect(scheduleReview({ box: 4, dueAt: now, lapses: 0 }, "easy", now).box).toBe(4);
  });

  it("never pulls an existing future due date earlier on a correct answer", () => {
    const farFuture = now + 30 * DAY_MS;
    const next = scheduleReview({ box: 2, dueAt: farFuture, lapses: 0 }, "good", now);
    expect(next.dueAt).toBe(farFuture);
  });

  it("maps ratings to the binary grade contract", () => {
    expect(RATINGS.map(grade)).toEqual([0, 1, 1, 1]);
  });

  it("formats interval and due labels", () => {
    expect(intervalLabel(now + RELEARN_MS, now)).toBe("10 min");
    expect(intervalLabel(now + DAY_MS, now)).toBe("1 day");
    expect(intervalLabel(now + 3 * DAY_MS, now)).toBe("3 days");
    expect(ratingScheduleLabel({ box: 0, dueAt: now, lapses: 0 }, "good", now)).toBe("1 day");
    expect(formatDueLabel(now - 1, now)).toBe("Due now");
    expect(formatDueLabel(now + 20 * 60 * 1000, now)).toBe("In 20 min");
    expect(formatDueLabel(now + DAY_MS, now)).toBe("Tomorrow");
    expect(formatDueLabel(now + DAY_MS - 1000, now)).toBe("Tomorrow");
    expect(formatDueLabel(now + 5 * 60 * 60 * 1000, now)).toBe("In 5 h");
    expect(formatDueLabel(now + 5 * DAY_MS, now)).toBe("In 5 days");
    expect(formatDueDate(now + 5 * DAY_MS, now)).toContain("Jan");
  });
});

describe("note deck generation", () => {
  it("turns definition bullets and sentences into cards and quiz questions", () => {
    const text = [
      "Source: https://example.com/biology",
      "",
      "# Photosynthesis",
      "Photosynthesis is the process plants use to turn light into chemical energy.",
      "",
      "- Mitochondria: the organelle that releases energy from food",
      "- Chloroplast: the organelle where photosynthesis happens",
      "- Chlorophyll: the green pigment that absorbs light",
      "- The human body has 206 bones in an adult skeleton.",
      "- Enzymes speed up reactions by lowering activation energy.",
    ].join("\n");
    const draft = buildNoteDraft("Biology notes", text);
    expect(draft.cards.length).toBeGreaterThanOrEqual(4);
    expect(draft.cards.every((c) => c.include)).toBe(true);
    expect(draft.cards.some((c) => c.front === "What is Mitochondria?")).toBe(true);
    expect(
      draft.cards.some((c) => c.back === "the organelle that releases energy from food"),
    ).toBe(true);
    // No card should come from the Source URL line.
    expect(draft.cards.some((c) => c.front.includes("Source") || c.back.includes("http"))).toBe(
      false,
    );
    // Quiz questions use other answers as wrong options and point at the right one.
    expect(draft.quiz.length).toBeGreaterThan(0);
    for (const q of draft.quiz) {
      expect(q.options.length).toBeGreaterThanOrEqual(3);
      expect(new Set(q.options).size).toBe(q.options.length);
      expect(q.options[q.answerIndex]).toBeTruthy();
      expect(quizDraftValid(q)).toBe(true);
    }
  });

  it("is deterministic and falls back to one overview card", () => {
    const text = "Too short to parse.";
    const a = buildNoteDraft("Short note", text);
    const b = buildNoteDraft("Short note", text);
    expect(a).toEqual(b);
    expect(a.cards).toHaveLength(1);
    expect(a.cards[0].front).toContain("Short note");
    expect(a.cards[0].back.length).toBeGreaterThan(10);
    // A single card has no distractor pool, so the learner adds quiz items by hand.
    expect(a.quiz).toEqual([]);
    expect(buildNoteDraft("Empty", "   ").cards).toEqual([]);
  });

  it("converts only included, valid drafts into due review items", () => {
    const now = Date.UTC(2027, 0, 2, 10, 0, 0);
    const draft = buildNoteDraft(
      "Cells",
      "- Nucleus: controls the cell and holds DNA\n- Ribosome: builds proteins for the cell\n- Membrane: controls what enters and leaves the cell",
    );
    draft.cards[1].include = false;
    draft.cards[2].back = "   ";
    draft.cards[0].front = "What controls the cell?";
    const items = draftToItems("deck-1", draft, now);
    expect(items.filter((i) => i.kind === "card")).toHaveLength(1);
    expect(items[0].prompt).toBe("What controls the cell?");
    expect(items[0].answer).toBe("controls the cell and holds DNA");
    expect(items.every((i) => i.dueAt === now)).toBe(true);
    expect(items.every((i) => i.reviews === 0)).toBe(true);
    // Every item starts in box 0 and is due immediately.
    expect(items.every((i) => i.box === 0)).toBe(true);
    // Quiz items (if any) carry options and a valid answer index.
    for (const q of items.filter((i) => i.kind === "quiz")) {
      expect(q.options[q.answerIndex]).toBe(answerFor(q));
    }
  });
});

describe("deck storage helpers", () => {
  const now = Date.UTC(2027, 0, 2, 10, 0, 0);

  function sampleDeck(): NoteDeck {
    return {
      id: "deck-1",
      entryId: 7,
      title: "Sample",
      kind: "note",
      sourceUrl: null,
      folder: "Inbox",
      notePath: null,
      createdAt: now,
      items: [
        makeReviewItem(
          { id: "i1", kind: "card", prompt: "Q1", answer: "A1" },
          now,
        ),
        makeReviewItem(
          {
            id: "i2",
            kind: "quiz",
            prompt: "Q2",
            options: ["a", "b", "c"],
            answerIndex: 2,
          },
          now + 2 * DAY_MS,
        ),
      ],
    };
  }

  it("parses saved decks and drops malformed entries", () => {
    const raw = JSON.stringify([sampleDeck(), { id: "bad" }, null]);
    const parsed = parseDecks(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].items).toHaveLength(2);
    expect(parsed[0].items[1].answerIndex).toBe(2);
    expect(parseDecks("not json")).toEqual([]);
    expect(parseDecks(null)).toEqual([]);
  });

  it("lists due items in order and ignores future ones", () => {
    const deck = sampleDeck();
    const due = dueReviewItems([deck], now);
    expect(due.map((d) => d.item.id)).toEqual(["i1"]);
    const later = dueReviewItems([deck], now + 2 * DAY_MS);
    expect(later.map((d) => d.item.id)).toEqual(["i1", "i2"]);
    expect(nextReviewAt(deck.items)).toBe(now);
    expect(deckNextReview(deck, now)).toBe(now + 2 * DAY_MS);
    expect(answerFor(deck.items[1])).toBe("c");
  });

  it("loadDecks works without browser storage", () => {
    expect(loadDecks()).toEqual([]);
  });
});

describe("review ratings record recall on the source note", () => {
  it("maps ratings and quiz picks to recall attempts", () => {
    const card = { kind: "card" as const, entryId: 42, answerIndex: 0 };
    const quiz = { kind: "quiz" as const, entryId: 42, answerIndex: 2 };
    expect(recallAttemptFor(card, "again")).toEqual({ entryId: 42, correct: false });
    expect(recallAttemptFor(card, "hard")).toEqual({ entryId: 42, correct: true });
    expect(recallAttemptFor(card, "good")).toEqual({ entryId: 42, correct: true });
    expect(recallAttemptFor(card, "easy")).toEqual({ entryId: 42, correct: true });
    // Quiz grading is objective, independent of the self-rating.
    expect(recallAttemptFor(quiz, "good", 0)).toEqual({ entryId: 42, correct: false });
    expect(recallAttemptFor(quiz, "again", 2)).toEqual({ entryId: 42, correct: true });
    expect(recallAttemptFor(quiz, "good", null)).toEqual({ entryId: 42, correct: false });
    // No linked note -> nothing to record.
    expect(recallAttemptFor({ ...card, entryId: null }, "good")).toBeNull();
  });

  it("saves the note entry id on decks and items, and picks it from search", () => {
    const deck: NoteDeck = {
      id: "deck-link",
      entryId: 99,
      title: "Linked",
      kind: "link",
      sourceUrl: "https://example.com",
      folder: "Inbox",
      notePath: "C:/School/Inbox/cells.md",
      createdAt: 1,
      items: [
        makeReviewItem(
          { id: "c1", entryId: 99, kind: "card", prompt: "Q", answer: "A" },
          1,
        ),
      ],
    };
    const parsed = parseDecks(JSON.stringify([deck]));
    expect(parsed[0].entryId).toBe(99);
    expect(parsed[0].items[0].entryId).toBe(99);

    const hits = [
      { id: 5, name: "other.md", entryType: "file", absolutePath: "C:/School/Inbox/other.md" },
      { id: 6, name: "cells.md", entryType: "file", absolutePath: "C:/School/Inbox/cells.md" },
    ];
    expect(fileNameFromPath(String.raw`C:\School\Inbox\cells.md`)).toBe("cells.md");
    expect(pickNoteEntry("C:/School/Inbox/cells.md", hits)?.id).toBe(6);
    expect(pickNoteEntry("C:/School/Inbox/missing.md", hits)).toBeNull();
  });

  it("counts rated flashcards and quiz questions toward mastery and districts", async () => {
    await mockApi.clear_index();
    await mockApi.scan_directory("C:/School");
    const text = [
      "- Nucleus: controls the cell and holds DNA",
      "- Ribosome: builds proteins for the cell",
      "- Membrane: controls what enters and leaves the cell",
    ].join("\n");
    const notePath = await mockApi.create_note("Cells review", text, "Inbox");
    const hits = await mockApi.search_files(fileNameFromPath(notePath), 20);
    const entry = pickNoteEntry(notePath, hits);
    expect(entry).not.toBeNull();

    const draft = buildNoteDraft("Cells review", text);
    const items = draftToItems("deck-cells", draft, Date.UTC(2027, 0, 2)).map((item) => ({
      ...item,
      entryId: entry!.id,
    }));
    const cards = items.filter((i) => i.kind === "card");
    const quiz = items.find((i) => i.kind === "quiz");
    expect(cards.length).toBeGreaterThanOrEqual(1);

    // Again on a flashcard is a missed recall: recorded, but no mastery progress.
    expect(await recordReviewAttempt(mockApi, cards[0], "again")).toEqual({
      entryId: entry!.id,
      correct: false,
    });
    let journal = await mockApi.get_knowledge_journal();
    expect(journal.totalRecalled).toBe(0);
    expect(districtProgress(journal.totalRecalled).unlocked).toBe(0);

    // Good on a flashcard = recall evidence: Recognised, and the first district opens.
    expect(await recordReviewAttempt(mockApi, cards[0], "good")).toEqual({
      entryId: entry!.id,
      correct: true,
    });
    journal = await mockApi.get_knowledge_journal();
    expect(journal.totalRecalled).toBe(1);
    let piece = journal.topics
      .flatMap((topic) => topic.pieces)
      .find((p) => p.entryId === entry!.id);
    expect(piece).toBeDefined();
    expect(piece!.recallCount).toBe(1);
    expect(masteryLevel(piece!)).toBe("recognised");
    expect(districtProgress(journal.totalRecalled).unlocked).toBe(1);
    expect(districtProgress(journal.totalRecalled).next?.threshold).toBe(3);

    // A quiz is graded on the picked option: wrong pick = miss, right pick = recall.
    let expectedRecalls = 1;
    if (quiz) {
      const wrongPick = (quiz.answerIndex + 1) % quiz.options.length;
      expect(await recordReviewAttempt(mockApi, quiz, "good", wrongPick)).toEqual({
        entryId: entry!.id,
        correct: false,
      });
      expect(await recordReviewAttempt(mockApi, quiz, "good", quiz.answerIndex)).toEqual({
        entryId: entry!.id,
        correct: true,
      });
      expectedRecalls += 1;
    }

    // A second correct rating on the same note reaches "Recalled".
    await recordReviewAttempt(mockApi, cards[1] ?? cards[0], "easy");
    expectedRecalls += 1;
    journal = await mockApi.get_knowledge_journal();
    piece = journal.topics
      .flatMap((topic) => topic.pieces)
      .find((p) => p.entryId === entry!.id);
    expect(piece!.recallCount).toBe(expectedRecalls);
    expect(masteryLevel(piece!)).toBe("recalled");
  }, 20_000);
});
