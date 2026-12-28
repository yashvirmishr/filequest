import { describe, expect, it } from "vitest";
import { getVirtualRange } from "../src/lib/virtual";

describe("virtual list range", () => {
  it("returns an empty range for no items", () => {
    expect(
      getVirtualRange({ total: 0, scrollTop: 0, viewportHeight: 300, rowHeight: 68 }),
    ).toEqual({ start: 0, end: 0 });
  });

  it("renders only the visible window plus overscan", () => {
    const range = getVirtualRange({
      total: 140,
      scrollTop: 0,
      viewportHeight: 340,
      rowHeight: 68,
      overscan: 4,
    });
    expect(range).toEqual({ start: 0, end: 9 });
  });

  it("moves the window when scrolled", () => {
    const range = getVirtualRange({
      total: 140,
      scrollTop: 68 * 50,
      viewportHeight: 340,
      rowHeight: 68,
      overscan: 4,
    });
    expect(range).toEqual({ start: 46, end: 59 });
  });

  it("clamps at the end of the list", () => {
    const range = getVirtualRange({
      total: 20,
      scrollTop: 99999,
      viewportHeight: 340,
      rowHeight: 68,
      overscan: 4,
    });
    expect(range.start).toBe(19);
    expect(range.end).toBe(20);
  });
});
