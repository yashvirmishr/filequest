//! Part of the deterministic world generator (split from `world.rs`).

use super::*;

/// The overworld is a wide landmass with an organic coastline, so exploration
/// is never boxed into a small square.
pub const OVERWORLD_WIDTH: i32 = 72;

pub const OVERWORLD_HEIGHT: i32 = 52;

pub const REGION_WIDTH: i32 = 34;

pub const REGION_HEIGHT: i32 = 24;

pub const MAX_BUILDINGS: usize = 16;

pub const MAX_BOOKSHELVES: usize = 8;

pub const MAX_BOOKS: usize = 16;

pub const MAX_BOOK_SUBFOLDERS: usize = 3;

// ---------------------------------------------------------------------------
// Campus Town — the central hub every region leads back to.
// ---------------------------------------------------------------------------

/// The paved central plaza of the campus town.
pub(crate) const PLAZA_MIN_X: i32 = 30;

pub(crate) const PLAZA_MAX_X: i32 = 42;

pub(crate) const PLAZA_MIN_Y: i32 = 22;

pub(crate) const PLAZA_MAX_Y: i32 = 30;

pub(crate) const PLAZA_CENTER: (i32, i32) = (36, 26);

pub(crate) const PLAYER_SPAWN: (i32, i32) = (36, 29);

/// Entrance tile (bottom-centre of the 3x3 footprint) for up to 16 campus
/// buildings, laid out as a town ring around the plaza: a north row, a south
/// row and a column on each side, so the campus reads as a real settlement
/// with streets between the buildings instead of houses spread over grass.
pub(crate) const BUILDING_SLOTS: [(i32, i32); MAX_BUILDINGS] = [
    // north row (fronts face south, onto the plaza)
    (26, 19),
    (31, 19),
    (36, 19),
    (41, 19),
    (46, 19),
    // south row
    (26, 33),
    (31, 33),
    (36, 33),
    (41, 33),
    (46, 33),
    // west column
    (25, 24),
    (25, 27),
    (25, 30),
    // east column
    (47, 24),
    (47, 27),
    (47, 30),
];

/// The big lake of the Lakeside region (organic ellipse, south-west quadrant).
pub(crate) const LAKE_CENTER: (i32, i32) = (15, 41);

pub(crate) const LAKE_RX: i32 = 6;

pub(crate) const LAKE_RY: i32 = 4;

/// The frozen lake of the Snowfield region (north-east quadrant). Walkable ice
/// with a snow shoreline.
pub(crate) const FROZEN_LAKE_CENTER: (i32, i32) = (54, 11);

pub(crate) const FROZEN_LAKE_RX: i32 = 5;

pub(crate) const FROZEN_LAKE_RY: i32 = 3;

/// A small meadow pond so the grasslands are not all dry.
pub(crate) const POND_CENTER: (i32, i32) = (54, 40);

pub(crate) const POND_RX: i32 = 3;

pub(crate) const POND_RY: i32 = 2;

#[allow(dead_code)]
pub(crate) const BOOKSHELF_SLOTS: [(i32, i32); MAX_BOOKSHELVES] = [
    (1, 5),
    (1, 8),
    (1, 11),
    (1, 14),
    (26, 5),
    (26, 8),
    (26, 11),
    (26, 14),
];

#[derive(Debug, Clone)]
pub(crate) struct ObjectSpec {
    pub(crate) linked_entry_id: Option<i64>,
    pub(crate) target_region_id: Option<i64>,
    pub(crate) object_type: &'static str,
    pub(crate) name: String,
    pub(crate) position_x: i32,
    pub(crate) position_y: i32,
    pub(crate) interaction_type: &'static str,
    pub(crate) subtitle: Option<String>,
    pub(crate) variant: Option<String>,
}

pub(crate) struct RegionPlan {
    pub(crate) entry: FsEntry,
    pub(crate) region_id: i64,
    pub(crate) display_name: String,
    pub(crate) theme: &'static str,
    pub(crate) description: String,
}

pub(crate) fn idx(x: i32, y: i32, width: i32) -> usize {
    (y * width + x) as usize
}

pub(crate) fn in_bounds(x: i32, y: i32, w: i32, h: i32) -> bool {
    x >= 0 && y >= 0 && x < w && y < h
}

/// Ground cover a natural decoration may sit on: every biome surface but
/// never a paved road, the plaza, a bridge or open water.
pub(crate) fn is_natural_ground(t: u8) -> bool {
    is_biome_ground(t)
}

/// Ground tiles that natural decorations may sit on (kept for compatibility:
/// all open ground except water, roads, plaza and interior surfaces).
#[allow(dead_code)]
pub(crate) fn is_open_ground(t: u8) -> bool {
    is_biome_ground(t) || is_path_or_paving(t)
}

/// A campus street tile (inlaid dark paving between the plaza and buildings).
pub(crate) fn campus_street_tile(rng: &mut Rng) -> u8 {
    if rng.chance(18) {
        TILE_CAMPUS_COBBLE_ALT
    } else {
        TILE_CAMPUS_COBBLE_DARK
    }
}

/// Distance of a tile to the nearest map edge (0 on the outer ring).
pub(crate) fn edge_distance(x: i32, y: i32, w: i32, h: i32) -> f32 {
    x.min(y).min(w - 1 - x).min(h - 1 - y) as f32
}

/// Wavy coastline threshold: small near the map corners, deeper inside.
pub(crate) fn coast_threshold(seed: u64, x: i32, y: i32) -> f32 {
    let wobble = (value_noise(seed, "coast", x, y, 9.0) - 0.5) * 4.0;
    1.7 + wobble
}
