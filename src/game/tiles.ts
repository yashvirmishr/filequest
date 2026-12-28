/**
 * Tile / footprint helpers shared by the Phaser scenes.
 *
 * Anchor convention (see WorldScene header comment):
 *  - building: positionX/positionY is the ENTRANCE tile (bottom-centre of the
 *    3x3 footprint, which spans x-1..x+1 and y-2..y). The entrance tile itself
 *    is walkable.
 *  - every other object: positionX/positionY is the single tile it occupies.
 */
import { TILE_SIZE } from "../contracts/game";
import type { ObjectType, RegionDetail, WorldObject } from "../contracts/types";

/** Tile ids that block movement (water, wall, wall window, void). */
export const NON_WALKABLE_TILE_IDS: readonly number[] = [4, 8, 9, 12];

const NON_WALKABLE_SET: ReadonlySet<number> = new Set(NON_WALKABLE_TILE_IDS);

export function isWalkableTileId(id: number): boolean {
  return !NON_WALKABLE_SET.has(id);
}

/**
 * Object types whose tile is solid (blocks the player).
 * book / flower / portal / sign (and small decoration) do not block.
 */
export const BLOCKING_OBJECT_TYPES: ReadonlySet<ObjectType> = new Set<ObjectType>([
  "bookshelf",
  "cabinet",
  "rock",
  "tree",
  "noticeboard",
  "computer",
  "fountain",
  "npc",
  "study_desk",
  "shrine",
  "cabinet_virtual",
  "knowledge_display",
  "table",
  "chair",
  "plant",
  "lamp",
  "bed",
  "counter",
  "wardrobe",
  "shelf_decor",
  "stool",
]);

export interface TilePoint {
  x: number;
  y: number;
}

/** Buildings are 3x3 tiles; positionX/positionY is the bottom-centre entrance tile. */
export function getBuildingEntranceTile(obj: WorldObject): TilePoint {
  return { x: obj.positionX, y: obj.positionY };
}

/** Tile the player should be near to interact with this object. */
export function getInteractionTile(obj: WorldObject): TilePoint {
  if (obj.objectType === "building") return getBuildingEntranceTile(obj);
  return { x: obj.positionX, y: obj.positionY };
}

/** Solid tiles belonging to an object (empty for walk-over objects). */
export function getBlockedTiles(obj: WorldObject): TilePoint[] {
  if (obj.objectType === "building") {
    // Footprint spans x-1..x+1, y-2..y. Block the 3x2 tiles above the entrance
    // (y-2 and y-1); the bottom row (y) stays walkable so the player can stand
    // on the bottom-centre entrance tile (positionX, positionY).
    const tiles: TilePoint[] = [];
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        tiles.push({ x: obj.positionX - 1 + dx, y: obj.positionY - 2 + dy });
      }
    }
    return tiles;
  }
  if (BLOCKING_OBJECT_TYPES.has(obj.objectType)) {
    return [{ x: obj.positionX, y: obj.positionY }];
  }
  return [];
}

function tileKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function collectBlockedTiles(objects: readonly WorldObject[]): Set<string> {
  const blocked = new Set<string>();
  for (const obj of objects) {
    for (const t of getBlockedTiles(obj)) {
      blocked.add(tileKey(t.x, t.y));
    }
  }
  return blocked;
}

/**
 * Find a free walkable tile for the player to spawn on. Prefers the map centre
 * for the overworld and the tile just above the portal for interiors, then
 * breadth-first searches outwards for the closest walkable, non-solid tile.
 */
export function findSpawnTile(
  detail: RegionDetail,
  blockedTiles?: ReadonlySet<string>,
): TilePoint {
  const { width, height, tileData } = detail.map;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const blocked = blockedTiles ?? collectBlockedTiles(detail.objects);

  const tileAt = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 12;
    return tileData[y * w + x] ?? 0;
  };

  const isGood = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    return isWalkableTileId(tileAt(x, y)) && !blocked.has(tileKey(x, y));
  };

  let start: TilePoint = {
    x: Math.min(w - 1, Math.max(0, Math.floor(w / 2))),
    y: Math.min(h - 1, Math.max(0, Math.floor(h / 2))),
  };

  if (!detail.region.isOverworld) {
    const portal = detail.objects.find((o) => o.objectType === "portal");
    if (portal) {
      start = {
        x: Math.min(w - 1, Math.max(0, portal.positionX)),
        y: Math.min(h - 1, Math.max(0, portal.positionY - 1)),
      };
    }
  }

  const visited = new Set<string>([tileKey(start.x, start.y)]);
  const queue: TilePoint[] = [start];
  const neighbors: ReadonlyArray<TilePoint> = [
    { x: 0, y: 1 },
    { x: 0, y: -1 },
    { x: 1, y: 0 },
    { x: -1, y: 0 },
  ];

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (isGood(cur.x, cur.y)) return cur;
    for (const d of neighbors) {
      const nx = cur.x + d.x;
      const ny = cur.y + d.y;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const k = tileKey(nx, ny);
      if (visited.has(k)) continue;
      visited.add(k);
      queue.push({ x: nx, y: ny });
    }
  }

  // Last resort: scan for any free walkable tile.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (isGood(x, y)) return { x, y };
    }
  }
  return start;
}

/** Convert a tile coordinate to the pixel position of its centre. */
export function tileCenter(x: number, y: number): { x: number; y: number } {
  return { x: x * TILE_SIZE + TILE_SIZE / 2, y: y * TILE_SIZE + TILE_SIZE / 2 };
}

/** Chebyshev distance a tile may be from an object to interact with it. */
export const INTERACT_RANGE_TILES = 1.5;

function inBounds(detail: RegionDetail, x: number, y: number): boolean {
  const { width, height } = detail.map;
  return width > 0 && height > 0 && x >= 0 && y >= 0 && x < width && y < height;
}

/** True when a tile is inside the map, walkable terrain and not blocked by an object. */
export function isTileWalkable(
  detail: RegionDetail,
  x: number,
  y: number,
  blockedTiles: ReadonlySet<string>,
): boolean {
  if (!inBounds(detail, x, y)) return false;
  const id = detail.map.tileData[y * detail.map.width + x] ?? 0;
  if (!isWalkableTileId(id)) return false;
  return !blockedTiles.has(tileKey(x, y));
}

const NEIGHBOR_DELTAS: ReadonlyArray<TilePoint> = [
  { x: 0, y: 1 },
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: -1, y: 0 },
];

function reconstructPath(
  cameFrom: ReadonlyMap<string, string>,
  points: ReadonlyMap<string, TilePoint>,
  startKey: string,
  endKey: string,
): TilePoint[] {
  const path: TilePoint[] = [];
  let cursor = endKey;
  while (cursor !== startKey) {
    const point = points.get(cursor);
    if (!point) break;
    path.push(point);
    const parent = cameFrom.get(cursor);
    if (parent === undefined) break;
    cursor = parent;
  }
  return path.reverse();
}

/**
 * Breadth-first path over walkable tiles. Returns the tiles to step on after
 * `from` (including `to`), `[]` when already there, or `null` when unreachable.
 */
export function findTilePath(
  detail: RegionDetail,
  from: TilePoint,
  to: TilePoint,
  blockedTiles: ReadonlySet<string> = collectBlockedTiles(detail.objects),
): TilePoint[] | null {
  if (!inBounds(detail, to.x, to.y)) return null;
  if (!isTileWalkable(detail, to.x, to.y, blockedTiles)) return null;
  if (from.x === to.x && from.y === to.y) return [];

  const startKey = tileKey(from.x, from.y);
  const endKey = tileKey(to.x, to.y);
  const visited = new Set<string>([startKey]);
  const cameFrom = new Map<string, string>();
  const points = new Map<string, TilePoint>([[startKey, from]]);
  const queue: TilePoint[] = [from];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    const curKey = tileKey(cur.x, cur.y);
    for (const delta of NEIGHBOR_DELTAS) {
      const nx = cur.x + delta.x;
      const ny = cur.y + delta.y;
      if (!isTileWalkable(detail, nx, ny, blockedTiles)) continue;
      const nk = tileKey(nx, ny);
      if (visited.has(nk)) continue;
      visited.add(nk);
      cameFrom.set(nk, curKey);
      points.set(nk, { x: nx, y: ny });
      if (nk === endKey) {
        return reconstructPath(cameFrom, points, startKey, endKey);
      }
      queue.push({ x: nx, y: ny });
    }
  }
  return null;
}

/**
 * Find the shortest walkable path that brings the player within interaction
 * range of `obj`. Returns `[]` when already in range, or `null` if no reachable
 * tile is close enough.
 */
export function findPathToInteractionTile(
  detail: RegionDetail,
  obj: WorldObject,
  from: TilePoint,
  blockedTiles: ReadonlySet<string> = collectBlockedTiles(detail.objects),
): TilePoint[] | null {
  const goal = getInteractionTile(obj);
  const inRange = (t: TilePoint): boolean =>
    Math.hypot(t.x - goal.x, t.y - goal.y) <= INTERACT_RANGE_TILES;

  if (inRange(from) && isTileWalkable(detail, from.x, from.y, blockedTiles)) {
    return [];
  }

  const startKey = tileKey(from.x, from.y);
  const visited = new Set<string>([startKey]);
  const cameFrom = new Map<string, string>();
  const points = new Map<string, TilePoint>([[startKey, from]]);
  const queue: TilePoint[] = [from];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    const curKey = tileKey(cur.x, cur.y);
    for (const delta of NEIGHBOR_DELTAS) {
      const nx = cur.x + delta.x;
      const ny = cur.y + delta.y;
      if (!isTileWalkable(detail, nx, ny, blockedTiles)) continue;
      const nk = tileKey(nx, ny);
      if (visited.has(nk)) continue;
      visited.add(nk);
      cameFrom.set(nk, curKey);
      const next = { x: nx, y: ny };
      points.set(nk, next);
      if (inRange(next)) {
        return reconstructPath(cameFrom, points, startKey, nk);
      }
      queue.push(next);
    }
  }
  return null;
}

/**
 * Resolve a clicked tile to a world object. Exact-tile objects (books, signs,
 * desks...) win over a building footprint the tile might also belong to.
 */
export function findObjectAtTile(
  detail: RegionDetail,
  tileX: number,
  tileY: number,
): WorldObject | null {
  let building: WorldObject | null = null;
  for (const obj of detail.objects) {
    if (obj.objectType === "building") {
      // 3x3 footprint spans x-1..x+1, y-2..y with the entrance at positionX/Y.
      if (
        tileX >= obj.positionX - 1 &&
        tileX <= obj.positionX + 1 &&
        tileY >= obj.positionY - 2 &&
        tileY <= obj.positionY
      ) {
        building = obj;
      }
    } else if (obj.positionX === tileX && obj.positionY === tileY) {
      return obj;
    }
  }
  return building;
}
