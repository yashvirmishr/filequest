import type { KnowledgeDisplay, ObjectType, RegionDetail, WorldObject } from "./types";

/**
 * Contract between the React shell and the Phaser game engine.
 *
 * React owns: all UI panels, modal overlays (search, preview, map pause), and the
 *  data (WorldState / RegionDetail) fetched from Rust.
 * Phaser owns: rendering the current map, player movement/collision, camera, and
 *  emitting semantic events (interact / enter region / exit region / hotkeys).
 */

export const TILE_SIZE = 16;

/** Asset keys registered in the Phaser boot scene. Must match public/assets/manifest.json. */
export const ASSET_KEYS = {
  terrain: "terrain", // spritesheet 16x16, frames = tile ids (57 frames)
  water: "water", // animated water spritesheet 16x16, 4 frames
  player: "player", // spritesheet 16x24, 4 dirs x 4 frames (down, left, right, up)
  buildings: "buildings", // spritesheet 48x48, one frame per region theme
  objects: "objects", // spritesheet 16x16, one frame per ObjectType
  props: "props", // TexturePacker atlas of world props (trees, rocks, lanterns…)
  particles: "particles", // 12x12 atlas of ambient particle sprites
  waterfall: "waterfall", // animated waterfall landmark, 56x72 x 5 frames
} as const;

/** Frame index inside `buildings` for each region theme. */
export const BUILDING_FRAMES: Record<string, number> = {
  observatory: 0,
  laboratory: 1,
  archive: 2,
  district: 3,
  garden: 4,
  village: 5,
  generic: 5,
};

/** Frame index inside `objects` for each object type. */
export const OBJECT_FRAMES: Record<ObjectType, number> = {
  building: 0,
  portal: 5,
  bookshelf: 1,
  cabinet: 1,
  book: 2,
  noticeboard: 3,
  computer: 4,
  tree: 6,
  bush: 7,
  rock: 8,
  lantern: 9,
  fountain: 10,
  sign: 11,
  flower: 12,
  bench: 13,
  // v0.2.0 additions (objects.png has 18 frames = 288x16)
  npc: 14,
  study_desk: 15,
  shrine: 16,
  cabinet_virtual: 17,
  // v0.4.0 knowledge loop: the board itself is drawn by WorldScene over this frame.
  knowledge_display: 3,
  // v0.5.0 cozy interior furniture kit (objects.png has 28 frames = 448x16)
  table: 18,
  chair: 19,
  plant: 20,
  lamp: 21,
  bed: 22,
  counter: 23,
  wardrobe: 24,
  painting: 25,
  shelf_decor: 26,
  stool: 27,
  // v0.5.0: a subfolder is a room, so it gets a door (wardrobe-style sprite).
  door: 24,
};

export type ZoneKind = "overworld" | "region";

export interface ZoneRef {
  kind: ZoneKind;
  regionId: number;
}

/** Events emitted by the game. React subscribes via PhaserGame's `onEvent` prop. */
export type GameEvent =
  | { type: "ready" }
  | { type: "interact"; object: WorldObject }
  /** Player stepped on a building/portal that triggers a scene change. */
  | { type: "enter_region"; regionId: number }
  | { type: "exit_region" }
  | { type: "zone_changed"; zone: ZoneRef }
  | { type: "hotkey"; key: "search" | "map" | "pause" }
  | { type: "player_moved"; tileX: number; tileY: number }
  | { type: "error"; message: string };

/** Imperative handle React uses to drive the game. */
export interface GameController {
  /** Replace the currently displayed map with fresh data from Rust (no scene restart). */
  loadDetail(detail: RegionDetail): void;
  /** Switch the displayed zone. Used when entering/leaving a region programmatically. */
  setZone(zone: ZoneRef, detail: RegionDetail): void;
  /** Current player tile position (for debugging / persistence). */
  getPlayerTile(): { x: number; y: number } | null;
  /** Pause/resume input (e.g. when a modal is open). */
  setInputEnabled(enabled: boolean): void;
  /** Pulse/highlight the object linked to a filesystem entry. Returns false if not on this map. */
  highlightEntry(entryId: number): boolean;
  /** Remove any active highlight. */
  clearHighlight(): void;
  /** Topic slots shown on the current building's knowledge_display (null clears it). */
  setKnowledgeDisplay(display: KnowledgeDisplay | null): void;
  /** Which village NPCs are out working a task (drives walk + dust). */
  setNpcActivity(activity: { janitor: boolean; clerk: boolean }): void;
  destroy(): void;
}
