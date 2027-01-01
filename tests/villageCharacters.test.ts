import { describe, expect, it } from "vitest";
import type { RegionDetail, WorldMapData, WorldObject } from "../src/contracts/types";
import {
  characterKindForObject,
  withVillageCharacters,
} from "../src/lib/villageCharacters";
import { collectBlockedTiles, isTileWalkable } from "../src/game/tiles";

function map(width: number, height: number): WorldMapData {
  const tileData = new Array<number>(width * height).fill(0);
  // Water border mirroring the real overworld.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) {
        tileData[y * width + x] = 4;
      }
    }
  }
  return { id: 1, regionId: 1, width, height, tileData, seed: 1 };
}

function obj(overrides: Partial<WorldObject> & { positionX: number; positionY: number }): WorldObject {
  return {
    id: 1,
    regionId: 1,
    linkedEntryId: null,
    targetRegionId: null,
    objectType: "npc",
    name: "Archivist Wren",
    interactionType: "open_assistant",
    subtitle: null,
    variant: null,
    ...overrides,
  };
}

function overworld(objects: WorldObject[] = []): RegionDetail {
  return {
    region: {
      id: 1,
      name: "Campus",
      theme: "village",
      description: "test",
      sourceEntryId: null,
      mapId: 1,
      isOverworld: true,
      accentHue: 30,
    },
    map: map(72, 52),
    objects,
    subfolders: [],
    files: [],
  };
}

describe("village characters", () => {
  it("adds Janitor and Clerk at free, walkable overworld tiles", () => {
    const detail = overworld([obj({ id: 1, positionX: 18, positionY: 15 })]);
    const next = withVillageCharacters(detail);
    expect(next).not.toBe(detail);
    expect(detail.objects).toHaveLength(1); // input not mutated
    const janitor = next.objects.find((o) => o.variant === "janitor");
    const clerk = next.objects.find((o) => o.variant === "clerk");
    expect(janitor).toBeDefined();
    expect(clerk).toBeDefined();
    expect(characterKindForObject(janitor!)).toBe("janitor");
    expect(characterKindForObject(clerk!)).toBe("clerk");
    expect(characterKindForObject(detail.objects[0])).toBeNull();

    const blocked = collectBlockedTiles(next.objects);
    for (const character of [janitor!, clerk!]) {
      // Preferred tile was occupied, so the Janitor moved to a nearby free one.
      expect(isTileWalkable(next, character.positionX, character.positionY, blocked)).toBe(false);
      const tileFree = blocked.has(`${character.positionX},${character.positionY}`);
      // It is blocked only because the NPC itself stands there.
      blocked.delete(`${character.positionX},${character.positionY}`);
      expect(isTileWalkable(next, character.positionX, character.positionY, blocked)).toBe(true);
      expect(tileFree).toBe(true);
    }
    expect(
      janitor!.positionX === 18 && janitor!.positionY === 15,
    ).toBe(false);
  });

  it("keeps the preferred plaza tiles when they are free", () => {
    const next = withVillageCharacters(overworld());
    const janitor = next.objects.find((o) => o.variant === "janitor")!;
    const clerk = next.objects.find((o) => o.variant === "clerk")!;
    expect([janitor.positionX, janitor.positionY]).toEqual([33, 29]);
    expect([clerk.positionX, clerk.positionY]).toEqual([40, 25]);
  });

  it("is idempotent and leaves interior regions alone", () => {
    const once = withVillageCharacters(overworld());
    const twice = withVillageCharacters(once);
    expect(twice.objects).toHaveLength(once.objects.length);
    expect(twice.objects.filter((o) => o.variant === "janitor")).toHaveLength(1);

    const interior: RegionDetail = {
      ...overworld(),
      region: { ...overworld().region, isOverworld: false },
    };
    expect(withVillageCharacters(interior)).toBe(interior);
  });
});
