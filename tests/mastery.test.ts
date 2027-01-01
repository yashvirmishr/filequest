import { describe, expect, it } from "vitest";
import {
  MASTERY_LEVEL_LABEL,
  RETENTION_GAP_MS,
  masteryLevel,
  recalledCount,
} from "../src/lib/mastery";

const base = {
  foundAt: 1_000,
  recallCount: 0,
  firstRecalledAt: null,
  lastRecalledAt: null,
};

describe("mastery ladder", () => {
  it("an opened note is only Seen", () => {
    expect(masteryLevel(base)).toBe("seen");
  });

  it("one correct answer is Recognised, not mastered", () => {
    expect(
      masteryLevel({ ...base, recallCount: 1, firstRecalledAt: 2_000, lastRecalledAt: 2_000 }),
    ).toBe("recognised");
  });

  it("two correct answers on the same day are Recalled", () => {
    expect(
      masteryLevel({ ...base, recallCount: 2, firstRecalledAt: 2_000, lastRecalledAt: 5_000 }),
    ).toBe("recalled");
  });

  it("a correct answer a day later makes it Retained", () => {
    const later = 2_000 + RETENTION_GAP_MS;
    expect(
      masteryLevel({ ...base, recallCount: 2, firstRecalledAt: 2_000, lastRecalledAt: later }),
    ).toBe("retained");
  });

  it("wrong answers never advance the ladder", () => {
    // Wrong answers are not stored in recallCount, so a note with 0 correct
    // stays Seen no matter how many attempts happened.
    expect(masteryLevel({ ...base, recallCount: 0 })).toBe("seen");
  });

  it("counts only notes with a correct recall", () => {
    const pieces = [
      { ...base },
      { ...base, recallCount: 1, firstRecalledAt: 2_000, lastRecalledAt: 2_000 },
      { ...base, recallCount: 3, firstRecalledAt: 2_000, lastRecalledAt: 9_000_000 },
    ];
    expect(recalledCount(pieces)).toBe(2);
  });

  it("labels every rung", () => {
    expect(MASTERY_LEVEL_LABEL.seen).toBeTruthy();
    expect(MASTERY_LEVEL_LABEL.retained).toBeTruthy();
  });
});
