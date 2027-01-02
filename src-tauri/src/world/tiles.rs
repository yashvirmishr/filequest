//! Part of the deterministic world generator (split from `world.rs`).

// ------------------------------------------------------------------ tile ids
pub const TILE_GRASS: u8 = 0;

pub const TILE_GRASS_ALT: u8 = 1;

pub const TILE_PATH: u8 = 2;

pub const TILE_PATH_ALT: u8 = 3;

pub const TILE_WATER: u8 = 4;

pub const TILE_SAND: u8 = 5;

pub const TILE_PLANK: u8 = 6;

pub const TILE_STONE: u8 = 7;

pub const TILE_WALL: u8 = 8;

pub const TILE_WALL_WINDOW: u8 = 9;

pub const TILE_DOORWAY: u8 = 10;

pub const TILE_CARPET: u8 = 11;

#[allow(dead_code)]
pub const TILE_VOID: u8 = 12;

/// Extra terrain frames that exist in terrain.png (16 frames).
pub const TILE_GRASS_TUFTS: u8 = 13;

pub const TILE_GRASS_PEBBLES: u8 = 14;

pub const TILE_PATH_ALT2: u8 = 15;

/// v0.5 cozy interior kit tiles (terrain.png now has 23 frames).
pub const TILE_CHECKER: u8 = 16;

pub const TILE_PLANK_DARK: u8 = 17;

pub const TILE_RUG_RED: u8 = 18;

pub const TILE_RUG_TEAL: u8 = 19;

pub const TILE_WALL_ART: u8 = 20;

#[allow(dead_code)]
pub const TILE_RUG_CREAM: u8 = 21;

pub const TILE_PLANK_ALT: u8 = 22;

// ---------------------------------------------------------------------------
// World Gen 2.0 biome ground tiles (terrain.png frames 23..56, append-only).
// Every id here equals the frame index inside `public/assets/tiles/terrain.png`
// and the matching `frameNames` entry in `public/assets/manifest.json`.
// ---------------------------------------------------------------------------

// Meadow Commons — bright grassland, bloom patches and worn dirt tracks.
pub const TILE_MEADOW_GRASS: u8 = 23;

pub const TILE_MEADOW_GRASS_ALT: u8 = 24;

pub const TILE_MEADOW_FLOWERS: u8 = 25;

pub const TILE_MEADOW_FLOWERS_LUSH: u8 = 26;

pub const TILE_MEADOW_DIRT: u8 = 27;

pub const TILE_MEADOW_DIRT_ALT: u8 = 28;

// Autumn Woods — russet turf, leaf litter and forest tracks.
pub const TILE_AUTUMN_GRASS: u8 = 29;

pub const TILE_AUTUMN_GRASS_ALT: u8 = 30;

pub const TILE_AUTUMN_LEAVES: u8 = 31;

pub const TILE_AUTUMN_LEAVES_ALT: u8 = 32;

pub const TILE_AUTUMN_DIRT: u8 = 33;

pub const TILE_AUTUMN_PATH: u8 = 34;

// Lakeside — damp turf, cobbled quays and a sand shoreline.
pub const TILE_LAKESIDE_GRASS: u8 = 35;

pub const TILE_LAKESIDE_GRASS_ALT: u8 = 36;

pub const TILE_LAKESIDE_FLOWERS: u8 = 37;

pub const TILE_LAKESIDE_SAND: u8 = 38;

pub const TILE_LAKESIDE_SAND_ALT: u8 = 39;

pub const TILE_LAKESIDE_COBBLE: u8 = 40;

// Snowfield — packed snow, sprouting scrub, ice sheets and stone steps.
pub const TILE_SNOW_GROUND: u8 = 41;

pub const TILE_SNOW_GROUND_ALT: u8 = 42;

pub const TILE_SNOW_PLAIN: u8 = 43;

pub const TILE_SNOW_SPRIGS: u8 = 44;

pub const TILE_SNOW_ICE: u8 = 45;

pub const TILE_SNOW_COBBLE: u8 = 46;

pub const TILE_SNOW_COBBLE_ALT: u8 = 47;

// Campus Town — cobbled courts, plaza slabs and dark inlaid paving.
pub const TILE_CAMPUS_COBBLE: u8 = 48;

pub const TILE_CAMPUS_COBBLE_ALT: u8 = 49;

pub const TILE_PLAZA_TILE: u8 = 50;

pub const TILE_PLAZA_TILE_ALT: u8 = 51;

pub const TILE_CAMPUS_COBBLE_DARK: u8 = 52;

// Terrain transitions.
pub const TILE_STONE_GRASS_EDGE: u8 = 53;

pub const TILE_SAND_GRASS_EDGE: u8 = 54;

// Bridges (walkable crossings over rivers and creeks).
pub const TILE_BRIDGE_H: u8 = 55;

pub const TILE_BRIDGE_V: u8 = 56;

/// Highest tile id that exists in `terrain.png` (57 frames, 0..=56).
pub const MAX_TILE_ID: u8 = TILE_BRIDGE_V;

/// Tile ids that block movement (water, wall, wall window, void).
///
/// Mirrors `NON_WALKABLE_TILE_IDS` in `src/game/tiles.ts` — keep both lists in
/// sync when a new tile id is appended.
pub const NON_WALKABLE_TILE_IDS: [u8; 4] = [TILE_WATER, TILE_WALL, TILE_WALL_WINDOW, TILE_VOID];

/// True for tile ids the player can stand on.
pub fn is_walkable_tile_id(t: u8) -> bool {
    !NON_WALKABLE_TILE_IDS.contains(&t)
}

/// Ground cover a natural decoration may sit on: every grass/snow/sand/dirt
/// surface of the four biomes. Never roads, plaza, bridges or water.
pub fn is_biome_ground(t: u8) -> bool {
    matches!(
        t,
        TILE_GRASS
            | TILE_GRASS_ALT
            | TILE_GRASS_TUFTS
            | TILE_GRASS_PEBBLES
            | TILE_SAND
            | TILE_MEADOW_GRASS
            | TILE_MEADOW_GRASS_ALT
            | TILE_MEADOW_FLOWERS
            | TILE_MEADOW_FLOWERS_LUSH
            | TILE_MEADOW_DIRT
            | TILE_MEADOW_DIRT_ALT
            | TILE_AUTUMN_GRASS
            | TILE_AUTUMN_GRASS_ALT
            | TILE_AUTUMN_LEAVES
            | TILE_AUTUMN_LEAVES_ALT
            | TILE_AUTUMN_DIRT
            | TILE_LAKESIDE_GRASS
            | TILE_LAKESIDE_GRASS_ALT
            | TILE_LAKESIDE_FLOWERS
            | TILE_LAKESIDE_SAND
            | TILE_LAKESIDE_SAND_ALT
            | TILE_SNOW_GROUND
            | TILE_SNOW_GROUND_ALT
            | TILE_SNOW_PLAIN
            | TILE_SNOW_SPRIGS
            | TILE_STONE_GRASS_EDGE
            | TILE_SAND_GRASS_EDGE
    )
}

/// True for any paved / walked surface (roads, plaza, bridges).
pub fn is_path_or_paving(t: u8) -> bool {
    matches!(
        t,
        TILE_PATH
            | TILE_PATH_ALT
            | TILE_PATH_ALT2
            | TILE_STONE
            | TILE_PLANK
            | TILE_PLANK_ALT
            | TILE_AUTUMN_PATH
            | TILE_LAKESIDE_COBBLE
            | TILE_SNOW_COBBLE
            | TILE_SNOW_COBBLE_ALT
            | TILE_CAMPUS_COBBLE
            | TILE_CAMPUS_COBBLE_ALT
            | TILE_PLAZA_TILE
            | TILE_PLAZA_TILE_ALT
            | TILE_CAMPUS_COBBLE_DARK
            | TILE_BRIDGE_H
            | TILE_BRIDGE_V
    )
}
