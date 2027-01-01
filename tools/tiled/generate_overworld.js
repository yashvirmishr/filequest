/*
 * FileQuest - Tiled world experiment generator (EXPERIMENT ONLY).
 *
 * Runs INSIDE Tiled 1.11.2 via:  tiled.exe -e <launcher.js>
 * run.mjs prepends two globals before this file's contents:
 *   var FQ_ROOT = "<absolute worktree root, forward slashes>";
 *   var FQ_OUT  = "<absolute tools/tiled/out, forward slashes>";
 *
 * Plain ES5-style JavaScript only: no imports, no console, no BigInt, no
 * arrow functions, no template literals. Tiled's Qt QJSEngine stops silently
 * at the first runtime error, so keep every path simple and verify outputs
 * from run.mjs afterwards.
 *
 * It writes tools/tiled/out/overworld.tmj: a 144x104 (2x scale) showcase map
 * that re-implements the deterministic overworld rules of src-tauri/src/world.rs
 * in JavaScript. It is NOT bit-identical to the Rust generator (32-bit hash
 * mirror, different scale, extra biome tiles) and it is NOT wired into the app.
 */

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */
var W = 144;
var H = 104;
var TILE = 16;
var SEED = 20260107;

// Map tile ids (mirror of world.rs ids) for the base terrain tileset.
var T_GRASS = 0, T_GRASS_ALT = 1, T_PATH = 2, T_PATH_ALT = 3, T_WATER = 4;
var T_SAND = 5, T_PLANK = 6, T_STONE = 7, T_GRASS_TUFTS = 13, T_GRASS_PEBBLES = 14;
var T_PATH_ALT2 = 15, T_CHECKER = 16, T_PLANK_ALT = 22;

// biome_extra.png frame ids.
var X_AUTUMN_GRASS = 0, X_AUTUMN_ALT = 1, X_AUTUMN_TUFTS = 2, X_AUTUMN_LEAVES = 3;
var X_AUTUMN_FLOWERS = 4, X_SNOW_GRASS = 5, X_SNOW_ALT = 6, X_SNOW_TUFTS = 7;
var X_SNOW_PEBBLES = 8, X_SNOW_FLOWERS = 9, X_SHALLOW = 10, X_DEEP = 11;
var X_LILYPAD = 12, X_REED = 13, X_MEADOW_FLOWERS = 14, X_MEADOW_CLOVER = 15;

// objects.png frame ids.
var O_TREE = 6, O_BUSH = 7, O_ROCK = 8, O_LANTERN = 9, O_FOUNTAIN = 10;
var O_SIGN = 11, O_FLOWER = 12, O_BENCH = 13, O_NOTICEBOARD = 3, O_COMPUTER = 4, O_SHRINE = 16;

// buildings.png frame ids.
var B_OBSERVATORY = 0, B_LABORATORY = 1, B_ARCHIVE = 2, B_DISTRICT = 3, B_GARDEN = 4, B_VILLAGE = 5;

// 2x-scaled map anchors (game values * 2).
var PLAZA_MIN_X = 56, PLAZA_MAX_X = 87, PLAZA_MIN_Y = 46, PLAZA_MAX_Y = 63;
var PLAZA_CENTER_X = 72, PLAZA_CENTER_Y = 54;
var SPAWN_X = 72, SPAWN_Y = 58;

// Ponds at 2x.
var PONDS = [
  { cx: 36, cy: 74, rx: 8, ry: 6 },
  { cx: 110, cy: 70, rx: 6, ry: 4 }
];

// 16 building slots at 2x, in world.rs slot order.
var SLOTS = [
  [24, 30], [48, 28], [72, 26], [96, 28], [120, 30],
  [18, 56], [18, 80], [116, 56], [116, 80],
  [36, 90], [72, 92], [104, 90],
  [52, 40], [92, 40], [60, 84], [88, 84]
];
// Proposed showcase names/themes for the experiment map (not app data).
var BUILDINGS = [
  { name: "Starlight Observatory", theme: "observatory", frame: B_OBSERVATORY },
  { name: "North Archive", theme: "archive", frame: B_ARCHIVE },
  { name: "Grand Archive", theme: "archive", frame: B_ARCHIVE },
  { name: "Frost Lab", theme: "laboratory", frame: B_LABORATORY },
  { name: "Aurora Observatory", theme: "observatory", frame: B_OBSERVATORY },
  { name: "Autumn Commons", theme: "district", frame: B_DISTRICT },
  { name: "Lakeside Village", theme: "village", frame: B_VILLAGE },
  { name: "East Village", theme: "village", frame: B_VILLAGE },
  { name: "Sunny Garden", theme: "garden", frame: B_GARDEN },
  { name: "South Village", theme: "village", frame: B_VILLAGE },
  { name: "Meadow Garden", theme: "garden", frame: B_GARDEN },
  { name: "Willow Village", theme: "village", frame: B_VILLAGE },
  { name: "West Archive", theme: "archive", frame: B_ARCHIVE },
  { name: "Meadow Lab", theme: "laboratory", frame: B_LABORATORY },
  { name: "Clover Garden", theme: "garden", frame: B_GARDEN },
  { name: "Meadow Commons", theme: "district", frame: B_DISTRICT }
];

// District plots at 2x (8x8), biome keys mirror Biome::key().
var DISTRICTS = [
  { key: "meadow-commons", name: "Meadow Commons", biome: "meadow", threshold: 1, x: 92, y: 68, w: 8, h: 8 },
  { key: "autumn-grove", name: "Autumn Grove", biome: "autumn", threshold: 3, x: 12, y: 16, w: 8, h: 8 },
  { key: "lakeside-landing", name: "Lakeside Landing", biome: "lakeside", threshold: 6, x: 52, y: 72, w: 8, h: 8 },
  { key: "frostpeak-terrace", name: "Frostpeak Terrace", biome: "snow", threshold: 10, x: 126, y: 14, w: 8, h: 8 }
];

/* ------------------------------------------------------------------ */
/*  Deterministic helpers (32-bit mirror of world.rs)                  */
/* ------------------------------------------------------------------ */
function fnv1a(str) {
  var h = 0x811c9dc5;
  for (var i = 0; i < str.length; i++) {
    h = h ^ str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
function hashUnit(tag, x, y) {
  return (fnv1a(tag + ":" + SEED + ":" + x + ":" + y) % 10000) / 10000;
}
function wobble(tag, row, range) {
  if (range <= 0) return 0;
  var span = range * 2 + 1;
  return (fnv1a(tag + ":" + SEED + ":" + row) % span) - range;
}
function valueNoise(tag, x, y, scale) {
  var fx = x / scale;
  var fy = y / scale;
  var x0 = Math.floor(fx);
  var y0 = Math.floor(fy);
  var tx = fx - x0;
  var ty = fy - y0;
  var sx = tx * tx * (3 - 2 * tx);
  var sy = ty * ty * (3 - 2 * ty);
  var a = hashUnit(tag, x0, y0);
  var b = hashUnit(tag, x0 + 1, y0);
  var c = hashUnit(tag, x0, y0 + 1);
  var d = hashUnit(tag, x0 + 1, y0 + 1);
  var top = a + (b - a) * sx;
  var bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}
// mulberry32 PRNG seeded by a string.
function makeRng(salt) {
  var s = fnv1a(salt + ":" + SEED) >>> 0;
  return {
    next: function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t = t ^ (t + Math.imul(t ^ (t >>> 7), t | 61));
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    below: function (n) {
      if (n <= 0) return 0;
      return Math.floor(this.next() * n);
    },
    chance: function (percent) {
      return this.below(100) < percent;
    }
  };
}
function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < W && y < H;
}
function edgeDistance(x, y) {
  return Math.min(Math.min(x, y), Math.min(W - 1 - x, H - 1 - y));
}
function coastThreshold(x, y) {
  return 2.6 + (valueNoise("coast", x, y, 12) - 0.5) * 6.0;
}
function biomeForTile(x, y) {
  if (y <= 30) {
    var split = 72 + wobble("north-split", y, 4);
    if (x < split) return "autumn";
    return "snow";
  } else if (x >= 100 && y <= 44) {
    return "snow";
  } else if (y <= 84) {
    var split2 = 52 + wobble("lakeside-split", y, 2);
    if (x <= split2) return "lakeside";
    return "meadow";
  }
  return "meadow";
}

/* ------------------------------------------------------------------ */
/*  Grid state. gids: terrain = 1+frame, extra = 24+frame,             */
/*  objects = 40+frame, buildings = 68+frame (fixed by tileset order). */
/* ------------------------------------------------------------------ */
var GT = 1, GE = 24, GO = 40, GB = 68;
var ground = new Array(W * H);   // gid in base terrain/water sheets
var paths = new Array(W * H);    // gid on Paths layer (0 = none)
var props = new Array(W * H);    // object frame on Props layer (-1 = none)
var occupied = new Array(W * H);
var water = new Array(W * H);
var natural = new Array(W * H);
var districtKey = new Array(W * H);

function gi(x, y) { return y * W + x; }
function setGround(x, y, gid) { ground[gi(x, y)] = gid; }
function getGround(x, y) { return ground[gi(x, y)]; }
function mark(x, y) { if (inBounds(x, y)) occupied[gi(x, y)] = true; }
function isMarked(x, y) { return !inBounds(x, y) || occupied[gi(x, y)] === true; }
function setPath(x, y, gid) { paths[gi(x, y)] = gid; }
function getPath(x, y) { return paths[gi(x, y)] || 0; }
function setProp(x, y, frame) { props[gi(x, y)] = frame; }
function getProp(x, y) { return props[gi(x, y)]; }
function isFreeGround(x, y) {
  if (!inBounds(x, y)) return false;
  if (occupied[gi(x, y)] === true) return false;
  return natural[gi(x, y)] === true;
}

/* ------------------------------ 1. Ground -------------------------------- */
function biomeGroundGid(biome, x, y) {
  var broad = valueNoise("ground-broad", x, y, 12);
  var detail = valueNoise("ground-detail", x, y, 5.2);
  if (biome === "meadow") {
    if (broad > 0.68 && detail > 0.45) return GT + T_GRASS_TUFTS;
    if (broad < 0.32) return GT + T_GRASS_ALT;
    if (detail > 0.84) return GT + T_GRASS_PEBBLES;
    return GT + T_GRASS;
  }
  if (biome === "autumn") {
    if (broad > 0.66) return GE + X_AUTUMN_TUFTS;
    if (broad < 0.38) return GE + X_AUTUMN_ALT;
    if (detail > 0.86) return GE + X_AUTUMN_LEAVES;
    return GE + X_AUTUMN_GRASS;
  }
  if (biome === "snow") {
    if (broad > 0.62) return GE + X_SNOW_PEBBLES;
    if (broad < 0.38) return GE + X_SNOW_ALT;
    if (detail > 0.86) return GE + X_SNOW_FLOWERS;
    return GE + X_SNOW_GRASS;
  }
  // lakeside
  if (broad < 0.34) return GT + T_GRASS_ALT;
  if (broad > 0.70 && detail > 0.4) return GT + T_GRASS_TUFTS;
  if (detail > 0.88) return GT + T_GRASS_PEBBLES;
  return GT + T_GRASS;
}
function isNaturalGroundGid(gid) {
  if (gid >= GT && gid < GT + 23) {
    var f = gid - GT;
    return f === T_GRASS || f === T_GRASS_ALT || f === T_GRASS_TUFTS || f === T_GRASS_PEBBLES;
  }
  if (gid >= GE && gid < GE + 16) {
    var e = gid - GE;
    return e === X_AUTUMN_GRASS || e === X_AUTUMN_ALT || e === X_AUTUMN_TUFTS || e === X_AUTUMN_LEAVES ||
      e === X_SNOW_GRASS || e === X_SNOW_ALT || e === X_SNOW_PEBBLES || e === X_SNOW_FLOWERS;
  }
  return false;
}
function paintBaseGround() {
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      var i = gi(x, y);
      var d = edgeDistance(x, y);
      var shore = coastThreshold(x, y);
      if (d < 1 || x === 0 || y === 0 || x === W - 1 || y === H - 1) {
        ground[i] = GE + X_DEEP;
        water[i] = true;
        occupied[i] = true;
      } else if (d < shore) {
        if (d < shore - 1.1) ground[i] = GE + X_DEEP;
        else if (d >= shore - 0.6) ground[i] = GE + X_SHALLOW;
        else ground[i] = GT + T_WATER;
        water[i] = true;
        occupied[i] = true;
      } else if (d < shore + 1.6) {
        ground[i] = GT + T_SAND;
        occupied[i] = true;
      } else {
        ground[i] = biomeGroundGid(biomeForTile(x, y), x, y);
        natural[i] = isNaturalGroundGid(ground[i]);
      }
    }
  }
}

/* ------------------------------- 2. Ponds --------------------------------- */
function paintPonds() {
  for (var p = 0; p < PONDS.length; p++) {
    var pond = PONDS[p];
    var cx = pond.cx, cy = pond.cy, rx = pond.rx, ry = pond.ry;
    for (var y = cy - ry - 2; y <= cy + ry + 2; y++) {
      for (var x = cx - rx - 2; x <= cx + rx + 2; x++) {
        if (!inBounds(x, y)) continue;
        var dx = (x - cx) / (rx + 0.6);
        var dy = (y - cy) / (ry + 0.6);
        var wob = (valueNoise("pond", x, y, 5.2) - 0.5) * 0.45;
        var d = dx * dx + dy * dy + wob;
        var i = gi(x, y);
        if (d <= 1.0) {
          if (d <= 0.4) ground[i] = GE + X_DEEP;
          else if (d > 0.75) ground[i] = GE + X_SHALLOW;
          else ground[i] = GT + T_WATER;
          water[i] = true;
          natural[i] = false;
          occupied[i] = true;
        } else if (d <= 1.45) {
          if (!water[i]) ground[i] = GT + T_SAND;
          natural[i] = false;
          occupied[i] = true;
        }
        if (inBounds(x, y) && occupied[i] !== true && natural[i]) occupied[i] = true; // footprint reserved
        occupied[i] = true; // whole footprint reserved, as in world.rs
      }
    }
    // Gentle pond dressing: lilypads and reeds on the water surface.
    for (var y2 = cy - ry - 1; y2 <= cy + ry + 1; y2++) {
      for (var x2 = cx - rx - 1; x2 <= cx + rx + 1; x2++) {
        if (!inBounds(x2, y2)) continue;
        var i2 = gi(x2, y2);
        if (!water[i2]) continue;
        var wgid = ground[i2];
        if (wgid !== GT + T_WATER && wgid !== GE + X_SHALLOW) continue;
        var dx2 = (x2 - cx) / (rx + 0.6);
        var dy2 = (y2 - cy) / (ry + 0.6);
        var d2 = dx2 * dx2 + dy2 * dy2 + (valueNoise("pond", x2, y2, 5.2) - 0.5) * 0.45;
        var roll = fnv1a("pond-deco:" + SEED + ":" + x2 + ":" + y2) % 100;
        if (d2 > 0.45 && d2 <= 0.88 && roll < 11) {
          ground[i2] = GE + X_LILYPAD;
        } else if (d2 > 0.6 && d2 <= 1.0 && roll >= 11 && roll < 21) {
          ground[i2] = GE + X_REED;
        }
      }
    }
  }
}

/* ------------------------------- 3. Plaza --------------------------------- */
function paintPlaza() {
  for (var y = PLAZA_MIN_Y; y <= PLAZA_MAX_Y; y++) {
    for (var x = PLAZA_MIN_X; x <= PLAZA_MAX_X; x++) {
      var gid;
      if (x === PLAZA_MIN_X || x === PLAZA_MAX_X || y === PLAZA_MIN_Y || y === PLAZA_MAX_Y) {
        gid = GT + T_STONE;
      } else if (x >= 66 && x <= 78 && y >= 50 && y <= 58) {
        gid = GT + T_CHECKER;
      } else {
        var roll = fnv1a("plaza:" + SEED + ":" + x + ":" + y) % 100;
        gid = roll < 14 ? GT + T_PATH_ALT : GT + T_PATH;
      }
      setPath(x, y, gid);
      mark(x, y);
    }
  }
  // Fountain tile and spawn tile are always plain path beneath their fixture.
  setPath(PLAZA_CENTER_X, PLAZA_CENTER_Y, GT + T_PATH);
  setPath(SPAWN_X, SPAWN_Y, GT + T_PATH);
  mark(PLAZA_CENTER_X, PLAZA_CENTER_Y);
  mark(SPAWN_X, SPAWN_Y);
}

/* ------------------------- 4. District plots ------------------------------- */
function pathTileForRng(rng) {
  if (rng.chance(10)) return T_PATH_ALT2;
  if (rng.chance(14)) return T_PATH_ALT;
  return T_PATH;
}
function developedDistrictGid(def, dx, dy, rng) {
  var border = dx === 0 || dy === 0 || dx === def.w - 1 || dy === def.h - 1;
  if (border) {
    if (def.biome === "meadow") return GT + pathTileForRng(rng);
    if (def.biome === "autumn") return rng.chance(40) ? GT + T_PATH_ALT2 : GT + T_PLANK_ALT;
    if (def.biome === "lakeside") return rng.chance(40) ? GT + T_PLANK : GT + T_PATH_ALT;
    return rng.chance(35) ? GT + T_PATH_ALT : GT + T_STONE; // snow
  }
  if (def.biome === "meadow") return rng.chance(45) ? GT + T_GRASS_TUFTS : GT + T_GRASS_ALT;
  if (def.biome === "autumn") return rng.chance(45) ? GE + X_AUTUMN_TUFTS : GE + X_AUTUMN_ALT;
  if (def.biome === "lakeside") return rng.chance(30) ? GT + T_SAND : GT + T_GRASS_ALT;
  return rng.chance(45) ? GE + X_SNOW_PEBBLES : GE + X_SNOW_ALT; // snow
}
function paintDistricts() {
  for (var i = 0; i < DISTRICTS.length; i++) {
    var def = DISTRICTS[i];
    var rng = makeRng("district:" + def.key);
    for (var dy = 0; dy < def.h; dy++) {
      for (var dx = 0; dx < def.w; dx++) {
        var x = def.x + dx;
        var y = def.y + dy;
        if (!inBounds(x, y)) continue;
        setPath(x, y, developedDistrictGid(def, dx, dy, rng));
        water[gi(x, y)] = false;
        natural[gi(x, y)] = false;
        mark(x, y);
        districtKey[gi(x, y)] = def.key;
      }
    }
  }
}

/* --------------------------- 5. Building slots ----------------------------- */
function reserveBuildingSlots() {
  for (var i = 0; i < SLOTS.length; i++) {
    var bx = SLOTS[i][0], by = SLOTS[i][1];
    for (var dx = -1; dx <= 1; dx++) {
      for (var dy = -2; dy <= 0; dy++) {
        if (inBounds(bx + dx, by + dy)) {
          occupied[gi(bx + dx, by + dy)] = true;
          natural[gi(bx + dx, by + dy)] = false;
        }
      }
    }
  }
}

/* -------------------------------- 6. Roads --------------------------------- */
function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}
function paintRoads() {
  var rng = makeRng("overworld");
  for (var i = 0; i < SLOTS.length; i++) {
    var bx = SLOTS[i][0], by = SLOTS[i][1];
    var cy = clamp(by, PLAZA_MIN_Y, PLAZA_MAX_Y);
    var cx = clamp(bx, PLAZA_MIN_X, PLAZA_MAX_X);
    var paints = [];
    var y;
    for (y = Math.min(by, cy); y <= Math.max(by, cy); y++) paints.push([bx, y]);
    var x;
    for (x = Math.min(bx, cx); x <= Math.max(bx, cx); x++) paints.push([x, cy]);
    for (var k = 0; k < paints.length; k++) {
      var px = paints[k][0], py = paints[k][1];
      if (!inBounds(px, py)) continue;
      var isEntrance = px === bx && py === by;
      if (!isEntrance && occupied[gi(px, py)] === true) continue;
      var currentPath = getPath(px, py);
      var isRoad = currentPath === GT + T_PATH || currentPath === GT + T_PATH_ALT || currentPath === GT + T_PATH_ALT2;
      if (!isEntrance && natural[gi(px, py)] !== true && !isRoad) continue;
      setPath(px, py, GT + pathTileForRng(rng));
      if (!isEntrance) {
        occupied[gi(px, py)] = true;
        natural[gi(px, py)] = false;
      }
    }
  }
  // Every building entrance is always a plain path tile.
  for (var j = 0; j < SLOTS.length; j++) {
    var ex = SLOTS[j][0], ey = SLOTS[j][1];
    if (inBounds(ex, ey)) {
      setPath(ex, ey, GT + T_PATH);
      occupied[gi(ex, ey)] = true;
      natural[gi(ex, ey)] = false;
    }
  }
}

/* -------------------------------- 7. Props --------------------------------- */
function themedPair(theme) {
  if (theme === "garden") return [O_FLOWER, O_BUSH];
  if (theme === "observatory") return [O_LANTERN, O_FLOWER];
  if (theme === "laboratory") return [O_BUSH, O_FLOWER];
  if (theme === "archive") return [O_LANTERN, O_FLOWER];
  if (theme === "district") return [O_FLOWER, O_LANTERN];
  return [O_BUSH, O_FLOWER]; // village / default
}
function placePlazaFixtures() {
  setProp(PLAZA_CENTER_X, PLAZA_CENTER_Y, O_FOUNTAIN);
  setProp(69, 56, O_NOTICEBOARD);
  setProp(75, 56, O_COMPUTER);
  setProp(72, 60, O_SIGN);
  setProp(68, 54, O_BENCH);
  setProp(76, 54, O_BENCH);
  // Four lantern posts on the plaza border ring.
  setProp(57, 47, O_LANTERN);
  setProp(86, 47, O_LANTERN);
  setProp(57, 62, O_LANTERN);
  setProp(86, 62, O_LANTERN);
}
function placeDistrictFixtures() {
  for (var i = 0; i < DISTRICTS.length; i++) {
    var d = DISTRICTS[i];
    var x0 = d.x, y0 = d.y;
    // Scaled equivalent of world.rs's 4x4 plot dressing (offsets * 2).
    setProp(x0 + 2, y0 + 2, O_SHRINE);
    setProp(x0 + 4, y0 + 4, O_LANTERN);
    setProp(x0, y0 + 4, O_BENCH);
    setProp(x0 + 6, y0 + 2, O_FLOWER);
    setProp(x0 + 4, y0 + 6, O_FLOWER);
    setProp(x0, y0, O_BUSH);
    setProp(x0 + 2, y0 + 6, O_SIGN);
  }
}
function edgeKind(biome, rng) {
  var roll = rng.below(100);
  if (biome === "snow") {
    if (roll < 55) return O_TREE;
    if (roll < 75) return O_ROCK;
    return O_BUSH;
  }
  if (biome === "autumn") {
    if (roll < 55) return O_TREE;
    if (roll < 80) return O_BUSH;
    return O_ROCK;
  }
  if (biome === "lakeside") {
    if (roll < 45) return O_TREE;
    if (roll < 75) return O_BUSH;
    return O_ROCK;
  }
  if (roll < 55) return O_TREE;
  if (roll < 80) return O_BUSH;
  return O_ROCK;
}
function scatterKind(biome, rng) {
  var roll = rng.below(3);
  if (biome === "autumn") return roll === 1 ? O_FLOWER : O_BUSH;
  if (biome === "snow") return roll === 1 ? O_FLOWER : O_BUSH;
  if (biome === "lakeside") return roll === 1 ? O_BUSH : O_FLOWER;
  return roll === 1 ? O_BUSH : O_FLOWER; // meadow
}
function placeCoastalBelt() {
  var rng = makeRng("overworld-belt");
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      var d = edgeDistance(x, y);
      var belt = coastThreshold(x, y) + 8.4;
      if (d < 1 || d > belt) continue;
      if (!isFreeGround(x, y)) continue;
      if (rng.chance(16)) {
        occupied[gi(x, y)] = true;
        setProp(x, y, edgeKind(biomeForTile(x, y), rng));
      }
    }
  }
}
function placeBuildingDressing() {
  for (var i = 0; i < SLOTS.length; i++) {
    var bx = SLOTS[i][0], by = SLOTS[i][1];
    var themed = themedPair(BUILDINGS[i].theme);
    var offsets = [
      [bx - 2, by - 1], [bx + 2, by - 1],
      [bx - 2, by - 2], [bx + 2, by - 2]
    ];
    var placed = 0;
    for (var k = 0; k < offsets.length && placed < themed.length; k++) {
      var ox = offsets[k][0], oy = offsets[k][1];
      if (!isFreeGround(ox, oy)) continue;
      occupied[gi(ox, oy)] = true;
      setProp(ox, oy, themed[placed]);
      placed++;
    }
    var signOffsets = [
      [bx + 2, by], [bx - 2, by], [bx + 2, by - 1], [bx - 2, by - 1]
    ];
    for (var s = 0; s < signOffsets.length; s++) {
      var sx = signOffsets[s][0], sy = signOffsets[s][1];
      if (!isFreeGround(sx, sy)) continue;
      occupied[gi(sx, sy)] = true;
      setProp(sx, sy, O_SIGN);
      break;
    }
  }
}
function placeBiomeDecor() {
  var rng = makeRng("overworld-decor");
  var placed = 0;
  var attempts = 0;
  var target = 90;
  while (placed < target && attempts < 4000) {
    attempts++;
    var x = 3 + rng.below(W - 6);
    var y = 3 + rng.below(H - 6);
    if (!isFreeGround(x, y)) continue;
    occupied[gi(x, y)] = true;
    setProp(x, y, scatterKind(biomeForTile(x, y), rng));
    placed++;
  }
}

/* ------------------------------------------------------------------ */
/*  Main: build the map through Tiled's scripting API                  */
/* ------------------------------------------------------------------ */
function main() {
  // Tilesets (embedded in the map, added in firstgid order).
  var terrain = new Tileset("terrain");
  terrain.tileWidth = TILE;
  terrain.tileHeight = TILE;
  terrain.imageFileName = FQ_ROOT + "/public/assets/tiles/terrain.png";

  var extra = new Tileset("biome_extra");
  extra.tileWidth = TILE;
  extra.tileHeight = TILE;
  extra.imageFileName = FQ_ROOT + "/tools/tiled/assets/biome_extra.png";

  var objectsTs = new Tileset("objects");
  objectsTs.tileWidth = TILE;
  objectsTs.tileHeight = TILE;
  objectsTs.imageFileName = FQ_ROOT + "/public/assets/sprites/objects.png";

  var buildingsTs = new Tileset("buildings");
  buildingsTs.tileWidth = 48;
  buildingsTs.tileHeight = 48;
  buildingsTs.imageFileName = FQ_ROOT + "/public/assets/sprites/buildings.png";

  // Layered generation (same order as world.rs).
  paintBaseGround();
  paintPonds();
  paintPlaza();
  paintDistricts();
  reserveBuildingSlots();
  paintRoads();
  placePlazaFixtures();
  placeDistrictFixtures();
  placeCoastalBelt();
  placeBuildingDressing();
  placeBiomeDecor();

  // Tile object lookup tables.
  var terrainTiles = [];
  var i;
  for (i = 0; i < 23; i++) terrainTiles.push(terrain.tile(i));
  var extraTiles = [];
  for (i = 0; i < 16; i++) extraTiles.push(extra.tile(i));
  var objectTiles = [];
  for (i = 0; i < 28; i++) objectTiles.push(objectsTs.tile(i));
  var buildingTiles = [];
  for (i = 0; i < 6; i++) buildingTiles.push(buildingsTs.tile(i));

  function tileForGid(gid) {
    if (gid >= GT && gid < GT + 23) return terrainTiles[gid - GT];
    if (gid >= GE && gid < GE + 16) return extraTiles[gid - GE];
    if (gid >= GO && gid < GO + 28) return objectTiles[gid - GO];
    if (gid >= GB && gid < GB + 6) return buildingTiles[gid - GB];
    return null;
  }

  var map = new TileMap();
  map.setSize(W, H);
  map.tileWidth = TILE;
  map.tileHeight = TILE;
  map.addTileset(terrain);
  map.addTileset(extra);
  map.addTileset(objectsTs);
  map.addTileset(buildingsTs);

  map.setProperty("fq_experiment", "tiled-world-v1");
  map.setProperty("fq_simulated", true);
  map.setProperty("fq_scale", 2);
  map.setProperty("fq_width", W);
  map.setProperty("fq_height", H);
  map.setProperty("fq_seed", SEED);
  map.setProperty("fq_mirrors_layout", "8");
  map.setProperty("fq_generator", "tools/tiled/generate_overworld.js");

  // Layer 1: Ground.
  var groundLayer = new TileLayer("Ground");
  map.addLayer(groundLayer);
  var ge = groundLayer.edit();
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      var g = ground[gi(x, y)];
      if (g) ge.setTile(x, y, tileForGid(g));
    }
  }
  ge.apply();

  // Layer 2: Paths (roads, plaza paving, district plots).
  var pathsLayer = new TileLayer("Paths");
  map.addLayer(pathsLayer);
  var pe = pathsLayer.edit();
  for (y = 0; y < H; y++) {
    for (x = 0; x < W; x++) {
      var pg = paths[gi(x, y)];
      if (pg) pe.setTile(x, y, tileForGid(pg));
    }
  }
  pe.apply();

  // Layer 3: Props (trees, flowers, lanterns, fixtures).
  var propsLayer = new TileLayer("Props");
  map.addLayer(propsLayer);
  var pre = propsLayer.edit();
  for (y = 0; y < H; y++) {
    for (x = 0; x < W; x++) {
      var pf = props[gi(x, y)];
      if (pf !== undefined && pf !== null) {
        pre.setTile(x, y, objectTiles[pf]);
      }
    }
  }
  pre.apply();

  // Layer 4: Landmarks (building objects + point markers).
  var landmarks = new ObjectGroup("Landmarks");
  map.addLayer(landmarks);

  for (i = 0; i < SLOTS.length; i++) {
    var info = BUILDINGS[i];
    var bx = SLOTS[i][0], by = SLOTS[i][1];
    var bo = new MapObject();
    bo.name = info.name;
    bo.x = (bx - 1) * TILE;
    bo.y = (by - 2) * TILE;
    bo.width = 48;
    bo.height = 48;
    bo.tile = buildingTiles[info.frame];
    landmarks.addObject(bo);
    bo.setProperty("kind", "building");
    bo.setProperty("slot", i);
    bo.setProperty("theme", info.theme);
    bo.setProperty("sprite", ["observatory", "laboratory", "archive", "district", "garden", "village"][info.frame]);
    bo.setProperty("entrance_x", bx);
    bo.setProperty("entrance_y", by);
  }

  // Player spawn marker at the spawn tile centre.
  var spawn = new MapObject();
  spawn.name = "player_spawn";
  spawn.shape = MapObject.Point;
  spawn.x = SPAWN_X * TILE + TILE / 2;
  spawn.y = SPAWN_Y * TILE + TILE / 2;
  landmarks.addObject(spawn);
  spawn.setProperty("kind", "spawn");
  spawn.setProperty("tile_x", SPAWN_X);
  spawn.setProperty("tile_y", SPAWN_Y);

  // District markers at each plot centre.
  for (i = 0; i < DISTRICTS.length; i++) {
    var dd = DISTRICTS[i];
    var dm = new MapObject();
    dm.name = "district:" + dd.key;
    dm.shape = MapObject.Point;
    dm.x = (dd.x + dd.w / 2) * TILE;
    dm.y = (dd.y + dd.h / 2) * TILE;
    landmarks.addObject(dm);
    dm.setProperty("kind", "district");
    dm.setProperty("district", dd.key);
    dm.setProperty("title", dd.name);
    dm.setProperty("biome", dd.biome);
    dm.setProperty("threshold", dd.threshold);
    dm.setProperty("plot_x", dd.x);
    dm.setProperty("plot_y", dd.y);
    dm.setProperty("plot_w", dd.w);
    dm.setProperty("plot_h", dd.h);
  }

  // Plaza centre marker.
  var pm = new MapObject();
  pm.name = "plaza_center";
  pm.shape = MapObject.Point;
  pm.x = PLAZA_CENTER_X * TILE + TILE / 2;
  pm.y = PLAZA_CENTER_Y * TILE + TILE / 2;
  landmarks.addObject(pm);
  pm.setProperty("kind", "plaza");

  // Write the map.
  var outFile = FQ_OUT + "/overworld.tmj";
  var mf = tiled.mapFormatForFile(outFile);
  mf.write(map, outFile);
}

main();
