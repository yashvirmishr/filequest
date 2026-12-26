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
