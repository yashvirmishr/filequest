import { describe, expect, it } from "vitest";
import { TILE_SIZE } from "../src/contracts/game";
import type {
  ObjectType,
  RegionDetail,
  WorldMapData,
  WorldObject,
  WorldRegion,
} from "../src/contracts/types";
import {
  BLOCKING_OBJECT_TYPES,
  INTERACT_RANGE_TILES,
  collectBlockedTiles,
  findObjectAtTile,
  findPathToInteractionTile,
  findTilePath,
  getBlockedTiles,
  getInteractionTile,
  isTileWalkable,
  isWalkableTileId,
  tileCenter,
} from "../src/game/tiles";

/* ------------------------------------------------------------------ helpers */

function makeMap(width: number, height: number, overrides: Record<string, number> = {}): WorldMapData {
  const tileData = new Array<number>(width * height).fill(0);
  for (const [key, value] of Object.entries(overrides)) {
    const [xs, ys] = key.split(",");
    const x = Number(xs);
    const y = Number(ys);
    if (x >= 0 && y >= 0 && x < width && y < height) tileData[y * width + x] = value;
  }
  return { id: 1, regionId: 1, width, height, tileData, seed: 1 };
}

function makeRegion(): WorldRegion {
  return {
    id: 1,
    name: "Test Region",
    theme: "village",
    description: "test",
    sourceEntryId: null,
    mapId: 1,
    isOverworld: false,
    accentHue: 30,
  };
}

function makeDetail(
  map: WorldMapData,
  objects: WorldObject[] = [],
): RegionDetail {
  return {
    region: makeRegion(),
    map,
    objects,
    subfolders: [],
    files: [],
  };
}

function makeObj(overrides: Partial<WorldObject> = {}): WorldObject {
  return {
    id: 1,
    regionId: 1,
    linkedEntryId: null,
    targetRegionId: null,
    objectType: "tree",
    name: "Object",
    positionX: 3,
    positionY: 3,
    interactionType: "inspect",
    subtitle: null,
    variant: null,
    ...overrides,
  };
}

const key = (p: { x: number; y: number }) => `${p.x},${p.y}`;

/* ------------------------------------------------------------------ tiles */

describe("isWalkableTileId", () => {
  it("blocks water, walls and void only", () => {
    for (const id of [4, 8, 9, 12]) expect(isWalkableTileId(id)).toBe(false);
    for (const id of [0, 1, 2, 3, 5, 6, 7, 10, 11]) expect(isWalkableTileId(id)).toBe(true);
  });
});

describe("isTileWalkable", () => {
  const detail = makeDetail(makeMap(5, 5, { "2,2": 8, "3,2": 4 }));

  it("accepts open ground and walls block", () => {
    expect(isTileWalkable(detail, 0, 0, new Set())).toBe(true);
    expect(isTileWalkable(detail, 2, 2, new Set())).toBe(false);
    expect(isTileWalkable(detail, 3, 2, new Set())).toBe(false);
  });

  it("rejects out-of-bounds tiles on every side", () => {
    for (const [x, y] of [
      [-1, 0],
      [0, -1],
      [5, 0],
      [0, 5],
    ]) {
      expect(isTileWalkable(detail, x, y, new Set())).toBe(false);
    }
  });

  it("respects the blocked-tile set (objects)", () => {
    const blocked = new Set(["1,1"]);
    expect(isTileWalkable(detail, 1, 1, blocked)).toBe(false);
    expect(isTileWalkable(detail, 1, 2, blocked)).toBe(true);
  });
});

describe("tileCenter", () => {
  it("maps a tile to its pixel centre", () => {
    expect(tileCenter(2, 3)).toEqual({
      x: 2 * TILE_SIZE + TILE_SIZE / 2,
      y: 3 * TILE_SIZE + TILE_SIZE / 2,
    });
  });
});

/* ------------------------------------------------------------------ footprints */

describe("object footprints", () => {
  it("a building blocks the 3x2 tiles above its entrance but not the entrance row", () => {
    const building = makeObj({
      objectType: "building",
      positionX: 5,
      positionY: 5,
      interactionType: "enter_region",
    });
    const blocked = getBlockedTiles(building);
    expect(blocked).toHaveLength(6);
    expect(blocked.some((t) => t.y === 5)).toBe(false);
    expect(blocked.every((t) => t.y === 3 || t.y === 4)).toBe(true);
    expect(blocked.every((t) => t.x >= 4 && t.x <= 6)).toBe(true);
    expect(getInteractionTile(building)).toEqual({ x: 5, y: 5 });
  });

  it("solid props block their own tile and walk-over props block nothing", () => {
    expect(getBlockedTiles(makeObj({ objectType: "tree", positionX: 2, positionY: 2 }))).toEqual([
      { x: 2, y: 2 },
    ]);
    expect(getBlockedTiles(makeObj({ objectType: "book", positionX: 2, positionY: 2 }))).toEqual([]);
    expect(getBlockedTiles(makeObj({ objectType: "flower", positionX: 2, positionY: 2 }))).toEqual(
      [],
    );
    for (const type of ["bookshelf", "study_desk", "npc", "cabinet_virtual"] as ObjectType[]) {
      expect(BLOCKING_OBJECT_TYPES.has(type)).toBe(true);
    }
  });

  it("collectBlockedTiles unions every object's footprint", () => {
    const detail = makeDetail(makeMap(9, 9), [
      makeObj({ id: 1, objectType: "tree", positionX: 1, positionY: 1 }),
      makeObj({
        id: 2,
        objectType: "building",
        positionX: 5,
        positionY: 5,
        interactionType: "enter_region",
      }),
      makeObj({ id: 3, objectType: "book", positionX: 7, positionY: 7, interactionType: "open_file" }),
    ]);
    const blocked = collectBlockedTiles(detail.objects);
    expect(blocked.has("1,1")).toBe(true);
    expect(blocked.has("5,4")).toBe(true);
    expect(blocked.has("4,3")).toBe(true);
    expect(blocked.has("5,5")).toBe(false);
    expect(blocked.has("7,7")).toBe(false);
    expect(blocked.size).toBe(7);
  });
});

/* ------------------------------------------------------------------ pathfinding */

describe("findTilePath", () => {
  const open = makeDetail(makeMap(5, 5));

  it("reconstructs an ordered path that excludes the start and ends at the destination", () => {
    const path = findTilePath(open, { x: 0, y: 0 }, { x: 3, y: 0 });
    expect(path).toEqual([
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
    ]);
  });

  it("steps are 4-directional neighbours and the path length is minimal on open ground", () => {
    const path = findTilePath(open, { x: 0, y: 0 }, { x: 3, y: 2 })!;
    expect(path).not.toBeNull();
    expect(path).toHaveLength(5); // Manhattan distance
    let prev = { x: 0, y: 0 };
    for (const step of path) {
      expect(Math.abs(step.x - prev.x) + Math.abs(step.y - prev.y)).toBe(1);
      prev = step;
    }
    expect(path[path.length - 1]).toEqual({ x: 3, y: 2 });
  });

  it("returns [] when already on the destination", () => {
    expect(findTilePath(open, { x: 2, y: 2 }, { x: 2, y: 2 })).toEqual([]);
  });

  it("returns null for a blocked destination tile", () => {
    const detail = makeDetail(makeMap(5, 5, { "3,0": 8 }));
    expect(findTilePath(detail, { x: 0, y: 0 }, { x: 3, y: 0 })).toBeNull();
  });

  it("returns null for a destination covered by an object footprint", () => {
    const detail = makeDetail(makeMap(5, 5), [
      makeObj({ objectType: "tree", positionX: 2, positionY: 2 }),
    ]);
    expect(findTilePath(detail, { x: 0, y: 0 }, { x: 2, y: 2 })).toBeNull();
  });

  it("returns null for destinations outside the map", () => {
    for (const dest of [
      { x: -1, y: 0 },
      { x: 0, y: -1 },
      { x: 5, y: 0 },
      { x: 0, y: 5 },
    ]) {
      expect(findTilePath(open, { x: 0, y: 0 }, dest)).toBeNull();
    }
  });

  it("routes around a wall instead of through it", () => {
    // Wall column at x = 2, with one gap at y = 4.
    const overrides: Record<string, number> = {};
    for (let y = 0; y < 5; y++) overrides[`2,${y}`] = 8;
    overrides["2,4"] = 0;
    const detail = makeDetail(makeMap(5, 5, overrides));
    const path = findTilePath(detail, { x: 0, y: 0 }, { x: 4, y: 0 })!;
    expect(path).not.toBeNull();
    for (const step of path) {
      expect(detail.map.tileData[step.y * 5 + step.x]).not.toBe(8);
    }
    expect(path.some((t) => t.x === 2 && t.y === 4)).toBe(true);
    expect(path[path.length - 1]).toEqual({ x: 4, y: 0 });
  });

  it("returns null when the destination is sealed off", () => {
    // Vertical wall from top to bottom at x = 2: no way through.
    const overrides: Record<string, number> = {};
    for (let y = 0; y < 5; y++) overrides[`2,${y}`] = 8;
    const detail = makeDetail(makeMap(5, 5, overrides));
    expect(findTilePath(detail, { x: 0, y: 0 }, { x: 4, y: 0 })).toBeNull();
  });

  it("never steps on tiles blocked by objects", () => {
    const detail = makeDetail(makeMap(5, 5), [
      makeObj({ id: 1, objectType: "rock", positionX: 1, positionY: 0 }),
      makeObj({ id: 2, objectType: "rock", positionX: 1, positionY: 1 }),
    ]);
    const blocked = collectBlockedTiles(detail.objects);
    const path = findTilePath(detail, { x: 0, y: 0 }, { x: 3, y: 0 })!;
    expect(path).not.toBeNull();
    for (const step of path) expect(blocked.has(key(step))).toBe(false);
    expect(path[path.length - 1]).toEqual({ x: 3, y: 0 });
  });
});

describe("findPathToInteractionTile", () => {
  it("returns [] when the player is already within interaction range", () => {
    const obj = makeObj({ objectType: "tree", positionX: 4, positionY: 4 });
    const detail = makeDetail(makeMap(7, 7), [obj]);
    const path = findPathToInteractionTile(detail, obj, { x: 4, y: 5 });
    expect(path).toEqual([]);
    // 1.5 tiles in a diagonal is still in range (hypot(1,1) = 1.414 <= 1.5).
    expect(findPathToInteractionTile(detail, obj, { x: 3, y: 5 })).toEqual([]);
  });

  it("walks to a reachable tile within range of the object", () => {
    const obj = makeObj({ objectType: "tree", positionX: 5, positionY: 5 });
    const detail = makeDetail(makeMap(8, 8), [obj]);
    const blocked = collectBlockedTiles(detail.objects);
    const path = findPathToInteractionTile(detail, obj, { x: 0, y: 0 })!;
    expect(path).not.toBeNull();
    expect(path.length).toBeGreaterThan(0);
    const last = path[path.length - 1];
    expect(Math.hypot(last.x - 5, last.y - 5)).toBeLessThanOrEqual(INTERACT_RANGE_TILES);
    for (const step of path) {
      expect(isTileWalkable(detail, step.x, step.y, blocked)).toBe(true);
    }
  });

  it("returns null when the object is walled off completely", () => {
    const obj = makeObj({ objectType: "npc", positionX: 4, positionY: 4 });
    // Diagonals count for interaction range (hypot(1,1) <= 1.5), so wall off
    // the full 8-tile ring around the NPC.
    const overrides: Record<string, number> = {};
    for (const [wx, wy] of [
      [3, 3],
      [4, 3],
      [5, 3],
      [3, 4],
      [5, 4],
      [3, 5],
      [4, 5],
      [5, 5],
    ]) {
      overrides[`${wx},${wy}`] = 8;
    }
    const detail = makeDetail(makeMap(9, 9, overrides), [obj]);
    expect(findPathToInteractionTile(detail, obj, { x: 0, y: 0 })).toBeNull();
  });

  it("approaches a building at its entrance and never paths through the footprint", () => {
    const building = makeObj({
      objectType: "building",
      positionX: 5,
      positionY: 5,
      interactionType: "enter_region",
    });
    const detail = makeDetail(makeMap(9, 9), [building]);
    const blocked = collectBlockedTiles(detail.objects);
    const path = findPathToInteractionTile(detail, building, { x: 1, y: 7 })!;
    expect(path).not.toBeNull();
    const last = path[path.length - 1];
    expect(Math.hypot(last.x - 5, last.y - 5)).toBeLessThanOrEqual(INTERACT_RANGE_TILES);
    for (const step of path) {
      expect(blocked.has(key(step))).toBe(false);
      expect(detail.map.tileData[step.y * 9 + step.x]).toBe(0);
    }
  });
});

describe("findObjectAtTile", () => {
  const book = makeObj({
    id: 1,
    objectType: "book",
    positionX: 2,
    positionY: 2,
    interactionType: "open_file",
  });
  const building = makeObj({
    id: 2,
    objectType: "building",
    positionX: 6,
    positionY: 6,
    interactionType: "enter_region",
    name: "Test Hall",
  });
  const detail = makeDetail(makeMap(10, 10), [book, building]);

  it("returns an exact-tile object", () => {
    expect(findObjectAtTile(detail, 2, 2)?.id).toBe(1);
  });

  it("returns the building for any tile of its 3x3 footprint", () => {
    for (const [x, y] of [
      [5, 4],
      [6, 4],
      [7, 4],
      [5, 5],
      [6, 6],
      [7, 6],
    ]) {
      expect(findObjectAtTile(detail, x, y)?.id).toBe(2);
    }
  });

  it("returns null outside every object", () => {
    expect(findObjectAtTile(detail, 0, 0)).toBeNull();
    expect(findObjectAtTile(detail, 6, 8)).toBeNull();
    expect(findObjectAtTile(detail, 8, 6)).toBeNull();
  });

  it("prefers a tile-exact object over a building footprint that overlaps it", () => {
    const overlapping = makeDetail(makeMap(10, 10), [
      building,
      makeObj({ id: 3, objectType: "sign", positionX: 6, positionY: 5, interactionType: "inspect" }),
    ]);
    expect(findObjectAtTile(overlapping, 6, 5)?.id).toBe(3);
    expect(findObjectAtTile(overlapping, 6, 4)?.id).toBe(2);
  });
});
