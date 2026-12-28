import { describe, expect, it } from "vitest";
import {
  buildFlashcards,
  buildPracticeSources,
  buildQuiz,
  extractSentences,
  type PracticeSource,
} from "../src/lib/studyPractice";

const textA =
  "# Notes A\nPath: Science/A.md\n\nPhotosynthesis converts light energy into chemical energy. Plants use chlorophyll to absorb sunlight.\n";
const textB =
  "Newton's laws describe motion and force. Every action has an equal and opposite reaction.";

function source(
  fields: Partial<PracticeSource> & { entryId: number; name: string },
): PracticeSource {
  return {
    relativePath: fields.name,
    note: "",
    previewText: null,
    topics: [],
    ...fields,
  };
}

describe("study practice", () => {
  it("extracts readable sentences and skips headings and paths", () => {
    expect(extractSentences(textA)).toEqual([
      "Photosynthesis converts light energy into chemical energy.",
      "Plants use chlorophyll to absorb sunlight.",
    ]);
    expect(extractSentences(null)).toEqual([]);
  });

  it("builds flashcards from text, topics, notes, and falls back to location", () => {
    const sources = [
      source({
        entryId: 1,
        name: "Bio.md",
        relativePath: "Science/Bio.md",
        previewText: textA,
        topics: ["Biology Notes"],
        note: "Revise chapter 2",
      }),
      source({ entryId: 2, name: "Scan.pdf", relativePath: "Science/Scan.pdf" }),
    ];
    const cards = buildFlashcards(sources);
    expect(cards.map((card) => card.id)).toEqual([
      "1:overview",
      "1:topics",
      "1:note",
      "2:location",
    ]);
    expect(cards[0].back).toContain("Photosynthesis");
    expect(cards[0].back).not.toContain("Path:");
    expect(cards[1].back).toBe("Biology Notes");
    expect(cards[3].back).toBe("Science/Scan.pdf");
  });

  it("builds a multiple-choice quiz with unique options and the right answer", () => {
    const sources = [
      source({ entryId: 1, name: "Bio.md", relativePath: "Science/Bio.md", previewText: textA }),
      source({ entryId: 2, name: "Physics.md", relativePath: "Science/Physics.md", previewText: textB }),
      source({ entryId: 3, name: "Scan.pdf", relativePath: "Science/Scan.pdf" }),
    ];
    const quiz = buildQuiz(sources);
    expect(quiz).toHaveLength(2);
    for (const question of quiz) {
      expect(new Set(question.options).size).toBe(question.options.length);
      expect(question.options.length).toBeGreaterThanOrEqual(2);
      expect(question.options[question.answerIndex]).toMatch(/\.md$/);
    }
    const answers = quiz.map((question) => question.options[question.answerIndex]);
    expect(answers.sort()).toEqual(["Bio.md", "Physics.md"]);
    expect(buildQuiz(sources)).toEqual(quiz);
  });

  it("adds topic questions when collections exist", () => {
    const sources = [
      source({ entryId: 1, name: "Bio.md", topics: ["Biology Notes"] }),
      source({
        entryId: 2,
        name: "Physics.md",
        topics: ["Physics Notes"],
        previewText: textB,
      }),
    ];
    const quiz = buildQuiz(sources);
    expect(quiz.some((question) => question.prompt.startsWith("Which file is about"))).toBe(true);
    expect(quiz.some((question) => question.prompt.startsWith("Which topic fits"))).toBe(true);
  });

  it("needs at least two files for a quiz", () => {
    const one = [source({ entryId: 1, name: "Bio.md", previewText: textA })];
    expect(buildQuiz(one)).toEqual([]);
  });

  it("maps study items to sources with topics and preview text", () => {
    const items = [{ entryId: 1, name: "Bio.md", relativePath: "Science/Bio.md", note: " revise " }];
    const sources = buildPracticeSources(
      items,
      new Map([[1, textA]]),
      [{ title: "Biology Notes", entryIds: [1, 2] }],
    );
    expect(sources[0].note).toBe("revise");
    expect(sources[0].previewText).toBe(textA);
    expect(sources[0].topics).toEqual(["Biology Notes"]);
  });
});
