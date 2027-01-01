#!/usr/bin/env node
// FileQuest world-gen-2 asset extractor.
// Crops curated connected components from the raw AI sheets listed in
// tools/world_assets.config.mjs, downscales them with a premultiplied-alpha area average,
// quantises each sprite to a small palette, and writes the runtime sheets:
//   public/assets/tiles/terrain.png      (23 -> 57 frames of 16x16, appended)
//   public/assets/sprites/buildings.png  (6 -> 16 frames of 48x48, appended)
//   public/assets/sprites/props.png + props.json
//   public/assets/sprites/particles.png + particles.json
//   public/assets/sprites/waterfall.png + waterfall.json
// Deterministic: same raw sheets + config => byte-identical output.
// Run: node tools/extract_world_assets.mjs [--preview]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import * as CFG from "./world_assets.config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW = path.join(ROOT, CFG.RAW_DIR);
const PREVIEW = process.argv.includes("--preview");
const PREVIEW_DIR = "C:/Users/yashv/AppData/Local/Temp/opencode/crops";
const ALPHA_CUT = 0.35;

/* ---------------- sheet loading + component analysis ---------------- */
const sheetCache = new Map();
function loadSheet(key) {
  if (sheetCache.has(key)) return sheetCache.get(key);
  const sub = CFG.SHEETS[key];
  if (!sub) throw new Error("unknown sheet key " + key);
  const files = fs.readdirSync(RAW);
  const file = files.find((f) => f.toLowerCase().includes(sub.toLowerCase()));
  if (!file) throw new Error("raw sheet not found for " + key + " (" + sub + ")");
  const png = PNG.sync.read(fs.readFileSync(path.join(RAW, file)));
  const { width: W, height: H, data } = png;
  const { threshold, minArea, minBoxArea } = CFG.COMP_ALGO;
  const mask = new Uint8Array(W * H);
  for (let i = 0, p = 0; p < W * H; p++, i += 4) if (data[i + 3] >= threshold) mask[p] = 1;
  const label = new Int32Array(W * H).fill(-1);
  const all = [];
  const stack = [];
  for (let p0 = 0; p0 < W * H; p0++) {
    if (!mask[p0] || label[p0] !== -1) continue;
    const id = all.length;
    let minx = W, maxx = 0, miny = H, maxy = 0, area = 0;
    stack.push(p0); label[p0] = id;
    while (stack.length) {
      const p = stack.pop(); const py = (p / W) | 0, px = p - py * W; area++;
      if (px < minx) minx = px; if (px > maxx) maxx = px; if (py < miny) miny = py; if (py > maxy) maxy = py;
      for (let dy = -1; dy <= 1; dy++) { const ny = py + dy; if (ny < 0 || ny >= H) continue;
        for (let dx = -1; dx <= 1; dx++) { const nx = px + dx; if (nx < 0 || nx >= W) continue;
          const ni = ny * W + nx; if (mask[ni] && label[ni] === -1) { label[ni] = id; stack.push(ni); } } }
    }
    all.push({ x0: minx, y0: miny, x1: maxx, y1: maxy, area, id });
  }
  const big = all.filter((c) => c.area >= minArea && (c.x1 - c.x0 + 1) * (c.y1 - c.y0 + 1) > minBoxArea)
    .sort((a, b) => (a.y0 - b.y0) || (a.x0 - b.x0));
  const sheet = { key, file, W, H, data, label, big };
  sheetCache.set(key, sheet);
  return sheet;
}

/* ---------------- extraction + resampling ---------------- */
// Returns a premultiplied-aware RGBA sprite { w, h, d:Float32Array? } -> we produce straight RGBA Uint8 + alpha map
function extract(sheet, compIndex, tw, th, mode) {
  const comp = sheet.big[compIndex];
  if (!comp) throw new Error(sheet.key + ": comp #" + compIndex + " out of range (0.." + (sheet.big.length - 1) + ")");
  const { W, H, data, label } = sheet;
  const crop = { x0: comp.x0, y0: comp.y0, x1: comp.x1, y1: comp.y1 };
  const cw = crop.x1 - crop.x0 + 1, ch = crop.y1 - crop.y0 + 1;
  const px = (sx, sy) => {
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) return null;
    const i = (sy * W + sx) * 4;
    const a = data[i + 3];
    if (a === 0) return null;
    // pixels that belong strongly to a different component are excluded
    if (a >= CFG.COMP_ALGO.threshold && label[sy * W + sx] !== comp.id) return null;
    return [data[i], data[i + 1], data[i + 2], a];
  };
  const out = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      let r = 0, g = 0, b = 0, a = 0, wsum = 0;
      const sx0 = crop.x0 + (x * cw) / tw, sx1 = crop.x0 + ((x + 1) * cw) / tw;
      const sy0 = crop.y0 + (y * ch) / th, sy1 = crop.y0 + ((y + 1) * ch) / th;
      for (let sy = Math.floor(sy0); sy < Math.ceil(sy1); sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0); if (wy <= 0) continue;
        for (let sx = Math.floor(sx0); sx < Math.ceil(sx1); sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0); if (wx <= 0) continue;
          const w = wx * wy; wsum += w;
          const p = px(sx, sy); if (!p) continue;
          const al = p[3] / 255;
          r += p[0] * al * w; g += p[1] * al * w; b += p[2] * al * w; a += al * w;
        }
      }
      if (wsum === 0 || a / wsum < ALPHA_CUT) continue;
      const o = (y * tw + x) * 4;
      out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); out[o + 3] = 255;
    }
  }
  return { w: tw, h: th, d: out };
}

function rotate90(img) {
  const { w, h, d } = img;
  const o = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const di = (x * h + (h - 1 - y)) * 4, si = (y * w + x) * 4;
    o[di] = d[si]; o[di + 1] = d[si + 1]; o[di + 2] = d[si + 2]; o[di + 3] = d[si + 3];
  }
  return { w: h, h: w, d: o };
}

function cropBoxPng(w, h) { return { w, h, d: new Uint8ClampedArray(w * h * 4) }; }
function blit(dst, src, ox, oy) {
  for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
    const dx = ox + x, dy = oy + y;
    if (dx < 0 || dy < 0 || dx >= dst.w || dy >= dst.h) continue;
    const si = (y * src.w + x) * 4, di = (dy * dst.w + dx) * 4;
    if (src.d[si + 3] === 0) continue;
    dst.d[di] = src.d[si]; dst.d[di + 1] = src.d[si + 1]; dst.d[di + 2] = src.d[si + 2]; dst.d[di + 3] = 255;
  }
}

/* ---------------- median-cut quantisation ---------------- */
function quantise(img, k) {
  const { w, h, d } = img;
  const pts = [];
  const seen = new Set();
  for (let i = 0; i < w * h * 4; i += 4) {
    if (d[i + 3] === 0) continue;
    const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    if (seen.has(key)) continue;
    seen.add(key);
    pts.push([d[i], d[i + 1], d[i + 2]]);
  }
  if (pts.length <= k) return img;
  let boxes = [pts];
  const rangeOf = (box) => {
    let r0 = 255, r1 = 0, g0 = 255, g1 = 0, b0 = 255, b1 = 0;
    for (const p of box) { if (p[0] < r0) r0 = p[0]; if (p[0] > r1) r1 = p[0]; if (p[1] < g0) g0 = p[1]; if (p[1] > g1) g1 = p[1]; if (p[2] < b0) b0 = p[2]; if (p[2] > b1) b1 = p[2]; }
    const rng = [r1 - r0, g1 - g0, b1 - b0];
    const ch = rng[0] >= rng[1] && rng[0] >= rng[2] ? 0 : rng[1] >= rng[2] ? 1 : 2;
    return { ch, span: rng[ch] };
  };
  while (boxes.length < k) {
    let bi = -1, best = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].length < 2) continue;
      const { span } = rangeOf(boxes[i]);
      const score = span * boxes[i].length;
      if (score > best) { best = score; bi = i; }
    }
    if (bi < 0) break;
    const box = boxes[bi]; const { ch } = rangeOf(box);
    const sorted = box.slice().sort((a, b) => a[ch] - b[ch]);
    const mid = sorted.length >> 1;
    boxes.splice(bi, 1, sorted.slice(0, mid), sorted.slice(mid));
  }
  const pal = boxes.filter((b) => b.length).map((box) => {
    let r = 0, g = 0, b = 0;
    for (const p of box) { r += p[0]; g += p[1]; b += p[2]; }
    const n = box.length; return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
  for (let i = 0; i < w * h * 4; i += 4) {
    if (d[i + 3] === 0) continue;
    let bi = 0, bd = Infinity;
    for (let p = 0; p < pal.length; p++) {
      const dr = d[i] - pal[p][0], dg = d[i + 1] - pal[p][1], db = d[i + 2] - pal[p][2];
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bd) { bd = dist; bi = p; }
    }
    d[i] = pal[bi][0]; d[i + 1] = pal[bi][1]; d[i + 2] = pal[bi][2];
  }
  return img;
}

function toPng(img) {
  const png = new PNG({ width: img.w, height: img.h });
  png.data.set(img.d);
  return png;
}

/* ---------------- sprite builders ---------------- */
function buildTile(sheetKey, comp, opts) {
  let img = extract(loadSheet(sheetKey), comp, 16, 16);
  if (opts && opts.rot) { img = rotate90(img); img = rotate90(img); img = rotate90(img); img = rotate90(img); }
  // single 90deg clockwise turn
  if (opts && opts.rot === 90) { /* handled below */ }
  return img;
}
function buildTileSprite(sheetKey, comp, opts) {
  let img = extract(loadSheet(sheetKey), comp, 16, 16);
  if (opts && opts.rot === 90) img = rotate90(img);
  return quantise(img, (opts && opts.colors) || CFG.QUANT.tile);
}

function buildBuilding(sheetKey, comp) {
  const sheet = loadSheet(sheetKey);
  const c = sheet.big[comp]; if (!c) throw new Error(sheetKey + ": comp #" + comp + " out of range");
  const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1;
  const box = 46;
  let dh = box, dw = Math.round((cw * box) / ch);
  if (dw > box) { dw = box; dh = Math.max(1, Math.round((ch * box) / cw)); }
  const img = extract(sheet, comp, dw, dh);
  const frame = cropBoxPng(48, 48);
  blit(frame, img, Math.floor((48 - dw) / 2), 48 - dh);
  return quantise(frame, CFG.QUANT.building);
}

function fitSize(cw, ch, h, maxW) {
  let dh = h, dw = Math.max(1, Math.round((cw * h) / ch));
  if (maxW && dw > maxW) { dw = maxW; dh = Math.max(1, Math.round((ch * maxW) / cw)); }
  return [dw, dh];
}

function buildProp(p) {
  const sheet = loadSheet(p.s);
  const c = sheet.big[p.c]; if (!c) throw new Error(p.s + ": comp #" + p.c + " out of range for prop " + p.n);
  const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1;
  const [dw, dh] = fitSize(cw, ch, p.h, p.w);
  let img = extract(sheet, p.c, dw, dh);
  if (p.rot === 90) img = rotate90(img);
  return quantise(img, p.colors || CFG.QUANT.prop);
}

function buildParticle(entry) {
  const [name, sheetKey, comp, cell, colors] = entry;
  const sheet = loadSheet(sheetKey);
  const c = sheet.big[comp]; if (!c) throw new Error(sheetKey + ": comp #" + comp + " out of range for particle " + name);
  const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1;
  const sc = Math.min((cell - 2) / cw, (cell - 2) / ch, 1.6);
  const dw = Math.max(2, Math.round(cw * sc)), dh = Math.max(2, Math.round(ch * sc));
  const img = extract(sheet, comp, Math.min(cell, dw), Math.min(cell, dh));
  return { name, img: quantise(img, colors) };
}

function buildWaterfallFrame(entry, cellW, cellH, colours) {
  const [name, sheetKey, comp] = entry;
  const sheet = loadSheet(sheetKey);
  const c = sheet.big[comp]; if (!c) throw new Error(sheetKey + ": comp #" + comp + " out of range for waterfall " + name);
  const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1;
  let dh = cellH, dw = Math.round((cw * cellH) / ch);
  if (dw > cellW) { dw = cellW; dh = Math.max(1, Math.round((ch * cellW) / cw)); }
  const img = extract(sheet, comp, dw, dh);
  const frame = cropBoxPng(cellW, cellH);
  blit(frame, img, Math.floor((cellW - dw) / 2), cellH - dh);
  return { name, img: quantise(frame, colours) };
}

/* ---------------- atlas packing ---------------- */
function packAtlas(items, maxW) {
  const sorted = items.slice().sort((a, b) => (b.img.h - a.img.h) || a.name.localeCompare(b.name));
  let x = 1, y = 1, rowH = 0;
  const placed = [];
  for (const it of sorted) {
    if (x + it.img.w + 1 > maxW) { x = 1; y += rowH + 1; rowH = 0; }
    placed.push({ ...it, ax: x, ay: y });
    x += it.img.w + 1;
    if (it.img.h > rowH) rowH = it.img.h;
  }
  const H = y + rowH + 1;
  // round height up to multiple of 4
  const HH = Math.ceil(H / 4) * 4;
  const png = cropBoxPng(maxW, HH);
  const frames = {};
  for (const it of placed) {
    blit(png, it.img, it.ax, it.ay);
    frames[it.name] = {
      frame: { x: it.ax, y: it.ay, w: it.img.w, h: it.img.h },
      rotated: false, trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: it.img.w, h: it.img.h },
      sourceSize: { w: it.img.w, h: it.img.h },
    };
  }
  return { png, frames };
}

function atlasJson(image, png, frames) {
  return {
    frames,
    meta: { app: "tools/extract_world_assets.mjs", version: "1", image: image + ".png", format: "RGBA8888", size: { w: png.w, h: png.h }, scale: "1" },
  };
}

/* ---------------- preview sheet ---------------- */
function previewSheet(items, cell, cols, file) {
  const rows = Math.ceil(items.length / cols);
  const OW = cols * (cell + 6) + 6, OH = rows * (cell + 6) + 6;
  const out = cropBoxPng(OW, OH);
  for (let i = 0; i < OW * OH; i++) { out.d[i * 4] = 44; out.d[i * 4 + 1] = 48; out.d[i * 4 + 2] = 56; out.d[i * 4 + 3] = 255; }
  items.forEach((it, n) => {
    const img = it.img; const cx = 6 + (n % cols) * (cell + 6), cy = 6 + Math.floor(n / cols) * (cell + 6);
    // checker-ish bg
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const o = ((cy + y) * OW + cx + x) * 4; const t = ((x >> 3) + (y >> 3)) & 1;
      out.d[o] = t ? 62 : 54; out.d[o + 1] = t ? 66 : 58; out.d[o + 2] = t ? 76 : 68; out.d[o + 3] = 255;
    }
    const sc = Math.min((cell - 4) / img.w, (cell - 4) / img.h, 4);
    const dw = Math.max(1, Math.round(img.w * sc)), dh = Math.max(1, Math.round(img.h * sc));
    const ox = cx + ((cell - dw) >> 1), oy = cy + ((cell - dh) >> 1);
    for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
      const sx = Math.floor((x * img.w) / dw), sy = Math.floor((y * img.h) / dh);
      const si = (sy * img.w + sx) * 4; if (img.d[si + 3] === 0) continue;
      const di = ((oy + y) * OW + ox + x) * 4;
      out.d[di] = img.d[si]; out.d[di + 1] = img.d[si + 1]; out.d[di + 2] = img.d[si + 2]; out.d[di + 3] = 255;
    }
    // index marker (top-left 3x3 dot)
    for (let k = 0; k < 3; k++) { const di = ((cy + k) * OW + cx + n % 3) * 4; out.d[di] = 255; out.d[di + 1] = 220; out.d[di + 2] = 90; out.d[di + 3] = 255; }
  });
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });
  fs.writeFileSync(path.join(PREVIEW_DIR, file), PNG.sync.write(toPng(out)));
}

/* ---------------- main ---------------- */
const pub = (rel) => path.join(ROOT, "public/assets", rel);
const results = { tiles: [], buildings: [], props: [], particles: [], waterfall: [] };

// 1) terrain: base 23 frames preserved + appended tiles
{
  const basePath = pub("tiles/terrain.png");
  const base = PNG.sync.read(fs.readFileSync(basePath));
  const baseW = CFG.BASE_TERRAIN_FRAMES * 16;
  if (base.height !== 16 || base.width < baseW) throw new Error("existing terrain.png is not " + baseW + "x16");
  const total = CFG.BASE_TERRAIN_FRAMES + CFG.TILES.length;
  const out = cropBoxPng(total * 16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < baseW; x++) {
    const si = (y * base.width + x) * 4, di = (y * out.w + x) * 4;
    for (let k = 0; k < 4; k++) out.d[di + k] = base.data[si + k];
  }
  CFG.TILES.forEach(([name, sheetKey, comp, opts], i) => {
    const img = buildTileSprite(sheetKey, comp, opts);
    blit(out, img, (CFG.BASE_TERRAIN_FRAMES + i) * 16, 0);
    results.tiles.push({ name, id: CFG.BASE_TERRAIN_FRAMES + i, img });
  });
  fs.writeFileSync(basePath, PNG.sync.write(toPng(out)));
  console.log("terrain.png -> " + out.w + "x16 (" + total + " frames)");
}

// 2) buildings: base 6 frames preserved + appended frames
{
  const basePath = pub("sprites/buildings.png");
  const base = PNG.sync.read(fs.readFileSync(basePath));
  const baseW = CFG.BASE_BUILDING_FRAMES * 48;
  if (base.height !== 48 || base.width < baseW) throw new Error("existing buildings.png is not " + baseW + "x48");
  const total = CFG.BASE_BUILDING_FRAMES + CFG.BUILDINGS.length;
  const out = cropBoxPng(total * 48, 48);
  for (let y = 0; y < 48; y++) for (let x = 0; x < baseW; x++) {
    const si = (y * base.width + x) * 4, di = (y * out.w + x) * 4;
    for (let k = 0; k < 4; k++) out.d[di + k] = base.data[si + k];
  }
  CFG.BUILDINGS.forEach(([name, sheetKey, comp], i) => {
    const img = buildBuilding(sheetKey, comp);
    blit(out, img, (CFG.BASE_BUILDING_FRAMES + i) * 48, 0);
    results.buildings.push({ name, id: CFG.BASE_BUILDING_FRAMES + i, img });
  });
  fs.writeFileSync(basePath, PNG.sync.write(toPng(out)));
  console.log("buildings.png -> " + out.w + "x48 (" + total + " frames)");
}

// 3) props atlas
{
  const items = CFG.PROPS.map((p) => ({ name: p.n, img: buildProp(p), spec: p }));
  const names = new Set(); for (const p of CFG.PROPS) { if (names.has(p.n)) throw new Error("duplicate prop " + p.n); names.add(p.n); }
  const { png, frames } = packAtlas(items, 512);
  fs.writeFileSync(pub("sprites/props.png"), PNG.sync.write(toPng(png)));
  fs.writeFileSync(pub("sprites/props.json"), JSON.stringify(atlasJson("props", png, frames), null, 1) + "\n");
  results.props = items.map((it) => ({ name: it.name, img: it.img }));
  console.log("props -> " + png.w + "x" + png.h + " (" + items.length + " frames)");
}

// 4) particles atlas
{
  const items = CFG.PARTICLES.map((e) => buildParticle(e));
  const { png, frames } = packAtlas(items, 256);
  fs.writeFileSync(pub("sprites/particles.png"), PNG.sync.write(toPng(png)));
  fs.writeFileSync(pub("sprites/particles.json"), JSON.stringify(atlasJson("particles", png, frames), null, 1) + "\n");
  results.particles = items;
  console.log("particles -> " + png.w + "x" + png.h + " (" + items.length + " frames)");
}

// 5) waterfall atlas
{
  const W = CFG.WATERFALL;
  const items = W.frames.map((e) => buildWaterfallFrame(e, W.cellW, W.cellH, W.colours));
  const { png, frames } = packAtlas(items, 512);
  fs.writeFileSync(pub("sprites/waterfall.png"), PNG.sync.write(toPng(png)));
  fs.writeFileSync(pub("sprites/waterfall.json"), JSON.stringify(atlasJson("waterfall", png, frames), null, 1) + "\n");
  results.waterfall = items;
  console.log("waterfall -> " + png.w + "x" + png.h + " (" + items.length + " frames)");
}

if (PREVIEW) {
  previewSheet(results.tiles.map((t) => ({ img: { ...t.img, w: 16, h: 16 } })), 64, 8, "out_tiles.png");
  previewSheet(results.buildings, 104, 5, "out_buildings.png");
  previewSheet(results.props, 96, 9, "out_props.png");
  previewSheet(results.particles, 48, 7, "out_particles.png");
  previewSheet(results.waterfall, 120, 3, "out_waterfall.png");
  console.log("previews written to " + PREVIEW_DIR);
}
