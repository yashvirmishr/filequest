import { describe, expect, it } from "vitest";
import type { WorldObject } from "../src/contracts/types";
import {
  accentColor,
  flavourForObject,
  getThemeMeta,
  objectGlyph,
} from "../src/lib/worldTheme";

function makeObj(overrides: Partial<WorldObject> = {}): WorldObject {
  return {
    id: 1,
    regionId: 1,
    linkedEntryId: null,
    targetRegionId: null,
    objectType: "tree",
    name: "Old Tree",
    positionX: 5,
    positionY: 5,
    interactionType: "inspect",
    subtitle: null,
    variant: null,
    ...overrides,
  };
}

describe("getThemeMeta", () => {
  it("returns metadata for known themes case-insensitively", () => {
    expect(getThemeMeta("observatory").label).toBe("Observatory");
    expect(getThemeMeta("LABORATORY").label).toBe("Laboratory");
    expect(getThemeMeta("archive").label).toBe("Archive");
    expect(getThemeMeta("district").label).toBe("District");
    expect(getThemeMeta("garden").label).toBe("Garden");
    expect(getThemeMeta("village").label).toBe("Village");
    for (const theme of ["observatory", "laboratory", "archive", "district", "garden", "village"]) {
      const meta = getThemeMeta(theme);
      expect(meta.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(meta.fg).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("falls back to generic metadata for missing or unknown themes", () => {
    const generic = getThemeMeta(null);
    expect(generic.label).toBe("Region");
    expect(getThemeMeta(undefined)).toEqual(generic);
    expect(getThemeMeta("").label).toBe("Region");
    expect(getThemeMeta("not-a-theme")).toEqual(generic);
  });
});

describe("accentColor", () => {
  it("builds deterministic HSL colors and wraps hue", () => {
    expect(accentColor(0)).toBe("hsl(0 55% 58%)");
    expect(accentColor(120)).toBe("hsl(120 55% 58%)");
    expect(accentColor(360)).toBe("hsl(0 55% 58%)");
    expect(accentColor(-30)).toBe("hsl(330 55% 58%)");
    expect(accentColor(400)).toBe("hsl(40 55% 58%)");
  });

  it("defaults invalid hue to 30", () => {
    expect(accentColor(Number.NaN)).toBe("hsl(30 55% 58%)");
    expect(accentColor(Number.POSITIVE_INFINITY)).toBe("hsl(30 55% 58%)");
  });
});

describe("flavourForObject", () => {
  it("is deterministic for the same object", () => {
    const obj = makeObj();
    expect(flavourForObject(obj)).toBe(flavourForObject(obj));
    expect(flavourForObject(obj).length).toBeGreaterThan(0);
  });

  it("returns explicit subtitle for sign objects", () => {
    const sign = makeObj({
      objectType: "sign",
      subtitle: "  Welcome to Campus  ",
      name: "Campus Signpost",
    });
    expect(flavourForObject(sign)).toBe("Welcome to Campus");
  });

  it("appends subtitle to flavour line when subtitle is long", () => {
    const obj = makeObj({
      objectType: "tree",
      name: "Old Tree",
      subtitle: "A very long label that is definitely over eighteen characters",
    });
    const text = flavourForObject(obj);
    expect(text.startsWith("A very long label that is definitely over eighteen characters")).toBe(true);
    expect(text.length).toBeGreaterThan(40);
  });

  it("prepends short subtitles to a flavour line", () => {
    const obj = makeObj({ objectType: "bench", name: "Bench", subtitle: "Worn bench" });
    const text = flavourForObject(obj);
    expect(text.startsWith("Worn bench ")).toBe(true);
  });

  it("falls back gracefully for unknown object types", () => {
    const obj = makeObj({
      objectType: "unknown" as WorldObject["objectType"],
      name: "Mystery",
      subtitle: null,
    });
    expect(flavourForObject(obj)).toBe("You take a closer look. Nothing out of the ordinary.");
  });
});

describe("objectGlyph", () => {
  it("returns mapped glyphs for core object types", () => {
    expect(objectGlyph("building")).toBe("HALL");
    expect(objectGlyph("portal")).toBe("WAY");
    expect(objectGlyph("bookshelf")).toBe("DIR");
    expect(objectGlyph("cabinet")).toBe("DIR");
    expect(objectGlyph("book")).toBe("DOC");
    expect(objectGlyph("noticeboard")).toBe("NOTE");
    expect(objectGlyph("computer")).toBe("TERM");
  });

  it("returns a default bullet for decorations and unknown types", () => {
    expect(objectGlyph("tree")).toBe("•");
    expect(objectGlyph("fountain")).toBe("•");
    expect(objectGlyph("nonsense")).toBe("•");
  });
});
