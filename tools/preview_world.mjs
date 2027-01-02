// Dev-only visual QA: render a dumped overworld (tools/../world-dump.json) to a
// PNG using the real runtime atlases, so the generated world can be inspected
// without launching the desktop app.
//
// Usage:
//   FILEQUEST_WORLD_DUMP=../../world-dump.json \
//     cargo test --lib --manifest-path src-tauri/Cargo.toml dump_world_preview -- --ignored
//   node tools/preview_world.mjs world-dump.json out/world.png
//
// Both the terrain sheet (frame == tile id) and the props atlas (frame name ==
// object variant) are exactly what Phaser draws, so this is a faithful preview.

import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

const [, , dumpPath = "world-dump.json", outPath = "world-preview.png", scaleArg = "2"] =
  process.argv;
const SCALE = Number(scaleArg) || 2;

const ROOT = path.resolve(import.meta.dirname, "..");
const TILE = 16;

const dump = JSON.parse(fs.readFileSync(dumpPath, "utf8"));
const terrainPng = PNG.sync.read(fs.readFileSync(path.join(ROOT, "public/assets/tiles/terrain.png")));
const propsPng = PNG.sync.read(fs.readFileSync(path.join(ROOT, "public/assets/sprites/props.png")));
const propsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "public/assets/sprites/props.json"), "utf8"));
const buildingsPng = PNG.sync.read(
  fs.readFileSync(path.join(ROOT, "public/assets/sprites/buildings.png")),
);
const objectsPng = PNG.sync.read(fs.readFileSync(path.join(ROOT, "public/assets/sprites/objects.png")));

// Mirrors BUILDING_FRAMES in src/contracts/game.ts
const BUILDING_FRAMES = {
  observatory: 0,
  laboratory: 1,
  archive: 2,
  district: 3,
  garden: 4,
  village: 5,
  generic: 5,
};

const W = dump.width;
const H = dump.height;
const out = new PNG({ width: W * TILE * SCALE, height: H * TILE * SCALE });

function blit(src, sx, sy, sw, sh, dx, dy, scale = 1) {
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const si = ((sy + y) * src.width + (sx + x)) * 4;
      const a = src.data[si + 3];
      if (a === 0) continue;
      for (let ry = 0; ry < scale; ry++) {
        for (let rx = 0; rx < scale; rx++) {
          const px = dx + x * scale + rx;
          const py = dy + y * scale + ry;
          if (px < 0 || py < 0 || px >= out.width || py >= out.height) continue;
          const di = (py * out.width + px) * 4;
          if (a === 255) {
            out.data[di] = src.data[si];
            out.data[di + 1] = src.data[si + 1];
            out.data[di + 2] = src.data[si + 2];
            out.data[di + 3] = 255;
          } else {
            const t = a / 255;
            out.data[di] = Math.round(out.data[di] * (1 - t) + src.data[si] * t);
            out.data[di + 1] = Math.round(out.data[di + 1] * (1 - t) + src.data[si + 1] * t);
            out.data[di + 2] = Math.round(out.data[di + 2] * (1 - t) + src.data[si + 2] * t);
            out.data[di + 3] = 255;
          }
        }
      }
    }
  }
}

// 1. terrain
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const id = dump.tiles[y * W + x];
    blit(terrainPng, id * TILE, 0, TILE, TILE, x * TILE * SCALE, y * TILE * SCALE, SCALE);
  }
}

// 2. objects, sorted by their feet so taller props overlap correctly
const objects = [...dump.objects].sort((a, b) => a.y - b.y || a.x - b.x);
for (const obj of objects) {
  if (obj.type === "building") {
    const frame = BUILDING_FRAMES[obj.variant ?? "generic"] ?? 5;
    const dx = Math.round((obj.x + 0.5) * TILE * SCALE - (48 * SCALE) / 2);
    const dy = Math.round((obj.y + 1) * TILE * SCALE - 48 * SCALE);
    blit(buildingsPng, frame * 48, 0, 48, 48, dx, dy, SCALE);
    continue;
  }
  const frame = obj.variant && propsJson.frames[obj.variant];
  if (!frame) {
    // fall back to the generic 16x16 objects sheet (16 fill frames in a row)
    blit(objectsPng, 0, 0, TILE, TILE, obj.x * TILE * SCALE, obj.y * TILE * SCALE, SCALE);
    continue;
  }
  const f = frame.frame;
  const dx = Math.round((obj.x + 0.5) * TILE * SCALE - (f.w * SCALE) / 2);
  const dy = Math.round((obj.y + 1) * TILE * SCALE - f.h * SCALE);
  blit(propsPng, f.x, f.y, f.w, f.h, dx, dy, SCALE);
}

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, PNG.sync.write(out));
console.log(`wrote ${outPath} (${out.width}x${out.height})`);
