import { describe, expect, it } from "vitest";
import type { RegionDetail, WorldMapData, WorldObject } from "../src/contracts/types";
import {
  REGION_TUTORS,
  TUTOR_ID_BASE,
  isTutorObject,
  tutorForTheme,
  withRegionTutor,
} from "../src/lib/regionTutors";
import { isWalkableTileId } from "../src/game/tiles";

function interiorMap(width = 34, height = 24): WorldMapData {
  const tileData = new Array<number>(width * height).fill(6); // plank floor
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        tileData[y * width + x] = 8; // wall
      }
    }
  }
  return { id: 2, regionId: 7, width, height, tileData, seed: 1 };
}

function interior(theme = "observatory", objects: WorldObject[] = []): RegionDetail {
  return {
    region: {
      id: 7,
      name: "Mathematics Observatory",
      theme,
      description: "test",
      sourceEntryId: 3,
      mapId: 2,
      isOverworld: false,
      accentHue: 30,
    },
    map: interiorMap(),
    objects,
    subfolders: [],
    files: [],
  };
}

function overworld(): RegionDetail {
  const detail = interior("village");
  return {
    ...detail,
    region: { ...detail.region, id: 1, isOverworld: true, name: "Campus" },
  };
}

function display(id: number, x: number, y: number): WorldObject {
  return {
    id,
    regionId: 7,
    linkedEntryId: null,
    targetRegionId: null,
    objectType: "knowledge_display",
    name: "Topic Display",
    positionX: x,
    positionY: y,
    interactionType: "open_journal",
    subtitle: null,
    variant: null,
  };
}

describe("region tutors", () => {
  it("gives every theme a tutor with a name and a greeting", () => {
    for (const theme of Object.keys(REGION_TUTORS)) {
      const spec = tutorForTheme(theme);
      expect(spec.name.length).toBeGreaterThan(3);
      expect(spec.greeting.startsWith("*")).toBe(true);
    }
    expect(tutorForTheme("unknown-theme").theme).toBe("village");
  });

  it("adds one tutor NPC inside a region at a free walkable tile", () => {
    const detail = interior("observatory", [display(1, 17, 7)]);
    const next = withRegionTutor(detail);
    expect(next).not.toBe(detail);
    const tutors = next.objects.filter(isTutorObject);
    expect(tutors).toHaveLength(1);
    const tutor = tutors[0];
    expect(tutor.objectType).toBe("npc");
    expect(tutor.interactionType).toBe("open_tutor");
    expect(tutor.name).toBe(tutorForTheme("observatory").name);
    expect(tutor.variant).toBe("tutor:observatory");
    expect(tutor.id).toBeLessThanOrEqual(TUTOR_ID_BASE);
    expect(tutor.targetRegionId).toBeNull();
    const { width, tileData } = next.map;
    const tile = tileData[tutor.positionY * width + tutor.positionX];
    expect(isWalkableTileId(tile)).toBe(true);
    // Never lands on an existing object.
    expect(
      next.objects.some(
        (o) => o !== tutor && o.positionX === tutor.positionX && o.positionY === tutor.positionY,
      ),
    ).toBe(false);
  });

  it("is idempotent and leaves the overworld and input alone", () => {
    const detail = interior("archive");
    const once = withRegionTutor(detail);
    const twice = withRegionTutor(once);
    expect(twice).toBe(once);
    expect(detail.objects).toHaveLength(0);
    const world = overworld();
    expect(withRegionTutor(world)).toBe(world);
  });

  it("picks a different tutor per theme", () => {
    const names = new Set(
      ["observatory", "laboratory", "archive", "garden", "district", "village"].map(
        (theme) => tutorForTheme(theme).name,
      ),
    );
    expect(names.size).toBe(6);
  });

  it("gives every building theme a resident tutor on a walkable tile", () => {
    for (const theme of ["observatory", "laboratory", "archive", "garden", "district", "village"]) {
      const next = withRegionTutor(interior(theme, [display(1, 17, 7)]));
      const tutors = next.objects.filter(isTutorObject);
      expect(tutors, theme).toHaveLength(1);
      expect(tutors[0].name).toBe(tutorForTheme(theme).name);
      expect(tutors[0].interactionType).toBe("open_tutor");
      const tile = next.map.tileData[tutors[0].positionY * next.map.width + tutors[0].positionX];
      expect(isWalkableTileId(tile), theme).toBe(true);
    }
  });
});
