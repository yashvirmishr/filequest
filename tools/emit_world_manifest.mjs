// Regenerates public/assets/manifest.json from the base manifest (produced by
// tools/process_assets.mjs) plus the world-gen-2 cut-list in tools/world_assets.config.mjs.
//
// Run order:  node tools/process_assets.mjs  ->  node tools/extract_world_assets.mjs  ->  node tools/emit_world_manifest.mjs
// The emitter is idempotent: base frame names/sources are always sliced back to
// BASE_TERRAIN_FRAMES / BASE_BUILDING_FRAMES before the appended frames are added.
//
// Schema (docs/WORLD_GEN_2.0_PLAN.md §3.3): every entry carries
//   id, file, category, width, height, frameWidth, frameHeight, frames, frameNames,
//   tileset, biomes, animation, collision, source, licence
// A sheet that mixes base CC0 frames with AI/programmatic originals lists
//   licence: ["CC0-1.0", "Original-CC0"]  (string for single-licence sheets).
// Atlas sheets (variable frame sizes) set frameWidth/frameHeight to 0 and add
//   atlas: "<meta json>", atlasMeta: { app, imageSize }  plus their own specs.

import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RAW_DIR, SHEETS, TILES, BUILDINGS, PROPS, PARTICLES, WATERFALL,
  BASE_TERRAIN_FRAMES, BASE_BUILDING_FRAMES, AI_SOURCE_PREFIX,
} from "./world_assets.config.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = resolve(ROOT, "public/assets/manifest.json");
const SPRITES = resolve(ROOT, "public/assets/sprites");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const RAW_FILES = readdirSync(resolve(ROOT, RAW_DIR));
const rawName = (sheetKey) => {
  const sub = SHEETS[sheetKey];
  if (!sub) throw new Error("unknown sheet key " + sheetKey);
  const hit = RAW_FILES.find((f) => f.toLowerCase().includes(sub.toLowerCase()));
  return hit || sub;
};
const aiSource = (uses) => {
  // uses: [{ sheet, what }] -> grouped provenance string
  const bySheet = new Map();
  for (const u of uses) {
    if (!bySheet.has(u.sheet)) bySheet.set(u.sheet, []);
    bySheet.get(u.sheet).push(u.what);
  }
  return [...bySheet.entries()]
    .map(([sheet, whats]) => `${AI_SOURCE_PREFIX} raw:${rawName(sheet)} (frames: ${whats.join(", ")})`)
    .join("; ");
};
const atlasMeta = (file) => {
  const j = readJson(resolve(SPRITES, file));
  const m = j.meta || {};
  return { frames: Object.keys(j.frames), meta: { app: m.app, size: m.size } };
};

const base = readJson(MANIFEST);
const byId = (id) => {
  const e = base.find((x) => x.id === id);
  if (!e) throw new Error("base manifest missing entry: " + id);
  return e;
};

// ---------------------------------------------------------------- terrain
{
  const e = byId("terrain");
  const baseNames = e.frameNames.slice(0, BASE_TERRAIN_FRAMES);
  const baseSource = e.source.split("; world-gen-2 appended")[0];
  const tileNames = TILES.map((t) => t[0]);
  if (tileNames.length !== 34) throw new Error("expected 34 appended tiles, got " + tileNames.length);
  const width = (BASE_TERRAIN_FRAMES + tileNames.length) * 16;
  Object.assign(e, {
    width,
    frames: baseNames.length + tileNames.length,
    frameNames: [...baseNames, ...tileNames],
    tileset: "terrain",
    biomes: ["campus", "meadow", "autumn", "lakeside", "snowfield"],
    animation: null,
    tileRoles: {
      shared: { water: 4, sand: 5, grass: 0, grassAlt: 1, path: 2, pathAlt: 3, pathAlt2: 15, grassTufts: 13, grassPebbles: 14, stoneEdge: 53, sandEdge: 54, bridgeH: 55, bridgeV: 56 },
      campus: { grass: [0, 1, 13, 14], path: [2, 3, 15], paving: [48, 49, 50, 51, 52], pavingAccent: [45, 47], edge: [53, 54] },
      meadow: { grass: [0, 1, 23, 24], flowers: [25, 26], path: [2, 3, 15, 27, 28], edge: [53, 54] },
      autumn: { grass: [29, 30], litter: [31, 32], path: [33, 34], edge: [53] },
      lakeside: { grass: [35, 36], flowers: [37], sand: [5, 38, 39], cobble: [40], edge: [54], bridge: [55, 56] },
      snowfield: { snow: [41, 42, 43, 44], ice: [45], cobble: [46, 47], edge: [53] },
    },
    source: baseSource + "; world-gen-2 appended frames 23-56 cropped, alpha-cut, palette-quantised and packed by tools/extract_world_assets.mjs from: " +
      aiSource(TILES.map((t, i) => ({ sheet: t[1], what: `${23 + i}:${t[0]}` }))),
    licence: ["CC0-1.0", "Original-CC0"],
  });
}

// ---------------------------------------------------------------- buildings
{
  const e = byId("buildings");
  const baseNames = e.frameNames.slice(0, BASE_BUILDING_FRAMES);
  const baseSource = e.source.split("; world-gen-2 appended")[0];
  const names = BUILDINGS.map((b) => b[0]);
  Object.assign(e, {
    width: (BASE_BUILDING_FRAMES + names.length) * 48,
    frames: baseNames.length + names.length,
    frameNames: [...baseNames, ...names],
    tileset: "buildings",
    biomes: ["campus"],
    animation: null,
    source: baseSource + "; world-gen-2 appended frames 6-15 (48x48, bottom-centre fitted) cropped and palette-quantised by tools/extract_world_assets.mjs from: " +
      aiSource(BUILDINGS.map((b, i) => ({ sheet: b[1], what: `${BASE_BUILDING_FRAMES + i}:${b[0]}` }))),
    licence: ["CC0-1.0", "Original-CC0"],
  });
}

// ---------------------------------------------------------------- existing sheets: schema fields
{
  const water = byId("water");
  Object.assign(water, {
    tileset: "water",
    biomes: ["*"],
    animation: { frameRate: 5, repeat: -1, frames: [0, 1, 2, 3] },
  });
  const player = byId("player");
  Object.assign(player, { tileset: "player", biomes: ["*"], animation: null });
  const objects = byId("objects");
  Object.assign(objects, { tileset: "objects", biomes: ["*"], animation: null });
  const terrain = byId("terrain");
  const buildings = byId("buildings");
  // keep key order stable-ish
  void terrain; void buildings;
}

// ---------------------------------------------------------------- props atlas
const propSpecs = {};
for (const p of PROPS) {
  const solid = p.solid !== false;
  const foot = solid ? (p.foot || [1, 1]) : null;
  propSpecs[p.n] = { solid, foot, h: p.h, ...(p.w ? { w: p.w } : {}) };
}
const propsAtlas = atlasMeta("props.json");
{
  const entry = {
    id: "props",
    file: "assets/sprites/props.png",
    atlas: "assets/sprites/props.json",
    category: "prop",
    tileset: "props",
    biomes: ["*"],
    width: propsAtlas.meta.size.w,
    height: propsAtlas.meta.size.h,
    frameWidth: 0,
    frameHeight: 0,
    frames: PROPS.length,
    frameNames: PROPS.map((p) => p.n),
    animation: null,
    anchor: "bottom-centre",
    propSpecs,
    collision: { shape: "none", width: 0, height: 0, offsetX: 0, offsetY: 0 },
    source: "cropped from raw AI sheets, alpha-cut, scale-normalised to logical pixel heights and palette-quantised by tools/extract_world_assets.mjs from: " +
      aiSource(PROPS.map((p) => ({ sheet: p.s, what: p.n }))),
    licence: "Original-CC0",
  };
  const idx = base.findIndex((x) => x.id === "props");
  if (idx >= 0) base[idx] = entry; else base.push(entry);
}

// ---------------------------------------------------------------- particles atlas
const PARTICLE_GROUPS = {};
for (const [name] of PARTICLES) {
  const g = name.replace(/_\d+$/, "");
  if (!PARTICLE_GROUPS[g]) PARTICLE_GROUPS[g] = [];
  PARTICLE_GROUPS[g].push(name);
}
{
  const a = atlasMeta("particles.json");
  const entry = {
    id: "particles",
    file: "assets/sprites/particles.png",
    atlas: "assets/sprites/particles.json",
    category: "particles",
    tileset: "particles",
    biomes: ["*"],
    width: a.meta.size.w,
    height: a.meta.size.h,
    frameWidth: 12,
    frameHeight: 12,
    frames: PARTICLES.length,
    frameNames: PARTICLES.map((p) => p[0]),
    groups: PARTICLE_GROUPS,
    animation: null,
    anchor: "centre",
    collision: { shape: "none", width: 0, height: 0, offsetX: 0, offsetY: 0 },
    source: "ambient particle sprites (fireflies, leaves, petals, snow, sparkles) cropped and quantised by tools/extract_world_assets.mjs from: " +
      aiSource(PARTICLES.map((p) => ({ sheet: p[1], what: p[0] }))),
    licence: "Original-CC0",
  };
  const idx = base.findIndex((x) => x.id === "particles");
  if (idx >= 0) base[idx] = entry; else base.push(entry);
}

// ---------------------------------------------------------------- waterfall atlas
{
  const a = atlasMeta("waterfall.json");
  const entry = {
    id: "waterfall",
    file: "assets/sprites/waterfall.png",
    atlas: "assets/sprites/waterfall.json",
    category: "prop",
    tileset: "waterfall",
    biomes: ["lakeside", "autumn", "meadow"],
    width: a.meta.size.w,
    height: a.meta.size.h,
    frameWidth: WATERFALL.cellW,
    frameHeight: WATERFALL.cellH,
    frames: WATERFALL.frames.length,
    frameNames: WATERFALL.frames.map((f) => f[0]),
    animation: { frameRate: WATERFALL.fps, repeat: -1, frames: WATERFALL.frames.map((_, i) => i) },
    anchor: "bottom-centre",
    collision: { shape: "none", width: 0, height: 0, offsetX: 0, offsetY: 0 },
    source: "5-frame animated cliff waterfall cropped from: " +
      aiSource(WATERFALL.frames.map((f) => ({ sheet: f[1], what: f[0] }))),
    licence: "Original-CC0",
  };
  const idx = base.findIndex((x) => x.id === "waterfall");
  if (idx >= 0) base[idx] = entry; else base.push(entry);
}

// ---------------------------------------------------------------- write
// Reorder keys on the base entries so schema fields sit next to the frame info.
const ordered = base.map((e) => {
  const out = {};
  const head = ["id", "file", "atlas", "category", "width", "height", "frameWidth", "frameHeight", "frames", "frameNames", "tileset", "biomes", "animation"];
  for (const k of head) if (k in e) out[k] = e[k];
  for (const k of Object.keys(e)) if (!(k in out)) out[k] = e[k];
  return out;
});
writeFileSync(MANIFEST, JSON.stringify(ordered, null, 2) + "\n");
console.log("wrote manifest: " + ordered.length + " entries");
for (const e of ordered) console.log("  " + e.id + ": " + e.width + "x" + e.height + " frames=" + e.frames + " licence=" + JSON.stringify(e.licence));
