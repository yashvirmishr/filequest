import { describe, expect, it } from "vitest";
import { DISTRICTS, districtProgress } from "../src/lib/districts";

describe("district progress", () => {
  it("unlocks nothing before the first piece", () => {
    const p = districtProgress(0);
    expect(p.unlocked).toBe(0);
    expect(p.next?.key).toBe("meadow-commons");
    expect(p.piecesToNext).toBe(1);
    expect(p.hint).toContain("Meadow Commons");
  });

  it("follows the thresholds from the world generator", () => {
    const thresholds = DISTRICTS.map((d) => d.threshold);
    expect(thresholds).toEqual([1, 3, 6, 10]);
    expect(districtProgress(1).unlocked).toBe(1);
    expect(districtProgress(2).unlocked).toBe(1);
    expect(districtProgress(3).unlocked).toBe(2);
    expect(districtProgress(6).unlocked).toBe(3);
    expect(districtProgress(10).unlocked).toBe(DISTRICTS.length);
  });

  it("announces the last district as done and stays done past the threshold", () => {
    const p = districtProgress(999);
    expect(p.unlocked).toBe(p.total);
    expect(p.next).toBeNull();
    expect(p.piecesToNext).toBe(0);
    expect(p.hint).toBe("Every district is built. The village is complete.");
  });

  it("counts down the recalled notes still needed, in whole notes", () => {
    expect(districtProgress(4).piecesToNext).toBe(2);
    expect(districtProgress(4).hint).toContain("2 more recalled notes");
    expect(districtProgress(5).hint).toContain("1 more recalled note");
  });

  it("coerces odd input instead of throwing", () => {
    expect(districtProgress(-5).unlocked).toBe(0);
    expect(districtProgress(Number.NaN).unlocked).toBe(0);
    expect(districtProgress(1.9).unlocked).toBe(1);
  });
});
