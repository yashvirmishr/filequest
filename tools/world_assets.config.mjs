// FileQuest world-gen-2 asset cut-list (single source of truth for tools/extract_world_assets.mjs
// and tools/emit_world_manifest.mjs).
//
// Every sprite is identified by the index of its connected component (alpha >= 200, area >= 200,
// bbox area > 400, 8-connected, sorted by (y0, x0)) inside the raw AI sheet. Component indices were
// reviewed on contact sheets; re-run the extractor with --preview to re-check after any edit.

export const RAW_DIR = "assets_raw/New Generated";

// sheet key -> raw filename substring
export const SHEETS = {
  autumn: "Autumn Forest Pixel Art Tileset",
  colourful: "Colourful 16-Bit Terrain Tileset",
  enchanted: "Enchanted Forest Sprite Sheet",
  academy: "Fantasy Academy Landmark",
  townbuilding: "Fantasy Town Building",
  townrpg: "Fantasy Town RPG Tileset",
  lakeside: "Lakeside Fantasy",
  pastel: "Pastel Meadow",
  meadow: "Pixel Art Meadow Tileset Collection",
  env: "Pixel Art RPG Environmental",
  woodland: "Pixel Art Woodland Asset Sheet",
  winter: "Winter Fantasy Pixel Art Asset Sheet",
};

export const COMP_ALGO = { threshold: 200, minArea: 200, minBoxArea: 400 };

// Base frame counts already present in the committed sheets (frames 0..N-1 are preserved verbatim).
export const BASE_TERRAIN_FRAMES = 23;
export const BASE_BUILDING_FRAMES = 6;

// Appended terrain tiles. Frame index === tile id === 23 + position in this array.
// [name, sheet, comp, quantColours?]
export const TILES = [
  ["meadow_grass", "colourful", 1],
  ["meadow_grass_alt", "colourful", 5],
  ["meadow_flowers", "colourful", 2],
  ["meadow_flowers_lush", "colourful", 3],
  ["meadow_dirt", "colourful", 9],
  ["meadow_dirt_alt", "colourful", 8],
  ["autumn_grass", "autumn", 7],
  ["autumn_grass_alt", "autumn", 6],
  ["autumn_leaves", "autumn", 16],
  ["autumn_leaves_alt", "autumn", 8],
  ["autumn_dirt", "autumn", 30],
  ["autumn_path", "autumn", 33],
  ["lakeside_grass", "lakeside", 2],
  ["lakeside_grass_alt", "lakeside", 3],
  ["lakeside_flowers", "lakeside", 4],
  ["lakeside_sand", "lakeside", 18],
  ["lakeside_sand_alt", "lakeside", 19],
  ["lakeside_cobble", "lakeside", 30],
  ["snow_ground", "winter", 0],
  ["snow_ground_alt", "winter", 1],
  ["snow_plain", "winter", 16],
  ["snow_sprigs", "winter", 3],
  ["snow_ice", "winter", 18],
  ["snow_cobble", "winter", 27],
  ["snow_cobble_alt", "winter", 28],
  ["campus_cobble", "colourful", 20],
  ["campus_cobble_alt", "colourful", 21],
  ["plaza_tile", "pastel", 50],
  ["plaza_tile_alt", "pastel", 45],
  ["campus_cobble_dark", "pastel", 47],
  ["stone_grass_edge", "colourful", 43],
  ["sand_grass_edge", "colourful", 46],
  ["bridge_h", "townrpg", 55],
  ["bridge_v", "townrpg", 55, { rot: 90 }],
];

// Appended 48x48 building frames. Frame index === 6 + position in this array.
export const BUILDINGS = [
  ["academy", "townbuilding", 1],
  ["hall", "townbuilding", 0],
  ["sanctum", "townbuilding", 7],
  ["observatory_dome", "townbuilding", 5],
  ["alchemy", "townbuilding", 8],
  ["shop", "townbuilding", 6],
  ["market", "townbuilding", 12],
  ["cottage", "townbuilding", 4],
  ["inn", "townbuilding", 13],
  ["greenhouse", "townbuilding", 14],
];

// Props atlas frames. h = target logical pixel height; w = max logical width (optional);
// foot = [w,h] blocking footprint in tiles anchored bottom-centre; solid:false = walk-through decor.
export const PROPS = [
  // --- trees ---
  { n: "tree_oak", s: "meadow", c: 148, h: 46 },
  { n: "tree_oak2", s: "enchanted", c: 16, h: 48 },
  { n: "tree_round", s: "meadow", c: 151, h: 44 },
  { n: "tree_round2", s: "meadow", c: 155, h: 44 },
  { n: "tree_apple", s: "enchanted", c: 4, h: 34 },
  { n: "tree_cherry", s: "enchanted", c: 6, h: 38 },
  { n: "tree_big", s: "enchanted", c: 1, h: 48 },
  { n: "tree_willow", s: "enchanted", c: 3, h: 46 },
  { n: "tree_pine", s: "enchanted", c: 2, h: 44 },
  { n: "tree_pine2", s: "enchanted", c: 17, h: 48 },
  { n: "tree_purple", s: "enchanted", c: 15, h: 38 },
  { n: "tree_sapling", s: "enchanted", c: 25, h: 16, solid: false },
  { n: "tree_autumn_orange", s: "autumn", c: 25, h: 40 },
  { n: "tree_autumn_red", s: "autumn", c: 35, h: 40 },
  { n: "tree_autumn_green", s: "autumn", c: 34, h: 40 },
  { n: "tree_autumn_yellow", s: "autumn", c: 11, h: 40 },
  { n: "tree_autumn_tall", s: "autumn", c: 24, h: 46 },
  { n: "tree_autumn_big", s: "autumn", c: 5, h: 48 },
  { n: "tree_ancient", s: "autumn", c: 0, h: 64, w: 64, foot: [3, 2] },
  { n: "tree_lake_cherry", s: "lakeside", c: 0, h: 36 },
  { n: "tree_lake_pine", s: "lakeside", c: 1, h: 40 },
  { n: "tree_lake", s: "lakeside", c: 8, h: 38 },
  { n: "tree_snow_pine", s: "winter", c: 20, h: 48 },
  { n: "tree_snow_pine2", s: "enchanted", c: 10, h: 32 },
  { n: "tree_snow_pine3", s: "enchanted", c: 24, h: 32 },
  { n: "tree_snow_fir", s: "winter", c: 22, h: 36 },
  // --- bushes, undergrowth ---
  { n: "bush_green", s: "enchanted", c: 31, h: 13 },
  { n: "bush_flower", s: "enchanted", c: 35, h: 14 },
  { n: "bush_berry", s: "enchanted", c: 41, h: 14 },
  { n: "bush_meadow", s: "meadow", c: 33, h: 14 },
  { n: "bush_meadow2", s: "meadow", c: 34, h: 12 },
  { n: "bush_autumn", s: "autumn", c: 86, h: 16 },
  { n: "bush_autumn2", s: "autumn", c: 89, h: 16 },
  { n: "bush_autumn_red", s: "autumn", c: 94, h: 13 },
  { n: "bush_lake", s: "lakeside", c: 45, h: 13 },
  { n: "snow_mound", s: "winter", c: 112, h: 12 },
  { n: "snow_mound2", s: "winter", c: 113, h: 12 },
  { n: "reed", s: "enchanted", c: 65, h: 16, solid: false },
  { n: "reed_cattail", s: "woodland", c: 74, h: 18, solid: false },
  { n: "grass_tuft", s: "meadow", c: 24, h: 16, solid: false },
  { n: "mushroom_red", s: "enchanted", c: 85, h: 9, solid: false },
  { n: "mushroom_brown", s: "enchanted", c: 93, h: 8, solid: false },
  { n: "fern", s: "meadow", c: 73, h: 14, solid: false },
  // --- rocks and logs ---
  { n: "rock_gray", s: "meadow", c: 62, h: 12 },
  { n: "rock_big", s: "meadow", c: 71, h: 14 },
  { n: "rock_small", s: "meadow", c: 73, h: 8, solid: false },
  { n: "rock_autumn", s: "autumn", c: 54, h: 12 },
  { n: "rock_mossy", s: "autumn", c: 68, h: 22 },
  { n: "rock_snow", s: "winter", c: 56, h: 12 },
  { n: "rock_lake", s: "lakeside", c: 79, h: 12 },
  { n: "log", s: "meadow", c: 72, h: 12, foot: [1, 1] },
  { n: "stump", s: "meadow", c: 78, h: 14 },
  { n: "log_big", s: "autumn", c: 67, h: 14, foot: [2, 1] },
  { n: "log_fallen", s: "autumn", c: 88, h: 10, solid: false },
  { n: "stone_pillar", s: "autumn", c: 100, h: 34 },
  { n: "lantern_pillar", s: "autumn", c: 101, h: 34 },
  // --- flowers ---
  { n: "flower_white", s: "enchanted", c: 82, h: 9, solid: false },
  { n: "flower_yellow", s: "enchanted", c: 86, h: 10, solid: false },
  { n: "flower_pink", s: "enchanted", c: 88, h: 9, solid: false },
  { n: "flower_blue", s: "woodland", c: 64, h: 10, solid: false },
  { n: "flower_red", s: "woodland", c: 68, h: 9, solid: false },
  // --- town and campus props ---
  { n: "lamp_post", s: "townrpg", c: 82, h: 28 },
  { n: "lamp_post_tall", s: "townrpg", c: 87, h: 32 },
  { n: "lantern_post", s: "lakeside", c: 116, h: 26 },
  { n: "lantern_warm", s: "autumn", c: 104, h: 26 },
  { n: "lantern_snow", s: "winter", c: 96, h: 28 },
  { n: "bench", s: "meadow", c: 114, h: 14, foot: [2, 1] },
  { n: "bench_alt", s: "meadow", c: 115, h: 14, foot: [2, 1] },
  { n: "bench_lake", s: "lakeside", c: 127, h: 12, foot: [2, 1] },
  { n: "signpost", s: "townrpg", c: 91, h: 18 },
  { n: "signpost_alt", s: "townrpg", c: 94, h: 18 },
  { n: "mailbox", s: "townrpg", c: 103, h: 16 },
  { n: "mailbox_red", s: "townrpg", c: 104, h: 16 },
  { n: "notice_board", s: "townrpg", c: 80, h: 30, foot: [2, 1] },
  { n: "fountain", s: "lakeside", c: 84, h: 36, foot: [3, 2] },
  { n: "fountain_frozen", s: "winter", c: 74, h: 34, foot: [3, 2] },
  { n: "fountain_crystal", s: "academy", c: 3, h: 48, w: 56, foot: [3, 2] },
  { n: "statue", s: "townrpg", c: 109, h: 30 },
  { n: "statue_alt", s: "townrpg", c: 111, h: 30 },
  { n: "crate", s: "meadow", c: 126, h: 12 },
  { n: "barrel", s: "townrpg", c: 124, h: 14 },
  { n: "barrel_alt", s: "townrpg", c: 130, h: 16 },
  { n: "fence_wood", s: "meadow", c: 80, h: 12, foot: [2, 1] },
  { n: "fence_stone", s: "meadow", c: 81, h: 12, foot: [2, 1] },
  { n: "fence_wood_long", s: "autumn", c: 99, h: 12, foot: [2, 1] },
  { n: "gate_garden", s: "lakeside", c: 117, h: 32, foot: [3, 1] },
  { n: "banner", s: "meadow", c: 111, h: 32 },
  { n: "banner_blue", s: "townrpg", c: 84, h: 22 },
  { n: "gate_wood", s: "townrpg", c: 61, h: 30, foot: [3, 1] },
  { n: "gate_stone", s: "townrpg", c: 76, h: 34, foot: [3, 1] },
  { n: "stall_market", s: "townrpg", c: 138, h: 36, foot: [2, 1] },
  { n: "planter_flowers", s: "meadow", c: 134, h: 12 },
  { n: "well", s: "townrpg", c: 146, h: 26 },
  { n: "pavilion_green", s: "meadow", c: 147, h: 48, w: 56, foot: [3, 2] },
  { n: "gazebo_lake", s: "lakeside", c: 95, h: 44, w: 52, foot: [3, 2] },
  { n: "ruin_stone", s: "meadow", c: 108, h: 30 },
  { n: "tree_autumn_small", s: "autumn", c: 36, h: 24 },
  { n: "snowman", s: "winter", c: 95, h: 20 },
];

// Particle sprites packed into particles.png (all scaled to fit square cells).
// [name, sheet, comp, cellSize, quantColours]
export const PARTICLES = [
  ["firefly_0", "env", 60, 12, 8],
  ["firefly_1", "env", 63, 12, 8],
  ["firefly_2", "env", 64, 12, 8],
  ["leaf_autumn_0", "env", 57, 12, 10],
  ["leaf_autumn_1", "env", 58, 12, 10],
  ["leaf_autumn_2", "env", 59, 12, 10],
  ["leaf_autumn_3", "env", 61, 12, 10],
  ["leaf_green_0", "env", 80, 12, 10],
  ["leaf_green_1", "env", 81, 12, 10],
  ["snow_0", "env", 82, 12, 8],
  ["snow_1", "env", 83, 12, 8],
  ["snow_2", "env", 93, 12, 8],
  ["sparkle_0", "env", 67, 12, 8],
  ["sparkle_1", "env", 68, 12, 8],
];

// Animated waterfall landmark: frames from the Env cliff-waterfall scene, bottom-centre fitted to
// w x h cells. [frameName, sheet, comp]
export const WATERFALL = {
  sheet: "env",
  cellW: 56,
  cellH: 72,
  fps: 6,
  colours: 24,
  frames: [
    ["fall_0", "env", 13],
    ["fall_1", "env", 14],
    ["fall_2", "env", 15],
    ["fall_3", "env", 16],
    ["fall_4", "env", 17],
  ],
};

// Quantisation defaults
export const QUANT = { tile: 16, building: 32, prop: 28, particle: 10 };

// Raw provenance note recorded in the manifest (the team supplied these sheets without prompt logs).
export const AI_SOURCE_PREFIX = "ai:unrecorded-tool unrecorded-date";
