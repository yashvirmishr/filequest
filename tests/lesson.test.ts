import { describe, expect, it } from "vitest";
import { buildLesson, explanationFor, hintFor, type LessonSource } from "../src/lib/lesson";

const NOTES: LessonSource[] = [
  {
    entryId: 1,
    name: "photosynthesis.md",
    text:
      "Photosynthesis is the process by which green plants convert sunlight into chemical energy.\n" +
      "The chloroplast is the organelle where photosynthesis takes place.\n" +
      "Plants release oxygen as a byproduct.\n" +
      "The reaction takes about 6 hours in bright light.",
  },
  {
    entryId: 2,
    name: "mitosis.md",
    text:
      "Mitosis is the process of cell division that produces two identical daughter cells.\n" +
      "The spindle fibres pull chromosomes to opposite poles.\n" +
      "There are 4 phases in mitosis.",
  },
];

describe("lesson builder", () => {
  it("builds multiple-choice questions from real note sentences", () => {
    const questions = buildLesson(NOTES, 12);
    expect(questions.length).toBeGreaterThan(2);
    for (const q of questions) {
      expect(q.options.length).toBeGreaterThanOrEqual(3);
      expect(q.options[q.answerIndex]).toBe(q.answer);
      expect(q.sourceName.length).toBeGreaterThan(0);
    }
  });

  it("blanks a term out of a sentence", () => {
    const questions = buildLesson(NOTES, 12);
    const cloze = questions.find((q) => q.kind === "cloze");
    expect(cloze?.prompt.includes("____")).toBe(true);
    expect(cloze?.answer.length).toBeGreaterThanOrEqual(5);
  });

  it("makes numeric blanks from sentences with numbers", () => {
    const questions = buildLesson(NOTES, 12);
    const numeric = questions.find((q) => q.kind === "numeric");
    expect(numeric).toBeTruthy();
    expect(numeric?.prompt.includes("____")).toBe(true);
    expect(numeric?.answer).toMatch(/\d/);
  });

  it("turns 'X is Y' sentences into questions", () => {
    const questions = buildLesson(NOTES, 12);
    const def = questions.find((q) => q.kind === "define");
    expect(def).toBeTruthy();
    expect(def?.prompt.startsWith("What is ")).toBe(true);
    expect(def?.prompt.endsWith("?")).toBe(true);
  });

  it("skips 'This is …' definitions and tidies the rest", () => {
    const questions = buildLesson(
      [
        {
          entryId: 9,
          name: "grammar.md",
          text:
            "This is a mock preview of a document.\n" +
            "The gradient of a straight line is constant.\n" +
            "An integral is the reverse of differentiation.",
        },
      ],
      12,
    );
    const defines = questions.filter((q) => q.kind === "define");
    expect(defines.some((q) => /What is This\?/i.test(q.prompt))).toBe(false);
    expect(defines.some((q) => q.prompt === "What is the gradient of a straight line?")).toBe(
      true,
    );
    expect(defines.some((q) => q.prompt === "What is an integral?")).toBe(true);
  });

  it("keeps the number alone when the next word is not a unit", () => {
    const questions = buildLesson(
      [
        {
          entryId: 4,
          name: "rules.md",
          text:
            "For f(x) = x^3 the power rule gives 3x^2.\n" +
            "The reaction takes about 6 hours in bright light.",
        },
      ],
      12,
    );
    const answers = questions.filter((q) => q.kind === "numeric").map((q) => q.answer);
    expect(answers).toContain("3");
    expect(answers.some((a) => /\d\s+the/i.test(a))).toBe(false);
    expect(answers).toContain("6 hours");
  });

  it("explains an answer with the sentence it came from", () => {
    const questions = buildLesson(NOTES, 12);
    const cloze = questions.find((q) => q.kind === "cloze");
    expect(cloze).toBeTruthy();
    const sentence = explanationFor(cloze!, NOTES);
    expect(sentence).not.toContain("____");
    expect(sentence.toLowerCase()).toContain(cloze!.answer.toLowerCase());
    expect(sentence.endsWith(".")).toBe(true);

    const def = questions.find((q) => q.kind === "define");
    expect(def).toBeTruthy();
    const defSentence = explanationFor(def!, NOTES);
    expect(defSentence.toLowerCase()).toContain(def!.answer.toLowerCase());
    expect(defSentence.split(/\s+/).length).toBeGreaterThan(3);
  });

  it("explains an answer even when the note is gone", () => {
    const questions = buildLesson(NOTES, 12);
    const cloze = questions.find((q) => q.kind === "cloze")!;
    const orphan = explanationFor(cloze, []);
    expect(orphan).toContain(cloze.answer);
    expect(orphan).not.toContain("____");
  });

  it("respects the limit and never duplicates a prompt", () => {
    const many = buildLesson(NOTES, 3);
    expect(many.length).toBeLessThanOrEqual(3);
    const keys = many.map((q) => `${q.prompt}|${q.answer}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("returns nothing for empty or throwaway text", () => {
    expect(buildLesson([], 12)).toEqual([]);
    expect(buildLesson([{ entryId: 1, name: "x.txt", text: "ok" }], 12)).toEqual([]);
  });

  it("is deterministic for the same input", () => {
    expect(buildLesson(NOTES, 5)).toEqual(buildLesson(NOTES, 5));
  });

  it("gives a hint without giving away the answer", () => {
    const q = buildLesson(NOTES, 12).find((x) => x.kind === "cloze")!;
    const hint = hintFor(q);
    expect(hint.toLowerCase()).not.toContain(q.answer.toLowerCase());
    expect(hint.length).toBeGreaterThan(10);
  });
});
