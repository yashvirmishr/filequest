#!/usr/bin/env node
/**
 * FileQuest - Tiled experiment asset compositor (EXPERIMENT ONLY).
 *
 * Composes tools/tiled/assets/biome_extra.png: 16 new 16x16 tiles derived
 * from the existing CC0 FileQuest terrain sheet (public/assets/tiles/terrain.png)
 * by luminance-palette recolouring and pixel stamps. No external dependencies:
 * a compact PNG decoder/encoder built on node:zlib only.
 *
 * This sheet is NOT referenced by public/assets/manifest.json and is not wired
 * into the app. It exists so the Tiled map experiment can show biome variety.
 *
 * Output tile order (frame index == palette order in generate_overworld.js):
 *   0 autumn_grass    1 autumn_alt       2 autumn_tufts    3 autumn_leaves
 *   4 autumn_flowers  5 snow_grass       6 snow_alt        7 snow_tufts
 *   8 snow_pebbles    9 snow_flowers    10 shallow_water  11 deep_water
 *  12 lilypad        13 reed_water      14 meadow_flowers 15 meadow_clover
 *
 * Run: node tools/tiled/make_biome_extra.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'public', 'assets', 'tiles', 'terrain.png');
const OUT = path.join(__dirname, 'assets', 'biome_extra.png');

const TS = 16;

/* --------------------------- minimal PNG codec --------------------------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    throw new Error('unsupported PNG (need 8-bit non-interlaced RGB/RGBA): ' + JSON.stringify({ bitDepth, colorType, interlace }));
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(width * height * 4);
  const prev = Buffer.alloc(stride);
  const line = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) v += paeth(a, b, c);
      line[i] = v & 0xff;
    }
    line.copy(prev);
    for (let x = 0; x < width; x++) {
      const si = x * bpp;
      const di = (y * width + x) * 4;
      out[di] = line[si];
      out[di + 1] = line[si + 1];
      out[di + 2] = line[si + 2];
      out[di + 3] = bpp === 4 ? line[si + 3] : 255;
    }
  }
  return { width, height, data: out };
}
function encodePng(img) {
  const { width, height, data } = img;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const chunk = (type, payload) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(payload.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), payload]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------------------- tile helpers ------------------------------- */
/** Extract frame index as a flat Uint8Array (16*16*4 RGBA). */
function frameOf(sheet, index) {
  const tile = new Uint8Array(TS * TS * 4);
  for (let y = 0; y < TS; y++) {
    for (let x = 0; x < TS; x++) {
      const si = ((y * sheet.width) + index * TS + x) * 4;
      const di = (y * TS + x) * 4;
      tile[di] = sheet.data[si];
      tile[di + 1] = sheet.data[si + 1];
      tile[di + 2] = sheet.data[si + 2];
      tile[di + 3] = sheet.data[si + 3];
    }
  }
  return tile;
}
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
function toCv(tile) {
  // Simple mutable view over a 16x16 RGBA tile.
  return {
    tile,
    set(x, y, c) {
      if (x < 0 || y < 0 || x >= TS || y >= TS) return;
      const i = (y * TS + x) * 4;
      tile[i] = c[0]; tile[i + 1] = c[1]; tile[i + 2] = c[2]; tile[i + 3] = 255;
    },
    get(x, y) {
      const i = (y * TS + x) * 4;
      return [tile[i], tile[i + 1], tile[i + 2]];
    },
  };
}
/**
 * Recolour a tile through a dark->light palette ramp (each stop [r,g,b]).
 * Pixels keep their relative luminance so shading and tile seams survive.
 */
function recolor(tile, stops) {
  const sorted = stops
    .map((c) => ({ c, l: lum(c[0], c[1], c[2]) }))
    .sort((a, b) => a.l - b.l);
  const out = new Uint8Array(tile.length);
  let minL = Infinity, maxL = -Infinity;
  for (let i = 0; i < tile.length; i += 4) {
    const l = lum(tile[i], tile[i + 1], tile[i + 2]);
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
  }
  const span = Math.max(1, maxL - minL);
  for (let i = 0; i < tile.length; i += 4) {
    if (tile[i + 3] === 0) { out[i] = out[i + 1] = out[i + 2] = 0; out[i + 3] = 0; continue; }
    const t = Math.min(1, Math.max(0, (lum(tile[i], tile[i + 1], tile[i + 2]) - minL) / span));
    const pos = t * (sorted.length - 1);
    const lo = Math.floor(pos), hi = Math.min(sorted.length - 1, lo + 1);
    const k = pos - lo;
    const a = sorted[lo].c, b = sorted[hi].c;
    out[i] = Math.round(a[0] + (b[0] - a[0]) * k);
    out[i + 1] = Math.round(a[1] + (b[1] - a[1]) * k);
    out[i + 2] = Math.round(a[2] + (b[2] - a[2]) * k);
    out[i + 3] = 255;
  }
  return out;
}

/* ------------------------------- palettes -------------------------------- */
// Cozy autumn: straw-gold grass warmed with amber highlights. Kept bright at the
// dark end because recolor() maps each source frame's own luminance range, and
// the grass frame's base colour sits low in that range.
const AUTUMN = [[158, 126, 64], [176, 142, 72], [194, 158, 82], [210, 176, 94], [226, 196, 114]];
// Autumn patches: warm rust-umber so variation reads as fallen-leaf ground, not mud.
const AUTUMN_DEEP = [[116, 74, 46], [140, 88, 50], [164, 106, 58], [186, 128, 70], [208, 154, 90]];
// Snowfield: cool blue-grey shadows with warm white highlights.
const SNOW = [[176, 190, 208], [202, 214, 228], [224, 232, 242], [240, 244, 250], [252, 253, 255]];
const SNOW_DIRTY = [[186, 198, 216], [204, 214, 230], [222, 230, 242], [238, 244, 250], [252, 253, 254]];
// Water variants anchored on the terrain frame 4 deep-water palette.
const WATER_DEEP = [[36, 68, 102], [44, 84, 120], [54, 100, 136], [74, 124, 158], [128, 180, 200]];
const WATER_SHALLOW = [[88, 142, 156], [110, 166, 176], [136, 190, 196], [168, 214, 214], [210, 238, 232]];

// Leaf, bloom and stone ink colours for stamped details.
const C = {
  leafRust: [192, 96, 58], leafAmber: [232, 150, 64], leafGold: [246, 196, 92],
  leafDeep: [150, 68, 44], leafUmber: [118, 72, 44],
  berryRed: [214, 78, 70], berryGold: [246, 204, 104], berryPale: [255, 236, 180],
  snowShade: [166, 184, 208], snowDeep: [128, 150, 182], iceBlue: [168, 216, 232], iceLit: [224, 244, 252],
  padGreen: [84, 148, 102], padLight: [132, 190, 128], padDark: [54, 108, 82], padBud: [242, 172, 186], padBudLit: [255, 214, 220],
  reedStem: [86, 122, 72], reedTip: [150, 102, 66], reedLit: [178, 130, 84],
  flowerPink: [236, 150, 172], flowerBlue: [124, 164, 224], flowerGold: [248, 208, 100], flowerWhite: [252, 246, 232], flowerCore: [246, 188, 84],
  clover: [86, 152, 92], cloverLit: [148, 200, 124], cloverDark: [58, 108, 72],
};

/* ------------------------------ tile recipes ----------------------------- */
function stamped(base, stamps) {
  const cv = toCv(base);
  for (const [x, y, c] of stamps) cv.set(x, y, c);
  return base;
}
function makeTiles(src) {
  const grass = frameOf(src, 0);
  const grassAlt = frameOf(src, 1);
  const tufts = frameOf(src, 13);
  const pebbles = frameOf(src, 14);
  const water = frameOf(src, 4);

  const tiles = [];

  // 0 autumn_grass
  tiles.push(recolor(grass, AUTUMN));
  // 1 autumn_alt (flower tuft frame recoloured into warm rust-umber patches)
  tiles.push(recolor(grassAlt, AUTUMN_DEEP));
  // 2 autumn_tufts
  tiles.push(recolor(tufts, AUTUMN));
  // 3 autumn_leaves: warm grass + scattered fallen leaves (2-3 px clusters)
  tiles.push(stamped(recolor(grass, AUTUMN), [
    [3, 4, C.leafRust], [4, 4, C.leafAmber], [3, 5, C.leafDeep], [4, 5, C.leafAmber], [5, 4, C.leafGold],
    [10, 8, C.leafAmber], [11, 8, C.leafGold], [10, 9, C.leafRust], [11, 9, C.leafDeep],
    [6, 12, C.leafGold], [7, 12, C.leafRust], [7, 13, C.leafDeep],
    [13, 2, C.leafRust], [14, 2, C.leafAmber], [14, 3, C.leafDeep],
    [1, 13, C.leafAmber], [2, 13, C.leafGold], [2, 14, C.leafDeep],
  ]));
  // 4 autumn_flowers: berry clusters on autumn flower-tuft frame
  tiles.push(stamped(recolor(grassAlt, AUTUMN_DEEP), [
    [3, 4, C.berryRed], [4, 4, C.berryGold], [4, 3, C.berryPale], [5, 4, C.berryRed], [4, 5, C.berryPale],
    [10, 9, C.berryGold], [11, 9, C.berryRed], [11, 8, C.berryPale], [10, 10, C.berryPale],
    [13, 13, C.berryRed], [14, 13, C.berryGold],
  ]));
  // 5 snow_grass
  tiles.push(recolor(grass, SNOW));
  // 6 snow_alt
  tiles.push(recolor(grassAlt, SNOW));
  // 7 snow_tufts (drifts rising through the snow)
  tiles.push(stamped(recolor(tufts, SNOW_DIRTY), [
    [3, 3, C.snowShade], [4, 2, C.snowShade], [10, 8, C.snowShade], [11, 7, C.snowShade],
    [6, 11, C.snowDeep], [13, 12, C.snowShade],
  ]));
  // 8 snow_pebbles (frosted stones)
  tiles.push(stamped(recolor(pebbles, SNOW_DIRTY), [
    [3, 4, C.iceLit], [4, 4, C.iceLit], [12, 8, C.iceLit], [13, 8, C.iceBlue],
    [3, 5, C.iceBlue], [4, 5, C.snowDeep], [12, 9, C.snowDeep], [13, 9, C.iceBlue],
    [7, 12, C.iceLit], [7, 13, C.iceBlue], [7, 14, C.snowDeep],
  ]));
  // 9 snow_flowers (pale star blooms)
  tiles.push(stamped(recolor(grassAlt, SNOW_DIRTY), [
    [3, 3, C.iceLit], [4, 3, C.iceBlue], [3, 4, C.iceBlue], [4, 4, C.iceLit], [2, 4, C.iceLit], [5, 3, C.iceLit],
    [10, 8, C.iceLit], [11, 8, C.iceBlue], [10, 9, C.iceBlue], [11, 7, C.iceLit], [12, 8, C.iceLit],
    [13, 13, C.iceLit], [14, 13, C.iceBlue], [13, 14, C.iceBlue],
  ]));
  // 10 shallow_water (lighter, warmer — safe-looking shore water)
  tiles.push(recolor(water, WATER_SHALLOW));
  // 11 deep_water (dark navy)
  tiles.push(recolor(water, WATER_DEEP));
  // 12 lilypad: deep water with two pads and a bud
  tiles.push(stamped(recolor(water, WATER_SHALLOW), [
    // pad 1 (round-ish 6px disc at 3..8, 5..10)
    [4, 5, C.padLight], [5, 5, C.padGreen], [6, 5, C.padLight], [7, 6, C.padGreen],
    [3, 6, C.padLight], [4, 6, C.padGreen], [5, 6, C.padGreen], [6, 6, C.padGreen], [7, 6, C.padGreen], [8, 7, C.padDark],
    [3, 7, C.padGreen], [4, 7, C.padGreen], [5, 7, C.padLight], [6, 7, C.padGreen], [7, 7, C.padGreen],
    [3, 8, C.padDark], [4, 8, C.padGreen], [5, 8, C.padGreen], [6, 8, C.padDark], [7, 8, C.padGreen],
    [4, 9, C.padDark], [5, 9, C.padDark], [6, 9, C.padDark],
    // pad 2 smaller at 10..14, 11..14
    [11, 11, C.padLight], [12, 11, C.padGreen], [13, 12, C.padGreen],
    [10, 12, C.padGreen], [11, 12, C.padGreen], [12, 12, C.padLight], [13, 12, C.padGreen],
    [10, 13, C.padDark], [11, 13, C.padGreen], [12, 13, C.padDark],
    // bud
    [6, 9, C.padBud], [6, 10, C.padBudLit], [7, 10, C.padBud],
  ]));
  // 13 reed_water: shallow water with reed stalks
  tiles.push(stamped(recolor(water, WATER_SHALLOW), [
    // reed cluster 1
    [4, 3, C.reedTip], [4, 4, C.reedLit], [4, 5, C.reedStem], [4, 6, C.reedStem], [4, 7, C.reedStem], [4, 8, C.reedStem],
    [5, 6, C.reedStem], [5, 7, C.reedStem], [5, 8, C.reedStem],
    [6, 4, C.reedTip], [6, 5, C.reedLit], [6, 6, C.reedStem], [6, 7, C.reedStem], [6, 8, C.reedStem], [6, 9, C.reedStem],
    // reed cluster 2
    [11, 6, C.reedTip], [11, 7, C.reedLit], [11, 8, C.reedStem], [11, 9, C.reedStem], [11, 10, C.reedStem],
    [12, 9, C.reedStem], [12, 10, C.reedStem],
    [13, 7, C.reedTip], [13, 8, C.reedStem], [13, 9, C.reedStem], [13, 10, C.reedStem], [13, 11, C.reedStem],
  ]));
  // 14 meadow_flowers: grass with a mixed flower patch
  const meadow = recolor(grass, [AUTUMN[0], AUTUMN[2], AUTUMN[3], AUTUMN[4], [220, 214, 140]]);
  tiles.push(stamped(meadow, [
    [3, 4, C.flowerPink], [4, 4, C.flowerCore], [3, 5, C.flowerCore], [4, 5, C.flowerPink], [5, 4, C.flowerPink],
    [10, 8, C.flowerBlue], [11, 8, C.flowerCore], [10, 9, C.flowerCore], [11, 9, C.flowerBlue],
    [7, 12, C.flowerGold], [8, 12, C.flowerCore], [8, 13, C.flowerGold], [7, 13, C.flowerCore],
    [13, 3, C.flowerWhite], [14, 3, C.flowerCore], [13, 4, C.flowerCore],
    [1, 10, C.flowerBlue], [2, 10, C.flowerWhite],
  ]));
  // 15 meadow_clover: grass with clover clusters (three-leaf motifs)
  tiles.push(stamped(recolor(grass, [[88, 120, 62], [112, 148, 74], [136, 170, 88], [160, 190, 104], [188, 212, 128]]), [
    [4, 4, C.cloverLit], [3, 5, C.clover], [4, 5, C.clover], [5, 5, C.clover], [4, 6, C.cloverDark],
    [11, 8, C.cloverLit], [10, 9, C.clover], [11, 9, C.clover], [12, 9, C.clover], [11, 10, C.cloverDark],
    [6, 12, C.cloverLit], [5, 13, C.clover], [6, 13, C.clover], [7, 13, C.clover],
    [13, 2, C.cloverLit], [12, 3, C.clover], [13, 3, C.clover], [14, 3, C.cloverDark],
  ]));
  return tiles;
}

/* --------------------------------- main ---------------------------------- */
function main() {
  const src = decodePng(fs.readFileSync(SRC));
  if (src.height !== TS || src.width % TS !== 0) {
    throw new Error('unexpected terrain sheet size: ' + src.width + 'x' + src.height);
  }
  const tiles = makeTiles(src);
  if (tiles.length !== 16) throw new Error('expected 16 tiles, got ' + tiles.length);
  const sheet = { width: 16 * TS, height: TS, data: Buffer.alloc(16 * TS * TS * 4) };
  tiles.forEach((tile, index) => {
    for (let y = 0; y < TS; y++) {
      for (let x = 0; x < TS; x++) {
        const si = (y * TS + x) * 4;
        const di = (y * sheet.width + index * TS + x) * 4;
        sheet.data[di] = tile[si];
        sheet.data[di + 1] = tile[si + 1];
        sheet.data[di + 2] = tile[si + 2];
        sheet.data[di + 3] = tile[si + 3];
      }
    }
  });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, encodePng(sheet));
  // Round-trip sanity: the written file must decode to the same pixels.
  const check = decodePng(fs.readFileSync(OUT));
  if (check.width !== sheet.width || check.height !== sheet.height || !check.data.equals(sheet.data)) {
    throw new Error('biome_extra.png failed round-trip verification');
  }
  console.log('wrote', path.relative(ROOT, OUT), sheet.width + 'x' + sheet.height, '(16 tiles, 16x16)');
}
main();
