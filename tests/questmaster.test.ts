import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECK_IN_INTERVAL_MS,
  QUESTMASTER_KEY,
  applyCheckIn,
  checkInCandidates,
  isCheckInDue,
  isQuestDone,
  loadQuestmasterState,
  parsePlayerQuest,
  preMadeQuests,
  questProgress,
  saveQuestmasterState,
  selectCheckIn,
  type CheckInContext,
  type QuestmasterQuest,
  type QuestmasterState,
} from "../src/lib/questmaster";
import type { DailyQuestState } from "../src/lib/quests";

function stubStorage(seed?: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(seed ?? {}));
  (globalThis as unknown as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  };
  return store;
}

const daily: DailyQuestState = {
  day: "2026-12-28",
  reviewedFiles: [1],
  studyDone: [],
  searches: 0,
};

describe("questmaster", () => {
  beforeEach(() => {
    stubStorage();
  });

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

  describe("check-ins", () => {
    const now = 1_800_000_000_000;
    const activeQuest: QuestmasterQuest = {
      id: "qm-active",
      title: "Read biology",
      description: "Open two biology notes.",
      kind: "review",
      target: 2,
      reward: 15,
      createdAt: 0,
      issuedBy: "questmaster",
    };

    const baseState = (): QuestmasterState => ({
      credits: 0,
      active: [],
      completed: [],
      lastTalk: 0,
      lastCheckIn: 0,
      lastCheckInId: null,
      lastCheckInProgress: null,
      checkInCount: 0,
    });

    it("builds contextual suggestions for the current state", () => {
      const activeState: QuestmasterState = { ...baseState(), active: [activeQuest] };
      const activeContext: CheckInContext = {
        daily: { ...daily, reviewedFiles: [1] },
        now,
      };
      const active = selectCheckIn(activeState, activeContext);
      expect(active.id).toBe("active:qm-active");
      expect(active.text).toContain("1 of 2");

      const study = selectCheckIn(baseState(), {
        daily,
        now,
        studyItems: [{ title: "Chemistry ch. 4", status: "todo" }],
      });
      expect(study.id).toBe("study:pending");
      expect(study.text).toContain("Chemistry ch. 4");

      const knowledge = selectCheckIn(baseState(), {
        daily,
        now,
        knowledge: { totalFound: 7, latestTopic: "Organic Chemistry" },
      });
      expect(knowledge.id).toBe("knowledge:topic");
      expect(knowledge.text).toContain("Organic Chemistry");

      const finished: QuestmasterState = {
        ...baseState(),
        completed: [{ ...activeQuest, id: "qm-done", title: "Read history", completedAt: now - 1000 }],
      };
      const recent = checkInCandidates(finished, { daily, now }).find(
        (c) => c.kind === "completed",
      );
      expect(recent?.id).toBe("completed:qm-done");
      expect(recent?.text).toContain("Read history");
    });

    it("rotates suggestions and never repeats back-to-back", () => {
      const context: CheckInContext = {
        daily: { ...daily, reviewedFiles: [1, 2], studyDone: [4], searches: 1 },
        studyItems: [{ title: "Physics notes", status: "todo" }],
        knowledge: { totalFound: 3, latestTopic: "Mechanics" },
        now,
      };
      let state = baseState();
      let previous = "";
      for (let i = 0; i < 6; i += 1) {
        const suggestion = selectCheckIn(state, context);
        expect(suggestion.id).not.toBe(previous);
        previous = suggestion.id;
        state = applyCheckIn(state, suggestion, context);
      }
    });

    it("gates check-ins by interval or meaningful progress", () => {
      const context: CheckInContext = {
        daily: { ...daily, reviewedFiles: [1] },
        studyItems: [{ title: "Physics notes", status: "todo" }],
        now,
      };
      let state = baseState();
      expect(isCheckInDue(state, context)).toBe(true);

      const suggestion = selectCheckIn(state, context);
      state = applyCheckIn(state, suggestion, context);

      const quiet = { ...context, now: now + 60_000 };
      expect(isCheckInDue(state, quiet)).toBe(false);

      // A quest step change surfaces a new check-in before the interval.
      const progressed: CheckInContext = {
        ...quiet,
        daily: { ...daily, reviewedFiles: [1, 2] },
      };
      expect(isCheckInDue(state, progressed)).toBe(true);

      // Same state again only becomes due after the interval.
      expect(isCheckInDue(state, { ...context, now: now + CHECK_IN_INTERVAL_MS - 1 })).toBe(false);
      expect(isCheckInDue(state, { ...context, now: now + CHECK_IN_INTERVAL_MS })).toBe(true);
    });

    it("loads older saved state without check-in fields", () => {
      const store = stubStorage({
        [QUESTMASTER_KEY]: JSON.stringify({
          credits: 25,
          active: [activeQuest],
          completed: [{ ...activeQuest, id: "qm-old" }],
        }),
      });
      const loaded = loadQuestmasterState();
      expect(loaded.credits).toBe(25);
      expect(loaded.active).toHaveLength(1);
      expect(loaded.completed).toHaveLength(1);
      expect(loaded.lastTalk).toBe(0);
      expect(loaded.lastCheckIn).toBe(0);
      expect(loaded.lastCheckInId).toBeNull();
      expect(loaded.lastCheckInProgress).toBeNull();
      expect(loaded.checkInCount).toBe(0);

      // New fields round-trip through storage.
      const next = applyCheckIn(loaded, selectCheckIn(loaded, { daily, now }), { daily, now });
      saveQuestmasterState(next);
      const reloaded = loadQuestmasterState();
      expect(reloaded.lastCheckIn).toBe(now);
      expect(reloaded.lastCheckInProgress).toBeTruthy();
      expect(store.get(QUESTMASTER_KEY)).toContain("lastCheckInId");
    });
  });
});
