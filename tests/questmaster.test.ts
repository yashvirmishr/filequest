import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECK_IN_INTERVAL_MS,
  MAX_ACTIVE_QUESTS,
  QUESTMASTER_KEY,
  applyCheckIn,
  checkInCandidates,
  emptyQuestmasterState,
  isCheckInDue,
  isClaimedToday,
  isQuestDone,
  loadQuestmasterState,
  markClaimed,
  parsePlayerQuest,
  preMadeQuests,
  questProgress,
  rebaseQuestsForDay,
  saveQuestmasterState,
  selectCheckIn,
  startQuest,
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

  it("counts progress from the baseline captured at accept time", () => {
    const quest = startQuest(preMadeQuests(daily)[0], daily, 1_000);
    // One note was already open before the quest existed, so progress is 0.
    expect(quest.baseline).toBe(1);
    expect(questProgress(quest, daily)).toBe(0);
    expect(isQuestDone(quest, daily)).toBe(false);

    // Three new notes after accepting -> complete.
    const later = { ...daily, reviewedFiles: [1, 2, 3, 4] };
    expect(questProgress(quest, later)).toBe(3);
    expect(isQuestDone(quest, later)).toBe(true);
  });

  it("does not let a fresh quest complete from work done before it existed", () => {
    const afterWork = { ...daily, reviewedFiles: [1, 2, 3, 4, 5] };
    const fresh = startQuest(preMadeQuests(afterWork)[0], afterWork, 2_000);
    expect(questProgress(fresh, afterWork)).toBe(0);
    expect(isQuestDone(fresh, afterWork)).toBe(false);
  });

  it("pays a quest at most once per local day", () => {
    const now = new Date(2026, 11, 28, 12).getTime();
    const tomorrow = new Date(2026, 11, 29, 12).getTime();
    let state = emptyQuestmasterState();
    const quest = startQuest(preMadeQuests(daily)[0], daily, now);
    expect(isClaimedToday(state, quest.id, now)).toBe(false);
    state = markClaimed(state, quest.id, now);
    expect(isClaimedToday(state, quest.id, now)).toBe(true);
    expect(isClaimedToday(state, quest.id, tomorrow)).toBe(false);
  });

  it("carries an in-flight quest across midnight instead of resetting it", () => {
    const day1: DailyQuestState = {
      day: "2026-12-28",
      reviewedFiles: [1, 2],
      studyDone: [],
      searches: 0,
    };
    const quest = startQuest(preMadeQuests(day1)[0], day1, 1_000);
    expect(quest.target).toBe(3); // the 3-note quest (day1 has <3 reviewed)
    const beforeMidnight: DailyQuestState = { ...day1, reviewedFiles: [1, 2, 3, 4] };
    expect(questProgress(quest, beforeMidnight)).toBe(2);

    // Day 2: counters start at 0, yesterday's final counters ride along.
    const day2: DailyQuestState = {
      day: "2026-12-29",
      reviewedFiles: [],
      studyDone: [],
      searches: 0,
      previousCounts: { review: 4, study: 0, search: 0 },
    };
    const state = rebaseQuestsForDay({ ...emptyQuestmasterState(), active: [quest] }, day2);
    const carried = state.active[0];
    expect(questProgress(carried, day2)).toBe(2); // progress kept, not reset to 0
    expect(isQuestDone(carried, day2)).toBe(false);

    const oneMore: DailyQuestState = { ...day2, reviewedFiles: [9] };
    expect(questProgress(carried, oneMore)).toBe(3);
    expect(isQuestDone(carried, oneMore)).toBe(true);

    // Re-basing again on the same day changes nothing.
    expect(rebaseQuestsForDay(state, day2)).toBe(state);
  });

  it("keeps pre-made targets fixed instead of state-derived", () => {
    const empty = preMadeQuests({ ...daily, reviewedFiles: [], studyDone: [], searches: 0 });
    const busy = preMadeQuests({ ...daily, reviewedFiles: [1, 2, 3, 4, 5, 6], studyDone: [9], searches: 4 });
    for (const quest of [...empty, ...busy]) {
      expect(quest.target).toBeGreaterThan(0);
      expect(quest.target).toBeLessThanOrEqual(5);
    }
    // The study/search quest never uses the live counter as its target.
    const studyOrSearch = [empty[1], busy[1]];
    for (const quest of studyOrSearch) {
      if (quest.kind === "study") expect(quest.target).toBe(2);
      if (quest.kind === "search") expect(quest.target).toBe(1);
    }
    expect(MAX_ACTIVE_QUESTS).toBe(3);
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

    it("nudges due review cards in check-ins and detects when they become due", () => {
      const context: CheckInContext = { daily, now, dueReviews: 3 };
      const review = checkInCandidates(baseState(), context).find((c) => c.kind === "review");
      expect(review).toBeDefined();
      expect(review!.id).toBe("review:due");
      expect(review!.text).toContain("3 review cards");
      expect(review!.text).toMatch(/due/);

      // No due cards -> no review nudge.
      expect(
        checkInCandidates(baseState(), { daily, now, dueReviews: 0 }).some(
          (c) => c.kind === "review",
        ),
      ).toBe(false);
      expect(
        checkInCandidates(baseState(), { daily, now }).some((c) => c.kind === "review"),
      ).toBe(false);

      // With no active quests, the first check-in opens with the due cards.
      expect(selectCheckIn(baseState(), context).id).toBe("review:due");

      // A change in the due count triggers a check-in before the interval.
      let state = baseState();
      state = applyCheckIn(state, selectCheckIn(state, context), context);
      expect(isCheckInDue(state, { ...context, now: now + 60_000 })).toBe(false);
      expect(
        isCheckInDue(state, { ...context, now: now + 60_000, dueReviews: 2 }),
      ).toBe(true);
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
