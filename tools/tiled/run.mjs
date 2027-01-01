#!/usr/bin/env node
/*
 * FileQuest - Tiled world experiment runner (EXPERIMENT ONLY).
 *
 * Usage:
 *   node tools/tiled/run.mjs                 # generate out/overworld.tmj + out/overworld.png
 *   node tools/tiled/run.mjs --no-preview    # skip the PNG preview
 *   node tools/tiled/run.mjs --preview-scale 1
 *
 * Locating Tiled:
 *   TILED_EXE   full path to tiled.exe (preferred)
 *   TILED_HOME  folder that contains tiled.exe
 *   PATH        tiled.exe on PATH
 *   fallback    <temp>/opencode/tiled/v11/PFiles/Tiled/tiled.exe (local dev extract)
 *
 * Use Tiled 1.11.2. Tiled 1.12.2's CLI scripting (-e) crashes in Qt6Qml.dll on
 * this machine; tmxrasterizer.exe from the same 1.11.2 folder renders previews.
 *
 * Tiled's script engine gives no console and exits 0 even when a script throws,
 * so this runner always checks that the output files were actually rewritten
 * and validates the map JSON before reporting success.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const OUT = join(HERE, "out");
const MAP_FILE = join(OUT, "overworld.tmj");
const PREVIEW_FILE = join(OUT, "overworld.png");
const GENERATOR = join(HERE, "generate_overworld.js");
const LAUNCHER = join(OUT, "_launcher.js");

const EXPECT_W = 144;
const EXPECT_H = 104;
const EXPECT_TILE = 16;
const EXPECT_TILESETS = [
  { name: "terrain", firstgid: 1, image: "public/assets/tiles/terrain.png", tiles: 23, tileW: 16, tileH: 16 },
  { name: "biome_extra", firstgid: 24, image: "tools/tiled/assets/biome_extra.png", tiles: 16, tileW: 16, tileH: 16 },
  { name: "objects", firstgid: 40, image: "public/assets/sprites/objects.png", tiles: 28, tileW: 16, tileH: 16 },
  { name: "buildings", firstgid: 68, image: "public/assets/sprites/buildings.png", tiles: 6, tileW: 48, tileH: 48 }
];
const EXPECT_LAYERS = ["Ground", "Paths", "Props", "Landmarks"];
const EXPECT_BUILDINGS = 16;
const EXPECT_MARKERS = { player_spawn: 1, plaza_center: 1, district: 4 };

function parseArgs(argv) {
  const opts = { preview: true, previewScale: 1, retries: 3, pauseMs: 400 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-preview") opts.preview = false;
    else if (a === "--preview-scale") opts.previewScale = Number(argv[++i]) || 1;
    else if (a === "--retries") opts.retries = Number(argv[++i]) || 3;
    else if (a === "--help" || a === "-h") {
      console.log("usage: node tools/tiled/run.mjs [--no-preview] [--preview-scale N] [--retries N]");
      process.exit(0);
    } else {
      throw new Error("unknown argument: " + a);
    }
  }
  return opts;
}

function toForwardSlashes(p) {
  return p.replace(/\\/g, "/");
}

function findTiled() {
  const candidates = [];
  if (process.env.TILED_EXE) candidates.push(process.env.TILED_EXE);
  if (process.env.TILED_HOME) candidates.push(join(process.env.TILED_HOME, "tiled.exe"));
  const local = join(tmpdir(), "opencode", "tiled", "v11", "PFiles", "Tiled", "tiled.exe");
  candidates.push(local);
  for (const c of candidates) {
    if (c && existsSync(c)) return resolve(c);
  }
  // PATH lookup: let the shell resolve it once.
  const probe = spawnSync("where.exe", ["tiled.exe"], { encoding: "utf8" });
  if (probe.status === 0) {
    const first = probe.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && existsSync(first)) return first;
  }
  throw new Error(
    "tiled.exe not found. Set TILED_EXE to the Tiled 1.11.2 tiled.exe, or TILED_HOME to its folder. " +
    "Do not use Tiled 1.12.2: its CLI scripting crashes in Qt6Qml.dll."
  );
}

function versionOf(tiledExe) {
  // Tiled is a GUI binary; --version may pop a dialog on some builds, so read
  // the folder name / adjacent files instead of executing it.
  const dir = dirname(tiledExe);
  let txt = "";
  try { txt = readFileSync(join(dir, "..", "LICENSE.GPL"), "utf8").slice(0, 200); } catch { /* optional */ }
  try {
    const entries = spawnSync("powershell.exe", ["-NoProfile", "-Command",
      `(Get-Item '${tiledExe.replace(/'/g, "''")}').VersionInfo.ProductVersion`
    ], { encoding: "utf8" });
    if (entries.status === 0) {
      const v = entries.stdout.trim();
      if (v) return v;
    }
  } catch { /* ignore */ }
  return "unknown";
}

function readGenerator() {
  const src = readFileSync(GENERATOR, "utf8");
  if (/\bimport\b/.test(src)) {
    throw new Error("generate_overworld.js must not use import statements (Tiled scripting has no module loader).");
  }
  const prelude =
    "// AUTO-GENERATED launcher. Edit tools/tiled/generate_overworld.js instead.\n" +
    'var FQ_ROOT = "' + toForwardSlashes(ROOT) + '";\n' +
    'var FQ_OUT = "' + toForwardSlashes(OUT) + '";\n';
  return prelude + src;
}

function runTiledOnce(tiledExe, retries, pauseMs) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(LAUNCHER, readGenerator(), "utf8");
  // Never trust an old output file: delete it so a silent script abort is detected.
  if (existsSync(MAP_FILE)) rmSync(MAP_FILE);
  const before = existsSync(PREVIEW_FILE) ? statSync(PREVIEW_FILE).mtimeMs : 0;

  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    // Back-to-back launches race against Tiled's shutdown; pause before each run.
    sleepMs(pauseMs);
    const res = spawnSync(tiledExe, ["-e", LAUNCHER], {
      cwd: OUT,
      windowsHide: true,
      timeout: 120000,
      encoding: "utf8"
    });
    // Tiled may keep running for a moment after the launcher edit returns.
    sleepMs(600);
    if (existsSync(MAP_FILE) && statSync(MAP_FILE).size > 0) {
      return { attempts: attempt, exitCode: res.status, signal: res.signal, stderr: (res.stderr || "").trim() };
    }
    if (attempt <= retries) {
      console.warn(`[run] attempt ${attempt}: Tiled did not write overworld.tmj (exit ${res.status}); retrying after pause...`);
      sleepMs(pauseMs * 2);
    }
  }
  throw new Error(
    "Tiled ran but out/overworld.tmj was not written. Tiled's scripting engine stops silently at the first " +
    "runtime error and still exits 0. Run with a debugger or bisect generate_overworld.js; see tools/tiled/README.md."
  );
}

function sleepMs(ms) {
  // Synchronous sleep without blocking on Windows timers: Atomics.wait on a SharedArrayBuffer.
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, ms);
}

function decodeLayerData(layer) {
  if (layer.type !== "tilelayer") return null;
  if (layer.encoding === "base64" && (layer.compression === "zlib" || layer.compression === "" || layer.compression === undefined)) {
    const raw = Buffer.from(layer.data, "base64");
    const bytes = layer.compression === "zlib" ? inflateSync(raw) : raw;
    if (bytes.length !== layer.width * layer.height * 4) {
      throw new Error(`layer ${layer.name}: decoded ${bytes.length} bytes, expected ${layer.width * layer.height * 4}`);
    }
    return new Uint32Array(bytes.buffer, bytes.byteOffset, layer.width * layer.height);
  }
  throw new Error(`layer ${layer.name}: unsupported encoding ${layer.encoding}/${layer.compression}`);
}

function validateMap(map) {
  const problems = [];
  const note = (m) => problems.push(m);

  if (map.orientation !== "orthogonal") note("orientation is not orthogonal");
  if (map.infinite) note("map is infinite; expected fixed size");
  if (map.width !== EXPECT_W || map.height !== EXPECT_H) note(`size ${map.width}x${map.height}, expected ${EXPECT_W}x${EXPECT_H}`);
  if (map.tilewidth !== EXPECT_TILE || map.tileheight !== EXPECT_TILE) note("tile size is not 16x16");

  const props = map.properties || [];
  const propMap = Object.fromEntries(props.map((p) => [p.name, p.value]));
  const expectProps = {
    fq_experiment: "tiled-world-v1",
    fq_simulated: true,
    fq_scale: 2,
    fq_width: EXPECT_W,
    fq_height: EXPECT_H,
    fq_seed: 20260107,
    fq_mirrors_layout: "8",
    fq_generator: "tools/tiled/generate_overworld.js"
  };
  for (const [k, v] of Object.entries(expectProps)) {
    if (propMap[k] !== v) note(`property ${k} = ${JSON.stringify(propMap[k])}, expected ${JSON.stringify(v)}`);
  }

  const tilesets = map.tilesets || [];
  if (tilesets.length !== EXPECT_TILESETS.length) note(`${tilesets.length} tilesets, expected ${EXPECT_TILESETS.length}`);
  const ranges = [];
  for (let i = 0; i < EXPECT_TILESETS.length; i++) {
    const want = EXPECT_TILESETS[i];
    const got = tilesets[i];
    if (!got) continue;
    if (got.firstgid !== want.firstgid) note(`tileset #${i} firstgid ${got.firstgid}, expected ${want.firstgid}`);
    if (got.name !== want.name) note(`tileset #${i} name ${got.name}, expected ${want.name}`);
    if (got.tilewidth !== want.tileW || got.tileheight !== want.tileH) note(`tileset ${want.name} tile size mismatch`);
    if (typeof got.source === "string") note(`tileset ${want.name} is external (${got.source}); experiment embeds tilesets`);
    if (!got.image) note(`tileset ${want.name} has no inline image`);
    else {
      const imgPath = resolve(OUT, got.image);
      if (!existsSync(imgPath)) note(`tileset ${want.name} image missing: ${imgPath}`);
      const rel = toForwardSlashes(got.image);
      const wantRel = relative(OUT, join(ROOT, want.image));
      if (rel !== toForwardSlashes(wantRel)) note(`tileset ${want.name} image path ${rel}, expected ${toForwardSlashes(wantRel)}`);
    }
    const tc = got.tilecount ?? Math.floor((got.imagewidth || 0) / got.tilewidth) * Math.floor((got.imageheight || 0) / got.tileheight);
    if (tc !== want.tiles) note(`tileset ${want.name} has ${tc} tiles, expected ${want.tiles}`);
    ranges.push({ name: want.name, lo: want.firstgid, hi: want.firstgid + want.tiles - 1 });
  }
  if (ranges.length === EXPECT_TILESETS.length) {
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i].lo <= ranges[i - 1].hi) note(`tileset gid ranges overlap: ${ranges[i - 1].name}/${ranges[i].name}`);
    }
  }
  const maxGid = ranges.length ? ranges[ranges.length - 1].hi : 0;

  const layers = map.layers || [];
  if (layers.map((l) => l.name).join(",") !== EXPECT_LAYERS.join(",")) {
    note(`layers are [${layers.map((l) => l.name).join(", ")}], expected [${EXPECT_LAYERS.join(", ")}]`);
  }
  const counts = {};
  for (const layer of layers) {
    if (layer.type === "tilelayer") {
      if (layer.width !== EXPECT_W || layer.height !== EXPECT_H) note(`layer ${layer.name} size ${layer.width}x${layer.height}`);
      let data;
      try { data = decodeLayerData(layer); } catch (e) { note(String(e.message || e)); continue; }
      let filled = 0;
      let bad = 0;
      for (let i = 0; i < data.length; i++) {
        const g = data[i];
        if (g === 0) continue;
        filled++;
        if (g > maxGid) bad++;
      }
      counts[layer.name] = filled;
      if (bad) note(`layer ${layer.name}: ${bad} gids above max ${maxGid}`);
      if (filled === 0) note(`layer ${layer.name} is empty`);
      if (layer.name === "Ground") {
        const expectMin = Math.min(ranges[0].lo, ranges[1].lo);
        let outside = 0;
        for (let i = 0; i < data.length; i++) {
          const g = data[i];
          if (g === 0) { outside++; continue; }
          const okTerrain = g >= ranges[0].lo && g <= ranges[0].hi;
          const okExtra = g >= ranges[1].lo && g <= ranges[1].hi;
          if (!okTerrain && !okExtra) outside++;
        }
        if (outside) note(`Ground layer has ${outside} tiles outside terrain/biome_extra`);
        void expectMin;
      }
      if (layer.name === "Props") {
        let outside = 0;
        for (let i = 0; i < data.length; i++) {
          const g = data[i];
          if (g === 0) continue;
          if (!(g >= ranges[2].lo && g <= ranges[2].hi)) outside++;
        }
        if (outside) note(`Props layer has ${outside} tiles outside objects`);
      }
    } else if (layer.type === "objectgroup") {
      const objs = layer.objects || [];
      const buildings = objs.filter((o) => o.name && o.gid !== undefined && (o.properties || []).some((p) => p.name === "kind" && p.value === "building"));
      const markers = { player_spawn: 0, plaza_center: 0, district: 0 };
      for (const o of objs) {
        if ((o.properties || []).some((p) => p.name === "kind" && p.value === "spawn")) markers.player_spawn++;
        if ((o.properties || []).some((p) => p.name === "kind" && p.value === "plaza")) markers.plaza_center++;
        if ((o.properties || []).some((p) => p.name === "kind" && p.value === "district")) markers.district++;
      }
      if (buildings.length !== EXPECT_BUILDINGS) note(`${buildings.length} building objects, expected ${EXPECT_BUILDINGS}`);
      for (const b of buildings) {
        if (b.width !== 48 || b.height !== 48) note(`building ${b.name} is ${b.width}x${b.height}, expected 48x48`);
        if (b.gid < ranges[3].lo || b.gid > ranges[3].hi) note(`building ${b.name} gid ${b.gid} outside buildings tileset`);
        const bp = Object.fromEntries((b.properties || []).map((p) => [p.name, p.value]));
        for (const key of ["kind", "slot", "theme", "sprite", "entrance_x", "entrance_y"]) {
          if (!(key in bp)) note(`building ${b.name} missing property ${key}`);
        }
      }
      for (const [k, v] of Object.entries(EXPECT_MARKERS)) {
        if (markers[k] !== v) note(`${markers[k]} ${k} markers, expected ${v}`);
      }
      counts[layer.name] = { objects: objs.length, buildings: buildings.length, markers };
    } else {
      note(`layer ${layer.name} has unexpected type ${layer.type}`);
    }
  }

  // Check gid -> tileset mapping expectation for a couple of invariants:
  // sample Ground corner should be deep water (biome_extra frame 11 => gid 24+11=35).
  const groundLayer = layers.find((l) => l.name === "Ground");
  if (groundLayer) {
    try {
      const data = decodeLayerData(groundLayer);
      const corner = data[0];
      if (corner !== ranges[1].lo + 11) note(`Ground corner gid ${corner}, expected deep water gid ${ranges[1].lo + 11}`);
    } catch { /* already noted */ }
  }

  return { problems, counts, propMap };
}

function rasterize(tiledExe, scale) {
  const raster = join(dirname(tiledExe), "tmxrasterizer.exe");
  if (!existsSync(raster)) {
    console.warn("[run] tmxrasterizer.exe not found next to tiled.exe; skipping preview.");
    return null;
  }
  if (existsSync(PREVIEW_FILE)) rmSync(PREVIEW_FILE);
  // Point markers render as oversized pin icons in tmxrasterizer, covering the
  // plaza; hide them in the preview (they stay in the map for Tiled's editor).
  const hide = [
    "player_spawn", "plaza_center",
    "district:meadow-commons", "district:autumn-grove",
    "district:lakeside-landing", "district:frostpeak-terrace"
  ].flatMap((name) => ["--hide-object", name]);
  const res = spawnSync(raster, [MAP_FILE, PREVIEW_FILE, "-s", String(scale), "--no-smoothing", ...hide], {
    cwd: OUT,
    windowsHide: true,
    timeout: 120000,
    encoding: "utf8"
  });
  sleepMs(300);
  if (!existsSync(PREVIEW_FILE) || statSync(PREVIEW_FILE).size === 0) {
    console.warn(`[run] tmxrasterizer did not write ${PREVIEW_FILE} (exit ${res.status}).\n${(res.stderr || "").trim()}`);
    return null;
  }
  return PREVIEW_FILE;
}

function formatBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tiledExe = findTiled();
  const version = versionOf(tiledExe);
  console.log(`[run] Tiled: ${tiledExe} (version ${version})`);
  if (/^1\.12\./.test(version)) {
    console.warn("[run] WARNING: Tiled 1.12.x CLI scripting is known to crash in Qt6Qml.dll on this machine. Prefer Tiled 1.11.2.");
  }
  if (!existsSync(GENERATOR)) throw new Error("missing generator: " + GENERATOR);

  const result = runTiledOnce(tiledExe, opts.retries, opts.pauseMs);
  console.log(`[run] generated ${toForwardSlashes(MAP_FILE)} (${formatBytes(statSync(MAP_FILE).size)}) on attempt ${result.attempts}`);

  let map;
  try {
    map = JSON.parse(readFileSync(MAP_FILE, "utf8"));
  } catch (e) {
    throw new Error("out/overworld.tmj is not valid JSON: " + e.message);
  }
  const { problems, counts } = validateMap(map);
  if (problems.length) {
    console.error("[run] validation FAILED:");
    for (const p of problems) console.error("  - " + p);
    process.exitCode = 1;
    return;
  }
  console.log("[run] validation OK:");
  const c = counts;
  console.log(`  Ground tiles: ${c.Ground} / ${EXPECT_W * EXPECT_H}`);
  console.log(`  Paths tiles:  ${c.Paths}`);
  console.log(`  Props tiles:  ${c.Props}`);
  console.log(`  Landmarks:    ${c.Landmarks.objects} objects (${c.Landmarks.buildings} buildings, ${c.Landmarks.markers.player_spawn} spawn, ${c.Landmarks.markers.plaza_center} plaza, ${c.Landmarks.markers.district} districts)`);

  if (opts.preview) {
    const png = rasterize(tiledExe, opts.previewScale);
    if (png) console.log(`[run] preview ${toForwardSlashes(png)} (${formatBytes(statSync(png).size)}, scale ${opts.previewScale})`);
  }
}

try {
  main();
} catch (e) {
  console.error("[run] ERROR: " + (e && e.message ? e.message : String(e)));
  process.exitCode = 1;
}
