import { describe, expect, it } from "vitest";
import {
  isQuestDone,
  parsePlayerQuest,
  preMadeQuests,
  questProgress,
} from "../src/lib/questmaster";
import type { DailyQuestState } from "../src/lib/quests";

const daily: DailyQuestState = {
  day: "2026-12-28",
  reviewedFiles: [1],
  studyDone: [],
  searches: 0,
};

describe("questmaster", () => {
  it("offers two deterministic pre-made quests per day", () => {
    const a = preMadeQuests(daily);
    const b = preMadeQuests(daily);
    expect(a).toHaveLength(2);
    expect(a.map((q) => q.id)).toEqual(b.map((q) => q.id));
    expect(a[0].kind).toBe("review");
    expect(a[0].target).toBe(3);
  });

  it("tracks quest progress from the daily state", () => {
    const quest = preMadeQuests(daily)[0];
    expect(questProgress("review", daily)).toBe(1);
    expect(isQuestDone(quest, daily)).toBe(false);
    expect(
      isQuestDone(quest, { ...daily, reviewedFiles: [1, 2, 3] }),
    ).toBe(true);
  });

  it("parses a typed request into a study quest with a count", () => {
    const parsed = parsePlayerQuest("revise 4 biology notes", 0);
    expect(parsed.followUp).toBeNull();
    expect(parsed.kind).toBe("study");
    expect(parsed.target).toBe(4);
    expect(parsed.reward).toBeGreaterThan(10);
  });

  it("asks at most a short follow-up for vague requests", () => {
    const vague = parsePlayerQuest("help", 0);
    expect(vague.followUp).toBeTruthy();
    const answered = parsePlayerQuest("revise 2 chemistry notes", 1);
    expect(answered.followUp).toBeNull();
    expect(answered.kind).toBe("study");
    expect(answered.target).toBe(2);
  });
});
