import type { ObjectType, RegionDetail, WorldObject } from "../contracts/types";
import { decorEquipped } from "./shop";

/**
 * Adds the player's equipped village decor (from the shop) to the overworld
 * detail as purely decorative objects. Never mutates the input detail.
 */
export function withVillageDecor(detail: RegionDetail): RegionDetail {
  if (!detail.region.isOverworld) return detail;

  const occupied = new Set(detail.objects.map((o) => `${o.positionX},${o.positionY}`));
  const extra: WorldObject[] = [];
  let nextId = -1;

  const add = (type: ObjectType, x: number, y: number, name: string) => {
    const key = `${x},${y}`;
    if (occupied.has(key)) return;
    occupied.add(key);
    extra.push({
      id: nextId--,
      regionId: detail.region.id,
      linkedEntryId: null,
      targetRegionId: null,
      objectType: type,
      name,
      positionX: x,
      positionY: y,
      interactionType: "decor",
      subtitle: null,
      variant: null,
    });
  };

  if (decorEquipped("decor-lanterns")) {
    for (const [x, y] of [
      [16, 12],
      [24, 12],
      [16, 16],
      [24, 16],
      [20, 18],
    ] as const) {
      add("lantern", x, y, "Plaza Lantern");
    }
  }
  if (decorEquipped("decor-flowers")) {
    for (const [x, y] of [
      [17, 12],
      [23, 12],
      [17, 16],
      [23, 16],
      [14, 14],
      [26, 14],
    ] as const) {
      add("flower", x, y, "Window Flower");
    }
  }
  if (decorEquipped("decor-fountain")) {
    add("fountain", 20, 12, "Singing Fountain");
  }

  if (extra.length === 0) return detail;
  return { ...detail, objects: [...detail.objects, ...extra] };
}
