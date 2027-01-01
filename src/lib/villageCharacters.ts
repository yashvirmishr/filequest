/**
 * In-world Janitor and Clerk placement on the overworld.
 *
 * Their spawn positions are fixed, walkable plaza tiles chosen client-side so
 * they work with any generated overworld (mock or Rust) without touching the
 * backend world generator. If a preferred tile is occupied, the nearest free
 * walkable tile is chosen deterministically.
 */
import type { FsEntry, RegionDetail, WorldObject } from "../contracts/types";
import { isWalkableTileId } from "../game/tiles";

export type VillageCharacterKind = "janitor" | "clerk";

interface CharacterSpec {
  kind: VillageCharacterKind;
  id: number;
  name: string;
  subtitle: string;
  preferred: { x: number; y: number };
}

export const VILLAGE_CHARACTERS: readonly CharacterSpec[] = [
  {
    kind: "janitor",
    id: -9001,
    name: "Janitor Juniper",
    subtitle: "Keeps your library tidy — read-only, always",
    preferred: { x: 33, y: 29 },
  },
  {
    kind: "clerk",
    id: -9002,
    name: "Clerk Quill",
    subtitle: "Knows what to study next",
    preferred: { x: 40, y: 25 },
  },
];

function tileKey(x: number, y: number): string {
  return `${x},${y}`;
}

function occupiedTiles(objects: readonly WorldObject[]): Set<string> {
  const blocked = new Set<string>();
  for (const obj of objects) {
    if (obj.objectType === "building") {
      for (let dy = -2; dy <= 0; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          blocked.add(tileKey(obj.positionX + dx, obj.positionY + dy));
        }
      }
    } else {
      blocked.add(tileKey(obj.positionX, obj.positionY));
    }
  }
  return blocked;
}

function isFreeWalkable(
  detail: RegionDetail,
  x: number,
  y: number,
  occupied: ReadonlySet<string>,
): boolean {
  const { width, height, tileData } = detail.map;
  if (width <= 0 || height <= 0) return false;
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  const tile = tileData[y * width + x];
  if (typeof tile !== "number" || !isWalkableTileId(tile)) return false;
  if (occupied.has(tileKey(x, y))) return false;
  // Leave at least one adjacent tile open so the player can walk up and interact.
  const left = x - 1 >= 0 ? (tileData[y * width + (x - 1)] ?? 12) : 12;
  const below = y + 1 < height ? (tileData[(y + 1) * width + x] ?? 12) : 12;
  return isWalkableTileId(left) || isWalkableTileId(below);
}

/** Deterministically pick the nearest free walkable tile to a preferred spot. */
export function findFreeSpawnTile(
  detail: RegionDetail,
  preferred: { x: number; y: number },
  occupied: ReadonlySet<string>,
  maxRadius = 8,
): { x: number; y: number } | null {
  const offsets: Array<{ dx: number; dy: number; dist: number }> = [];
  for (let dy = -maxRadius; dy <= maxRadius; dy++) {
    for (let dx = -maxRadius; dx <= maxRadius; dx++) {
      offsets.push({ dx, dy, dist: Math.hypot(dx, dy) });
    }
  }
  offsets.sort((a, b) => a.dist - b.dist || a.dy - b.dy || a.dx - b.dx);
  for (const offset of offsets) {
    const x = preferred.x + offset.dx;
    const y = preferred.y + offset.dy;
    if (isFreeWalkable(detail, x, y, occupied)) return { x, y };
  }
  return null;
}

/** Identify Janitor/Clerk world objects by variant (or name as a fallback). */
export function characterKindForObject(
  obj: WorldObject,
): VillageCharacterKind | null {
  if (obj.objectType !== "npc") return null;
  const variant = (obj.variant ?? "").toLowerCase();
  const name = obj.name.toLowerCase();
  if (variant.includes("janitor") || name.includes("janitor")) return "janitor";
  if (variant.includes("clerk") || name.includes("clerk")) return "clerk";
  return null;
}

/**
 * Ensure the overworld contains the Janitor and Clerk. Never mutates the input
 * and never duplicates a character that is already present.
 */
export function withVillageCharacters(detail: RegionDetail): RegionDetail {
  if (!detail.region.isOverworld) return detail;
  const present = new Set<VillageCharacterKind>();
  for (const obj of detail.objects) {
    const kind = characterKindForObject(obj);
    if (kind) present.add(kind);
  }
  const occupied = occupiedTiles(detail.objects);
  const extra: WorldObject[] = [];
  for (const spec of VILLAGE_CHARACTERS) {
    if (present.has(spec.kind)) continue;
    const spot = findFreeSpawnTile(detail, spec.preferred, occupied);
    if (!spot) continue;
    occupied.add(tileKey(spot.x, spot.y));
    extra.push({
      id: spec.id,
      regionId: detail.region.id,
      linkedEntryId: null,
      targetRegionId: null,
      objectType: "npc",
      name: spec.name,
      positionX: spot.x,
      positionY: spot.y,
      // Existing interaction type; WorldScreen distinguishes them by `variant`.
      interactionType: "open_assistant",
      subtitle: spec.subtitle,
      variant: spec.kind,
    });
  }
  if (extra.length === 0) return detail;
  return { ...detail, objects: [...detail.objects, ...extra] };
}

/** Helpful for tests and catalog builders. */
export function isFileEntry(entry: FsEntry): boolean {
  return entry.entryType === "file";
}
