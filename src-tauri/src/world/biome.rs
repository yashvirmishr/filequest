//! Part of the deterministic world generator (split from `world.rs`).

use super::*;

/// The four terrain bands/zones of the overworld. The zones are derived from
/// the world seed so the same root always yields the same biome layout.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Biome {
    Meadow,
    AutumnWoods,
    Snowfield,
    Lakeside,
}

impl Biome {
    pub fn key(self) -> &'static str {
        match self {
            Biome::Meadow => "meadow",
            Biome::AutumnWoods => "autumn",
            Biome::Snowfield => "snowfield",
            Biome::Lakeside => "lakeside",
        }
    }
}

// ---------------------------------------------------------------------------
// World Gen 2.0 macro geography
// ---------------------------------------------------------------------------
//
// The four explorable regions are quadrants that meet at the campus town hub
// in the middle of the map:
//
//        north
//   AutumnWoods | Snowfield
//   ------------+------------   <- the campus town straddles this junction
//   Lakeside    | Meadow
//        south
//
// The quadrant borders are not straight lines: the sample point is displaced
// by a low-frequency value-noise field first, so every border wanders and the
// regions interlock the way real terrain does.

/// Centre of the campus town (the hub all four regions meet at).
pub(crate) const CAMPUS_CENTER: (i32, i32) = (36, 26);

/// Half-extents of the organic campus town footprint in tiles.
pub(crate) const CAMPUS_HALF_W: i32 = 13;

pub(crate) const CAMPUS_HALF_H: i32 = 9;

/// How far the region borders wander, in tiles (one half of the range).
pub(crate) const BIOME_WARP_TILES: f32 = 7.5;

#[allow(dead_code)]
pub(crate) fn seeded_wobble(seed: u64, tag: &str, row: i32, range: i32) -> i32 {
    if range <= 0 {
        return 0;
    }
    let span = (range * 2 + 1) as u64;
    (fnv1a(&format!("{}:{}:{}", tag, seed, row)) % span) as i32 - range
}

/// Which region a map tile belongs to.
///
/// The tile is first pushed around by a warped noise field, then classified by
/// which side of the campus hub it lands on. Because the warp is a smooth 2-D
/// field, the region borders are organic blobs rather than straight bands.
pub fn biome_for_tile(x: i32, y: i32, seed: u64) -> Biome {
    let wx = x as f32
        + (value_noise(seed, "biome-warp-x", x, y, 9.0) - 0.5) * (BIOME_WARP_TILES * 2.0);
    let wy = y as f32
        + (value_noise(seed, "biome-warp-y", x, y, 9.0) - 0.5) * (BIOME_WARP_TILES * 2.0);
    let dx = wx - CAMPUS_CENTER.0 as f32;
    let dy = wy - CAMPUS_CENTER.1 as f32;
    if dy < 0.0 {
        if dx < 0.0 {
            Biome::AutumnWoods
        } else {
            Biome::Snowfield
        }
    } else if dx < 0.0 {
        Biome::Lakeside
    } else {
        Biome::Meadow
    }
}

/// True when a tile falls inside the organic campus town footprint.
pub(crate) fn is_campus_tile(x: i32, y: i32, seed: u64) -> bool {
    if !in_bounds(x, y, OVERWORLD_WIDTH, OVERWORLD_HEIGHT) {
        return false;
    }
    let dx = (x - CAMPUS_CENTER.0) as f32 / CAMPUS_HALF_W as f32;
    let dy = (y - CAMPUS_CENTER.1) as f32 / CAMPUS_HALF_H as f32;
    let wobble = (value_noise(seed, "campus-shape", x, y, 5.0) - 0.5) * 0.5;
    dx * dx + dy * dy + wobble <= 1.0
}

/// Biome-themed ground tile using coherent noise.
///
/// Each region now has its own ground family from `terrain.png` (frames 23..52)
/// so the four regions read as different climates, not one grass tile wearing
/// four tints. Only natural ground ids are ever returned: no road, cobble,
/// stone or bridge tile is ever base ground.
pub(crate) fn biome_ground_tile(biome: Biome, seed: u64, x: i32, y: i32) -> u8 {
    let broad = value_noise(seed, "ground-broad", x, y, 6.0);
    let detail = value_noise(seed, "ground-detail", x, y, 2.6);
    match biome {
        // Meadow Commons: bright grassland with drifts of wildflowers.
        Biome::Meadow => {
            if broad < 0.26 {
                TILE_MEADOW_FLOWERS_LUSH
            } else if broad < 0.40 {
                TILE_MEADOW_FLOWERS
            } else if detail > 0.80 {
                TILE_MEADOW_GRASS_ALT
            } else {
                TILE_MEADOW_GRASS
            }
        }
        // Autumn Woods: russet turf with drifts of fallen leaves.
        Biome::AutumnWoods => {
            if broad > 0.66 {
                TILE_AUTUMN_LEAVES_ALT
            } else if broad > 0.54 {
                TILE_AUTUMN_LEAVES
            } else if detail < 0.22 {
                TILE_AUTUMN_DIRT
            } else if detail > 0.76 {
                TILE_AUTUMN_GRASS_ALT
            } else {
                TILE_AUTUMN_GRASS
            }
        }
        // Snowfield: packed snow, wind-scoured plain and snow-laden scrub.
        Biome::Snowfield => {
            if broad > 0.70 && detail > 0.4 {
                TILE_SNOW_SPRIGS
            } else if detail < 0.24 {
                TILE_SNOW_PLAIN
            } else if detail > 0.78 {
                TILE_SNOW_GROUND_ALT
            } else {
                TILE_SNOW_GROUND
            }
        }
        // Lakeside: damp turf and flowering banks.
        Biome::Lakeside => {
            if detail < 0.20 {
                TILE_LAKESIDE_FLOWERS
            } else if broad > 0.62 {
                TILE_LAKESIDE_GRASS_ALT
            } else {
                TILE_LAKESIDE_GRASS
            }
        }
    }
}

/// A road tile appropriate to the region it runs through.
pub(crate) fn biome_path_tile(biome: Biome, rng: &mut Rng) -> u8 {
    match biome {
        Biome::Meadow => {
            if rng.chance(30) {
                TILE_MEADOW_DIRT_ALT
            } else {
                TILE_MEADOW_DIRT
            }
        }
        Biome::AutumnWoods => {
            if rng.chance(35) {
                TILE_AUTUMN_DIRT
            } else {
                TILE_AUTUMN_PATH
            }
        }
        Biome::Lakeside => TILE_LAKESIDE_COBBLE,
        Biome::Snowfield => {
            if rng.chance(35) {
                TILE_SNOW_COBBLE_ALT
            } else {
                TILE_SNOW_COBBLE
            }
        }
    }
}

/// The sand/shore tile for a biome's water edges.
pub(crate) fn biome_shore_tile(biome: Biome) -> u8 {
    match biome {
        Biome::Lakeside => TILE_LAKESIDE_SAND,
        Biome::Snowfield => TILE_SNOW_PLAIN,
        Biome::AutumnWoods => TILE_AUTUMN_DIRT,
        Biome::Meadow => TILE_SAND,
    }
}

/// Overgrown (locked) district plot ground for a biome.
pub(crate) fn locked_district_tile(biome: Biome, rng: &mut Rng) -> u8 {
    let roll = rng.below(100);
    match biome {
        Biome::Meadow => {
            if roll < 45 {
                TILE_MEADOW_FLOWERS
            } else if roll < 75 {
                TILE_MEADOW_GRASS_ALT
            } else {
                TILE_MEADOW_GRASS
            }
        }
        Biome::AutumnWoods => {
            if roll < 45 {
                TILE_AUTUMN_LEAVES
            } else if roll < 75 {
                TILE_AUTUMN_LEAVES_ALT
            } else {
                TILE_AUTUMN_GRASS
            }
        }
        Biome::Lakeside => {
            if roll < 40 {
                TILE_LAKESIDE_FLOWERS
            } else if roll < 70 {
                TILE_LAKESIDE_GRASS_ALT
            } else {
                TILE_LAKESIDE_GRASS
            }
        }
        Biome::Snowfield => {
            if roll < 45 {
                TILE_SNOW_SPRIGS
            } else if roll < 75 {
                TILE_SNOW_GROUND_ALT
            } else {
                TILE_SNOW_GROUND
            }
        }
    }
}

pub(crate) fn developed_district_tile(def: &DistrictDef, dx: i32, dy: i32, rng: &mut Rng) -> u8 {
    let border = dx == 0 || dy == 0 || dx == def.plot_w - 1 || dy == def.plot_h - 1;
    if border {
        biome_path_tile(def.biome, rng)
    } else {
        match def.biome {
            Biome::Meadow => {
                if rng.chance(45) {
                    TILE_MEADOW_FLOWERS_LUSH
                } else {
                    TILE_MEADOW_GRASS_ALT
                }
            }
            Biome::AutumnWoods => {
                if rng.chance(45) {
                    TILE_AUTUMN_LEAVES
                } else {
                    TILE_AUTUMN_GRASS_ALT
                }
            }
            Biome::Lakeside => {
                if rng.chance(30) {
                    TILE_LAKESIDE_COBBLE
                } else {
                    TILE_LAKESIDE_GRASS_ALT
                }
            }
            Biome::Snowfield => {
                if rng.chance(45) {
                    TILE_SNOW_COBBLE_ALT
                } else {
                    TILE_SNOW_GROUND_ALT
                }
            }
        }
    }
}
