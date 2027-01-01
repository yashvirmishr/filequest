import { beforeEach, describe, expect, it } from "vitest";
import {
  defaultProfile,
  detectCurriculum,
  detectSubjectsInText,
  focusTopics,
  learnFromNote,
  loadProfile,
  masteryBreakdown,
  masteryState,
  parseProfile,
  profileCompleteness,
  profileSummary,
  suggestedResources,
  updateProfile,
} from "../src/lib/learnerProfile";
import { defaultTrial, markTrialStep, parseTrial, trialProgress } from "../src/lib/trial";
import type { KnowledgeJournal } from "../src/contracts/types";

beforeEach(() => {
  const store = new Map<string, string>();
  (globalThis as unknown as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
    dispatchEvent: () => true,
  };
});

describe("learner profile engine", () => {
  it("detects curriculum and grade from note text", () => {
    expect(detectCurriculum("Cambridge IGCSE Biology 0610 Paper 4")?.curriculum).toBe("IGCSE");
    expect(detectCurriculum("NCERT Class 10 Science chapter 2")?.curriculum).toBe("CBSE");
    expect(detectCurriculum("Theory of Knowledge essay (IB DP)")?.curriculum).toBe("IB");
    expect(detectCurriculum("just some random notes about lunch")).toBeNull();
  });

  it("detects subjects from file names without guessing wildly", () => {
    expect(detectSubjectsInText("Physics_Mechanics_Notes.md")).toEqual(["Physics"]);
    expect(detectSubjectsInText("Chemistry titration practical")).toContain("Chemistry");
    expect(detectSubjectsInText("holiday packing list")).toEqual([]);
  });

  it("handles syllabus codes, A-Level grades and Devanagari", () => {
    // A syllabus code beats keyword ties ("paper 4" used to force IGCSE).
    expect(detectCurriculum("A Level Physics 9702 Paper 4")?.curriculum).toBe("A-Level");
    expect(detectCurriculum("AS level mechanics")?.grade).toBe("AS");
    expect(detectCurriculum("A2 organic chemistry")?.grade).toBe("A2");
    expect(detectSubjectsInText("हिंदी नोट्स")).toContain("Hindi");
    // Words that used to drag in the wrong subject.
    expect(detectSubjectsInText("micro_organisms lab notes")).not.toContain("Economics");
    expect(detectSubjectsInText("base and height of triangle")).not.toContain("Chemistry");
    expect(detectSubjectsInText("economics essay")).toEqual(["Economics"]);
  });

  it("learns subjects from notes and only suggests a curriculum when not chosen", () => {
    const first = learnFromNote({ name: "IGCSE_Biology_0610.md", text: "Paper 4 enzymes" });
    expect(first.profile.subjects).toContain("Biology");
    expect(first.profile.curriculum).toBe("IGCSE");
    expect(first.learned.length).toBeGreaterThan(0);
    expect(loadProfile().curriculum).toBe("IGCSE");

    // A chosen profile is never overwritten by note inspection.
    updateProfile({ curriculum: "CBSE", grade: "Class 10", chosen: true });
    const second = learnFromNote({ name: "Physics_A_Level_Paper.md", text: "AS level mechanics" });
    expect(second.profile.curriculum).toBe("CBSE");
    expect(second.profile.subjects).toContain("Physics");
  });

  it("parses bad profile data safely and reports completeness", () => {
    expect(parseProfile("not json")).toEqual(defaultProfile());
    const profile = updateProfile({
      curriculum: "IGCSE",
      grade: "Year 11",
      subjects: ["Biology", "Chemistry", "Physics"],
      goal: "Ace mock exams",
      chosen: true,
    });
    expect(profileCompleteness(profile)).toBe(100);
    expect(profileSummary(profile)).toContain("IGCSE");
    expect(suggestedResources(profile).some((l) => l.url.includes("cambridgeinternational"))).toBe(
      true,
    );
  });

  it("computes mastery states and focus topics from the journal", () => {
    expect(masteryState(0, 4)).toBe("unstarted");
    expect(masteryState(1, 4)).toBe("starting");
    expect(masteryState(2, 4)).toBe("growing");
    expect(masteryState(3, 4)).toBe("solid");
    expect(masteryState(4, 4)).toBe("mastered");
    const journal: KnowledgeJournal = {
      totalFound: 2,
      topics: [
        { title: "Algebra", total: 2, found: 2, pieces: [] },
        { title: "Genetics", total: 3, found: 0, pieces: [] },
        { title: "Optics", total: 2, found: 1, pieces: [] },
      ],
    };
    const breakdown = masteryBreakdown(journal);
    expect(breakdown.find((t) => t.title === "Algebra")?.percent).toBe(100);
    expect(focusTopics(journal, 2).map((t) => t.title)).toEqual(["Genetics", "Optics"]);
  });
});

describe("trial of the first note", () => {
  it("ticks steps, completes once and persists", () => {
    expect(trialProgress(defaultTrial()).doneCount).toBe(0);
    const a = markTrialStep("note");
    expect(a.changed).toBe(true);
    expect(a.completed).toBe(false);
    expect(markTrialStep("note").changed).toBe(false);
    markTrialStep("region");
    const done = markTrialStep("villager");
    expect(done.completed).toBe(true);
    expect(done.state.done).toBe(true);
    expect(markTrialStep("villager").completed).toBe(false);
    expect(parseTrial(JSON.stringify(done.state)).claimedAt).not.toBeNull();
  });
});
