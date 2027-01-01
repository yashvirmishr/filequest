// Validates public/assets/manifest.json against the files on disk and the game contracts.
// Run by `npm test` (before Vitest) and after any asset/emitter change:
//   node tools/validate_assets.mjs
//
// Checks (docs/WORLD_GEN_2.0_PLAN.md §3.3):
//  - required fields on every entry, unique ids, licence enum, required attribution for CC-BY-4.0
//  - PNG exists and declared width/height match the PNG header
//  - non-atlas sheets: frames * frameWidth == width, height == frameHeight, frameNames.length == frames
//  - atlas sheets: meta json exists, image matches, meta.size matches PNG, frame keys == frameNames
//  - animation blocks reference valid frame indices
//  - biomes subset of {campus, interior, meadow, autumn, lakeside, snowfield, *}
//  - OBJECT_FRAMES / BUILDING_FRAMES in src/contracts/game.ts stay inside the sheets
//  - world_assets.config.mjs cut-list agrees with the manifest (tile/building frame names,
//    prop specs, particle/waterfall frames)
//  - docs/ART_CREDITS.md lists every manifest sheet id

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import {
  TILES, BUILDINGS, PROPS, PARTICLES, WATERFALL,
  BASE_TERRAIN_FRAMES, BASE_BUILDING_FRAMES,
} from "./world_assets.config.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUB = resolve(ROOT, "public");
const errors = [];
const err = (m) => errors.push(m);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

const LICENCES = new Set(["CC0-1.0", "CC-BY-4.0", "Original-CC0"]);
const BIOMES = new Set(["campus", "interior", "meadow", "autumn", "lakeside", "snowfield", "*"]);
const REQUIRED = ["id", "file", "category", "width", "height", "frameWidth", "frameHeight", "frames", "frameNames", "tileset", "biomes", "animation", "collision", "source", "licence"];

const manifest = readJson(resolve(PUB, "assets/manifest.json"));
if (!Array.isArray(manifest) || manifest.length === 0) {
  console.error("manifest.json is not a non-empty array");
  process.exit(1);
}

const pngSize = (abs) => {
  const buf = readFileSync(abs);
  if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
};

const seen = new Set();
const entries = new Map();

for (const e of manifest) {
  const tag = `[${e && e.id ? e.id : "?"}]`;
  if (!isObj(e)) { err("manifest entry is not an object"); continue; }
  for (const k of REQUIRED) if (!(k in e)) err(`${tag} missing required field "${k}"`);
  if (typeof e.id !== "string" || !e.id) err(`${tag} id must be a non-empty string`);
  if (seen.has(e.id)) err(`${tag} duplicate id`);
  seen.add(e.id);
  entries.set(e.id, e);

  // licence
  const lics = Array.isArray(e.licence) ? e.licence : [e.licence];
  if (lics.length === 0) err(`${tag} licence is empty`);
  for (const l of lics) if (!LICENCES.has(l)) err(`${tag} unknown licence "${l}"`);
  if (lics.includes("CC-BY-4.0") && !(typeof e.attribution === "string" && e.attribution.trim())) err(`${tag} CC-BY-4.0 requires an attribution field`);

  // biomes
  if (!Array.isArray(e.biomes) || e.biomes.length === 0) err(`${tag} biomes must be a non-empty array`);
  else for (const b of e.biomes) if (!BIOMES.has(b)) err(`${tag} unknown biome "${b}"`);
  if (typeof e.tileset !== "string" || !e.tileset) err(`${tag} tileset must be a non-empty string`);
  if (typeof e.source !== "string" || !e.source.trim()) err(`${tag} source must be non-empty`);

  // collision shape
  if (!isObj(e.collision) || typeof e.collision.shape !== "string") err(`${tag} collision missing`);

  // file + png dims
  const abs = resolve(PUB, e.file);
  if (!existsSync(abs)) { err(`${tag} file not found: public/${e.file}`); continue; }
  const size = pngSize(abs);
  if (!size) { err(`${tag} not a PNG: public/${e.file}`); continue; }
  if (size.w !== e.width || size.h !== e.height) err(`${tag} declared ${e.width}x${e.height} but PNG is ${size.w}x${size.h}`);

  if (!Array.isArray(e.frameNames)) err(`${tag} frameNames must be an array`);
  else if (e.frameNames.length !== e.frames) err(`${tag} frameNames.length=${e.frameNames.length} != frames=${e.frames}`);

  if (e.atlas) {
    const metaAbs = resolve(PUB, e.atlas);
    if (!existsSync(metaAbs)) { err(`${tag} atlas meta not found: public/${e.atlas}`); continue; }
    let meta;
    try { meta = readJson(metaAbs); } catch (x) { err(`${tag} atlas meta is not valid JSON: ${x.message}`); continue; }
    if (!isObj(meta.meta) || !isObj(meta.frames)) { err(`${tag} atlas meta missing meta/frames`); continue; }
    if (meta.meta.image !== basename(e.file)) err(`${tag} atlas meta.image="${meta.meta.image}" != "${basename(e.file)}"`);
    if (!isObj(meta.meta.size) || meta.meta.size.w !== e.width || meta.meta.size.h !== e.height) err(`${tag} atlas meta.size does not match manifest/PNG`);
    const keys = Object.keys(meta.frames);
    if (keys.length !== e.frames) err(`${tag} atlas has ${keys.length} frames, manifest says ${e.frames}`);
    const keySet = new Set(keys);
    for (const n of (e.frameNames || [])) if (!keySet.has(n)) err(`${tag} frameName "${n}" missing from atlas`);
    for (const k of keys) {
      if (!(e.frameNames || []).includes(k)) err(`${tag} atlas frame "${k}" not listed in frameNames`);
      const f = meta.frames[k];
      const r = f && f.frame;
      if (!r || r.x < 0 || r.y < 0 || r.w <= 0 || r.h <= 0 || r.x + r.w > e.width || r.y + r.h > e.height) err(`${tag} atlas frame "${k}" rect out of bounds`);
    }
  } else {
    if (!(e.frameWidth > 0 && e.frameHeight > 0)) err(`${tag} frameWidth/frameHeight must be > 0`);
    else {
      // single-row sheets (terrain, buildings, objects) must be exact; grid sheets (player 4x4) may have spare cells
      if (e.width % e.frameWidth !== 0) err(`${tag} width=${e.width} is not a multiple of frameWidth=${e.frameWidth}`);
      if (e.height % e.frameHeight !== 0) err(`${tag} height=${e.height} is not a multiple of frameHeight=${e.frameHeight}`);
      const cap = Math.floor(e.width / e.frameWidth) * Math.floor(e.height / e.frameHeight);
      if (e.frames > cap) err(`${tag} frames=${e.frames} exceeds grid capacity ${cap}`);
    }
  }

  // animation
  if (e.animation !== null) {
    const a = e.animation;
    if (!isObj(a)) err(`${tag} animation must be null or an object`);
    else {
      if (!(typeof a.frameRate === "number" && a.frameRate > 0)) err(`${tag} animation.frameRate must be > 0`);
      if (!Number.isInteger(a.repeat)) err(`${tag} animation.repeat must be an integer`);
      if (!Array.isArray(a.frames) || a.frames.length === 0) err(`${tag} animation.frames must be a non-empty array`);
      else for (const i of a.frames) if (!Number.isInteger(i) || i < 0 || i >= e.frames) err(`${tag} animation frame ${i} out of range 0..${e.frames - 1}`);
    }
  }
}

// ---- world_assets.config.mjs agreement
const terrain = entries.get("terrain");
if (terrain) {
  if (terrain.frameNames.length !== BASE_TERRAIN_FRAMES + TILES.length) err(`[terrain] expected ${BASE_TERRAIN_FRAMES + TILES.length} frames, got ${terrain.frameNames.length}`);
  TILES.forEach((t, i) => {
    const idx = BASE_TERRAIN_FRAMES + i;
    if (terrain.frameNames[idx] !== t[0]) err(`[terrain] frame ${idx} is "${terrain.frameNames[idx]}", config says "${t[0]}"`);
  });
  const names = new Set();
  for (const n of terrain.frameNames) { if (names.has(n)) err(`[terrain] duplicate frameName "${n}"`); names.add(n); }
}
const buildings = entries.get("buildings");
if (buildings) {
  if (buildings.frameNames.length !== BASE_BUILDING_FRAMES + BUILDINGS.length) err(`[buildings] expected ${BASE_BUILDING_FRAMES + BUILDINGS.length} frames`);
  BUILDINGS.forEach((b, i) => {
    const idx = BASE_BUILDING_FRAMES + i;
    if (buildings.frameNames[idx] !== b[0]) err(`[buildings] frame ${idx} is "${buildings.frameNames[idx]}", config says "${b[0]}"`);
  });
}
const props = entries.get("props");
if (props) {
  PROPS.forEach((p, i) => { if (props.frameNames[i] !== p.n) err(`[props] frame ${i} is "${props.frameNames[i]}", config says "${p.n}"`); });
  const specs = props.propSpecs || {};
  for (const p of PROPS) {
    const s = specs[p.n];
    if (!s) { err(`[props] propSpecs missing "${p.n}"`); continue; }
    const solid = p.solid !== false;
    if (s.solid !== solid) err(`[props] "${p.n}" solid mismatch`);
    const foot = solid ? (p.foot || [1, 1]) : null;
    if (JSON.stringify(s.foot) !== JSON.stringify(foot)) err(`[props] "${p.n}" foot mismatch`);
    if (s.h !== p.h) err(`[props] "${p.n}" h mismatch`);
    if (solid && (!Array.isArray(foot) || foot.length !== 2 || foot[0] < 1 || foot[1] < 1 || foot[0] > 4 || foot[1] > 3)) err(`[props] "${p.n}" invalid footprint ${JSON.stringify(foot)}`);
  }
  for (const k of Object.keys(specs)) if (!PROPS.some((p) => p.n === k)) err(`[props] propSpecs has unknown "${k}"`);
  if (props.frames !== PROPS.length) err(`[props] frames=${props.frames} != ${PROPS.length}`);
}
const particles = entries.get("particles");
if (particles) {
  PARTICLES.forEach((p, i) => { if (particles.frameNames[i] !== p[0]) err(`[particles] frame ${i} mismatch`); });
}
const waterfall = entries.get("waterfall");
if (waterfall) {
  WATERFALL.frames.forEach((f, i) => { if (waterfall.frameNames[i] !== f[0]) err(`[waterfall] frame ${i} mismatch`); });
  if (!waterfall.animation || waterfall.animation.frameRate !== WATERFALL.fps) err("[waterfall] animation.frameRate must equal config fps");
}

// ---- contract frame maps in src/contracts/game.ts
const gameTs = readFileSync(resolve(ROOT, "src/contracts/game.ts"), "utf8");
const block = (name) => {
  const m = gameTs.match(new RegExp(`export const ${name}[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`));
  return m ? m[1] : null;
};
const checkFrames = (name, entryId) => {
  const b = block(name);
  if (b === null) { err(`src/contracts/game.ts: ${name} not found`); return; }
  const entry = entries.get(entryId);
  if (!entry) { err(`${name}: manifest entry "${entryId}" missing`); return; }
  for (const m of b.matchAll(/^\s*(\w+)\s*:\s*(\d+)\s*,?\s*$/gm)) {
    const key = m[1], idx = Number(m[2]);
    if (idx < 0 || idx >= entry.frames) err(`${name}.${key}=${idx} out of range for "${entryId}" (frames=${entry.frames})`);
  }
};
checkFrames("OBJECT_FRAMES", "objects");
checkFrames("BUILDING_FRAMES", "buildings");

// ---- ART_CREDITS agreement
const creditsPath = resolve(ROOT, "docs/ART_CREDITS.md");
if (!existsSync(creditsPath)) err("docs/ART_CREDITS.md missing");
else {
  const credits = readFileSync(creditsPath, "utf8");
  for (const e of manifest) {
    if (!credits.includes(e.id)) err(`docs/ART_CREDITS.md does not list manifest sheet "${e.id}"`);
    const lics = Array.isArray(e.licence) ? e.licence : [e.licence];
    for (const l of lics) if (!credits.includes(l)) err(`docs/ART_CREDITS.md does not mention licence ${l} (sheet ${e.id})`);
  }
}

if (errors.length) {
  console.error(`validate_assets: ${errors.length} error(s)`);
  for (const m of errors) console.error("  - " + m);
  process.exit(1);
}
console.log(`validate_assets: OK (${manifest.length} sheets, ${manifest.reduce((n, e) => n + e.frames, 0)} frames)`);
