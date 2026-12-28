import { beforeEach, describe, expect, it } from "vitest";
import { withVillageDecor } from "../src/lib/villageDecor";
import { loadShopState, saveShopState } from "../src/lib/shop";
import type { RegionDetail, WorldRegion } from "../src/contracts/types";

function stubStorage() {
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
}

const overworldRegion: WorldRegion = {
  id: 1,
  name: "Campus",
  theme: "village",
  description: "",
  sourceEntryId: null,
  mapId: 1,
  isOverworld: true,
  accentHue: 30,
  parentRegionId: null,
  depth: 0,
  roomKind: "overworld",
};

function detail(region: WorldRegion): RegionDetail {
  return {
    region,
    map: {
      id: 1,
      regionId: 1,
      width: 40,
      height: 28,
      tileData: [],
      seed: 1,
    },
    objects: [
      {
        id: 1,
        regionId: region.id,
        linkedEntryId: null,
        targetRegionId: null,
        objectType: "fountain",
        name: "Fountain",
        positionX: 20,
        positionY: 14,
        interactionType: "inspect",
        subtitle: null,
        variant: null,
      },
    ],
    subfolders: [],
    files: [],
  };
}

describe("village decor", () => {
  beforeEach(() => stubStorage());

  it("adds nothing when no decor is equipped", () => {
    const base = detail(overworldRegion);
    expect(withVillageDecor(base).objects).toHaveLength(1);
  });

  it("adds equipped decor to the overworld without touching the input", () => {
    saveShopState({ owned: ["decor-lanterns", "decor-fountain"], equipped: ["decor-lanterns", "decor-fountain"] });
    const base = detail(overworldRegion);
    const out = withVillageDecor(base);
    expect(base.objects).toHaveLength(1);
    expect(out.objects.filter((o) => o.objectType === "lantern").length).toBeGreaterThan(0);
    expect(out.objects.some((o) => o.name === "Singing Fountain")).toBe(true);
    // all decor objects are non-interactive
    expect(out.objects.filter((o) => o.interactionType === "decor").every((o) => o.id < 0)).toBe(true);
    expect(loadShopState().equipped).toContain("decor-fountain");
  });

  it("leaves building interiors untouched", () => {
    saveShopState({ owned: ["decor-lanterns"], equipped: ["decor-lanterns"] });
    const inner = detail({ ...overworldRegion, id: 2, isOverworld: false });
    expect(withVillageDecor(inner).objects).toHaveLength(1);
  });
});
