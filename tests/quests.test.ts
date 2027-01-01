import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyQuestEvent,
  countCompletedQuests,
  dayKey,
  listDailyQuests,
  normalizeQuestState,
  QUESTS_EVENT,
  QUESTS_KEY,
  recordQuestEvent,
  type DailyQuestState,
} from "../src/lib/quests";

const DAY1 = new Date(2026, 11, 28, 9, 0, 0).getTime();
const DAY2 = new Date(2026, 11, 29, 9, 0, 0).getTime();

function empty(now = DAY1): DailyQuestState {
  return { day: dayKey(now), reviewedFiles: [], studyDone: [], searches: 0 };
}

afterEach(() => vi.unstubAllGlobals());

describe("daily quests", () => {
  it("formats local day keys", () => {
    expect(dayKey(DAY1)).toBe("2026-12-28");
  });

  it("counts unique reviewed files, finished study items and searches", () => {
    let state = empty();
    state = applyQuestEvent(state, { type: "review_file", entryId: 1 }, DAY1);
    state = applyQuestEvent(state, { type: "review_file", entryId: 1 }, DAY1);
    expect(state.reviewedFiles).toEqual([1]);
    state = applyQuestEvent(state, { type: "review_file", entryId: 2 }, DAY1);
    state = applyQuestEvent(state, { type: "review_file", entryId: 3 }, DAY1);
    const review = listDailyQuests(state).find((quest) => quest.id === "review")!;
    expect(review.progress).toBe(3);
    expect(review.done).toBe(true);

    state = applyQuestEvent(state, { type: "study_done", entryId: 7 }, DAY1);
    state = applyQuestEvent(state, { type: "study_done", entryId: 7 }, DAY1);
    expect(listDailyQuests(state).find((quest) => quest.id === "study")!.progress).toBe(1);
    state = applyQuestEvent(state, { type: "study_done", entryId: 8 }, DAY1);
    expect(listDailyQuests(state).find((quest) => quest.id === "study")!.done).toBe(true);

    expect(listDailyQuests(state).find((quest) => quest.id === "search")!.done).toBe(false);
    state = applyQuestEvent(state, { type: "search" }, DAY1);
    expect(listDailyQuests(state).find((quest) => quest.id === "search")!.done).toBe(true);
    expect(countCompletedQuests(state)).toBe(3);
  });

  it("resets today's counters on a day change but remembers yesterday's totals", () => {
    const done: DailyQuestState = {
      day: dayKey(DAY1),
      reviewedFiles: [1, 2, 3],
      studyDone: [4, 5],
      searches: 2,
    };
    const dayTwo = normalizeQuestState(done, DAY2);
    expect(dayTwo.day).toBe(dayKey(DAY2));
    expect(dayTwo.reviewedFiles).toEqual([]);
    expect(dayTwo.studyDone).toEqual([]);
    expect(dayTwo.searches).toBe(0);
    // Yesterday's final counters travel with the state for one day so in-flight
    // quests can carry progress instead of resetting to 0/5 at midnight.
    expect(dayTwo.previousCounts).toEqual({ review: 3, study: 2, search: 2 });

    const next = applyQuestEvent(done, { type: "search" }, DAY2);
    expect(next.searches).toBe(1);
    expect(next.reviewedFiles).toEqual([]);
    expect(next.previousCounts).toEqual({ review: 3, study: 2, search: 2 });
  });

  it("ignores malformed stored data", () => {
    expect(normalizeQuestState(null, DAY1)).toEqual(empty());
    expect(
      normalizeQuestState(
        { day: dayKey(DAY1), reviewedFiles: [1, "x", 1], studyDone: "nope", searches: -4 },
        DAY1,
      ),
    ).toEqual({
      day: dayKey(DAY1),
      reviewedFiles: [1],
      studyDone: [],
      searches: 0,
    });
  });

  it("drops the remembered totals once a new day has its own state", () => {
    const dayTwo: DailyQuestState = {
      day: dayKey(DAY2),
      reviewedFiles: [8],
      studyDone: [],
      searches: 0,
      previousCounts: { review: 3, study: 2, search: 2 },
    };
    const dayThree = normalizeQuestState(dayTwo, new Date(2026, 11, 30, 9).getTime());
    expect(dayThree.previousCounts).toEqual({ review: 1, study: 0, search: 0 });
  });

  it("persists today's progress and notifies open panels", () => {
    const store = new Map<string, string>();
    const events: string[] = [];
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
      dispatchEvent: (event: Event) => {
        events.push(event.type);
        return true;
      },
    });
    const next = recordQuestEvent({ type: "search" }, DAY1);
    expect(next.searches).toBe(1);
    expect(events).toEqual([QUESTS_EVENT]);
    expect(JSON.parse(store.get(QUESTS_KEY)!).searches).toBe(1);

    const again = recordQuestEvent({ type: "review_file", entryId: 9 }, DAY1);
    expect(again.searches).toBe(1);
    expect(again.reviewedFiles).toEqual([9]);
  });
});
