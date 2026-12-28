#!/usr/bin/env node
/**
 * FileQuest art pipeline.
 *
 * Composes the final sprite/tile sheets required by src/contracts/game.ts from the
 * raw CC0 Kenney packs in assets_raw/kenney/ using nearest-neighbour pixel operations
 * only (no scaling with smoothing, no anti-aliasing).
 *
 * Outputs:
 *   public/assets/tiles/terrain.png      (208x16, 13 frames of 16x16)
 *   public/assets/sprites/player.png     (64x96, 4x4 frames of 16x24)
 *   public/assets/sprites/buildings.png  (288x48, 6 frames of 48x48)
 *   public/assets/sprites/objects.png    (224x16, 14 frames of 16x16)
 *   public/assets/manifest.json
 *   src-tauri/icons/32x32.png, 128x128.png, icon.png (512x512), icon.ico (256 PNG-in-ICO)
 *   docs/ART_CREDITS.md
 *
 * Run from the project root:  node tools/process_assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/* ------------------------------------------------------------------ */
/*  Palette (matches the cozy UI design language)                      */
/* ------------------------------------------------------------------ */
const P = {
  ink: [43, 29, 42],
  inkDeep: [30, 20, 34],
  void: [32, 23, 41],
  void2: [39, 28, 50],
  voidStar: [78, 64, 104],
  parchment: [244, 228, 193],
  parchLit: [255, 245, 220],
  parchShade: [205, 181, 142],
  amber: [224, 138, 60],
  amberLit: [247, 183, 101],
  amberDark: [168, 94, 48],
  rust: [192, 90, 62],
  rustDark: [146, 64, 48],
  rustLit: [228, 126, 84],
  moss: [107, 158, 94],
  mossLit: [147, 196, 122],
  mossDark: [70, 112, 60],
  water: [63, 108, 142],
  waterLit: [111, 163, 191],
  waterHi: [168, 212, 224],
  waterDark: [43, 77, 107],
  stone: [138, 143, 168],
  stoneLit: [194, 198, 216],
  stoneDark: [90, 95, 124],
  wood: [176, 122, 76],
  woodLit: [214, 162, 106],
  woodDark: [122, 78, 54],
  glass: [159, 208, 220],
  glassLit: [224, 246, 250],
  glassDark: [90, 142, 164],
  skin: [246, 207, 164],
  skinShade: [214, 160, 118],
  hair: [140, 90, 60],
  hairLit: [184, 128, 80],
  hairDark: [94, 58, 44],
  gold: [244, 200, 94],
  white: [255, 255, 255],
  smoke: [206, 204, 216],
  leaf: [122, 168, 78],
  leafLit: [164, 204, 104],
  leafDark: [78, 122, 62],
};

/* ------------------------------------------------------------------ */
/*  Canvas helpers                                                     */
/* ------------------------------------------------------------------ */
class Cv {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.png = new PNG({ width: w, height: h });
    this.png.data.fill(0);
  }
  set(x, y, c, a = 255) {
    x |= 0;
    y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.png.data[i] = c[0];
    this.png.data[i + 1] = c[1];
    this.png.data[i + 2] = c[2];
    this.png.data[i + 3] = a;
  }
  rect(x, y, w, h, c) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, c);
  }
  hline(x0, x1, y, c) {
    for (let x = x0; x <= x1; x++) this.set(x, y, c);
  }
  vline(x, y0, y1, c) {
    for (let y = y0; y <= y1; y++) this.set(x, y, c);
  }
  frame(x, y, w, h, c) {
    this.hline(x, x + w - 1, y, c);
    this.hline(x, x + w - 1, y + h - 1, c);
    this.vline(x, y, y + h - 1, c);
    this.vline(x + w - 1, y, y + h - 1, c);
  }
  /** Blit a raw (possibly transparent) rectangular region at 1:1 scale. */
  blitRaw(srcPng, sx, sy, w, h, dx, dy, { flipH = false, flipV = false, tint = null } = {}) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const rx = flipH ? w - 1 - x : x;
        const ry = flipV ? h - 1 - y : y;
        const i = ((sy + ry) * srcPng.width + (sx + rx)) * 4;
        const a = srcPng.data[i + 3];
        if (a < 128) continue;
        const col = tint ? tint : [srcPng.data[i], srcPng.data[i + 1], srcPng.data[i + 2]];
        this.set(dx + x, dy + y, col, 255);
      }
    }
  }
  blitCv(other, dx, dy, { flipH = false } = {}) {
    for (let y = 0; y < other.h; y++) {
      for (let x = 0; x < other.w; x++) {
        const rx = flipH ? other.w - 1 - x : x;
        const i = (y * other.w + rx) * 4;
        if (other.png.data[i + 3] < 128) continue;
        this.set(dx + x, dy + y, [other.png.data[i], other.png.data[i + 1], other.png.data[i + 2]]);
      }
    }
  }
  toPng() {
    return this.png;
  }
}

function loadPng(rel) {
  return PNG.sync.read(fs.readFileSync(path.join(ROOT, rel)));
}

/** Copy a 16x16 tile from a packed Kenney sheet (row-major, optional margin). */
function copyTile(srcPng, tileIndex, cols, margin, dst, dx, dy) {
  const cx = tileIndex % cols;
  const cy = Math.floor(tileIndex / cols);
  const sx = margin + cx * (16 + margin);
  const sy = margin + cy * (16 + margin);
  dst.blitRaw(srcPng, sx, sy, 16, 16, dx, dy);
}

function savePng(rel, png) {
  const full = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, PNG.sync.write(png, { colorType: 6 }));
  return full;
}

function writeFile(rel, text) {
  const full = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

/* ------------------------------------------------------------------ */
/*  Raw source sheets (never modified)                                 */
/* ------------------------------------------------------------------ */
const SRC = {
  tinyTown: loadPng('assets_raw/kenney/tiny-town/Tilemap/tilemap_packed.png'),
  tinyDungeon: loadPng('assets_raw/kenney/tiny-dungeon/Tilemap/tilemap_packed.png'),
  micro: loadPng('assets_raw/kenney/micro-roguelike/Tilemap/colored_tilemap_packed.png'),
  rpg: loadPng('assets_raw/kenney/roguelike-rpg-pack/Spritesheet/roguelikeSheet_transparent.png'),
};
const TT_COLS = 12;
const TD_COLS = 12;
const MR_COLS = 8;
const RPG_COLS = 57;

/* ------------------------------------------------------------------ */
/*  a) TERRAIN (256x16, 16 frames of 16x16, index == tile id)          */
/* ------------------------------------------------------------------ */
function makePathTile(variant) {
  const c = new Cv(16, 16);
  const base = [224, 160, 96]; // tiny-town dirt palette
  const light = [240, 192, 136];
  const dark = [192, 128, 80];
  const deep = [164, 100, 68];
  const tuft = [128, 192, 96];
  // tileable dirt base with scattered 1px grain (fixed seeds per variant)
  const grains = [
    [[1, 2, 0], [5, 1, 2], [9, 3, 1], [13, 2, 0], [3, 6, 1], [7, 7, 2], [11, 5, 0], [14, 8, 1], [0, 10, 2], [4, 11, 0], [8, 12, 1], [12, 12, 2], [2, 14, 1], [6, 15, 0], [10, 14, 2], [14, 15, 1]],
    [[2, 1, 1], [6, 2, 0], [10, 1, 2], [14, 3, 1], [1, 5, 0], [5, 6, 2], [9, 8, 1], [13, 7, 0], [3, 9, 2], [7, 10, 0], [11, 11, 1], [0, 13, 2], [4, 14, 0], [8, 15, 2], [12, 14, 1], [15, 10, 0]],
    [[0, 1, 1], [4, 2, 2], [8, 1, 0], [12, 3, 1], [15, 5, 2], [3, 6, 0], [7, 7, 1], [11, 6, 2], [2, 9, 0], [6, 10, 1], [10, 11, 0], [14, 9, 2], [1, 13, 1], [5, 14, 0], [9, 13, 2], [13, 14, 1]]
  ];
  const grain = grains[((variant % 3) + 3) % 3];
  c.rect(0, 0, 16, 16, base);
  // soft horizontal banding for tileable dirt feel
  for (const [x, y, k] of grain) {
    c.set(x, y, k === 0 ? light : k === 1 ? dark : deep);
  }
  // little pebbles
  if (variant === 0) {
    c.set(4, 4, dark); c.set(5, 4, dark); c.set(4, 5, deep);
    c.set(10, 9, light); c.set(11, 9, dark);
  } else if (variant === 1) {
    c.set(7, 3, deep); c.set(8, 3, dark); c.set(8, 4, dark);
    c.set(12, 11, light); c.set(13, 11, light);
    // tiny moss tuft
    c.set(2, 8, tuft); c.set(3, 8, P.mossDark);
  } else {
    c.set(5, 12, dark); c.set(6, 12, deep); c.set(5, 13, deep);
    c.set(11, 4, light); c.set(12, 4, dark);
    c.set(1, 6, tuft); c.set(2, 6, P.mossDark);
  }
  return c.png;
}

function makeWaterTile(phase = 0) {
  const c = new Cv(16, 16);
  // palette anchored to the UI deep-water token (#3f6c8e)
  const w = [63, 108, 142];
  const wd = [50, 90, 122];
  const wl = [92, 144, 174];
  const hi = [166, 212, 224];
  const ph = phase % 4;
  c.rect(0, 0, 16, 16, w);
  // gentle horizontal wave bands (tileable, low-contrast); shift with phase
  for (let x = 0; x < 16; x++) {
    const xs = (x + ph * 2) % 16;
    c.set(x, 3 + (xs % 4 === 3 ? 1 : 0), wd);
    c.set(x, 10 + (xs % 5 === 2 ? 1 : 0), wd);
  }
  // short waves + highlights drift horizontally 2px per frame
  const waves = [
    [1, 5, 3], [8, 1, 3], [11, 6, 2], [3, 12, 3], [10, 13, 3], [6, 8, 2],
  ];
  for (const [bx, y, len] of waves) {
    const x = (bx + ph * 2) % 16;
    for (let i = 0; i < len; i++) c.set((x + i) % 16, y, i === 1 ? wl : hi);
  }
  // animated sparkles swap position each phase
  const sparkles = [[4, 2], [13, 9], [5, 14], [0, 7]];
  c.set(sparkles[ph][0], sparkles[ph][1], hi);
  if (ph % 2 === 1) c.set((sparkles[ph][0] + 7) % 16, 11, wl);
  return c.png;
}

function makePlankFloor() {
  const c = new Cv(16, 16);
  const base = [184, 124, 78];
  const light = [214, 162, 106];
  const dark = [138, 86, 58];
  const deep = [104, 66, 48];
  c.rect(0, 0, 16, 16, base);
  // 4 horizontal planks, alternating joints
  const plankRows = [0, 4, 8, 12];
  for (let i = 0; i < plankRows.length; i++) {
    const y = plankRows[i];
    c.hline(0, 15, y + 3, dark); // seam
    c.hline(0, 15, y, light); // top highlight on upper-left lit plank
    // alternate highlight slightly on rest
    if (i % 2 === 1) c.hline(2, 9, y, base);
    // vertical joints, staggered
    const jx = i % 2 === 0 ? 5 : 11;
    for (let yy = y; yy < y + 4; yy++) c.set(jx, yy, dark);
    c.set(jx, y, base);
    // nail dots
    const nx = jx === 5 ? 13 : 3;
    c.set(nx, y + 1, deep);
  }
  // a few grain ticks
  c.set(8, 1, dark); c.set(1, 6, light); c.set(7, 10, dark); c.set(13, 13, light);
  return c.png;
}

function makeCarpetTile() {
  const c = new Cv(16, 16);
  const base = [172, 66, 62];
  const dark = [130, 46, 50];
  const deep = [96, 36, 44];
  const gold = [236, 184, 92];
  c.rect(0, 0, 16, 16, base);
  // woven texture
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if ((x + y) % 4 === 0) c.set(x, y, dark);
    }
  }
  // diamond motif centered, repeatable
  const motif = [
    [7, 3], [8, 3],
    [6, 4], [9, 4],
    [5, 5], [10, 5],
    [4, 6], [11, 6],
    [3, 7], [12, 7],
    [3, 8], [12, 8],
    [4, 9], [11, 9],
    [5, 10], [10, 10],
    [6, 11], [9, 11],
    [7, 12], [8, 12],
  ];
  for (const [x, y] of motif) c.set(x, y, gold);
  for (const [x, y] of [[7, 7], [8, 7], [7, 8], [8, 8]]) c.set(x, y, deep);
  c.set(7, 6, base); c.set(8, 6, base);
  c.set(7, 9, base); c.set(8, 9, base);
  // corner knots
  for (const [x, y] of [[1, 1], [14, 1], [1, 14], [14, 14]]) c.set(x, y, gold);
  return c.png;
}

/* --- v0.5 interior kit tiles (cozy furniture palette) ------------------ */
function makeCheckerTile() {
  // Warm kitchen checker (cream and muted terracotta).
  const c = new Cv(16, 16);
  const a = [236, 214, 176];
  const b = [196, 148, 108];
  const aLit = [250, 236, 206];
  const bDark = [166, 118, 86];
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const hi = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
      c.set(x, y, hi ? a : b);
      if (hi && (x % 8 === 0 || y % 8 === 0)) c.set(x, y, aLit);
      if (!hi && (x % 8 === 0 || y % 8 === 0)) c.set(x, y, bDark);
    }
  }
  // soft grout grid lines
  c.hline(0, 15, 7, [170, 134, 104]);
  c.vline(7, 0, 15, [170, 134, 104]);
  c.hline(0, 15, 15, [150, 112, 86]);
  c.vline(15, 0, 15, [150, 112, 86]);
  return c.png;
}

function makeDarkPlankFloor() {
  const c = new Cv(16, 16);
  const base = [142, 96, 68];
  const light = [170, 118, 82];
  const dark = [104, 68, 52];
  const deep = [78, 50, 44];
  c.rect(0, 0, 16, 16, base);
  for (const y of [0, 4, 8, 12]) {
    c.hline(0, 15, y + 3, dark);
    c.hline(0, 15, y, light);
    const jx = (y / 4) % 2 === 0 ? 6 : 12;
    for (let yy = y; yy < y + 4; yy++) c.set(jx, yy, dark);
    c.set(jx, y, base);
    c.set(jx === 6 ? 3 : 9, y + 1, deep);
  }
  c.set(9, 2, dark); c.set(2, 7, light); c.set(11, 11, dark); c.set(4, 14, light);
  return c.png;
}

function makeRugTile(base, dark, deep, gold, motifKind = 0) {
  const c = new Cv(16, 16);
  c.rect(0, 0, 16, 16, base);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if ((x + y) % 4 === 0) c.set(x, y, dark);
    }
  }
  if (motifKind === 0) {
    // border band + diamond
    for (let i = 0; i < 16; i++) {
      c.set(i, 0, deep); c.set(i, 15, deep); c.set(0, i, deep); c.set(15, i, deep);
      c.set(i, 2, gold); c.set(i, 13, gold); c.set(2, i, gold); c.set(13, i, gold);
    }
    const motif = [[7, 5], [8, 5], [6, 6], [9, 6], [5, 7], [10, 7], [5, 8], [10, 8], [6, 9], [9, 9], [7, 10], [8, 10]];
    for (const [x, y] of motif) c.set(x, y, gold);
    c.set(7, 7, base); c.set(8, 7, base); c.set(7, 8, base); c.set(8, 8, base);
  } else {
    // woven stripes with gold dots
    c.hline(0, 15, 1, gold);
    c.hline(0, 15, 14, gold);
    c.hline(0, 15, 5, deep);
    c.hline(0, 15, 10, deep);
    for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12], [7, 7], [8, 8]]) c.set(x, y, gold);
    for (const [x, y] of [[7, 8], [8, 7]]) c.set(x, y, deep);
  }
  return c.png;
}

function makeWallArtTile(tt) {
  const c = new Cv(16, 16);
  copyTile(tt, 72, TT_COLS, 0, c, 0, 0);
  // framed landscape painting
  c.frame(2, 3, 12, 10, P.ink);
  c.frame(3, 4, 10, 8, P.gold);
  c.frame(4, 5, 8, 6, P.woodDark);
  // sky + hills + sun
  c.rect(5, 6, 6, 4, [122, 170, 196]);
  c.set(9, 6, P.gold); c.set(9, 7, P.amberLit);
  c.hline(5, 10, 9, [96, 142, 92]);
  c.set(6, 8, [96, 142, 92]); c.set(7, 8, [96, 142, 92]); c.set(8, 8, [112, 156, 100]);
  c.hline(5, 10, 10, [78, 114, 76]);
  // tiny nail
  c.set(7, 2, P.gold); c.set(8, 2, P.gold);
  return c.png;
}

function makeVoidTile() {
  const c = new Cv(16, 16);
  c.rect(0, 0, 16, 16, P.void);
  // subtle dither grid so the void still feels pixel-textured
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if ((x + y) % 2 === 0 && x % 4 < 2 && y % 4 < 2) c.set(x, y, P.void2);
    }
  }
  // tiny stars
  for (const [x, y] of [[2, 3], [11, 2], [6, 9], [13, 11], [3, 13], [9, 14]]) {
    c.set(x, y, P.voidStar);
  }
  return c.png;
}

function makeWindowWallTile(tt) {
  // Tiny Town frame 72 (wood wall) is the interior wall base; overlay a cozy window.
  const c = new Cv(16, 16);
  copyTile(tt, 72, TT_COLS, 0, c, 0, 0);
  // window at x=3..12, y=3..11 (10x9)
  c.frame(3, 3, 10, 9, P.ink);
  c.frame(4, 4, 8, 7, P.woodDark);
  c.frame(5, 5, 6, 5, P.parchLit);
  c.rect(6, 6, 4, 3, P.glass);
  c.set(6, 6, P.glassLit);
  c.set(7, 6, P.glassLit);
  c.set(6, 7, P.glassLit);
  // mullions
  c.vline(7, 6, 8, P.parchLit);
  c.hline(6, 9, 7, P.parchLit);
  // sill highlight
  c.hline(3, 12, 12, P.woodDark);
  c.set(4, 12, P.amberLit);
  // glass glint (upper-left lighting)
  c.set(8, 6, P.glassLit);
  return c.png;
}

function makeDoorTile(tt) {
  // Composed from Tiny Town wall frame 72 + a dark arched doorway (frame 74 palette).
  const c = new Cv(16, 16);
  copyTile(tt, 72, TT_COLS, 0, c, 0, 0);
  // ink frame around doorway
  for (let y = 2; y < 16; y++) {
    const xl = y === 2 ? 5 : y === 3 ? 4 : 3;
    const xr = 15 - xl;
    c.hline(xl, xr, y, P.ink);
  }
  for (let y = 3; y < 16; y++) {
    const xl = y === 3 ? 5 : y === 4 ? 4 : 4;
    const xr = 15 - xl;
    c.hline(xl, xr, y, P.woodDark);
  }
  for (let y = 4; y < 16; y++) {
    const xl = y === 4 ? 5 : 5;
    const xr = 15 - xl;
    c.hline(xl, xr, y, [38, 26, 44]);
  }
  // inner warm shadow + threshold
  c.vline(5, 5, 15, [54, 38, 58]);
  c.hline(4, 11, 14, P.wood);
  c.hline(4, 11, 15, P.woodDark);
  c.set(4, 15, P.woodLit);
  // knob
  c.set(10, 10, P.amberLit);
  return c.png;
}

function buildTerrain() {
  const tt = SRC.tinyTown;
  const sheet = new Cv(23 * 16, 16);
  const place = (idx, png) => sheet.blitRaw(png, 0, 0, 16, 16, idx * 16, 0);

  // 0 grass — tiny-town frame 0
  let tile = new Cv(16, 16);
  copyTile(tt, 0, TT_COLS, 0, tile, 0, 0);
  place(0, tile.png);

  // 1 grass_alt (flower tuft) — tiny-town frame 2
  tile = new Cv(16, 16);
  copyTile(tt, 2, TT_COLS, 0, tile, 0, 0);
  place(1, tile.png);

  // 2 path (composed in tiny-town dirt palette, frames 37-38)
  place(2, makePathTile(0));

  // 3 path_alt
  place(3, makePathTile(1));

  // 4 water (composed, UI deep-water palette, micro-roguelike water frames 30-31 reference)
  place(4, makeWaterTile());

  // 5 sand — tiny-town frame 40/41
  tile = new Cv(16, 16);
  copyTile(tt, 40, TT_COLS, 0, tile, 0, 0);
  place(5, tile.png);

  // 6 interior plank floor (composed, tiny-town wood palette frames 72-73)
  place(6, makePlankFloor());

  // 7 interior stone floor — tiny-town frame 48
  tile = new Cv(16, 16);
  copyTile(tt, 48, TT_COLS, 0, tile, 0, 0);
  place(7, tile.png);

  // 8 interior wall — tiny-town frame 72
  tile = new Cv(16, 16);
  copyTile(tt, 72, TT_COLS, 0, tile, 0, 0);
  place(8, tile.png);

  // 9 interior wall with window (composed on tiny-town frame 72)
  place(9, makeWindowWallTile(tt));

  // 10 doorway (composed on tiny-town frame 72, doorway palette frame 74)
  place(10, makeDoorTile(tt));

  // 11 carpet (composed)
  place(11, makeCarpetTile());

  // 12 void (composed)
  place(12, makeVoidTile());

  // 13 grass with tufts (composed on tiny-town frame 0)
  tile = new Cv(16, 16);
  copyTile(tt, 0, TT_COLS, 0, tile, 0, 0);
  for (const [x, y] of [[3, 4], [4, 4], [3, 3], [10, 9], [11, 9], [10, 8], [11, 10], [6, 12], [6, 11], [13, 14]]) {
    tile.set(x, y, [104, 168, 84]);
  }
  for (const [x, y] of [[3, 5], [10, 10], [6, 13], [13, 13]]) tile.set(x, y, [96, 152, 76]);
  for (const [x, y] of [[4, 3], [11, 8], [7, 11]]) tile.set(x, y, [150, 208, 118]);
  place(13, tile.png);

  // 14 grass with pebbles (composed on tiny-town frame 0)
  tile = new Cv(16, 16);
  copyTile(tt, 0, TT_COLS, 0, tile, 0, 0);
  const peb = [[3, 5], [4, 5], [4, 6], [12, 9], [13, 9], [12, 10], [7, 13]];
  for (const [x, y] of peb) tile.set(x, y, [166, 168, 188]);
  for (const [x, y] of [[3, 6], [13, 10], [7, 14]]) tile.set(x, y, [112, 116, 140]);
  for (const [x, y] of [[3, 4], [12, 8], [7, 12]]) tile.set(x, y, [206, 208, 224]);
  place(14, tile.png);

  // 15 path variant 3 (composed)
  place(15, makePathTile(2));

  // --- v0.5 interior kit tiles ---
  // 16 kitchen checker, 17 dark plank, 18 red rug, 19 teal rug,
  // 20 wall art, 21 cream rug, 22 plank variant
  place(16, makeCheckerTile());
  place(17, makeDarkPlankFloor());
  place(18, makeRugTile([172, 62, 62], [130, 44, 50], [94, 34, 44], [236, 184, 92], 0));
  place(19, makeRugTile([46, 122, 116], [32, 92, 92], [24, 66, 78], [212, 226, 198], 1));
  place(20, makeWallArtTile(tt));
  place(21, makeRugTile([228, 206, 162], [196, 168, 128], [152, 124, 96], [176, 112, 68], 1));
  place(22, makePlankFloorAlt());

  return sheet.png;
}

function makePlankFloorAlt() {
  // Lighter plank variant with a subtle offset row so floors do not tile flat.
  const c = new Cv(16, 16);
  const base = [196, 138, 90];
  const light = [224, 172, 116];
  const dark = [148, 96, 64];
  c.rect(0, 0, 16, 16, base);
  for (const y of [0, 4, 8, 12]) {
    c.hline(0, 15, y + 3, dark);
    c.hline(0, 15, y, light);
    const jx = (y / 4) % 2 === 0 ? 10 : 4;
    for (let yy = y; yy < y + 4; yy++) c.set(jx, yy, dark);
    c.set(jx, y, base);
  }
  c.set(6, 1, dark); c.set(13, 6, light); c.set(2, 10, dark); c.set(9, 14, light);
  return c.png;
}

function buildWaterSheet() {
  const sheet = new Cv(4 * 16, 16);
  for (let i = 0; i < 4; i++) {
    const tile = makeWaterTile(i);
    sheet.blitRaw(tile, 0, 0, 16, 16, i * 16, 0);
  }
  return sheet.png;
}

/* ------------------------------------------------------------------ */
/*  b) PLAYER (64x96, 16x24 frames, 4 cols x 4 rows)                   */
/*  rows: down, left, right, up; cols: idle, step-left, idle, step-right */
/* ------------------------------------------------------------------ */
function drawPlayerFrame(dir, col) {
  const c = new Cv(16, 24);
  const O = P.ink;
  const step = col === 1 ? 'A' : col === 3 ? 'B' : null;
  const bob = step ? -1 : 0; // gentle body bob on walk steps
  const armL = step === 'A' ? -1 : step === 'B' ? 1 : 0; // 1px arm swing
  const armR = -armL;

  const hairD = P.hairDark, hair = P.hair, hairL = P.hairLit;
  const tunic = P.amber, tunicL = P.amberLit, tunicD = P.amberDark;
  const scarf = P.parchment, scarfD = P.parchShade;
  const pants = [78, 62, 74], pantsD = [56, 42, 56];
  const boot = P.woodDark, bootL = P.wood;

  // --- Legs (drawn first, no bob; baseline at y=22) ---
  // leg spec: bottom row for left/right leg (22 idle, raised one row on step)
  // 2px stride: planted foot at y=22, lifted foot at y=20
  let leftBottom = 22, rightBottom = 22;
  if (step === 'A') { rightBottom = 20; }
  if (step === 'B') { leftBottom = 20; }

  const drawLegDown = (lx, bottom) => {
    // leg is 3px wide (outline at lx, fill lx+1, outline/other at lx+2)
    const hip = 17;
    // pants fill with ink outline on outer edges
    for (let y = hip; y <= bottom - 2; y++) {
      c.set(lx, y, O);
      c.set(lx + 1, y, pants);
      c.set(lx + 2, y, pantsD);
    }
    // boot rows: bottom-1..bottom
    c.set(lx, bottom - 1, O);
    c.set(lx + 1, bottom - 1, boot);
    c.set(lx + 2, bottom - 1, boot);
    c.set(lx, bottom, O);
    c.set(lx + 1, bottom, boot);
    c.set(lx + 2, bottom, bootL);
    if (bottom < 22) c.set(lx + 1, bottom + 1, O); // small sole when lifted
  };

  const drawLegs = () => {
    if (dir === 'left' || dir === 'right') {
      // side view: narrow overlapping legs
      const ll = 6, rr = 9;
      const drawSideLeg = (lx, bottom, front) => {
        for (let y = 17; y <= bottom - 2; y++) {
          c.set(lx, y, O); c.set(lx + 1, y, front ? pants : pantsD); c.set(lx + 2, y, O);
        }
        c.set(lx, bottom - 1, O); c.set(lx + 1, bottom - 1, front ? boot : bootL); c.set(lx + 2, bottom - 1, O);
        c.set(lx, bottom, O); c.set(lx + 1, bottom, front ? bootL : boot); c.set(lx + 2, bottom, O);
        if (bottom < 22) c.set(lx + 1, bottom + 1, O);
      };
      drawSideLeg(ll, leftBottom, true);
      drawSideLeg(rr, rightBottom, false);
    } else {
      drawLegDown(4, leftBottom);
      drawLegDown(9, rightBottom);
    }
  };
  drawLegs();

  // --- Up-facing: backpack + no face ---
  if (dir === 'up') {
    // arms (swing 1px opposite each other on walk frames)
    for (const ax of [2, 12]) {
      const ay = 12 + bob + (ax === 2 ? armL : armR);
      c.set(ax, ay, O); c.set(ax + 1, ay, tunicL);
      for (let y = ay + 1; y <= ay + 3; y++) { c.set(ax, y, O); c.set(ax + 1, y, tunicD); }
      c.set(ax + 1, ay + 3, P.skin);
    }
    // torso
    c.rect(4, 11 + bob, 8, 6, tunic);
    c.vline(4, 11 + bob, 16 + bob, O);
    c.vline(11, 11 + bob, 16 + bob, O);
    c.vline(5, 11 + bob, 16 + bob, tunicL);
    c.vline(10, 11 + bob, 16 + bob, tunicD);
    // belt
    c.hline(5, 10, 16 + bob, P.woodDark);
    c.set(7, 16 + bob, P.gold); c.set(8, 16 + bob, P.gold);
    // scarf band across shoulders
    c.hline(5, 10, 10 + bob, scarf);
    c.hline(5, 10, 11 + bob, scarfD);
    // backpack (teal-leather explorer pack)
    c.rect(5, 12 + bob, 6, 4, P.woodDark);
    c.rect(6, 12 + bob, 4, 3, P.wood);
    c.set(6, 12 + bob, P.woodLit);
    c.set(7, 14 + bob, P.gold); c.set(8, 14 + bob, P.gold);
    // head: full back of hair
    for (let y = 3; y <= 9; y++) {
      const xl = y === 3 || y === 9 ? 5 : 4;
      const xr = y === 3 || y === 9 ? 10 : 11;
      if (y === 3) c.hline(5, 10, y - 1, O);
      for (let x = xl; x <= xr; x++) {
        let col = hair;
        if (y <= 4 && x <= 7) col = hairL;
        if (y >= 8) col = hairD;
        if (x === xl || x === xr) col = O;
        c.set(x, y, col);
      }
    }
    c.hline(5, 10, 10 + bob, O);
    // hair tuft on top
    c.hline(6, 9, 1, O); c.hline(7, 8, 1, hairL);
    c.set(5, 2, O); c.set(10, 2, O); c.hline(6, 9, 2, hair);
    // ears peeking
    c.set(3, 6, O); c.set(4, 6, P.skin); c.set(11, 6, P.skin); c.set(12, 6, O);
    return c.png;
  }

  // --- Side-facing (left); right is mirrored later ---
  if (dir === 'left') {
    // arm (front, swings 1px up/down with step)
    const armY = 12 + bob + (step === 'A' ? -1 : step === 'B' ? 1 : 0);
    c.rect(6, armY, 3, 3, tunic);
    c.vline(6, armY, armY + 2, O);
    c.set(7, armY, tunicL);
    c.set(8, armY, O);
    c.set(7, armY + 3, P.skin);
    c.set(7, armY + 4, O);
    // backpack on the back (right side)
    c.rect(11, 11 + bob, 3, 5, P.woodDark);
    c.rect(12, 12 + bob, 2, 3, P.wood);
    c.set(12, 12 + bob, P.woodLit);
    c.set(12, 14 + bob, P.gold);
    // torso
    c.rect(5, 11 + bob, 7, 6, tunic);
    c.vline(5, 11 + bob, 16 + bob, O);
    c.vline(11, 11 + bob, 16 + bob, O);
    c.vline(6, 11 + bob, 16 + bob, tunicL);
    c.vline(10, 11 + bob, 16 + bob, tunicD);
    // belt
    c.hline(6, 10, 16 + bob, P.woodDark);
    c.set(7, 16 + bob, P.gold);
    // scarf
    c.hline(5, 10, 10 + bob, scarf);
    c.hline(5, 10, 11 + bob, scarfD);
    // head (profile facing left)
    for (let y = 2; y <= 9; y++) {
      const xl = y === 2 || y === 9 ? 5 : 4;
      const xr = y === 2 || y === 9 ? 10 : 11;
      for (let x = xl; x <= xr; x++) {
        let col;
        if (x === xl || x === xr || y === 2 || y === 9) col = O;
        else if (y <= 4) col = x <= 7 ? hairL : hair;
        else if (x >= 8) col = y >= 7 ? hairD : hair;
        else col = P.skin;
        c.set(x, y, col);
      }
    }
    // bangs and eye
    c.hline(5, 7, 5, hair);
    c.set(5, 6, P.skin);
    c.set(6, 6, O); // eye
    c.set(5, 8, P.skinShade);
    c.set(4, 6, O);
    // hair tuft
    c.hline(6, 9, 1, O); c.hline(7, 8, 1, hairL);
    c.set(5, 2 - 0, O); // top-left corner of head already
    // nose pixel
    c.set(3, 7, P.skinShade);
    c.set(3, 6, O);
    return c.png;
  }

  // --- Down-facing (default) ---
  // arms (swing 1px opposite each other on walk frames)
  for (const ax of [2, 12]) {
    const dy = ax === 2 ? armL : armR;
    for (let y = 12 + bob + dy; y <= 15 + bob + dy; y++) {
      if (ax === 2) { c.set(ax, y, O); c.set(ax + 1, y, tunicL); }
      else { c.set(ax, y, tunicD); c.set(ax + 1, y, O); }
    }
    if (ax === 2) { c.set(3, 12 + bob + dy, O); c.set(3, 15 + bob + dy, O); c.set(3, 14 + bob + dy, P.skin); }
    else { c.set(12, 12 + bob + dy, O); c.set(12, 15 + bob + dy, O); c.set(12, 14 + bob + dy, P.skin); }
  }
  // torso
  c.rect(4, 11 + bob, 8, 6, tunic);
  c.vline(4, 11 + bob, 16 + bob, O);
  c.vline(11, 11 + bob, 16 + bob, O);
  c.vline(5, 11 + bob, 16 + bob, tunicL);
  c.vline(10, 11 + bob, 16 + bob, tunicD);
  // belt + buckle
  c.hline(5, 10, 16 + bob, P.woodDark);
  c.set(7, 16 + bob, P.gold); c.set(8, 16 + bob, P.gold);
  // scarf / collar
  c.hline(5, 10, 10 + bob, scarf);
  c.hline(5, 10, 11 + bob, scarfD);
  // little satchel strap across chest
  c.set(6, 13 + bob, P.woodDark); c.set(7, 14 + bob, P.woodDark); c.set(8, 15 + bob, P.woodDark);
  c.set(9, 15 + bob, P.wood); c.set(9, 14 + bob, P.woodLit);
  // head: hair + face
  for (let y = 2; y <= 9; y++) {
    const xl = y === 2 || y === 9 ? 5 : 4;
    const xr = y === 2 || y === 9 ? 10 : 11;
    for (let x = xl; x <= xr; x++) {
      let col;
      if (x === xl || x === xr || y === 2 || y === 9) col = O;
      else if (y <= 5) col = (y <= 4 && x <= 7) ? hairL : hair;
      else if (y === 6 && (x === 4 || x === 5 || x === 10 || x === 11)) col = hair;
      else col = P.skin;
      c.set(x, y, col);
    }
  }
  // sideburn pixels & face details
  c.set(4, 6, hair); c.set(11, 6, hair);
  c.set(5, 6, hair); c.set(10, 6, hair);
  // eyes
  c.set(6, 7, O); c.set(9, 7, O);
  c.set(6, 8, P.skinShade); c.set(9, 8, P.skinShade);
  // mouth
  c.set(7, 9, P.skinShade); c.set(8, 9, P.skinShade);
  // hair tuft / bang
  c.hline(6, 9, 1, O); c.hline(7, 8, 1, hairL);
  c.set(5, 2, O); c.set(10, 2, O);
  // ears
  c.set(3, 7, O); c.set(4, 7, P.skin); c.set(11, 7, P.skin); c.set(12, 7, O);
  return c.png;
}

function buildPlayer() {
  const sheet = new Cv(64, 96);
  const dirs = ['down', 'left', 'right', 'up'];
  for (let row = 0; row < 4; row++) {
    const dir = dirs[row];
    for (let col = 0; col < 4; col++) {
      // The side-view art is drawn for 'left' only; 'right' is produced by
      // flipping the LEFT frame (flipping the front-facing frame looked "straight").
      const frame = drawPlayerFrame(dir === 'right' ? 'left' : dir, col);
      if (dir === 'right') {
        // derive right by horizontal flip of the left-facing frame
        for (let y = 0; y < 24; y++) for (let x = 0; x < 16; x++) {
          const i = (y * 16 + (15 - x)) * 4;
          if (frame.data[i + 3] > 128) {
            sheet.set(col * 16 + x, row * 24 + y, [frame.data[i], frame.data[i + 1], frame.data[i + 2]]);
          }
        }
      } else {
        sheet.blitRaw(frame, 0, 0, 16, 24, col * 16, row * 24);
      }
    }
  }
  return sheet.png;
}

/* ------------------------------------------------------------------ */
/*  c) BUILDINGS (288x48, 6 frames of 48x48)                           */
/*  order: observatory, laboratory, archive, district, garden, village */
/* ------------------------------------------------------------------ */
function brickFill(c, x, y, w, h, base, light, mortar, dark) {
  c.rect(x, y, w, h, base);
  for (let yy = y; yy < y + h; yy++) {
    const row = yy - y;
    if (row % 4 === 3) {
      c.hline(x, x + w - 1, yy, mortar);
    } else {
      const off = Math.floor(row / 4) % 2 === 0 ? 0 : 4;
      for (let xx = x; xx < x + w; xx++) {
        if ((xx - x + off) % 8 === 7) c.set(xx, yy, mortar);
      }
      if (row % 4 === 0) {
        // upper-left highlight flecks
        for (let xx = x; xx < x + w; xx++) {
          if ((xx - x + off) % 8 === 0) c.set(xx, yy, light);
        }
      }
    }
    if (dark && row === h - 1) c.hline(x, x + w - 1, yy, dark);
  }
}

function shingleRoof(c, cx, topY, baseY, halfTop, halfBase, base, light, dark, outline = P.ink, eave = true) {
  for (let y = topY; y <= baseY; y++) {
    const t = (y - topY) / Math.max(1, baseY - topY);
    const hw = Math.round(halfTop + (halfBase - halfTop) * t);
    const xl = Math.round(cx - hw);
    const xr = Math.round(cx + hw);
    for (let x = xl; x <= xr; x++) {
      let col = base;
      if (x === xl || x === xr || y === topY) col = outline;
      else if (eave && y === baseY) col = dark;
      else {
        const rowIn = (y - topY) % 4;
        const off = Math.floor((y - topY) / 4) % 2 === 0 ? 0 : 3;
        if (rowIn === 3) col = dark;
        else if ((x - xl + off) % 6 === 0) col = dark;
        else {
          // upper-left lighting: left third lighter
          if (x <= xl + Math.round((xr - xl) * 0.34) && rowIn !== 2) col = light;
          if (x > xl + Math.round((xr - xl) * 0.78)) col = dark;
        }
      }
      c.set(x, y, col);
    }
  }
}

function archWindow(c, x, y, w, h, frameCol, frameLit, glassCol, opts = {}) {
  // ink border
  c.rect(x - 1, y - 1, w + 2, h + 2, P.ink);
  // rounded arch top corners (cut ink corners)
  c.set(x - 1, y - 1, [0, 0, 0, 0]);
  c.set(x + w, y - 1, [0, 0, 0, 0]);
  c.set(x - 1, y - 1, P.ink);
  // frame
  c.rect(x, y, w, h, frameCol);
  c.hline(x, x + w - 1, y, frameLit);
  c.vline(x, y, y + h - 1, frameLit);
  // glass
  c.rect(x + 1, y + 1, w - 2, h - 2, glassCol);
  // highlight top-left
  c.hline(x + 1, x + Math.max(1, w - 3), y + 1, P.glassLit);
  c.vline(x + 1, y + 1, y + Math.min(h - 2, 3), P.glassLit);
  // mullions
  const mx = x + Math.floor(w / 2);
  c.vline(mx, y + 1, y + h - 2, frameCol);
  const my = y + Math.floor(h / 2);
  c.hline(x + 1, x + w - 2, my, frameCol);
  if (opts.shutters) {
    c.rect(x - 3, y, 2, h, opts.shutters);
    c.rect(x + w + 1, y, 2, h, opts.shutters);
    c.vline(x - 3, y, y + h - 1, P.ink);
    c.vline(x + w + 2, y, y + h - 1, P.ink);
  }
  if (opts.sill) {
    c.hline(x - 1, x + w, y + h, opts.sill);
    c.hline(x - 1, x + w, y + h + 1, P.ink);
  }
}

function entrance(c, topY, frameCol, frameLit, opts = {}) {
  // Ink outline + frame silhouette widening from arch top down; opening is clear dark.
  const cx = 24;
  const openHalfAt = (y) => (y === topY ? 3 : y === topY + 1 ? 4 : 5);
  for (let y = topY - 1; y <= 47; y++) {
    const oh = y >= topY ? openHalfAt(y) : 4;
    const fh = oh + 1;
    // ink outer
    c.hline(cx - fh - 1, cx + fh, y, P.ink);
    // frame
    c.hline(cx - fh, cx + fh - 1, y, y === topY - 1 ? P.ink : frameCol);
    if (y === topY) {
      c.hline(cx - 4, cx + 3, y, frameLit);
    }
  }
  // frame vertical highlights
  for (let y = topY + 1; y <= 45; y++) {
    const oh = openHalfAt(y);
    const fh = oh + 1;
    c.set(cx - fh, y, frameLit);
    c.set(cx + fh - 1, y, P.ink);
  }
  // dark opening
  for (let y = topY; y <= 47; y++) {
    const oh = openHalfAt(y);
    c.hline(cx - oh, cx + oh - 1, y, P.inkDeep);
  }
  // inner arch shadow line + warm inner glow near bottom
  for (let y = topY + 1; y <= 46; y++) {
    const oh = openHalfAt(y);
    c.set(cx - oh + 1, y, [44, 30, 48]);
  }
  c.hline(cx - 4, cx + 3, 44, [58, 40, 62]);
  c.hline(cx - 4, cx + 3, 45, [48, 32, 54]);
  // threshold step
  c.hline(cx - 6, cx + 5, 46, opts.stepLit || P.stoneLit);
  c.hline(cx - 6, cx + 5, 47, opts.step || P.stone);
  c.set(cx - 7, 46, P.ink); c.set(cx + 6, 46, P.ink);
  c.set(cx - 7, 47, P.ink); c.set(cx + 6, 47, P.ink);
  // knob
  c.set(27, 41, P.gold);
  // ink side borders on step
  c.vline(cx - 6, 46, 47, P.ink);
  c.vline(cx + 5, 46, 47, P.ink);
}

function roundWindow(c, x, y, r, frameCol, frameLit, glassCol, star = false) {
  for (let dy = -r - 1; dy <= r + 1; dy++) {
    for (let dx = -r - 1; dx <= r + 1; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= r + 1 && d > r) c.set(x + dx, y + dy, P.ink);
      else if (d <= r && d > r - 1.5) c.set(x + dx, y + dy, dx < 0 || dy < 0 ? frameLit : frameCol);
      else if (d <= r - 1.5) c.set(x + dx, y + dy, glassCol);
    }
  }
  // glint + optional star
  c.set(x - 2, y - 2, P.glassLit); c.set(x - 1, y - 2, P.glassLit); c.set(x - 2, y - 1, P.glassLit);
  if (star) {
    c.set(x + 1, y, P.gold); c.set(x, y + 1, P.gold); c.set(x + 2, y + 1, P.gold); c.set(x + 1, y + 2, P.gold);
    c.set(x + 1, y + 1, P.parchLit);
  }
}

function newBuilding() {
  return new Cv(48, 48);
}

/* --- 0. Observatory --- */
function buildObservatory() {
  const c = newBuilding();
  // tower body
  c.rect(11, 21, 26, 27, P.ink);
  c.rect(12, 22, 24, 25, P.parchment);
  c.vline(12, 22, 46, P.parchLit);
  c.vline(13, 22, 46, P.parchLit);
  c.vline(35, 22, 46, P.parchShade);
  // stone base
  brickFill(c, 12, 39, 24, 8, P.stone, P.stoneLit, P.stoneDark, P.stoneDark);
  c.hline(11, 36, 39, P.ink);
  // dome (half-ellipse)
  const cx = 23.5, baseY = 22, topY = 6;
  for (let y = topY; y <= baseY; y++) {
    const t = (y - topY) / (baseY - topY);
    const hw = Math.round(15 * Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t))));
    const xl = Math.round(cx - hw), xr = Math.round(cx + hw);
    for (let x = xl; x <= xr; x++) {
      let col = P.water;
      if (x === xl || x === xr || y === topY) col = P.ink;
      else if (y === 12 || y === 17) col = P.waterDark;
      else if (y === 11 || y === 16) col = P.waterLit;
      else if (x < xl + (xr - xl) * 0.38) col = P.waterLit;
      else if (x > xl + (xr - xl) * 0.8) col = P.waterDark;
      // meridian bands
      else if (Math.abs(x - cx) < 1) col = P.waterLit;
      c.set(x, y, col);
    }
  }
  // dome rim
  c.hline(9, 38, 22, P.ink);
  c.hline(10, 37, 23, P.amber);
  c.hline(10, 37, 24, P.amberDark);
  c.set(10, 23, P.amberLit);
  // telescope: brass tube angled upper-right
  for (let i = 0; i < 12; i++) {
    const x = 27 + i, y = 10 - Math.floor(i * 0.62);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const onTube = Math.abs(dy * 3 - dx * 0.0) <= 3 && (dy === 0 || dx === 0 || (dx === 0));
      }
    }
    c.set(x, y - 1, P.ink); c.set(x, y + 1, P.ink);
    c.set(x, y, P.amberLit);
    c.set(x - 1, y - 1, P.ink); c.set(x - 1, y + 1, P.ink);
  }
  // tube thicken with 3 parallel diagonal lines + lens
  for (let i = 0; i < 11; i++) {
    const x = 28 + i, y = 9 - Math.floor(i * 0.62);
    c.set(x + 2, y - 2, P.ink);
    c.set(x + 2, y - 1, P.amber);
    c.set(x + 2, y, P.amberDark);
    c.set(x + 2, y + 1, P.ink);
  }
  // lens end
  c.rect(38, 0, 5, 6, P.ink);
  c.rect(39, 1, 3, 4, P.gold);
  c.set(40, 2, P.parchLit);
  // finial
  c.rect(22, 3, 4, 4, P.ink);
  c.rect(23, 4, 2, 2, P.gold);
  c.set(23, 2, P.gold);
  // round window on tower
  roundWindow(c, 24, 29, 5, P.amber, P.amberLit, P.waterDark, true);
  // side slit windows
  archWindow(c, 14, 27, 5, 8, P.amberDark, P.amberLit, P.waterDark);
  archWindow(c, 29, 27, 5, 8, P.amberDark, P.amberLit, P.waterDark);
  // entrance
  entrance(c, 36, P.wood, P.woodLit, { step: P.stone, stepLit: P.stoneLit });
  // star sparkle on dome
  c.set(16, 10, P.gold); c.set(17, 11, P.gold); c.set(15, 11, P.gold); c.set(16, 12, P.gold);
  // round bottom corners -> transparent
  for (const [x, y] of [[11, 47], [12, 47], [11, 46], [36, 47], [35, 47], [36, 46]]) c.set(x, y, [0, 0, 0], 0);
  return c.png;
}

/* --- 1. Laboratory --- */
function buildLaboratory() {
  const c = newBuilding();
  // walls
  c.rect(6, 21, 36, 27, P.ink);
  brickFill(c, 7, 22, 34, 25, P.parchment, P.parchLit, P.parchShade, P.stoneDark);
  // wood framing
  for (const bx of [7, 8, 39, 40]) c.vline(bx, 22, 46, bx === 7 || bx === 8 ? P.wood : P.woodDark);
  c.hline(7, 40, 22, P.ink);
  c.hline(7, 40, 34, P.woodDark);
  c.hline(7, 40, 35, P.wood);
  // stone foundation
  brickFill(c, 7, 41, 34, 6, P.stone, P.stoneLit, P.stoneDark, P.stoneDark);
  // roof
  shingleRoof(c, 23.5, 10, 21, 15, 20, P.rust, P.rustLit, P.rustDark);
  // chimney
  brickFill(c, 33, 3, 7, 11, P.stone, P.stoneLit, P.stoneDark, P.stoneDark);
  c.frame(32, 2, 9, 11, P.ink);
  c.hline(32, 40, 3, P.stoneLit);
  c.hline(33, 39, 4, P.ink);
  c.rect(34, 4, 5, 8, P.stone);
  c.vline(34, 4, 11, P.stoneLit);
  c.vline(38, 4, 11, P.stoneDark);
  for (let y = 5; y <= 11; y++) if (y % 3 === 0) c.hline(34, 38, y, P.stoneDark);
  // smoke puffs
  c.rect(35, 0, 3, 2, P.smoke); c.set(35, 0, [0, 0, 0], 0);
  c.rect(39, 0, 2, 3, P.smoke); c.set(40, 2, [0, 0, 0], 0);
  // big window with bubbling flask (left)
  archWindow(c, 11, 25, 11, 10, P.woodDark, P.wood, P.glassDark);
  // flask silhouette inside window
  c.rect(14, 29, 5, 4, P.mossDark);
  c.rect(15, 28, 3, 2, P.glass);
  c.hline(14, 18, 31, P.mossLit);
  c.rect(15, 30, 3, 2, P.mossLit);
  c.set(16, 26, P.mossLit); c.set(18, 27, P.glassLit);
  c.set(12, 26, P.glassLit); c.set(13, 26, P.glassLit);
  // right window
  archWindow(c, 28, 26, 8, 9, P.woodDark, P.wood, P.glass, { sill: P.woodDark });
  c.set(29, 27, P.glassLit); c.set(30, 27, P.glassLit);
  // little science banner / sign above door
  c.rect(19, 24, 10, 6, P.ink);
  c.rect(20, 25, 8, 4, P.amber);
  c.hline(20, 27, 25, P.amberLit);
  // flask icon on sign
  c.set(23, 26, P.parchLit); c.set(24, 26, P.parchLit);
  c.set(22, 27, P.parchLit); c.set(25, 27, P.parchLit); c.set(23, 27, P.glass); c.set(24, 27, P.glass);
  // entrance
  entrance(c, 36, P.stone, P.stoneLit, { step: P.stone, stepLit: P.stoneLit });
  // lab door frame uses ink/stone; add amber pipe detail on left
  c.vline(9, 28, 38, P.amberDark); c.set(9, 33, P.amberLit); c.set(9, 35, P.amberLit);
  // rounded bottom corners
  for (const [x, y] of [[6, 47], [7, 47], [6, 46], [41, 47], [40, 47], [41, 46]]) c.set(x, y, [0, 0, 0], 0);
  return c.png;
}

/* --- 2. Archive --- */
function buildArchive() {
  const c = newBuilding();
  // facade
  c.rect(4, 17, 40, 31, P.ink);
  brickFill(c, 5, 18, 38, 30, P.parchment, P.parchLit, P.parchShade, P.stoneDark);
  // stone base
  brickFill(c, 5, 42, 38, 6, P.stone, P.stoneLit, P.stoneDark, P.stoneDark);
  // pediment roof (plum with amber trim)
  shingleRoof(c, 23.5, 5, 18, 3, 22, P.plum || [88, 60, 100], [122, 88, 138], [58, 38, 70]);
  // amber trim under pediment
  c.hline(2, 45, 18, P.amberDark);
  c.hline(2, 45, 19, P.amber);
  c.hline(2, 45, 20, P.ink);
  // pediment book emblem
  c.rect(17, 10, 14, 7, P.ink);
  c.rect(18, 11, 12, 5, P.parchLit);
  c.vline(23, 11, 15, P.ink); c.vline(24, 11, 15, P.ink);
  c.hline(19, 22, 13, P.amberDark); c.hline(25, 28, 13, P.amberDark);
  c.hline(18, 29, 15, P.woodDark);
  // columns flanking the entrance
  for (const colX of [7, 14, 32, 39]) {
    c.rect(colX - 1, 21, 4, 23, P.ink);
    c.rect(colX, 22, 2, 21, P.stoneLit);
    c.vline(colX + 1, 22, 42, P.stone);
    c.rect(colX - 2, 21, 6, 2, P.ink);
    c.hline(colX - 1, colX + 2, 22, P.stoneLit);
    c.rect(colX - 2, 42, 6, 2, P.ink);
    c.hline(colX - 1, colX + 2, 43, P.stone);
  }
  // central big bookshelf window
  c.rect(17, 22, 14, 13, P.ink);
  c.rect(18, 23, 12, 11, P.woodDark);
  c.rect(19, 24, 10, 9, P.wood);
  // shelf rows with colorful book spines
  const bookCols = [P.rust, P.amber, P.moss, P.water, P.parchLit, P.rustLit, P.mossLit];
  for (let row = 0; row < 3; row++) {
    const sy = 25 + row * 3;
    for (let x = 19; x <= 28; x++) {
      c.set(x, sy, bookCols[(x + row * 2) % bookCols.length]);
      c.set(x, sy + 1, bookCols[(x + row * 2) % bookCols.length]);
      c.set(x, sy + 2, P.woodDark);
    }
  }
  c.frame(17, 22, 14, 13, P.ink);
  c.frame(18, 23, 12, 11, P.amberDark);
  c.set(18, 23, P.amberLit);
  // small parchment banners on outer columns
  c.rect(5, 24, 2, 7, P.amber); c.vline(5, 24, 30, P.amberLit); c.hline(5, 6, 31, P.rustDark);
  c.rect(41, 24, 2, 7, P.amber); c.vline(41, 24, 30, P.amberLit); c.hline(41, 42, 31, P.rustDark);
  // entrance
  entrance(c, 35, P.wood, P.woodLit, { step: P.stone, stepLit: P.stoneLit });
  // grand steps
  c.hline(15, 32, 46, P.stoneLit);
  c.hline(15, 32, 47, P.stone);
  c.hline(14, 14, 46, P.ink); c.hline(33, 33, 46, P.ink);
  c.hline(14, 14, 47, P.ink); c.hline(33, 33, 47, P.ink);
  // fill step interior matching? (step drawn inside body already)
  // corner ink/server: side pillars
  for (const [x, y] of [[4, 47], [5, 47], [4, 46], [43, 47], [42, 47], [43, 46]]) c.set(x, y, [0, 0, 0], 0);
  return c.png;
}

/* --- 3. District (market hall) --- */
function buildDistrict() {
  const c = newBuilding();
  // body
  c.rect(5, 22, 38, 26, P.ink);
  c.rect(6, 23, 36, 24, P.parchment);
  c.vline(6, 23, 46, P.parchLit);
  c.vline(7, 23, 46, P.parchLit);
  c.vline(40, 23, 46, P.parchShade);
  // timber framing
  for (const bx of [6, 7, 40, 41]) c.vline(bx, 23, 46, bx <= 7 ? P.wood : P.woodDark);
  c.hline(6, 41, 23, P.ink);
  c.hline(6, 41, 36, P.woodDark);
  c.hline(6, 41, 37, P.wood);
  // stone base
  brickFill(c, 6, 42, 36, 5, P.stone, P.stoneLit, P.stoneDark, P.stoneDark);
  // striped awning roof
  const awTop = 11, awBot = 22;
  for (let y = awTop; y < awBot; y++) {
    for (let x = 1; x <= 46; x++) {
      const stripe = Math.floor((x - 2) / 4) % 2 === 0 ? P.rust : P.parchment;
      let col = stripe;
      if (y === awTop) col = P.ink;
      if (y === awTop + 1) col = stripe === P.rust ? P.rustLit : P.parchLit;
      if (x === 1 || x === 46) col = P.ink;
      // subtle bottom shade
      if (y === awBot - 1) col = stripe === P.rust ? P.rustDark : P.parchShade;
      c.set(x, y, col);
    }
  }
  // scalloped awning edge
  for (let x = 1; x <= 46; x++) {
    const stripe = Math.floor((x - 2) / 4) % 2 === 0 ? P.rust : P.parchment;
    if (x === 1 || x === 46) { c.set(x, awBot, P.ink); continue; }
    c.set(x, awBot, P.ink);
    if ((x - 2) % 4 !== 0 && (x - 2) % 4 !== 3) {
      c.set(x, awBot, stripe === P.rust ? P.rustDark : P.parchShade);
      if ((x - 2) % 4 === 1) c.set(x, awBot + 1, stripe);
    }
  }
  // cupola above awning
  c.rect(19, 4, 10, 8, P.ink);
  c.rect(20, 5, 8, 7, P.parchment);
  c.hline(20, 27, 5, P.parchLit);
  shingleRoof(c, 23.5, 1, 5, 2, 7, P.amber, P.amberLit, P.amberDark);
  c.hline(19, 28, 5, P.ink);
  // gold coin emblem in cupola
  c.rect(22, 7, 4, 4, P.ink);
  c.rect(23, 8, 2, 2, P.gold);
  c.set(23, 8, P.parchLit);
  // hanging lanterns at awning ends
  for (const lx of [3, 44]) {
    c.vline(lx, 20, 24, P.ink);
    c.rect(lx - 1, 25, 3, 3, P.ink);
    c.rect(lx, 26, 1, 1, P.gold);
  }
  // shop windows with mini striped awnings
  archWindow(c, 10, 28, 8, 8, P.woodDark, P.wood, P.glass);
  archWindow(c, 30, 28, 8, 8, P.woodDark, P.wood, P.glass);
  // mini awnings above windows
  const miniAwn = (x0) => {
    for (let x = x0; x < x0 + 12; x++) {
      const col = Math.floor((x - x0) / 3) % 2 === 0 ? P.rust : P.parchment;
      c.set(x, 26, col); c.set(x, 27, P.ink);
    }
    c.hline(x0, x0 + 11, 25, P.ink);
    c.hline(x0 + 1, x0 + 10, 26, P.rustLit);
  };
  // draw windows first then trim; windows drawn above may overlap awnings, so redo framing
  // simpler: place small awnings directly
  c.rect(9, 26, 10, 2, P.rust);
  c.hline(9, 18, 26, P.rustLit);
  c.hline(9, 18, 27, P.ink);
  c.set(12, 26, P.parchment); c.set(13, 26, P.parchment); c.set(16, 26, P.parchment); c.set(17, 26, P.parchment);
  c.rect(29, 26, 10, 2, P.rust);
  c.hline(29, 38, 26, P.rustLit);
  c.hline(29, 38, 27, P.ink);
  c.set(32, 26, P.parchment); c.set(33, 26, P.parchment); c.set(36, 26, P.parchment); c.set(37, 26, P.parchment);
  // door entrance
  entrance(c, 36, P.wood, P.woodLit, { step: P.stone, stepLit: P.stoneLit });
  // crates beside door
  c.rect(8, 38, 6, 6, P.ink);
  c.rect(9, 39, 4, 4, P.wood);
  c.hline(9, 12, 39, P.woodLit);
  c.vline(11, 39, 42, P.woodDark);
  c.rect(34, 39, 5, 5, P.ink);
  c.rect(35, 40, 3, 3, P.wood);
  c.set(35, 40, P.woodLit);
  // ink bottom edge
  c.hline(5, 42, 47, P.ink);
  return c.png;
}

/* --- 4. Garden (greenhouse) --- */
function buildGarden() {
  const c = newBuilding();
  // brick base wall
  c.rect(5, 26, 38, 22, P.ink);
  brickFill(c, 6, 27, 36, 20, P.rust, P.rustLit, P.rustDark, P.stoneDark);
  c.hline(6, 41, 27, P.parchLit);
  // stone foundation
  brickFill(c, 6, 42, 36, 5, P.stone, P.stoneLit, P.stoneDark, P.stoneDark);
  // glass arch roof (dome shape)
  const cx = 23.5, topY = 5, baseY = 27;
  for (let y = topY; y <= baseY; y++) {
    const t = (y - topY) / (baseY - topY);
    const hw = Math.round(19 * Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t))));
    const xl = Math.round(cx - hw), xr = Math.round(cx + hw);
    for (let x = xl; x <= xr; x++) {
      let col = P.glassDark;
      if (x === xl || x === xr || y === topY) col = P.ink;
      else {
        // inside roof: glass panes + plants visible through the glass
        const paneIndex = Math.floor((x - (cx - 19)) / 6);
        const paneRow = Math.floor((y - topY) / 6);
        if ((x - (cx - 19)) % 6 === 0 || (y - topY) % 6 === 0) col = P.parchment; // mullions
        else if ((y >= 15 && y <= 25) && ((x >= 10 && x <= 17) || (x >= 20 && x <= 27) || (x >= 30 && x <= 37))) {
          // leafy plants inside
          const lx = (x + y) % 4;
          col = lx === 0 ? P.leafDark : lx === 1 ? P.leaf : P.leafLit;
          if ((x === 17 && y === 24) || (x === 26 && y === 23) || (x === 33 && y === 25)) col = P.amberLit;
          if ((x === 12 && y === 24) || (x === 23 && y === 25) || (x === 35 && y === 22)) col = P.rustLit;
        } else {
          col = P.glass;
          if (x < xl + (xr - xl) * 0.35 && y < 19) col = P.glassLit;
          if (y > 21 && x > cx + 4) col = P.glassDark;
        }
      }
      c.set(x, y, col);
    }
  }
  // roof outline re-stroke and brass finial
  c.rect(22, 1, 4, 4, P.ink);
  c.rect(23, 2, 2, 2, P.gold);
  c.set(23, 0, P.gold);
  // eave / lintel
  c.hline(5, 42, 27, P.ink);
  c.hline(6, 41, 28, P.parchLit);
  c.hline(6, 41, 29, P.woodDark);
  // side arched windows on brick base
  archWindow(c, 10, 32, 7, 8, P.woodDark, P.wood, P.glass);
  archWindow(c, 31, 32, 7, 8, P.woodDark, P.wood, P.glass);
  // climbing vines
  for (let y = 28; y <= 40; y++) {
    const x = 7 + Math.round(Math.sin(y * 0.9) * 1.2);
    c.set(x, y, P.mossDark);
    if (y % 3 === 0) { c.set(x + 1, y, P.moss); c.set(x - 1, y, P.mossLit); }
  }
  for (let y = 29; y <= 39; y++) {
    const x = 40 - Math.round(Math.sin(y * 0.8) * 1.2);
    c.set(x, y, P.mossDark);
    if (y % 3 === 1) { c.set(x - 1, y, P.moss); c.set(x + 1, y, P.mossLit); }
  }
  // flowers at base corners
  for (const [x, y, col] of [[7, 41, P.amberLit], [8, 40, P.parchLit], [40, 41, P.amberLit], [39, 40, P.parchLit]]) {
    c.set(x, y, col); c.set(x, y + 1, P.mossDark);
  }
  // entrance with wooden frame
  entrance(c, 36, P.wood, P.woodLit, { step: P.stone, stepLit: P.stoneLit });
  // little vine over door
  c.hline(18, 29, 35, P.mossDark);
  c.set(19, 34, P.moss); c.set(22, 35, P.mossLit); c.set(26, 34, P.moss); c.set(28, 35, P.mossLit);
  // transparent bottom corners
  for (const [x, y] of [[5, 47], [6, 47], [5, 46], [42, 47], [41, 47], [42, 46]]) c.set(x, y, [0, 0, 0], 0);
  return c.png;
}

/* --- 5. Village (cozy cottage) --- */
function buildVillage() {
  const c = newBuilding();
  // walls
  c.rect(7, 23, 34, 25, P.ink);
  c.rect(8, 24, 32, 23, P.parchment);
  c.vline(8, 24, 46, P.parchLit);
  c.vline(9, 24, 46, P.parchLit);
  c.vline(39, 24, 46, P.parchShade);
  // timber frame beams
  c.hline(8, 39, 24, P.ink);
  c.hline(8, 39, 30, P.woodDark);
  c.hline(8, 39, 31, P.wood);
  for (const bx of [8, 9, 38, 39]) c.vline(bx, 24, 46, bx <= 9 ? P.wood : P.woodDark);
  // diagonal-ish braces in corners
  for (let i = 0; i < 5; i++) {
    c.set(11 + i, 26 + i, P.woodDark);
    c.set(36 - i, 26 + i, P.woodDark);
  }
  // stone foundation
  brickFill(c, 8, 42, 32, 5, P.stone, P.stoneLit, P.stoneDark, P.stoneDark);
  // big amber gable roof
  shingleRoof(c, 23.5, 7, 23, 8, 23, P.amber, P.amberLit, P.amberDark);
  // roof ridge highlight
  c.hline(22, 25, 8, P.parchLit); c.set(21, 9, P.amberLit); c.set(26, 9, P.amberLit);
  // chimney
  brickFill(c, 33, 2, 7, 11, P.rust, P.rustLit, P.rustDark, P.rustDark);
  c.frame(32, 1, 9, 11, P.ink);
  c.rect(33, 0, 7, 2, P.stone);
  c.frame(32, 0, 9, 3, P.ink);
  c.hline(33, 40, 1, P.stoneLit);
  // round attic window in gable
  roundWindow(c, 24, 16, 4, P.woodDark, P.wood, P.glassDark, true);
  // left window with moss shutters and flower box
  archWindow(c, 12, 28, 7, 8, P.woodDark, P.wood, P.glass, { shutters: P.moss, sill: P.wood });
  // flower box
  c.rect(11, 36, 9, 2, P.ink);
  c.hline(12, 18, 36, P.woodLit);
  c.hline(12, 18, 37, P.woodDark);
  for (const [fx, col] of [[12, P.rustLit], [14, P.gold], [16, P.parchLit], [18, P.rustLit]]) c.set(fx, 35, col);
  c.set(13, 35, P.mossLit); c.set(15, 35, P.mossLit); c.set(17, 35, P.mossLit);
  // right window with amber shutters
  archWindow(c, 30, 29, 6, 7, P.woodDark, P.wood, P.glass, { shutters: P.amberDark, sill: P.wood });
  // lantern by the door
  c.vline(31, 37, 41, P.ink);
  c.rect(30, 37, 3, 3, P.ink);
  c.set(31, 38, P.gold); c.set(31, 39, P.amberLit);
  // door
  entrance(c, 36, P.wood, P.woodLit, { step: P.wood, stepLit: P.woodLit });
  // doorstep stone
  c.hline(17, 30, 46, P.stoneLit);
  c.hline(17, 30, 47, P.stone);
  c.set(16, 46, P.ink); c.set(31, 46, P.ink); c.set(16, 47, P.ink); c.set(31, 47, P.ink);
  // tiny bush bottom-left
  c.rect(4, 42, 5, 5, P.ink);
  c.rect(5, 43, 3, 3, P.moss);
  c.set(5, 43, P.mossLit); c.set(4, 47, [0, 0, 0], 0); c.set(8, 47, [0, 0, 0], 0);
  // transparent corners
  for (const [x, y] of [[7, 47], [8, 47], [7, 46], [40, 47], [39, 47], [40, 46]]) c.set(x, y, [0, 0, 0], 0);
  return c.png;
}

function buildBuildings() {
  const sheet = new Cv(288, 48);
  const frames = [buildObservatory(), buildLaboratory(), buildArchive(), buildDistrict(), buildGarden(), buildVillage()];
  frames.forEach((png, i) => sheet.blitRaw(png, 0, 0, 48, 48, i * 48, 0));
  return sheet.png;
}

/* ------------------------------------------------------------------ */
/*  d) OBJECTS (224x16, 14 frames of 16x16, index == OBJECT_FRAMES)    */
/*  0 building, 1 cabinet, 2 book, 3 noticeboard, 4 computer,          */
/*  5 portal, 6 tree, 7 bush, 8 rock, 9 lantern, 10 fountain,          */
/*  11 sign, 12 flower, 13 bench                                        */
/* ------------------------------------------------------------------ */
function objMiniHouse() {
  const c = new Cv(16, 16);
  // roof
  for (let y = 1; y <= 6; y++) {
    const hw = 1 + Math.floor((y - 1) * 0.6);
    const xl = 8 - hw, xr = 7 + hw;
    for (let x = xl; x <= xr; x++) {
      let col = P.rust;
      if (x === xl || x === xr || y === 1) col = P.ink;
      else if (x <= xl + 2) col = P.rustLit;
      else if (x >= xr - 1) col = P.rustDark;
      c.set(x, y, col);
    }
  }
  c.hline(2, 13, 6, P.ink);
  // eave highlight
  c.hline(3, 12, 6, P.amber);
  c.hline(2, 13, 7, P.ink);
  // wall
  c.rect(3, 7, 10, 7, P.ink);
  c.rect(4, 8, 8, 6, P.parchment);
  c.vline(4, 8, 13, P.parchLit);
  c.vline(11, 8, 13, P.parchShade);
  // window
  c.rect(5, 9, 2, 2, P.glass);
  c.set(5, 9, P.glassLit);
  c.frame(5, 9, 2, 2, P.ink);
  // door
  c.rect(7, 10, 3, 4, P.ink);
  c.rect(8, 11, 1, 3, P.amberLit);
  // foundation
  c.hline(3, 12, 14, P.ink);
  c.hline(4, 11, 13, P.stone);
  return c.png;
}

function objBook() {
  const c = new Cv(16, 16);
  // book cover (slightly tilted look, front-facing)
  c.rect(3, 3, 10, 10, P.ink);
  c.rect(4, 4, 8, 8, P.rust);
  c.vline(4, 4, 11, P.rustDark); // spine
  c.hline(5, 11, 4, P.rustLit);
  // pages
  c.rect(5, 12, 8, 2, P.ink);
  c.hline(6, 11, 12, P.parchLit);
  c.hline(6, 11, 13, P.parchShade);
  // gold emblem
  c.rect(7, 6, 3, 3, P.gold);
  c.set(7, 6, P.parchLit);
  c.set(8, 8, P.amberDark);
  // bookmark
  c.vline(10, 4, 8, P.parchment);
  c.set(10, 9, P.ink);
  return c.png;
}

function objNoticeboard() {
  const c = new Cv(16, 16);
  // posts
  c.rect(3, 10, 2, 5, P.ink);
  c.vline(4, 10, 14, P.woodDark);
  c.rect(11, 10, 2, 5, P.ink);
  c.vline(12, 10, 14, P.woodDark);
  // board
  c.rect(1, 2, 14, 9, P.ink);
  c.rect(2, 3, 12, 7, P.wood);
  c.hline(2, 13, 3, P.woodLit);
  c.hline(2, 13, 9, P.woodDark);
  // pinned notes
  c.rect(3, 4, 3, 3, P.parchLit); c.set(4, 4, P.rust);
  c.rect(7, 4, 3, 4, P.amberLit); c.set(8, 4, P.moss);
  c.rect(11, 4, 2, 3, P.parchment); c.set(11, 5, P.rust);
  c.hline(3, 5, 5, P.parchShade); c.hline(3, 5, 6, P.parchShade);
  c.hline(7, 9, 6, P.amberDark); c.hline(7, 9, 7, P.amberDark);
  // footing
  c.hline(2, 13, 14, P.ink);
  return c.png;
}

function objPortal() {
  const c = new Cv(16, 16);
  // outer oval ring
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = (x - 7.5) / 6.2, dy = (y - 7.5) / 7.2;
      const d = dx * dx + dy * dy;
      if (d <= 1.0 && d > 0.72) {
        c.set(x, y, d > 0.9 ? P.ink : (y < 7 ? P.amberLit : P.amber));
      } else if (d <= 0.72) {
        // swirling core
        const ang = Math.atan2(y - 7.5, x - 7.5);
        const r = Math.sqrt(d);
        const swirl = Math.sin(ang * 2 + r * 10);
        let col = swirl > 0.3 ? P.waterLit : swirl > -0.4 ? P.water : P.waterDark;
        if (r < 0.22) col = P.glassLit;
        c.set(x, y, col);
      }
    }
  }
  // ink outline ring accents + sparkles
  for (const [x, y] of [[7, 0], [8, 0], [0, 7], [15, 7], [7, 15], [8, 15]]) c.set(x, y, P.ink);
  c.set(2, 2, P.gold); c.set(13, 3, P.gold); c.set(13, 12, P.amberLit); c.set(2, 13, P.amberLit);
  return c.png;
}

function objRock() {
  const c = new Cv(16, 16);
  const shape = [
    [5, 4, 6], [4, 5, 8], [3, 6, 10], [2, 7, 12], [2, 8, 12], [2, 9, 12], [3, 10, 10], [4, 11, 8], [5, 12, 6],
  ];
  for (const [x, y, w] of shape) c.hline(x, x + w - 1, y, P.stone);
  // shading
  for (let y = 6; y <= 11; y++) {
    c.set(3, y, P.stoneLit); c.set(4, y, P.stoneLit);
    c.set(12, y, P.stoneDark); c.set(13, y, P.stoneDark);
  }
  c.hline(5, 10, 5, P.stoneLit);
  // ink outline
  for (let y = 3; y <= 13; y++) {
    for (let x = 1; x <= 14; x++) {
      const inside = (x >= 2 && x <= 13 && y >= 5 && y <= 12) || (x >= 4 && x <= 11 && y >= 4 && y <= 12);
      if (!inside) continue;
    }
  }
  // explicit ink border around rock silhouette
  for (let y = 4; y <= 12; y++) {
    for (let x = 2; x <= 13; x++) {
      const i = (y * 16 + x) * 4;
      const solid = c.png.data[i + 3] > 0;
      if (!solid) continue;
      const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const j = ((y + dy) * 16 + (x + dx)) * 4;
        return c.png.data[j + 3] === 0;
      });
      if (nb) c.set(x, y, P.ink);
    }
  }
  // moss patch + highlight
  c.set(6, 6, P.moss); c.set(7, 6, P.mossLit); c.set(6, 7, P.mossDark); c.set(9, 9, P.mossLit);
  c.set(5, 6, P.stoneLit);
  // base shadow
  c.hline(4, 11, 13, P.ink);
  return c.png;
}

function objLantern() {
  const c = new Cv(16, 16);
  // pole and base
  c.rect(7, 8, 2, 6, P.ink);
  c.vline(7, 9, 13, P.wood);
  c.rect(5, 13, 6, 2, P.ink);
  c.hline(6, 9, 13, P.stone);
  c.hline(6, 9, 14, P.stoneDark);
  // lamp housing
  c.rect(4, 2, 8, 7, P.ink);
  c.rect(5, 3, 6, 5, P.amberDark);
  c.rect(6, 4, 4, 3, P.gold);
  c.rect(7, 4, 2, 3, P.parchLit);
  c.set(7, 6, P.amberLit);
  // inner glow highlight
  c.set(7, 4, P.white);
  // cap
  c.rect(3, 1, 10, 2, P.ink);
  c.hline(4, 11, 1, P.amber);
  c.hline(5, 10, 0, P.ink);
  // little glow sparkles
  c.set(2, 4, P.gold); c.set(13, 5, P.amberLit); c.set(3, 8, P.amberLit);
  return c.png;
}

function objFountain() {
  const c = new Cv(16, 16);
  // basin
  c.hline(3, 12, 8, P.ink);
  c.rect(2, 9, 12, 4, P.ink);
  c.hline(3, 12, 9, P.stoneLit);
  c.hline(3, 12, 10, P.stone);
  c.hline(3, 12, 11, P.stone);
  c.hline(3, 12, 12, P.stoneDark);
  c.hline(2, 13, 13, P.ink);
  // water surface
  c.rect(4, 9, 8, 2, P.water);
  c.hline(5, 10, 9, P.waterLit);
  c.set(6, 9, P.waterHi); c.set(9, 9, P.waterHi);
  c.set(5, 10, P.waterLit); c.set(10, 10, P.waterLit);
  // central pedestal + bowl
  c.rect(7, 4, 2, 5, P.ink);
  c.vline(8, 5, 8, P.stone);
  c.rect(5, 4, 6, 2, P.ink);
  c.hline(6, 9, 4, P.stoneLit);
  c.hline(6, 9, 5, P.stone);
  // spout water
  c.set(7, 2, P.waterHi); c.set(8, 2, P.waterLit);
  c.set(5, 6, P.waterLit); c.set(10, 6, P.waterLit);
  c.set(5, 7, P.waterHi); c.set(10, 7, P.waterHi);
  c.set(7, 3, P.waterHi); c.set(8, 3, P.waterHi);
  // top finial
  c.rect(8, 1, 1, 2, P.stone);
  return c.png;
}

function objFlower() {
  const c = new Cv(16, 16);
  // stem
  c.vline(8, 7, 13, P.mossDark);
  c.set(7, 9, P.moss); c.set(7, 10, P.mossLit);
  c.set(9, 10, P.moss); c.set(10, 9, P.mossLit);
  // leaves
  c.hline(5, 7, 11, P.moss); c.set(5, 10, P.mossLit);
  c.set(9, 11, P.moss); c.set(10, 11, P.moss);
  // flower head (cream petals, amber center)
  c.rect(5, 3, 6, 5, P.ink);
  c.rect(5, 4, 6, 3, P.parchLit);
  c.rect(6, 2, 4, 1, P.ink);
  c.rect(6, 3, 4, 1, P.parchment);
  c.rect(6, 6, 4, 2, P.ink);
  c.rect(6, 7, 4, 1, P.parchment);
  // inner petals/center
  c.rect(7, 4, 2, 2, P.gold);
  c.set(7, 4, P.parchLit);
  c.set(5, 4, P.parchLit); c.set(10, 4, P.parchShade);
  // tiny bud
  c.set(12, 6, P.ink); c.set(12, 7, P.amberLit); c.set(11, 8, P.mossDark);
  return c.png;
}

function objBench() {
  const c = new Cv(16, 16);
  // backrest
  c.rect(1, 4, 14, 5, P.ink);
  c.rect(2, 5, 12, 3, P.wood);
  c.hline(2, 13, 5, P.woodLit);
  c.hline(2, 13, 7, P.woodDark);
  c.vline(5, 5, 7, P.woodDark); c.vline(10, 5, 7, P.woodDark);
  // seat
  c.rect(1, 9, 14, 3, P.ink);
  c.hline(2, 13, 9, P.woodLit);
  c.hline(2, 13, 10, P.wood);
  c.hline(2, 13, 11, P.woodDark);
  // legs / armrests
  for (const lx of [2, 12]) {
    c.rect(lx, 12, 2, 3, P.ink);
    c.vline(lx, 12, 14, P.woodDark);
  }
  // armrests
  c.rect(1, 8, 2, 2, P.ink); c.rect(13, 8, 2, 2, P.ink);
  c.set(2, 8, P.woodDark); c.set(13, 8, P.woodDark);
  // base shadow
  c.hline(4, 11, 15, P.ink);
  return c.png;
}

function objNpcArchivist() {
  // Small robed archivist facing down, holding a book. 16x16, transparent bg.
  const c = new Cv(16, 16);
  const O = P.ink;
  const robe = [112, 76, 144], robeL = [152, 112, 180], robeD = [78, 50, 108];
  // hood / head
  c.hline(5, 10, 0, O);
  c.hline(6, 9, 0, robeL);
  for (let y = 1; y <= 6; y++) {
    c.set(4, y, O); c.set(11, y, O);
    for (let x = 5; x <= 10; x++) {
      let col = robe;
      if (y <= 2 && x <= 8) col = robeL;
      if (y >= 4 && x >= 6 && x <= 9) col = P.skin;
      if (y === 4 && (x === 5 || x === 10)) col = robe;
      c.set(x, y, col);
    }
  }
  c.set(6, 5, O); c.set(9, 5, O); // eyes
  c.set(7, 6, P.skinShade); c.set(8, 6, P.skinShade); // mouth
  c.hline(5, 10, 7, O); // shoulder line
  // robe body, flaring toward hem
  for (let y = 8; y <= 14; y++) {
    const xl = y >= 13 ? 3 : 4, xr = y >= 13 ? 12 : 11;
    c.set(xl - 1, y, O); c.set(xr + 1, y, O);
    for (let x = xl; x <= xr; x++) {
      let col = robe;
      if (x === xl || x === xl + 1) col = robeL;
      if (x === xr || x === xr - 1) col = robeD;
      c.set(x, y, col);
    }
  }
  c.hline(3, 12, 15, O);
  c.set(5, 15, robeD); c.set(10, 15, robeD);
  // sleeves/hands holding book at chest
  c.set(3, 10, O); c.set(3, 11, O); c.set(4, 10, robeL); c.set(4, 11, P.skin);
  c.set(12, 10, O); c.set(12, 11, O); c.set(11, 10, robeD); c.set(11, 11, P.skin);
  // book: gold cover, cream pages, ink outline
  c.rect(6, 9, 5, 4, O);
  c.rect(7, 10, 3, 2, P.gold);
  c.hline(7, 9, 10, P.parchLit);
  c.set(8, 10, P.amberDark); c.set(7, 11, P.amberLit);
  return c.png;
}

function objStudyDesk() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // desktop
  c.rect(1, 5, 14, 4, O);
  c.hline(2, 13, 6, P.woodLit);
  c.hline(2, 13, 7, P.wood);
  c.hline(2, 13, 8, P.woodDark);
  // papers + quill on top
  c.rect(3, 3, 6, 3, O);
  c.rect(4, 4, 4, 1, P.parchLit);
  c.set(4, 5, P.parchShade); c.set(6, 5, P.parchShade);
  c.rect(9, 4, 4, 2, O);
  c.hline(10, 11, 4, P.parchment);
  c.hline(10, 11, 5, P.parchShade);
  c.set(13, 4, P.amberLit); c.set(13, 3, P.amber);
  // drawer front
  c.rect(3, 9, 10, 4, O);
  c.rect(4, 10, 8, 2, P.wood);
  c.hline(4, 11, 10, P.woodLit);
  c.set(5, 11, P.gold); c.set(10, 11, P.gold);
  // legs
  c.rect(2, 12, 2, 4, O); c.vline(2, 12, 15, P.woodDark);
  c.rect(12, 12, 2, 4, O); c.vline(13, 12, 15, P.woodDark);
  c.set(2, 15, [0, 0, 0], 0); c.set(13, 15, [0, 0, 0], 0);
  return c.png;
}

function objShrine() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // glowing amber orb / topic flame
  for (let y = 1; y <= 7; y++) {
    for (let x = 4; x <= 11; x++) {
      const dx = (x - 7.5) / 3.6, dy = (y - 4.5) / 3.4;
      const d = dx * dx + dy * dy;
      if (d <= 1) {
        let col = P.amber;
        if (d > 0.78) col = O;
        else if (d > 0.55) col = P.amberLit;
        else col = P.gold;
        if (x <= 7 && y <= 4) col = P.parchLit;
        c.set(x, y, col);
      }
    }
  }
  // sparkles / glow pixels
  c.set(3, 3, P.gold); c.set(12, 2, P.amberLit); c.set(2, 6, P.amber); c.set(13, 6, P.gold);
  c.set(7, 0, P.amberLit); c.set(8, 0, P.gold);
  // altar top slab
  c.rect(3, 7, 10, 3, O);
  c.hline(4, 11, 7, P.stoneLit);
  c.hline(4, 11, 8, P.stone);
  // stone pillar
  c.rect(5, 10, 6, 3, O);
  c.rect(6, 10, 4, 3, P.stone);
  c.vline(6, 10, 12, P.stoneLit); c.vline(9, 10, 12, P.stoneDark);
  // base
  c.rect(2, 13, 12, 3, O);
  c.hline(3, 12, 13, P.stoneLit);
  c.hline(3, 12, 14, P.stone);
  c.set(3, 13, P.gold); c.set(12, 13, P.amberLit);
  return c.png;
}

function objVirtualCabinet() {
  const c = new Cv(16, 16);
  const O = P.ink;
  const frame = [64, 52, 100], frameL = [98, 82, 146], frameD = [44, 36, 74];
  const cyan = [86, 204, 214], cyanL = [164, 242, 244], cyanD = [48, 144, 166];
  // outer cabinet silhouette
  c.rect(3, 0, 10, 15, O);
  c.rect(4, 1, 8, 13, frame);
  c.vline(4, 1, 13, frameL);
  c.vline(11, 1, 13, frameD);
  // shelf boards
  for (const sy of [4, 8, 12]) {
    c.hline(4, 11, sy, frameD);
    c.hline(4, 11, sy + 1, O);
  }
  // glowing teal books on shelves
  const books = [
    [5, 2, 2, cyan], [8, 2, 2, cyanL], [10, 3, 1, cyanD],
    [5, 6, 2, cyanL], [7, 6, 1, cyan], [9, 6, 2, cyanD],
    [5, 10, 2, cyan], [8, 10, 1, cyanL], [9, 10, 2, cyan],
    [5, 13, 2, cyanD], [8, 13, 2, cyan],
  ];
  for (const [bx, by, bh, col] of books) {
    c.rect(bx, by, 1, bh, col);
    c.set(bx, by, cyanL);
  }
  // central magic orb on top shelf
  c.rect(6, 2, 2, 2, cyanL); c.set(6, 2, P.white);
  // magical glow leaking outside cabinet
  for (const [x, y, col] of [[2, 2, cyanL], [2, 7, cyan], [13, 5, cyanL], [13, 11, cyan], [1, 5, cyanD], [14, 9, cyanD], [7, 15, cyanL], [9, 15, cyan]]) {
    c.set(x, y, col);
  }
  // feet
  c.set(4, 14, O); c.set(11, 14, O);
  c.set(4, 15, [0, 0, 0], 0); c.set(11, 15, [0, 0, 0], 0);
  return c.png;
}

function buildObjects() {
  const tt = SRC.tinyTown;
  const td = SRC.tinyDungeon;
  const rpg = SRC.rpg;
  const sheet = new Cv(28 * 16, 16);
  const place = (idx, png) => sheet.blitRaw(png, 0, 0, 16, 16, idx * 16, 0);
  const fromTile = (src, tileIdx, cols, margin = 0) => {
    const c = new Cv(16, 16);
    copyTile(src, tileIdx, cols, margin, c, 0, 0);
    return c.png;
  };

  place(0, objMiniHouse());
  // 1 cabinet — tiny-dungeon frame 75 (tall cabinet / bookcase)
  place(1, fromTile(td, 75, TD_COLS));
  // 2 book — composed (closed red tome)
  place(2, objBook());
  // 3 noticeboard — tiny-town frame 71 (wooden notice board on post)
  place(3, fromTile(tt, 71, TT_COLS));
  // 4 computer — tiny-dungeon frame 65 (retro terminal)
  place(4, fromTile(td, 65, TD_COLS));
  // 5 portal — composed (amber ring + teal swirl)
  place(5, objPortal());
  // 6 tree — tiny-town frame 4 (green tree)
  place(6, fromTile(tt, 4, TT_COLS));
  // 7 bush — tiny-town frame 5 (round shrub)
  place(7, fromTile(tt, 5, TT_COLS));
  // 8 rock — roguelike RPG pack frame 750 (boulder)
  place(8, fromTile(rpg, 750, RPG_COLS, 1));
  // 9 lantern — composed
  place(9, objLantern());
  // 10 fountain — composed
  place(10, objFountain());
  // 11 sign — tiny-town frame 83 (wooden signpost)
  place(11, fromTile(tt, 83, TT_COLS));
  // 12 flower — roguelike RPG pack frame 543 (purple flower with leaves)
  place(12, fromTile(rpg, 543, RPG_COLS, 1));
  // 13 bench — roguelike RPG pack frame 82 (wooden bench)
  place(13, fromTile(rpg, 82, RPG_COLS, 1));
  // 14 npc — the Archivist (composed robed character holding a book)
  place(14, objNpcArchivist());
  // 15 study_desk — composed wooden desk with papers
  place(15, objStudyDesk());
  // 16 shrine — composed glowing amber topic altar
  place(16, objShrine());
  // 17 cabinet_virtual — composed bookshelf with magical teal glow
  place(17, objVirtualCabinet());
  // --- v0.5 cozy interior furniture kit ---
  place(18, objTable());
  place(19, objChair());
  place(20, objPlant());
  place(21, objLamp());
  place(22, objBed());
  place(23, objCounter());
  place(24, objWardrobe());
  place(25, objPainting());
  place(26, objShelfDecor());
  place(27, objStool());

  return sheet.png;
}

/* --- v0.5 cozy interior furniture kit (16x16 composed sprites) -------- */
function objTable() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // tabletop with cloth runner
  c.rect(1, 5, 14, 6, O);
  c.hline(2, 13, 5, P.woodLit);
  c.hline(2, 13, 6, P.wood);
  c.hline(2, 13, 7, P.woodDark);
  c.rect(5, 5, 6, 3, [236, 214, 176]);
  c.hline(5, 10, 6, [214, 186, 146]);
  // bowl of fruit + mug
  c.set(6, 4, O); c.set(7, 4, P.rust); c.set(8, 4, O); c.set(7, 3, P.leafLit);
  c.rect(10, 3, 3, 2, O); c.set(11, 3, P.parchLit); c.set(12, 4, P.parchLit);
  // legs
  c.rect(2, 11, 2, 5, O); c.vline(2, 11, 15, P.woodDark);
  c.rect(12, 11, 2, 5, O); c.vline(13, 11, 15, P.woodDark);
  c.set(2, 15, [0, 0, 0], 0); c.set(13, 15, [0, 0, 0], 0);
  return c.png;
}

function objChair() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // backrest
  c.rect(4, 3, 8, 7, O);
  c.rect(5, 4, 6, 5, P.wood);
  c.hline(5, 10, 4, P.woodLit);
  c.vline(6, 5, 8, P.woodDark); c.vline(9, 5, 8, P.woodDark);
  // seat
  c.rect(3, 9, 10, 3, O);
  c.hline(4, 11, 9, P.woodLit);
  c.hline(4, 11, 10, [172, 62, 62]);
  c.hline(4, 11, 11, P.woodDark);
  // legs
  c.vline(4, 12, 15, P.woodDark); c.vline(11, 12, 15, P.woodDark);
  return c.png;
}

function objPlant() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // pot
  c.rect(5, 11, 6, 5, O);
  c.hline(6, 9, 11, P.rustLit);
  c.hline(6, 9, 12, P.rust);
  c.hline(6, 9, 13, P.rustDark);
  c.set(7, 14, P.rustDark); c.set(8, 14, P.rustDark);
  // leaves
  const leaves = [[7, 2], [8, 2], [6, 3], [9, 3], [5, 4], [10, 4], [6, 5], [9, 5], [4, 6], [11, 6], [7, 6], [8, 6], [5, 7], [10, 7], [6, 8], [9, 8], [7, 9], [8, 9], [7, 10], [8, 10], [3, 5], [12, 5]];
  for (const [x, y] of leaves) c.set(x, y, P.leaf);
  for (const [x, y] of [[7, 2], [6, 3], [8, 4], [5, 4], [9, 5], [7, 6], [6, 7], [8, 8], [4, 6], [10, 6]]) c.set(x, y, P.leafLit);
  for (const [x, y] of [[8, 3], [10, 5], [9, 7], [10, 8], [7, 9], [3, 6], [12, 6], [6, 9]]) c.set(x, y, P.leafDark);
  return c.png;
}

function objLamp() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // stand
  c.rect(7, 8, 2, 7, O);
  c.vline(7, 8, 14, P.gold);
  c.vline(8, 8, 14, P.amberDark);
  // base
  c.rect(5, 14, 6, 2, O);
  c.hline(6, 9, 14, P.amberDark);
  // shade
  c.rect(4, 2, 8, 6, O);
  c.rect(5, 3, 6, 4, P.amberLit);
  c.hline(5, 10, 3, P.parchLit);
  c.hline(5, 10, 6, P.amber);
  c.set(7, 4, P.parchLit); c.set(8, 4, P.parchLit);
  // glow pixels
  c.set(3, 4, P.amber); c.set(12, 4, P.amber);
  return c.png;
}

function objBed() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // headboard
  c.rect(2, 2, 12, 3, O);
  c.hline(3, 12, 2, P.woodLit);
  c.hline(3, 12, 3, P.wood);
  // mattress
  c.rect(2, 5, 12, 9, O);
  c.rect(3, 6, 10, 7, P.parchLit);
  // pillow
  c.rect(4, 6, 8, 3, [255, 250, 236]);
  c.hline(4, 11, 8, P.parchShade);
  // blanket (rust) with fold
  c.rect(3, 9, 10, 4, [172, 62, 62]);
  c.hline(3, 12, 9, [214, 108, 92]);
  c.hline(3, 12, 12, [130, 44, 50]);
  c.set(7, 10, [236, 184, 92]); c.set(8, 10, [236, 184, 92]);
  // footboard + legs
  c.hline(2, 13, 14, O);
  c.vline(2, 14, 15, P.woodDark); c.vline(13, 14, 15, P.woodDark);
  return c.png;
}

function objCounter() {
  const c = new Cv(16, 16);
  const O = P.ink;
  // stone/wood counter top
  c.rect(0, 5, 16, 4, O);
  c.hline(1, 14, 5, P.stoneLit);
  c.hline(1, 14, 6, P.stone);
  c.hline(1, 14, 7, P.woodDark);
  // cabinet doors
  c.rect(1, 9, 14, 7, O);
  c.rect(2, 10, 5, 5, P.wood);
  c.rect(9, 10, 5, 5, P.wood);
  c.vline(2, 10, 14, P.woodLit); c.vline(9, 10, 14, P.woodLit);
  c.set(6, 12, P.gold); c.set(9, 12, P.gold);
  c.hline(2, 6, 14, P.woodDark); c.hline(9, 13, 14, P.woodDark);
  // pot + steam on top
  c.rect(5, 2, 5, 3, O);
  c.hline(6, 8, 2, P.stoneLit); c.hline(6, 8, 3, P.stoneDark);
  c.set(9, 2, O); c.set(7, 1, P.smoke); c.set(8, 0, P.smoke);
  return c.png;
}

function objWardrobe() {
  const c = new Cv(16, 16);
  const O = P.ink;
  c.rect(3, 0, 10, 15, O);
  c.rect(4, 1, 8, 13, P.wood);
  c.vline(4, 1, 13, P.woodLit);
  c.vline(11, 1, 13, P.woodDark);
  // double doors
  c.vline(7, 3, 12, P.ink); c.vline(8, 3, 12, P.ink);
  c.rect(4, 1, 8, 2, P.woodDark);
  c.hline(5, 10, 3, P.woodLit);
  // knobs + shelf items peeking above
  c.set(6, 7, P.gold); c.set(9, 7, P.gold);
  c.rect(5, 1, 3, 2, [172, 62, 62]); c.rect(9, 1, 2, 2, [46, 122, 116]);
  // feet
  c.set(3, 15, O); c.set(12, 15, O);
  return c.png;
}

function objPainting() {
  const c = new Cv(16, 16);
  const O = P.ink;
  c.rect(2, 2, 12, 11, O);
  c.frame(3, 3, 10, 9, P.gold);
  c.rect(4, 4, 8, 7, [122, 170, 196]);
  c.hline(4, 11, 8, [96, 142, 92]);
  c.hline(4, 11, 9, [78, 114, 76]);
  c.set(9, 5, P.gold); c.set(10, 5, P.amberLit);
  c.set(5, 6, P.parchLit); c.set(6, 5, P.parchLit);
  c.set(7, 10, [172, 62, 62]); c.set(8, 10, [236, 214, 176]);
  return c.png;
}

function objShelfDecor() {
  // Decorative filled bookshelf (no gameplay link).
  const c = new Cv(16, 16);
  const O = P.ink;
  c.rect(2, 0, 12, 16, O);
  c.rect(3, 1, 10, 14, P.woodDark);
  for (const sy of [4, 8, 12]) {
    c.hline(3, 12, sy, P.woodLit);
    c.hline(3, 12, sy + 1, P.ink);
  }
  const spines = [P.rust, P.amber, P.moss, P.water, P.gold, [140, 90, 60], P.rustLit, P.mossLit, P.amberLit, P.waterLit];
  let i = 0;
  for (const rowY of [1, 5, 9, 13]) {
    for (let x = 4; x <= 11; x++) {
      if ((i % 4) === 3) { c.set(x, rowY, P.woodDark); c.set(x, rowY + 1, P.woodDark); c.set(x, rowY + 2, P.woodDark); }
      else { c.set(x, rowY, spines[i % spines.length]); c.set(x, rowY + 1, spines[(i + 3) % spines.length]); c.set(x, rowY + 2, P.ink); }
      i++;
    }
  }
  return c.png;
}

function objStool() {
  const c = new Cv(16, 16);
  const O = P.ink;
  c.rect(4, 7, 8, 3, O);
  c.hline(5, 10, 7, P.woodLit);
  c.hline(5, 10, 8, P.wood);
  c.hline(5, 10, 9, P.woodDark);
  c.vline(5, 10, 15, P.woodDark); c.vline(10, 10, 15, P.woodDark);
  c.hline(5, 10, 12, P.woodDark);
  return c.png;
}

/* ------------------------------------------------------------------ */
/*  e) MANIFEST                                                        */
/* ------------------------------------------------------------------ */
function buildManifest() {
  return [
    {
      id: 'terrain',
      file: 'assets/tiles/terrain.png',
      category: 'tiles',
      width: 368,
      height: 16,
      frameWidth: 16,
      frameHeight: 16,
      frames: 23,
      frameNames: ['grass', 'grass_alt', 'path', 'path_alt', 'water', 'sand', 'plank_floor', 'stone_floor', 'wall', 'wall_window', 'doorway', 'carpet', 'void', 'grass_tufts', 'grass_pebbles', 'path_alt2', 'checker_floor', 'plank_floor_dark', 'rug_red', 'rug_teal', 'wall_art', 'rug_cream', 'plank_floor_alt'],
      collision: { shape: 'none', width: 0, height: 0, offsetX: 0, offsetY: 0 },
      source: 'Kenney CC0 tiny-town tilemap_packed.png frames 0,2,40,48,72; Kenney CC0 micro-roguelike tilemap_colored reference frames 30,31 (water palette reference); frames 2,3,15 (path variants), 4 (water), 6 (plank floor), 9 (window wall), 10 (doorway), 11 (carpet), 12 (void), 13 (grass tufts), 14 (grass pebbles) composed by tools/process_assets.mjs from tiny-town palette',
      licence: 'CC0-1.0',
    },
    {
      id: 'water',
      file: 'assets/sprites/water.png',
      category: 'tiles',
      width: 64,
      height: 16,
      frameWidth: 16,
      frameHeight: 16,
      frames: 4,
      frameNames: ['shimmer_0', 'shimmer_1', 'shimmer_2', 'shimmer_3'],
      animated: { frames: 4, fps: 5 },
      collision: { shape: 'none', width: 0, height: 0, offsetX: 0, offsetY: 0 },
      source: 'composed by tools/process_assets.mjs in FileQuest deep-water palette (same palette as terrain frame 4; micro-roguelike water frames 30,31 palette reference)',
      licence: 'CC0-1.0',
    },
    {
      id: 'player',
      file: 'assets/sprites/player.png',
      category: 'sprite',
      width: 64,
      height: 96,
      frameWidth: 16,
      frameHeight: 24,
      frames: 16,
      collision: { shape: 'box', width: 12, height: 10, offsetX: 2, offsetY: 14 },
      frameNames: ['down_idle', 'down_step_left', 'down_idle_2', 'down_step_right', 'left_idle', 'left_step_left', 'left_idle_2', 'left_step_right', 'right_idle', 'right_step_left', 'right_idle_2', 'right_step_right', 'up_idle', 'up_step_left', 'up_idle_2', 'up_step_right'],
      source: 'composed by tools/process_assets.mjs (4-direction top-down adventurer, right derived by horizontal flip of left; walk frames use 1px arm swing + 2px leg stride and 1px body bob)',
      licence: 'CC0-1.0',
    },
    {
      id: 'buildings',
      file: 'assets/sprites/buildings.png',
      category: 'building',
      width: 288,
      height: 48,
      frameWidth: 48,
      frameHeight: 48,
      frames: 6,
      collision: { shape: 'box', width: 44, height: 26, offsetX: 2, offsetY: 20 },
      frameNames: ['observatory', 'laboratory', 'archive', 'district', 'garden', 'village'],
      source: 'composed by tools/process_assets.mjs in tiny-town palette (observatory, laboratory, archive, district, garden, village; olive/amber/stone pixel forms inspired by tiny-town building tiles 53-83)',
      licence: 'CC0-1.0',
    },
    {
      id: 'objects',
      file: 'assets/sprites/objects.png',
      category: 'object',
      width: 448,
      height: 16,
      frameWidth: 16,
      frameHeight: 16,
      frames: 28,
      collision: { shape: 'box', width: 12, height: 10, offsetX: 2, offsetY: 5 },
      frameNames: ['building', 'cabinet', 'book', 'noticeboard', 'computer', 'portal', 'tree', 'bush', 'rock', 'lantern', 'fountain', 'sign', 'flower', 'bench', 'npc_archivist', 'study_desk', 'shrine', 'cabinet_virtual', 'table', 'chair', 'plant', 'lamp', 'bed', 'counter', 'wardrobe', 'painting', 'shelf_decor', 'stool'],
      source: 'Kenney CC0 tiny-town tilemap_packed.png frames 4 (tree), 5 (bush), 71 (noticeboard), 83 (sign); Kenney CC0 tiny-dungeon tilemap_packed.png frames 75 (cabinet), 65 (computer); Kenney CC0 roguelike-rpg-pack roguelikeSheet_transparent.png frames 750 (rock), 543 (flower), 82 (bench); frames 0,2,5,9,10,14,15,16,17 composed by tools/process_assets.mjs',
      licence: 'CC0-1.0',
    },
  ];
}

/* ------------------------------------------------------------------ */
/*  f) APP ICON (32x32 pixel emblem, nearest-neighbour upscales)       */
/* ------------------------------------------------------------------ */
function drawIcon32() {
  const c = new Cv(32, 32);
  const O = [24, 16, 32];
  const bg = [43, 29, 42];
  const bgL = [58, 40, 60];
  const amber = [224, 138, 60];
  const amberL = [247, 183, 101];
  const amberD = [168, 94, 48];
  const cream = [244, 228, 193];
  const creamL = [255, 245, 220];
  const moss = [107, 158, 94];
  const mossL = [147, 196, 122];
  const mossD = [70, 112, 60];
  const ink = [30, 20, 34];

  // rounded square deep plum background (transparent outside corners)
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const inCornerCut =
        (x < 4 && y < 4 && x + y < 5) ||
        (x > 27 && y < 4 && (31 - x) + y < 5) ||
        (x < 4 && y > 27 && x + (31 - y) < 5) ||
        (x > 27 && y > 27 && (31 - x) + (31 - y) < 5);
      if (inCornerCut) continue;
      const isBorder = x < 1 || y < 1 || x > 30 || y > 30 ||
        (x < 4 && y < 4 && x + y < 7) || (x > 27 && y < 4 && (31 - x) + y < 7) ||
        (x < 4 && y > 27 && x + (31 - y) < 7) || (x > 27 && y > 27 && (31 - x) + (31 - y) < 7);
      let col = bg;
      if (y < 8 && x < 16) col = bgL;
      if (isBorder) col = O;
      c.set(x, y, col);
    }
  }

  // compass rose points (outside the central medallion)
  const cx = 15.5, cy = 15.5;
  // diamond cardinals
  const drawDiamond = (px, py, outer, inner, colMain, colLit) => {
    for (let dy = -outer; dy <= outer; dy++) {
      for (let dx = -outer; dx <= outer; dx++) {
        const d = Math.abs(dx) + Math.abs(dy);
        if (d > outer) continue;
        if (d === outer) c.set(px + dx, py + dy, O);
        else if (d <= inner) c.set(px + dx, py + dy, colLit);
        else c.set(px + dx, py + dy, colMain);
      }
    }
  };
  // cardinal star points (north, south, east, west) in cream/amber
  const starPt = (dx, dy) => {
    for (let i = 0; i <= 2; i++) {
      const x = Math.round(cx + dx * (12 - i * 0.4) - dx * i);
      const y = Math.round(cy + dy * (12 - i * 0.4) - dy * i);
      // simple cardinal tips drawn as 3px tall triangles
    }
  };
  // draw 4 cardinal diamonds (amber) at N/E/S/W just inside border
  drawDiamond(15, 2, 2, 1, amber, amberL);
  drawDiamond(15, 29, 2, 1, amber, amberL);
  drawDiamond(2, 15, 2, 1, amber, amberL);
  drawDiamond(29, 15, 2, 1, amber, amberL);
  // small diagonal points
  drawDiamond(5, 5, 1, 0, cream, cream);
  drawDiamond(26, 5, 1, 0, cream, cream);
  drawDiamond(5, 26, 1, 0, cream, cream);
  drawDiamond(26, 26, 1, 0, cream, cream);

  // central compass ring (amber ring, ink outline)
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const d = Math.sqrt((x - 15.5) ** 2 + (y - 15.5) ** 2);
      if (d <= 11.2 && d > 10.2) c.set(x, y, O);
    }
  }
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const d = Math.sqrt((x - 15.5) ** 2 + (y - 15.5) ** 2);
      if (d <= 10.2 && d > 8.8) {
        c.set(x, y, (x < 16 && y < 16) ? amberL : (x >= 16 && y >= 16 ? amberD : amber));
      }
    }
  }
  // inner medallion field: moss map tile with deep plum center shading
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const d = Math.sqrt((x - 15.5) ** 2 + (y - 15.5) ** 2);
      if (d <= 8.8) {
        let col = moss;
        if (y < 14 && x < 16) col = mossL;
        if (y > 19 && x > 18) col = mossD;
        // subtle map-tile path (cream) winding behind the letter
        if ((x === 9 && y >= 10 && y <= 15) || (y === 15 && x >= 9 && x <= 12) || (x === 12 && y >= 15 && y <= 21) || (y === 21 && x >= 12 && x <= 22)) col = cream;
        c.set(x, y, col);
      }
    }
  }
  // pixel letter "F" in cream with amber drop shadow (upper-left lit)
  const F = [
    [11, 8, 10, 3], // top bar
    [11, 8, 3, 11], // stem
    [11, 12, 7, 3], // middle bar
  ];
  // shadow
  for (const [fx, fy, fw, fh] of F) {
    for (let yy = 0; yy < fh; yy++) for (let xx = 0; xx < fw; xx++) {
      c.set(fx + xx + 1, fy + yy + 1, ink);
    }
  }
  // ink outline around F (offset by 1 in 4 dirs)
  for (const [fx, fy, fw, fh] of F) {
    for (let yy = 0; yy < fh; yy++) for (let xx = 0; xx < fw; xx++) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = fx + xx + dx, Y = fy + yy + dy;
        const isPart = F.some(([gx, gy, gw, gh]) => X >= gx && X < gx + gw && Y >= gy && Y < gy + gh);
        if (!isPart) c.set(X, Y, ink);
      }
    }
  }
  // F fill
  for (const [fx, fy, fw, fh] of F) {
    for (let yy = 0; yy < fh; yy++) for (let xx = 0; xx < fw; xx++) {
      let col = cream;
      if (yy === 0 && xx < fw - 1) col = creamL;
      if (yy === fh - 1 || xx === fw - 1) col = [214, 192, 154];
      c.set(fx + xx, fy + yy, col);
    }
  }
  // compass needle accent: tiny star at bottom-right inside medallion
  c.set(21, 21, amberL); c.set(20, 22, amber); c.set(22, 22, amber); c.set(21, 23, amber);
  // outer icon border corners polish
  return c.png;
}

function scaleNearest(srcPng, factor) {
  const out = new PNG({ width: srcPng.width * factor, height: srcPng.height * factor });
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const sx = Math.floor(x / factor), sy = Math.floor(y / factor);
      const si = (sy * srcPng.width + sx) * 4;
      const di = (y * out.width + x) * 4;
      out.data[di] = srcPng.data[si];
      out.data[di + 1] = srcPng.data[si + 1];
      out.data[di + 2] = srcPng.data[si + 2];
      out.data[di + 3] = srcPng.data[si + 3];
    }
  }
  return out;
}

function makeIco(png256) {
  const pngBuf = PNG.sync.write(png256);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // image count
  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0); // width 256 -> 0
  entry.writeUInt8(0, 1); // height 256 -> 0
  entry.writeUInt8(0, 2); // palette count
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(pngBuf.length, 8); // bytes in resource
  entry.writeUInt32LE(22, 12); // offset (6 + 16)
  return Buffer.concat([header, entry, pngBuf]);
}

function buildIcons() {
  const icon32 = drawIcon32();
  const icon128 = scaleNearest(icon32, 4);
  const icon512 = scaleNearest(icon32, 16);
  const icon256 = scaleNearest(icon32, 8);
  savePng('src-tauri/icons/32x32.png', icon32);
  savePng('src-tauri/icons/128x128.png', icon128);
  savePng('src-tauri/icons/icon.png', icon512);
  fs.writeFileSync(path.join(ROOT, 'src-tauri/icons/icon.ico'), makeIco(icon256));
}

/* ------------------------------------------------------------------ */
/*  g) CREDITS                                                         */
/* ------------------------------------------------------------------ */
function writeCredits() {
  const text = `# FileQuest — Art Credits

All raw art used by FileQuest comes from free **Kenney** asset packs released under the
**Creative Commons Zero (CC0 1.0)** licence. CC0 places the work in the public domain, so
attribution is not required, but we gladly credit Kenney here.

## Source packs (kept unmodified in \`assets_raw/kenney/\`)

| Pack | Folder | Licence | Source / credit |
|---|---|---|---|
| Tiny Town (1.1) | \`assets_raw/kenney/tiny-town/\` | CC0-1.0 | Kenney — www.kenney.nl |
| Tiny Dungeon | \`assets_raw/kenney/tiny-dungeon/\` | CC0-1.0 | Kenney — www.kenney.nl |
| Roguelike/RPG Pack | \`assets_raw/kenney/roguelike-rpg-pack/\` | CC0-1.0 | Kenney — www.kenney.nl |
| Micro Roguelike | \`assets_raw/kenney/micro-roguelike/\` | CC0-1.0 | Kenney — www.kenney.nl |

The licence text shipped with each pack is included unchanged in its raw folder
(\`License.txt\`). No other third-party art, fonts, or icon assets are used in the generated
game sheets.

## How the game art was produced

The raw packs are **never modified**. \`tools/process_assets.mjs\` (Node + \`pngjs\`) composes
the final asset sheets under \`public/assets/\` using nearest-neighbour pixel operations only
(no smoothing, no anti-aliasing, 16px grid aligned):

| Output | Composition |
|---|---|
| \`public/assets/tiles/terrain.png\` | 23 frames: grass/sand/stone/wood walls from Kenney Tiny Town frames 0, 2, 40, 48, 72; path variants, water, plank floor, window wall, doorway, carpet, void, grass tufts and grass pebbles composed in the FileQuest palette (water palette informed by Micro Roguelike frames 30–31). Frames 13–15 add grass tufts, grass pebbles and a third path variant. |
| \`public/assets/sprites/water.png\` | 4-frame 16×16 animated water shimmer composed programmatically in the same palette as terrain frame 4 (5 fps in \`manifest.json\`). |
| \`public/assets/sprites/player.png\` | Original pixel adventurer composed programmatically; 4 directions (right derived by horizontal flip of left) × 4 walk frames (idle, step-left, idle, step-right). Walk frames now use a 1px arm swing, 2px leg stride and 1px body bob. |
| \`public/assets/sprites/buildings.png\` | Six original 48×48 building sprites (observatory, laboratory, archive, district, garden, village) composed programmatically in the warm FileQuest palette, inspired by Tiny Town's building tiles. |
| \`public/assets/sprites/objects.png\` | 28 frames: tree, bush, noticeboard and sign from Tiny Town frames 4, 5, 71, 83; cabinet and computer terminal from Tiny Dungeon frames 75, 65; rock, flower and bench from the Kenney Roguelike/RPG Pack sheet frames 750, 543, 82; frames 0, 2, 5, 9, 10 composed programmatically, plus v0.2 additions 14 npc_archivist (robed Archivist holding a book), 15 study_desk, 16 shrine (amber altar) and 17 cabinet_virtual (teal-glow AI collection shelf) composed programmatically. |
| \`src-tauri/icons/*\` | Original FileQuest compass + "F" emblem drawn at 32×32 and upscaled nearest-neighbour to 128/256/512; \`icon.ico\` embeds the 256×256 PNG. |

## Licence

All generated assets are derivative compositions of CC0-1.0 source material and are likewise
released under **CC0-1.0**. No licence is fabricated or implied beyond what the source packs
state. You can view the upstream packs at https://kenney.nl/assets.
`;
  writeFile('docs/ART_CREDITS.md', text);
}

/* ------------------------------------------------------------------ */
/*  VERIFY                                                             */
/* ------------------------------------------------------------------ */
function verify() {
  const checks = [
    { file: 'public/assets/tiles/terrain.png', w: 368, h: 16, fw: 16, fh: 16, frames: 23 },
    { file: 'public/assets/sprites/water.png', w: 64, h: 16, fw: 16, fh: 16, frames: 4 },
    { file: 'public/assets/sprites/player.png', w: 64, h: 96, fw: 16, fh: 24, frames: 16 },
    { file: 'public/assets/sprites/buildings.png', w: 288, h: 48, fw: 48, fh: 48, frames: 6 },
    { file: 'public/assets/sprites/objects.png', w: 448, h: 16, fw: 16, fh: 16, frames: 28 },
    { file: 'src-tauri/icons/32x32.png', w: 32, h: 32, fw: 32, fh: 32, frames: 1 },
    { file: 'src-tauri/icons/128x128.png', w: 128, h: 128, fw: 128, fh: 128, frames: 1 },
    { file: 'src-tauri/icons/icon.png', w: 512, h: 512, fw: 512, fh: 512, frames: 1 },
  ];
  let ok = true;
  for (const t of checks) {
    const full = path.join(ROOT, t.file);
    if (!fs.existsSync(full)) { console.error('MISSING', t.file); ok = false; continue; }
    const png = PNG.sync.read(fs.readFileSync(full));
    if (png.width !== t.w || png.height !== t.h) {
      console.error(`DIM MISMATCH ${t.file}: got ${png.width}x${png.height}, expected ${t.w}x${t.h}`);
      ok = false;
      continue;
    }
    const cols = Math.floor(t.w / t.fw);
    const rows = Math.floor(t.h / t.fh);
    if (cols * rows !== t.frames) {
      console.error(`FRAME COUNT MISMATCH ${t.file}: ${cols}x${rows} != ${t.frames}`);
      ok = false;
    }
    for (let f = 0; f < Math.min(t.frames, cols * rows); f++) {
      const cx = (f % cols) * t.fw, cy = Math.floor(f / cols) * t.fh;
      let opaque = 0;
      for (let y = 0; y < t.fh; y++) for (let x = 0; x < t.fw; x++) {
        const i = ((cy + y) * t.w + (cx + x)) * 4;
        if (png.data[i + 3] > 0) opaque++;
      }
      if (opaque === 0) {
        console.error(`EMPTY FRAME ${t.file} #${f}`);
        ok = false;
      }
    }
    console.log(`OK ${t.file} ${png.width}x${png.height} (${t.frames} frames)`);
  }
  // ICO verification
  const icoPath = path.join(ROOT, 'src-tauri/icons/icon.ico');
  if (!fs.existsSync(icoPath)) { console.error('MISSING icon.ico'); ok = false; }
  else {
    const buf = fs.readFileSync(icoPath);
    const type = buf.readUInt16LE(2);
    const count = buf.readUInt16LE(4);
    const size = buf.readUInt32LE(14);
    const offset = buf.readUInt32LE(18);
    const png = PNG.sync.read(buf.subarray(offset, offset + size));
    if (type !== 1 || count !== 1 || png.width !== 256 || png.height !== 256) {
      console.error('ICO INVALID');
      ok = false;
    } else {
      console.log(`OK src-tauri/icons/icon.ico (1 entry, 256x256 PNG, ${buf.length} bytes)`);
    }
  }
  // manifest verification
  const mf = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/manifest.json'), 'utf8'));
  if (!Array.isArray(mf) || mf.length !== 5) { console.error('MANIFEST invalid'); ok = false; }
  else {
    for (const m of mf) {
      const p = path.join(ROOT, 'public', m.file);
      if (!fs.existsSync(p)) { console.error('MANIFEST file missing', m.file); ok = false; }
      if (m.licence !== 'CC0-1.0') { console.error('MANIFEST licence', m.id); ok = false; }
    }
    console.log('OK public/assets/manifest.json (5 entries)');
  }
  if (!ok) {
    process.exitCode = 1;
    throw new Error('Asset verification failed');
  }
}

/* ------------------------------------------------------------------ */
/*  MAIN                                                               */
/* ------------------------------------------------------------------ */
function main() {
  savePng('public/assets/tiles/terrain.png', buildTerrain());
  savePng('public/assets/sprites/player.png', buildPlayer());
  savePng('public/assets/sprites/buildings.png', buildBuildings());
  savePng('public/assets/sprites/objects.png', buildObjects());
  savePng('public/assets/sprites/water.png', buildWaterSheet());
  writeFile('public/assets/manifest.json', JSON.stringify(buildManifest(), null, 2) + '\n');
  buildIcons();
  writeCredits();
  verify();
  console.log('\nFileQuest assets generated successfully.');
}

main();
