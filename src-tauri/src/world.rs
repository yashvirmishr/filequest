//! Deterministic world generator.
//!
//! Every map tile and object position is derived from an FNV-1a hash of the
//! root path (+ region names) through a small splitmix64 RNG. No `rand`, no
//! `SystemTime` is used for layout, so re-scanning the same root always yields
//! the identical world.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::db::{self, Db};
use crate::models::{FsEntry, RegionDetail, WorldObject, WorldRegion, WorldState};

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

/// Bump when the generated map layout should replace worlds built by older
/// versions (existing region ids and player state stay valid).
/// v8: 16 building slots (folders beyond 12 get a home too).
/// v7: bigger natural world, no square ocean border, coherent terrain.
const WORLD_LAYOUT_VERSION: &str = "8";

/// Key under which the current district unlock signature is stored so the
/// overworld only repaints districts when the unlocked set actually changes.
const DISTRICT_SIGNATURE_KEY: &str = "world_district_signature";

/// Buildings whose folder vanished are remembered here so the overworld can
/// keep a derelict shell instead of silently erasing the house.
const RETIRED_BUILDINGS_KEY: &str = "retired_buildings.v1";
const MAX_RETIRED_BUILDINGS: usize = 4;

/// One building left behind by a folder that is no longer on disk.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct RetiredBuilding {
    name: String,
    theme: String,
}

// Plaza bounds (inclusive) — the centre of the larger overworld.
const PLAZA_MIN_X: i32 = 28;
const PLAZA_MAX_X: i32 = 43;
const PLAZA_MIN_Y: i32 = 23;
const PLAZA_MAX_Y: i32 = 31;
const PLAZA_CENTER: (i32, i32) = (36, 27);
const PLAYER_SPAWN: (i32, i32) = (36, 29);

/// Entrance tile (bottom-centre of the 3x3 footprint) for up to 16 buildings.
/// Spaced well apart across the whole landmass so the village feels like a
/// place to explore instead of a packed square. The last four fill the gaps
/// between the plaza, ponds and district plots.
const BUILDING_SLOTS: [(i32, i32); MAX_BUILDINGS] = [
    (12, 15),
    (24, 14),
    (36, 13),
    (48, 14),
    (60, 15),
    (9, 28),
    (9, 40),
    (58, 28),
    (58, 40),
    (18, 45),
    (36, 46),
    (52, 45),
    (26, 20),
    (46, 20),
    (30, 42),
    (44, 42),
];

/// The main pond (water) is an organic ellipse around this tile.
const POND_CENTER: (i32, i32) = (18, 37);
const POND_RX: i32 = 4;
const POND_RY: i32 = 3;
/// A second, smaller pond toward the east side of the landmass.
const SMALL_POND_CENTER: (i32, i32) = (55, 35);
const SMALL_POND_RX: i32 = 3;
const SMALL_POND_RY: i32 = 2;

#[allow(dead_code)]
const BOOKSHELF_SLOTS: [(i32, i32); MAX_BOOKSHELVES] = [
    (1, 5),
    (1, 8),
    (1, 11),
    (1, 14),
    (26, 5),
    (26, 8),
    (26, 11),
    (26, 14),
];

// ------------------------------------------------------------------ biomes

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

const NORTH_BAND_MAX_Y: i32 = 15;
const LAKESIDE_MAX_Y: i32 = 42;
const LAKESIDE_SPLIT_BASE: i32 = 26;

fn seeded_wobble(seed: u64, tag: &str, row: i32, range: i32) -> i32 {
    if range <= 0 {
        return 0;
    }
    let span = (range * 2 + 1) as u64;
    (fnv1a(&format!("{}:{}:{}", tag, seed, row)) % span) as i32 - range
}

/// Which biome a map tile belongs to. The north band is split into autumn
/// woods (west) and snowfield (east) along a seeded wavy line; lakeside covers
/// the west/south-west around the pond; everything else is meadow.
pub fn biome_for_tile(x: i32, y: i32, seed: u64) -> Biome {
    if y <= NORTH_BAND_MAX_Y {
        let split = 36 + seeded_wobble(seed, "north-split", y, 2);
        if x < split {
            Biome::AutumnWoods
        } else {
            Biome::Snowfield
        }
    } else if x >= 50 && y <= 22 {
        Biome::Snowfield
    } else if y <= LAKESIDE_MAX_Y {
        let split = LAKESIDE_SPLIT_BASE + seeded_wobble(seed, "lakeside-split", y, 1);
        if x <= split {
            Biome::Lakeside
        } else {
            Biome::Meadow
        }
    } else {
        Biome::Meadow
    }
}

// ------------------------------------------------------------------ districts

/// Side length of a square district plot (4x4 tiles).
pub const DISTRICT_PLOT_SIZE: i32 = 4;

/// A knowledge-gated district plot. Every plot starts as a locked, overgrown
/// patch with a readable sign and becomes a small themed district once the
/// player has found `threshold` knowledge pieces.
#[derive(Debug, Clone, Copy)]
pub struct DistrictDef {
    pub key: &'static str,
    pub name: &'static str,
    pub biome: Biome,
    pub threshold: u32,
    pub plot_x: i32,
    pub plot_y: i32,
    pub plot_w: i32,
    pub plot_h: i32,
    pub blurb: &'static str,
}

/// Progressive districts in threshold order. Plots are reserved at generation
/// time so buildings, ponds and decorations never overlap them.
pub const DISTRICTS: [DistrictDef; 4] = [
    DistrictDef {
        key: "meadow-commons",
        name: "Meadow Commons",
        biome: Biome::Meadow,
        threshold: 1,
        plot_x: 46,
        plot_y: 34,
        plot_w: DISTRICT_PLOT_SIZE,
        plot_h: DISTRICT_PLOT_SIZE,
        blurb: "A sunny commons where the first note blossoms into a gathering place.",
    },
    DistrictDef {
        key: "autumn-grove",
        name: "Autumn Grove",
        biome: Biome::AutumnWoods,
        threshold: 3,
        plot_x: 6,
        plot_y: 8,
        plot_w: DISTRICT_PLOT_SIZE,
        plot_h: DISTRICT_PLOT_SIZE,
        blurb: "A russet grove of leaf-strewn paths and warm reading lamps.",
    },
    DistrictDef {
        key: "lakeside-landing",
        name: "Lakeside Landing",
        biome: Biome::Lakeside,
        threshold: 6,
        plot_x: 26,
        plot_y: 36,
        plot_w: DISTRICT_PLOT_SIZE,
        plot_h: DISTRICT_PLOT_SIZE,
        blurb: "A quiet wooden landing beside the water for slow afternoon study.",
    },
    DistrictDef {
        key: "frostpeak-terrace",
        name: "Frostpeak Terrace",
        biome: Biome::Snowfield,
        threshold: 10,
        plot_x: 63,
        plot_y: 7,
        plot_w: DISTRICT_PLOT_SIZE,
        plot_h: DISTRICT_PLOT_SIZE,
        blurb: "A bright stone terrace on the snowy ridge above the campus.",
    },
];

/// True when enough knowledge pieces have been found to unlock a district.
pub fn district_unlocked(index: usize, knowledge_pieces: u32) -> bool {
    DISTRICTS
        .get(index)
        .is_some_and(|district| knowledge_pieces >= district.threshold)
}

pub fn unlocked_district_count(knowledge_pieces: u32) -> usize {
    (0..DISTRICTS.len())
        .filter(|&i| district_unlocked(i, knowledge_pieces))
        .count()
}

/// Deterministic one-character-per-district signature of unlock state.
pub fn district_signature(knowledge_pieces: u32) -> String {
    DISTRICTS
        .iter()
        .enumerate()
        .map(|(i, _)| {
            if district_unlocked(i, knowledge_pieces) {
                '1'
            } else {
                '0'
            }
        })
        .collect()
}
// ----------------------------------------------------------- retired buildings

fn parse_retired_buildings(raw: Option<String>) -> Vec<RetiredBuilding> {
    let Some(text) = raw else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<RetiredBuilding>>(&text).unwrap_or_default()
}

fn load_retired_buildings_conn(conn: &Connection) -> Vec<RetiredBuilding> {
    parse_retired_buildings(
        db::get_state_conn(conn, RETIRED_BUILDINGS_KEY)
            .ok()
            .flatten(),
    )
}

fn save_retired_buildings_conn(conn: &Connection, list: &[RetiredBuilding]) -> Result<(), String> {
    let json = serde_json::to_string(list)
        .map_err(|e| format!("Could not store retired buildings: {}", e))?;
    db::set_state_conn(conn, RETIRED_BUILDINGS_KEY, &json)
}

/// Remember the buildings of regions that no longer exist, and forget the ones
/// whose folder came back. Returns the list the overworld should draw.
fn retire_vanished_buildings_conn(
    conn: &Connection,
    kept_region_ids: &[i64],
) -> Result<Vec<RetiredBuilding>, String> {
    let kept: HashSet<i64> = kept_region_ids.iter().copied().collect();
    let mut vanished: Vec<RetiredBuilding> = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, theme FROM world_regions WHERE is_overworld = 0 ORDER BY id ASC",
            )
            .map_err(|e| format!("Could not read regions for retirement: {}", e))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|e| format!("Could not read regions for retirement: {}", e))?;
        for row in rows {
            let (id, name, theme) = row.map_err(|e| format!("Could not read region row: {}", e))?;
            if !kept.contains(&id) {
                vanished.push(RetiredBuilding { name, theme });
            }
        }
    }

    // Names that exist again (the folder came back) are not derelict any more.
    let mut current_names: HashSet<String> = HashSet::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, name FROM world_regions WHERE is_overworld = 0")
            .map_err(|e| format!("Could not list region names: {}", e))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| format!("Could not list region names: {}", e))?;
        for row in rows {
            let (id, name) = row.map_err(|e| format!("Could not read region name: {}", e))?;
            // Only regions that survived this build count as "the folder is back".
            if kept.contains(&id) {
                current_names.insert(name);
            }
        }
    }

    let mut list: Vec<RetiredBuilding> = load_retired_buildings_conn(conn)
        .into_iter()
        .filter(|b| !current_names.contains(&b.name))
        .collect();
    for building in vanished {
        if current_names.contains(&building.name) {
            continue;
        }
        // Newest first, and one entry per building name.
        list.retain(|b| b.name != building.name);
        list.insert(0, building);
    }
    list.truncate(MAX_RETIRED_BUILDINGS);
    save_retired_buildings_conn(conn, &list)?;
    Ok(list)
}

// ------------------------------------------------------------------ RNG / hash

/// FNV-1a 64-bit hash.
pub fn fnv1a(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// Tiny deterministic splitmix64 PRNG.
pub struct Rng {
    state: u64,
}

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng {
            state: seed.wrapping_add(0x9e3779b97f4a7c15),
        }
    }

    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }

    /// Uniform-ish integer in [0, n). Returns 0 when n == 0.
    pub fn below(&mut self, n: u32) -> u32 {
        if n == 0 {
            0
        } else {
            (self.next_u64() % n as u64) as u32
        }
    }

    /// Uniform-ish integer in [lo, hi] inclusive.
    pub fn range(&mut self, lo: i32, hi: i32) -> i32 {
        if hi <= lo {
            lo
        } else {
            lo + self.below((hi - lo + 1) as u32) as i32
        }
    }

    pub fn chance(&mut self, percent: u32) -> bool {
        self.below(100) < percent
    }
}

// ------------------------------------------------------------------ themes

/// Return `(theme, display_suffix)` for a folder name using keyword matching.
pub fn detect_theme(folder_name: &str) -> (&'static str, &'static str) {
    let lower = folder_name.to_lowercase();
    let has_any = |keys: &[&str]| keys.iter().any(|k| lower.contains(k));

    if has_any(&["math", "phys", "astron", "stats"]) {
        ("observatory", "Observatory")
    } else if has_any(&["chem", "bio", "sci", "lab"]) {
        ("laboratory", "Laboratory")
    } else if has_any(&["psych", "history", "geo", "philo", "archive"]) {
        ("archive", "Archive")
    } else if has_any(&["lang", "garden", "hindi", "sanskrit"]) {
        ("garden", "Garden")
    } else if has_any(&[
        "eng", "liter", "read", "writ", "french", "spanish", "art", "music", "drama",
    ]) {
        ("district", "District")
    } else {
        ("village", "District")
    }
}

/// Display suffix matching a theme label (keeps `${folder_name} ${suffix}`
/// consistent with the resolved theme, including content-based fallbacks).
fn theme_suffix(theme: &str) -> &'static str {
    match theme {
        "observatory" => "Observatory",
        "laboratory" => "Laboratory",
        "archive" => "Archive",
        "garden" => "Garden",
        "district" => "District",
        "village" => "Village",
        _ => "Village",
    }
}

const CODE_EXTENSIONS: &[&str] = &[
    "py", "js", "ts", "tsx", "java", "c", "cpp", "rs", "html", "css", "ipynb",
];
const NOTE_EXTENSIONS: &[&str] = &["md", "txt", "docx"];
const DATA_EXTENSIONS: &[&str] = &["csv", "xlsx", "json", "tsv"];
const ADMIN_NAME_KEYWORDS: &[&str] = &["admin", "organis", "registr", "finance", "form"];

/// Decide whether a region's theme should fall back to its file content.
/// Pure decision function over counts so it is easy to test.
fn content_theme(
    folder_name: &str,
    total_files: usize,
    code_files: usize,
    note_files: usize,
    data_files: usize,
) -> &'static str {
    let lower_name = folder_name.to_lowercase();
    let admin_name = ADMIN_NAME_KEYWORDS
        .iter()
        .any(|keyword| lower_name.contains(keyword));

    if total_files > 0 && code_files * 2 >= total_files {
        "laboratory"
    } else if total_files > 0 && note_files * 2 >= total_files {
        "archive"
    } else if total_files > 0 && data_files * 10 >= total_files * 4 {
        "observatory"
    } else if admin_name {
        "district"
    } else if total_files < 3 {
        "garden"
    } else {
        "village"
    }
}

/// Decide whether regions should come from the children of the largest
/// top-level folder rather than the top-level folders themselves.
fn should_use_child_regions(
    total_files: usize,
    largest_top_level_files: usize,
    largest_folder_child_counts: &[usize],
) -> bool {
    if total_files == 0 || largest_top_level_files * 100 < total_files * 60 {
        return false;
    }
    let substantial_children = largest_folder_child_counts
        .iter()
        .filter(|&&count| count >= 3)
        .count();
    substantial_children >= 3
}

fn extension_group_count(counts: &HashMap<String, usize>, extensions: &[&str]) -> usize {
    extensions.iter().filter_map(|ext| counts.get(*ext)).sum()
}

fn accent_hue(name: &str) -> i64 {
    (fnv1a(name) % 360) as i64
}

fn region_description(theme: &str, folder_name: &str) -> String {
    match theme {
        "observatory" => format!(
            "A stargazing hall where the notes and discoveries of {} are charted.",
            folder_name
        ),
        "laboratory" => format!(
            "A bubbling laboratory of {} experiments, formulas and findings.",
            folder_name
        ),
        "archive" => format!(
            "Dusty shelves of {} records, histories and ideas.",
            folder_name
        ),
        "garden" => format!(
            "A quiet garden where {} words and stories grow.",
            folder_name
        ),
        "district" => format!(
            "A lively study street of {} texts, arts and languages.",
            folder_name
        ),
        _ => format!("A cozy corner of the world holding {}.", folder_name),
    }
}

/// Deterministic variation on a map seed for a sub-map.
pub fn derive_seed(base: u64, salt: &str) -> u64 {
    base ^ fnv1a(salt).wrapping_mul(0x9e3779b97f4a7c15)
}

// ------------------------------------------------------------------ specs

#[derive(Debug, Clone)]
struct ObjectSpec {
    linked_entry_id: Option<i64>,
    target_region_id: Option<i64>,
    object_type: &'static str,
    name: String,
    position_x: i32,
    position_y: i32,
    interaction_type: &'static str,
    subtitle: Option<String>,
    variant: Option<String>,
}

struct RegionPlan {
    entry: FsEntry,
    region_id: i64,
    display_name: String,
    theme: &'static str,
    description: String,
}

fn idx(x: i32, y: i32, width: i32) -> usize {
    (y * width + x) as usize
}

fn in_bounds(x: i32, y: i32, w: i32, h: i32) -> bool {
    x >= 0 && y >= 0 && x < w && y < h
}

/// Ground cover tiles a natural decoration may sit on. Kept to grass-family
/// tiles so decorations never land on beaches, roads, plaza or water.
fn is_natural_ground(t: u8) -> bool {
    matches!(
        t,
        TILE_GRASS | TILE_GRASS_ALT | TILE_GRASS_TUFTS | TILE_GRASS_PEBBLES
    )
}

/// Ground tiles that natural decorations may sit on (kept for compatibility:
/// all open ground except water, roads, plaza and interior surfaces).
#[allow(dead_code)]
fn is_open_ground(t: u8) -> bool {
    matches!(
        t,
        TILE_GRASS
            | TILE_GRASS_ALT
            | TILE_GRASS_TUFTS
            | TILE_GRASS_PEBBLES
            | TILE_PATH_ALT
            | TILE_PATH_ALT2
            | TILE_SAND
            | TILE_STONE
    )
}

/// Path tile with occasional variants so roads do not look flat.
fn path_tile(rng: &mut Rng) -> u8 {
    if rng.chance(10) {
        TILE_PATH_ALT2
    } else if rng.chance(14) {
        TILE_PATH_ALT
    } else {
        TILE_PATH
    }
}

/// Raw deterministic hash in the 0..1 range for one lattice point.
fn hash_unit(seed: u64, tag: &str, x: i32, y: i32) -> f32 {
    (fnv1a(&format!("{}:{}:{}:{}", tag, seed, x, y)) % 10_000) as f32 / 10_000.0
}

/// Smooth value noise on a coarse lattice. Adjacent tiles sample nearby
/// values so its output forms soft, coherent blobs instead of random speckle.
fn value_noise(seed: u64, tag: &str, x: i32, y: i32, scale: f32) -> f32 {
    let fx = x as f32 / scale;
    let fy = y as f32 / scale;
    let x0 = fx.floor() as i32;
    let y0 = fy.floor() as i32;
    let tx = fx - x0 as f32;
    let ty = fy - y0 as f32;
    // Smoothstep weights.
    let sx = tx * tx * (3.0 - 2.0 * tx);
    let sy = ty * ty * (3.0 - 2.0 * ty);
    let a = hash_unit(seed, tag, x0, y0);
    let b = hash_unit(seed, tag, x0 + 1, y0);
    let c = hash_unit(seed, tag, x0, y0 + 1);
    let d = hash_unit(seed, tag, x0 + 1, y0 + 1);
    let top = a + (b - a) * sx;
    let bottom = c + (d - c) * sx;
    top + (bottom - top) * sy
}

/// Distance of a tile to the nearest map edge (0 on the outer ring).
fn edge_distance(x: i32, y: i32, w: i32, h: i32) -> f32 {
    x.min(y).min(w - 1 - x).min(h - 1 - y) as f32
}

/// Wavy coastline threshold: small near the map corners, deeper inside.
fn coast_threshold(seed: u64, x: i32, y: i32) -> f32 {
    let wobble = (value_noise(seed, "coast", x, y, 9.0) - 0.5) * 4.0;
    1.7 + wobble
}

/// Biome-themed ground tile using coherent noise. Every biome is built from
/// the grass family only: no road, stone or sand ids ever appear as base
/// ground, which is what made older worlds look corrupted.
fn biome_ground_tile(biome: Biome, seed: u64, x: i32, y: i32) -> u8 {
    let broad = value_noise(seed, "ground-broad", x, y, 6.0);
    let detail = value_noise(seed, "ground-detail", x, y, 2.6);
    match biome {
        Biome::Meadow => {
            if broad > 0.68 && detail > 0.45 {
                TILE_GRASS_TUFTS
            } else if broad < 0.32 {
                TILE_GRASS_ALT
            } else if detail > 0.84 {
                TILE_GRASS_PEBBLES
            } else {
                TILE_GRASS
            }
        }
        Biome::AutumnWoods => {
            if broad > 0.66 {
                TILE_GRASS_TUFTS
            } else if broad < 0.38 {
                TILE_GRASS_ALT
            } else if detail > 0.86 {
                TILE_GRASS_PEBBLES
            } else {
                TILE_GRASS
            }
        }
        Biome::Snowfield => {
            if broad > 0.62 {
                TILE_GRASS_PEBBLES
            } else if broad < 0.38 {
                TILE_GRASS_ALT
            } else {
                TILE_GRASS
            }
        }
        Biome::Lakeside => {
            if broad < 0.34 {
                TILE_GRASS_ALT
            } else if broad > 0.70 && detail > 0.4 {
                TILE_GRASS_TUFTS
            } else if detail > 0.88 {
                TILE_GRASS_PEBBLES
            } else {
                TILE_GRASS
            }
        }
    }
}

fn locked_district_tile(rng: &mut Rng) -> u8 {
    let roll = rng.below(100);
    if roll < 45 {
        TILE_GRASS_TUFTS
    } else if roll < 75 {
        TILE_GRASS_PEBBLES
    } else {
        TILE_GRASS_ALT
    }
}

fn developed_district_tile(def: &DistrictDef, dx: i32, dy: i32, rng: &mut Rng) -> u8 {
    let border = dx == 0 || dy == 0 || dx == def.plot_w - 1 || dy == def.plot_h - 1;
    if border {
        match def.biome {
            Biome::Meadow => path_tile(rng),
            Biome::AutumnWoods => {
                if rng.chance(40) {
                    TILE_PATH_ALT2
                } else {
                    TILE_PLANK_ALT
                }
            }
            Biome::Lakeside => {
                if rng.chance(40) {
                    TILE_PLANK
                } else {
                    TILE_PATH_ALT
                }
            }
            Biome::Snowfield => {
                if rng.chance(35) {
                    TILE_PATH_ALT
                } else {
                    TILE_STONE
                }
            }
        }
    } else {
        match def.biome {
            Biome::Meadow => {
                if rng.chance(45) {
                    TILE_GRASS_TUFTS
                } else {
                    TILE_GRASS_ALT
                }
            }
            Biome::AutumnWoods => {
                if rng.chance(45) {
                    TILE_GRASS_TUFTS
                } else {
                    TILE_GRASS_ALT
                }
            }
            Biome::Lakeside => {
                if rng.chance(30) {
                    TILE_SAND
                } else {
                    TILE_GRASS_ALT
                }
            }
            Biome::Snowfield => {
                if rng.chance(45) {
                    TILE_GRASS_PEBBLES
                } else {
                    TILE_GRASS_ALT
                }
            }
        }
    }
}

fn district_object(
    variant: &str,
    object_type: &'static str,
    name: String,
    x: i32,
    y: i32,
    interaction_type: &'static str,
    subtitle: Option<String>,
) -> ObjectSpec {
    ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type,
        name,
        position_x: x,
        position_y: y,
        interaction_type,
        subtitle,
        variant: Some(variant.to_string()),
    }
}

/// Paint one district plot and append its objects. Locked plots are dormant
/// overgrown patches with a readable sign; unlocked plots become a developed
/// themed mini-district with a shrine, lantern, bench, flowers and sign.
#[allow(clippy::too_many_arguments)]
fn apply_district_plot(
    tiles: &mut [u8],
    w: i32,
    h: i32,
    objects: &mut Vec<ObjectSpec>,
    def: &DistrictDef,
    unlocked: bool,
    knowledge_pieces: u32,
    seed: u64,
) {
    let x0 = def.plot_x;
    let y0 = def.plot_y;
    let mut rng = Rng::new(derive_seed(seed, &format!("district:{}", def.key)));
    for dy in 0..def.plot_h {
        for dx in 0..def.plot_w {
            let x = x0 + dx;
            let y = y0 + dy;
            if !in_bounds(x, y, w, h) {
                continue;
            }
            let tile = if unlocked {
                developed_district_tile(def, dx, dy, &mut rng)
            } else {
                locked_district_tile(&mut rng)
            };
            tiles[idx(x, y, w)] = tile;
        }
    }

    let variant = format!("district:{}", def.key);
    if unlocked {
        objects.push(district_object(
            &variant,
            "shrine",
            format!("{} Shrine", def.name),
            x0 + 1,
            y0 + 1,
            "inspect",
            Some(def.blurb.to_string()),
        ));
        objects.push(district_object(
            &variant,
            "lantern",
            format!("{} Lantern", def.name),
            x0 + 2,
            y0 + 2,
            "inspect",
            Some("A warm light for the district.".to_string()),
        ));
        objects.push(district_object(
            &variant,
            "bench",
            "Bench".to_string(),
            x0,
            y0 + 2,
            "inspect",
            Some(format!("A quiet seat in {}.", def.name)),
        ));
        objects.push(district_object(
            &variant,
            "flower",
            "District Flower".to_string(),
            x0 + 3,
            y0 + 1,
            "inspect",
            Some(format!("Blooms in {}.", def.name)),
        ));
        objects.push(district_object(
            &variant,
            "flower",
            "District Flower".to_string(),
            x0 + 2,
            y0 + 3,
            "inspect",
            Some(format!("Blooms in {}.", def.name)),
        ));
        objects.push(district_object(
            &variant,
            "bush",
            "District Shrub".to_string(),
            x0,
            y0,
            "inspect",
            Some(format!("A tidy shrub in {}.", def.name)),
        ));
        objects.push(district_object(
            &variant,
            "sign",
            format!("District Sign: {}", def.name),
            x0 + 1,
            y0 + 3,
            "inspect",
            Some(format!(
                "{} — unlocked at {} knowledge pieces. {}",
                def.name, def.threshold, def.blurb
            )),
        ));
    } else {
        objects.push(district_object(
            &variant,
            "tree",
            "Overgrown Tree".to_string(),
            x0,
            y0,
            "inspect",
            Some(format!("Thickets cover the dormant {}.", def.name)),
        ));
        objects.push(district_object(
            &variant,
            "rock",
            "Ruin Stone".to_string(),
            x0 + 2,
            y0 + 1,
            "inspect",
            Some(format!("An old stone waits for {} to awaken.", def.name)),
        ));
        objects.push(district_object(
            &variant,
            "bush",
            "Thicket".to_string(),
            x0 + 1,
            y0 + 2,
            "inspect",
            Some("Dormant ground covered in weeds.".to_string()),
        ));
        let remaining = def.threshold.saturating_sub(knowledge_pieces);
        objects.push(district_object(
            &variant,
            "sign",
            format!("Locked Plot: {}", def.name),
            x0 + 1,
            y0 + 3,
            "inspect",
            Some(format!(
                "Dormant and overgrown. Find {} knowledge pieces to unlock ({} more needed).",
                def.threshold, remaining
            )),
        ));
    }
}

fn apply_district_plots(
    tiles: &mut [u8],
    w: i32,
    h: i32,
    objects: &mut Vec<ObjectSpec>,
    seed: u64,
    knowledge_pieces: u32,
) {
    for (i, def) in DISTRICTS.iter().enumerate() {
        apply_district_plot(
            tiles,
            w,
            h,
            objects,
            def,
            district_unlocked(i, knowledge_pieces),
            knowledge_pieces,
            seed,
        );
    }
}

/// Non-blocking biome-themed scatter decoration (flower/bush only, so walking
/// routes through the open interior can never be sealed off).
fn biome_scatter_kind(biome: Biome, rng: &mut Rng) -> (&'static str, &'static str, &'static str) {
    let kinds: &[(&'static str, &'static str, &'static str)] = match biome {
        Biome::Meadow => &[
            ("flower", "Wildflower", "A bright wildflower."),
            ("bush", "Berry Bush", "A tidy little shrub."),
            ("flower", "Daisy Patch", "Smells faintly of spring."),
        ],
        Biome::AutumnWoods => &[
            ("bush", "Leafy Shrub", "Rustles in the autumn breeze."),
            ("flower", "Amber Bloom", "Warm as falling leaves."),
            ("bush", "Thicket", "A soft russet bush."),
        ],
        Biome::Snowfield => &[
            ("bush", "Frosted Shrub", "Dusted with morning frost."),
            ("flower", "Snowdrop", "Blooms through the cold."),
            ("bush", "Pine Sapling", "A sturdy little evergreen."),
        ],
        Biome::Lakeside => &[
            ("flower", "Water Lily", "Drifts near the shore."),
            ("bush", "Reed Clump", "Swaying by the water."),
            ("flower", "Bluebell", "Cool as the lake breeze."),
        ],
    };
    kinds[rng.below(kinds.len() as u32) as usize]
}

/// Edge-ring tree/bush/rock decoration. Blocking kinds only ever go on the
/// outermost walkable ring, where they cannot cut off the interior.
fn biome_edge_kind(biome: Biome, rng: &mut Rng) -> (&'static str, &'static str, &'static str) {
    let roll = rng.below(100);
    match biome {
        Biome::Snowfield => {
            if roll < 55 {
                ("tree", "Snowy Pine", "A pine dusted with snow.")
            } else if roll < 75 {
                ("rock", "Frosted Boulder", "Cold stone rimed with ice.")
            } else {
                ("bush", "Frosted Shrub", "A hardy mountain shrub.")
            }
        }
        Biome::AutumnWoods => {
            if roll < 55 {
                ("tree", "Maple Tree", "Leaves glow amber and rust.")
            } else if roll < 80 {
                ("bush", "Leafy Hedge", "A thick autumn hedge.")
            } else {
                ("rock", "Mossy Stone", "A mossy old stone.")
            }
        }
        Biome::Lakeside => {
            if roll < 45 {
                ("tree", "Willow Tree", "Branches trail toward the lake.")
            } else if roll < 75 {
                ("bush", "Reed Clump", "Swaying by the water.")
            } else {
                ("rock", "Shore Stone", "A smooth lakeside stone.")
            }
        }
        Biome::Meadow => {
            if roll < 55 {
                ("tree", "Old Tree", "Rustles softly in the breeze.")
            } else if roll < 80 {
                ("bush", "Hedge", "A tidy green hedge.")
            } else {
                ("rock", "Meadow Rock", "A mossy old stone.")
            }
        }
    }
}

// ------------------------------------------------------------------ overworld

fn generate_overworld(
    seed: u64,
    root_name: &str,
    regions: &[RegionPlan],
    knowledge_pieces: u32,
    retired: &[RetiredBuilding],
) -> (Vec<u8>, Vec<ObjectSpec>) {
    let w = OVERWORLD_WIDTH;
    let h = OVERWORLD_HEIGHT;
    let mut tiles = vec![TILE_GRASS; (w * h) as usize];
    let mut rng = Rng::new(derive_seed(seed, "overworld"));
    let mut occupied: HashSet<(i32, i32)> = HashSet::new();

    // 1. Organic coastline + coherent biome ground. There is no square water
    //    border: the land edge follows a wavy seeded coastline.
    for y in 0..h {
        for x in 0..w {
            let d = edge_distance(x, y, w, h);
            let shore = coast_threshold(seed, x, y);
            if d < 1.0 || d < shore {
                tiles[idx(x, y, w)] = TILE_WATER;
            } else if d < shore + 1.3 {
                tiles[idx(x, y, w)] = TILE_SAND;
            } else {
                let biome = biome_for_tile(x, y, seed);
                tiles[idx(x, y, w)] = biome_ground_tile(biome, seed, x, y);
            }
        }
    }
    // Outer ring is always water so the player can never reach the canvas edge.
    for x in 0..w {
        tiles[idx(x, 0, w)] = TILE_WATER;
        tiles[idx(x, h - 1, w)] = TILE_WATER;
    }
    for y in 0..h {
        tiles[idx(0, y, w)] = TILE_WATER;
        tiles[idx(w - 1, y, w)] = TILE_WATER;
    }

    // Everything that is not plain grass-family ground is reserved so later
    // dressing never paints over water, beach or roads.
    for y in 0..h {
        for x in 0..w {
            if !is_natural_ground(tiles[idx(x, y, w)]) {
                occupied.insert((x, y));
            }
        }
    }

    // 2. Ponds with a thin sandy shore. The whole footprint is reserved.
    let ponds: [((i32, i32), i32, i32); 2] = [
        (POND_CENTER, POND_RX, POND_RY),
        (SMALL_POND_CENTER, SMALL_POND_RX, SMALL_POND_RY),
    ];
    for ((cx, cy), rx, ry) in ponds {
        for y in (cy - ry - 2)..=(cy + ry + 2) {
            for x in (cx - rx - 2)..=(cx + rx + 2) {
                if !in_bounds(x, y, w, h) {
                    continue;
                }
                let dx = (x - cx) as f32 / (rx as f32 + 0.6);
                let dy = (y - cy) as f32 / (ry as f32 + 0.6);
                let wobble = (value_noise(seed, "pond", x, y, 2.6) - 0.5) * 0.45;
                let d = dx * dx + dy * dy + wobble;
                if d <= 1.0 {
                    tiles[idx(x, y, w)] = TILE_WATER;
                    occupied.insert((x, y));
                } else if d <= 1.45 {
                    if tiles[idx(x, y, w)] != TILE_WATER {
                        tiles[idx(x, y, w)] = TILE_SAND;
                    }
                    occupied.insert((x, y));
                }
            }
        }
    }

    // 3. Plaza paving (reserved before roads so it stays clean).
    for y in PLAZA_MIN_Y..=PLAZA_MAX_Y {
        for x in PLAZA_MIN_X..=PLAZA_MAX_X {
            if in_bounds(x, y, w, h) {
                tiles[idx(x, y, w)] = if (x + y) % 2 == 0 {
                    TILE_PATH
                } else {
                    TILE_PATH_ALT
                };
                occupied.insert((x, y));
            }
        }
    }
    let center = PLAZA_CENTER;
    tiles[idx(center.0, center.1, w)] = TILE_PATH;
    tiles[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)] = TILE_PATH;
    occupied.insert(center);
    occupied.insert(PLAYER_SPAWN);

    // 4. District plots are painted and reserved before roads and dressing so
    //    they stay deterministic and never collide with buildings.
    let mut district_objects: Vec<ObjectSpec> = Vec::new();
    apply_district_plots(
        &mut tiles,
        w,
        h,
        &mut district_objects,
        seed,
        knowledge_pieces,
    );
    for def in &DISTRICTS {
        for dy in 0..def.plot_h {
            for dx in 0..def.plot_w {
                let x = def.plot_x + dx;
                let y = def.plot_y + dy;
                if in_bounds(x, y, w, h) {
                    occupied.insert((x, y));
                }
            }
        }
    }

    // 5. Building slots: footprints stay free of roads and decorations.
    let building_count = regions.len().min(MAX_BUILDINGS);
    // Derelict shells take the next free building slots, so a retired folder
    // keeps its place on the map instead of vanishing.
    let derelict_count = retired
        .len()
        .min(MAX_RETIRED_BUILDINGS)
        .min(MAX_BUILDINGS - building_count);
    let slot_count = building_count + derelict_count;
    let derelict_slots = &BUILDING_SLOTS[building_count..building_count + derelict_count];
    for &(bx, by) in &BUILDING_SLOTS[..slot_count] {
        for dx in -1..=1 {
            for dy in -2..=0 {
                occupied.insert((bx + dx, by + dy));
            }
        }
    }

    // 6. Roads: an L-shaped road from each entrance to the nearest plaza edge.
    //    Water, beaches, district plots and other buildings are skipped so a
    //    road never cuts through anything it should not.
    for &(bx, by) in &BUILDING_SLOTS[..slot_count] {
        let cy = by.clamp(PLAZA_MIN_Y, PLAZA_MAX_Y);
        let cx = bx.clamp(PLAZA_MIN_X, PLAZA_MAX_X);
        let mut paints: Vec<(i32, i32)> = Vec::new();
        for y in by.min(cy)..=by.max(cy) {
            paints.push((bx, y));
        }
        for x in bx.min(cx)..=bx.max(cx) {
            paints.push((x, cy));
        }
        for (px, py) in paints {
            if !in_bounds(px, py, w, h) {
                continue;
            }
            let is_entrance = px == bx && py == by;
            if !is_entrance && occupied.contains(&(px, py)) {
                continue;
            }
            let current = tiles[idx(px, py, w)];
            let is_road = matches!(current, TILE_PATH | TILE_PATH_ALT | TILE_PATH_ALT2);
            if !is_entrance && !is_natural_ground(current) && !is_road {
                continue;
            }
            tiles[idx(px, py, w)] = path_tile(&mut rng);
            if !is_entrance {
                occupied.insert((px, py));
            }
        }
    }
    // Every building entrance is always a path tile.
    for &(bx, by) in &BUILDING_SLOTS[..slot_count] {
        if in_bounds(bx, by, w, h) {
            tiles[idx(bx, by, w)] = TILE_PATH;
            occupied.insert((bx, by));
        }
    }

    // 7. Objects.
    let mut objects: Vec<ObjectSpec> = Vec::new();

    // Buildings.
    for (i, region) in regions.iter().take(building_count).enumerate() {
        let (bx, by) = BUILDING_SLOTS[i];
        objects.push(ObjectSpec {
            linked_entry_id: Some(region.entry.id),
            target_region_id: Some(region.region_id),
            object_type: "building",
            name: region.display_name.clone(),
            position_x: bx,
            position_y: by,
            interaction_type: "enter_region",
            subtitle: Some(region.theme.to_string()),
            variant: Some(region.theme.to_string()),
        });
    }

    // Derelict buildings: folders that were removed keep an empty shell.
    for (i, building) in retired.iter().take(derelict_count).enumerate() {
        let (bx, by) = derelict_slots[i];
        objects.push(ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: "building",
            name: building.name.clone(),
            position_x: bx,
            position_y: by,
            interaction_type: "inspect",
            subtitle: Some(
                "This folder is no longer on disk. The building stands empty.".to_string(),
            ),
            variant: Some("derelict".to_string()),
        });
    }

    // Plaza fixtures.
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "fountain",
        name: "Fountain".to_string(),
        position_x: PLAZA_CENTER.0,
        position_y: PLAZA_CENTER.1,
        interaction_type: "inspect",
        subtitle: Some("The heart of the plaza".to_string()),
        variant: None,
    });
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "noticeboard",
        name: "Noticeboard".to_string(),
        position_x: PLAZA_MIN_X + 2,
        position_y: PLAZA_MIN_Y + 1,
        interaction_type: "open_noticeboard",
        subtitle: Some("Recent and root files".to_string()),
        variant: None,
    });
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "computer",
        name: "Search Terminal".to_string(),
        position_x: PLAZA_MAX_X - 1,
        position_y: PLAZA_MIN_Y + 1,
        interaction_type: "open_search",
        subtitle: Some("Search your library".to_string()),
        variant: None,
    });
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "sign",
        name: format!("{} Central Archive", root_name),
        position_x: PLAZA_MIN_X + 2,
        position_y: PLAZA_MAX_Y - 1,
        interaction_type: "inspect",
        subtitle: Some("Every folder becomes a region of this world".to_string()),
        variant: None,
    });
    // Benches.
    for (bx, by) in [
        (PLAZA_MIN_X + 4, PLAZA_MIN_Y + 1),
        (PLAZA_MAX_X - 3, PLAZA_MAX_Y - 1),
    ] {
        objects.push(ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: "bench",
            name: "Bench".to_string(),
            position_x: bx,
            position_y: by,
            interaction_type: "inspect",
            subtitle: Some("A good spot to rest".to_string()),
            variant: None,
        });
    }
    // Lanterns on the plaza corners.
    for (lx, ly) in [
        (PLAZA_MIN_X, PLAZA_MIN_Y),
        (PLAZA_MIN_X, PLAZA_MAX_Y),
        (PLAZA_MAX_X, PLAZA_MIN_Y),
        (PLAZA_MAX_X, PLAZA_MAX_Y),
    ] {
        objects.push(ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: "lantern",
            name: "Lantern".to_string(),
            position_x: lx,
            position_y: ly,
            interaction_type: "inspect",
            subtitle: Some("Warm amber light".to_string()),
            variant: None,
        });
    }

    objects.extend(district_objects);

    let is_free_ground = |occupied: &HashSet<(i32, i32)>, x: i32, y: i32| -> bool {
        if !in_bounds(x, y, w, h) || occupied.contains(&(x, y)) {
            return false;
        }
        is_natural_ground(tiles[idx(x, y, w)])
    };

    // Biome-themed coastal greenery: a sparse forest belt that follows the wavy
    // coast instead of a square ring. Trees stay sparse so every route around
    // the island remains open.
    for y in 0..h {
        for x in 0..w {
            let d = edge_distance(x, y, w, h);
            let belt = coast_threshold(seed, x, y) + 4.2;
            if d < 1.0 || d > belt || !is_free_ground(&occupied, x, y) {
                continue;
            }
            if rng.chance(14) {
                occupied.insert((x, y));
                let biome = biome_for_tile(x, y, seed);
                let (kind, name, subtitle) = biome_edge_kind(biome, &mut rng);
                objects.push(ObjectSpec {
                    linked_entry_id: None,
                    target_region_id: None,
                    object_type: kind,
                    name: name.to_string(),
                    position_x: x,
                    position_y: y,
                    interaction_type: "inspect",
                    subtitle: Some(subtitle.to_string()),
                    variant: Some(format!("biome:{}", biome.key())),
                });
            }
        }
    }

    // District dressing around each building: a themed garden cluster and a
    // readable signpost with the region name + description.
    for (i, region) in regions.iter().take(building_count).enumerate() {
        let (bx, by) = BUILDING_SLOTS[i];
        let themed: [(&str, &str); 2] = match region.theme {
            "garden" => [("flower", "Garden Flower"), ("bush", "Flowering Shrub")],
            "observatory" => [("lantern", "Star Lantern"), ("flower", "Moonflower")],
            "laboratory" => [("bush", "Herb Planter"), ("flower", "Glass Fern")],
            "archive" => [("lantern", "Reading Lamp"), ("flower", "Dusty Rose")],
            "district" => [("flower", "Window Box"), ("lantern", "Street Lantern")],
            _ => [("bush", "Porch Shrub"), ("flower", "Cottage Flower")],
        };
        let offsets = [
            (bx - 2, by - 1),
            (bx + 2, by - 1),
            (bx - 2, by - 2),
            (bx + 2, by - 2),
        ];
        let mut placed_theme = 0usize;
        for (ox, oy) in offsets {
            if placed_theme >= themed.len() {
                break;
            }
            if !is_free_ground(&occupied, ox, oy) {
                continue;
            }
            let (kind, name) = themed[placed_theme];
            occupied.insert((ox, oy));
            objects.push(ObjectSpec {
                linked_entry_id: None,
                target_region_id: None,
                object_type: kind,
                name: name.to_string(),
                position_x: ox,
                position_y: oy,
                interaction_type: "inspect",
                subtitle: Some(format!("Beside {}", region.display_name)),
                variant: None,
            });
            placed_theme += 1;
        }
        for (sx, sy) in [
            (bx + 2, by),
            (bx - 2, by),
            (bx + 2, by - 1),
            (bx - 2, by - 1),
        ] {
            if !is_free_ground(&occupied, sx, sy) {
                continue;
            }
            occupied.insert((sx, sy));
            objects.push(ObjectSpec {
                linked_entry_id: None,
                target_region_id: None,
                object_type: "sign",
                name: format!("Signpost: {}", region.display_name),
                position_x: sx,
                position_y: sy,
                interaction_type: "inspect",
                subtitle: Some(region.description.clone()),
                variant: Some(region.theme.to_string()),
            });
            break;
        }
    }

    // Sparse biome-themed decorations (non-blocking, deterministic). On a big
    // map fewer pieces keep the world calm and easy to read.
    let mut decor_placed = 0usize;
    let mut attempts = 0usize;
    while decor_placed < 26 && attempts < 1800 {
        attempts += 1;
        let x = rng.range(2, w - 3);
        let y = rng.range(2, h - 3);
        if !is_free_ground(&occupied, x, y) {
            continue;
        }
        let biome = biome_for_tile(x, y, seed);
        let (kind, name, subtitle) = biome_scatter_kind(biome, &mut rng);
        occupied.insert((x, y));
        objects.push(ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: kind,
            name: name.to_string(),
            position_x: x,
            position_y: y,
            interaction_type: "inspect",
            subtitle: Some(subtitle.to_string()),
            variant: Some(format!("biome:{}", biome.key())),
        });
        decor_placed += 1;
    }

    (tiles, objects)
}

/// True for tile ids the player can stand on (water, walls and void block).
fn is_walkable_tile(t: u8) -> bool {
    !matches!(t, TILE_WATER | TILE_WALL | TILE_WALL_WINDOW | TILE_VOID)
}

/// Anti-corruption guard: repair a generated overworld before it is saved.
/// Unknown tile ids fall back to grass and the spawn/plaza anchors are forced
/// walkable, so a corrupt tile can never reach the renderer.
pub fn sanitize_overworld_tiles(tiles: &mut [u8], w: i32, h: i32) {
    if w <= 0 || h <= 0 || tiles.len() != (w * h) as usize {
        return;
    }
    for tile in tiles.iter_mut() {
        if *tile > TILE_PLANK_ALT {
            *tile = TILE_GRASS;
        }
    }
    for (ax, ay) in [PLAYER_SPAWN, PLAZA_CENTER] {
        if in_bounds(ax, ay, w, h) {
            let i = idx(ax, ay, w);
            if !is_walkable_tile(tiles[i]) {
                tiles[i] = TILE_PATH;
            }
        }
    }
}

/// True when an overworld tile buffer passes the basic integrity checks.
pub fn overworld_tiles_are_valid(tiles: &[u8], w: i32, h: i32) -> bool {
    if w <= 0 || h <= 0 || tiles.len() != (w * h) as usize {
        return false;
    }
    let all_known = tiles.iter().all(|&t| t <= TILE_PLANK_ALT);
    let spawn_ok = in_bounds(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w, h)
        && is_walkable_tile(tiles[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)]);
    let plaza_ok = in_bounds(PLAZA_CENTER.0, PLAZA_CENTER.1, w, h)
        && is_walkable_tile(tiles[idx(PLAZA_CENTER.0, PLAZA_CENTER.1, w)]);
    all_known && spawn_ok && plaza_ok
}

// ------------------------------------------------------------------ interiors

fn interior_floor(theme: &str) -> u8 {
    match theme {
        "observatory" => TILE_STONE,
        "laboratory" => TILE_CHECKER,
        "archive" => TILE_PLANK,
        "garden" => TILE_PLANK_ALT,
        _ => TILE_PLANK,
    }
}

fn theme_rug(theme: &str) -> u8 {
    match theme {
        "archive" => TILE_RUG_RED,
        "observatory" | "laboratory" => TILE_RUG_TEAL,
        _ => TILE_RUG_CREAM,
    }
}

/// Deterministic slots for books in tidy shelf rows along the left and right
/// walls (3 books per row per side, alternating sides per row).
fn book_slots(w: i32) -> Vec<(i32, i32)> {
    let mut slots = Vec::new();
    let mut y = 8;
    while y <= 14 {
        for dx in 0..3 {
            slots.push((3 + dx, y));
        }
        for dx in 0..3 {
            slots.push((w - 4 - dx, y));
        }
        y += 2;
    }
    slots
}

fn generate_interior_tiles(theme: &str, seed: u64) -> Vec<u8> {
    let w = REGION_WIDTH;
    let h = REGION_HEIGHT;
    let floor = interior_floor(theme);
    let rug = theme_rug(theme);
    let mut rng = Rng::new(derive_seed(seed, &format!("interior:{}", theme)));
    let mut tiles = vec![floor; (w * h) as usize];
    let door_x = w / 2;

    // --- walls with windows and framed art ---
    for y in 0..h {
        for x in 0..w {
            let border = x == 0 || y == 0 || x == w - 1 || y == h - 1;
            if !border {
                continue;
            }
            let mut tile = TILE_WALL;
            if y == 0 {
                if x == 6 || x == w - 7 {
                    tile = TILE_WALL_WINDOW;
                } else if x == door_x - 7 || x == door_x + 6 {
                    tile = TILE_WALL_ART;
                }
            } else if (x == 0 || x == w - 1) && (y == 7 || y == h - 8) {
                tile = TILE_WALL_WINDOW;
            }
            tiles[idx(x, y, w)] = tile;
        }
    }

    // --- gentle floor variation so the room doesn't tile flat ---
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let accent = match theme {
                "observatory" => {
                    let ring = ((x - door_x).abs() + (y - h / 2).abs()) % 7 == 0;
                    if ring {
                        Some(TILE_PLANK_DARK)
                    } else if rng.chance(14) {
                        Some(TILE_STONE)
                    } else {
                        None
                    }
                }
                "archive" => {
                    if rng.chance(12) {
                        Some(TILE_PLANK_DARK)
                    } else {
                        None
                    }
                }
                "garden" => {
                    if rng.chance(12) {
                        Some(TILE_PLANK)
                    } else {
                        None
                    }
                }
                _ => {
                    if rng.chance(16) {
                        Some(if floor == TILE_CHECKER {
                            TILE_STONE
                        } else {
                            TILE_PLANK_ALT
                        })
                    } else {
                        None
                    }
                }
            };
            if let Some(t) = accent {
                tiles[idx(x, y, w)] = t;
            }
        }
    }

    // --- room zones ---
    // Kitchen corner (top right): warm kitchen checker tiles.
    for y in 1..=5 {
        for x in (w - 12)..=(w - 2) {
            if in_bounds(x, y, w, h) {
                tiles[idx(x, y, w)] = TILE_CHECKER;
            }
        }
    }
    // Dining nook rug (top left).
    for y in 4..=7 {
        for x in 2..=9 {
            tiles[idx(x, y, w)] = rug;
        }
    }
    // Small centre mat under the topic display.
    for y in 2..=4 {
        for x in (door_x - 3)..=(door_x + 3) {
            tiles[idx(x, y, w)] = TILE_PLANK_DARK;
        }
    }
    // Library aisle rugs (between the book rows).
    for y in 8..=15 {
        for x in 2..=6 {
            if (y - 8) % 2 == 0 {
                tiles[idx(x, y, w)] = rug;
            }
        }
    }
    for y in 8..=15 {
        for x in (w - 7)..=(w - 3) {
            if (y - 8) % 2 == 0 {
                tiles[idx(x, y, w)] = rug;
            }
        }
    }
    // Bedroom nook rug (bottom left).
    for y in (h - 8)..=(h - 4) {
        for x in 2..=7 {
            tiles[idx(x, y, w)] = TILE_RUG_TEAL;
        }
    }
    // Entry runner from the doorway into the hall.
    for y in (h - 5)..=(h - 2) {
        for x in (door_x - 1)..=(door_x + 1) {
            tiles[idx(x, y, w)] = TILE_CARPET;
        }
    }

    // Doorway at the bottom centre.
    tiles[idx(door_x, h - 1, w)] = TILE_DOORWAY;

    tiles
}

fn generate_interior(
    seed: u64,
    plan: &RegionPlan,
    subfolders: &[(FsEntry, usize)],
    book_files: &[FsEntry],
) -> (Vec<u8>, Vec<ObjectSpec>) {
    let w = REGION_WIDTH;
    let h = REGION_HEIGHT;
    let tiles = generate_interior_tiles(plan.theme, seed);
    let _rng = Rng::new(derive_seed(
        seed,
        &format!("region:positions:{}", plan.entry.relative_path),
    ));
    let mut objects: Vec<ObjectSpec> = Vec::new();
    let mut occupied: HashSet<(i32, i32)> = HashSet::new();
    let door_x = w / 2;
    let portal_y = h - 2;

    let mut place = |objects: &mut Vec<ObjectSpec>, spec: ObjectSpec| {
        let key = (spec.position_x, spec.position_y);
        if !in_bounds(key.0, key.1, w, h) || !occupied.insert(key) {
            return;
        }
        objects.push(spec);
    };

    // Portal (exit to the overworld) just above the doorway.
    place(
        &mut objects,
        ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: "portal",
            name: "Exit to Overworld".to_string(),
            position_x: door_x,
            position_y: portal_y,
            interaction_type: "enter_overworld",
            subtitle: Some("Return to the plaza".to_string()),
            variant: Some(plan.theme.to_string()),
        },
    );

    // Nested folders become rooms: one door per direct subfolder, labelled
    // "<name> · N notes" like a room sign (max 8, alphabetical).
    let shelf_xs = [3, 5, 7, 9, w - 4, w - 6, w - 8, w - 10];
    for (i, (sub, notes)) in subfolders.iter().take(MAX_BOOKSHELVES).enumerate() {
        let sign = match notes {
            0 => "Room · empty".to_string(),
            1 => "Room · 1 note".to_string(),
            n => format!("Room · {} notes", n),
        };
        place(
            &mut objects,
            ObjectSpec {
                linked_entry_id: Some(sub.id),
                target_region_id: None,
                object_type: "door",
                name: sub.name.clone(),
                position_x: shelf_xs[i],
                position_y: 1,
                interaction_type: "open_folder",
                subtitle: Some(sign),
                variant: Some(plan.theme.to_string()),
            },
        );
    }

    // Books linked to real files (max MAX_BOOKS), neatly placed in shelf rows.
    let slots = book_slots(w);
    let book_count = book_files.len().min(MAX_BOOKS);
    for (i, file) in book_files.iter().take(book_count).enumerate() {
        let (bx, by) = slots[i];
        place(
            &mut objects,
            ObjectSpec {
                linked_entry_id: Some(file.id),
                target_region_id: None,
                object_type: "book",
                name: file.name.clone(),
                position_x: bx,
                position_y: by,
                interaction_type: "open_file",
                subtitle: file
                    .extension
                    .as_ref()
                    .map(|e| e.to_uppercase())
                    .or_else(|| Some("File".to_string())),
                variant: Some(plan.theme.to_string()),
            },
        );
    }

    // Topic display in the main hall: one knowledge_display per building.
    place(
        &mut objects,
        ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: "knowledge_display",
            name: "Topic Display".to_string(),
            // Row 7 keeps the board above the display clear of the top-left HUD.
            position_x: door_x,
            position_y: 7,
            interaction_type: "open_journal",
            subtitle: Some("See the topics you have found".to_string()),
            variant: Some(plan.theme.to_string()),
        },
    );

    // Empty folder sign.
    if book_files.is_empty() {
        place(
            &mut objects,
            ObjectSpec {
                linked_entry_id: None,
                target_region_id: None,
                object_type: "sign",
                name: "Empty folder".to_string(),
                position_x: door_x + 5,
                position_y: 6,
                interaction_type: "inspect",
                subtitle: Some(format!("{} has no files yet.", plan.entry.name)),
                variant: Some(plan.theme.to_string()),
            },
        );
    }

    // --- Cozy interior furniture kit (non-interactive decor) ---
    let decor = |object_type: &'static str, x: i32, y: i32| ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type,
        name: String::new(),
        position_x: x,
        position_y: y,
        interaction_type: "decor",
        subtitle: None,
        variant: Some(plan.theme.to_string()),
    };

    // Keep decor off the doorway lane so the entrance stays clear.
    let spacing_ok = |x: i32, y: i32| !((x - door_x).abs() <= 1 && y >= h - 5);

    let mut try_decor = |objects: &mut Vec<ObjectSpec>, kind: &'static str, x: i32, y: i32| {
        if spacing_ok(x, y) {
            place(objects, decor(kind, x, y));
        }
    };

    // Dining nook (top left): rug, table, two chairs, lamp, plant.
    try_decor(&mut objects, "table", 5, 5);
    try_decor(&mut objects, "chair", 4, 5);
    try_decor(&mut objects, "chair", 6, 5);
    try_decor(&mut objects, "lamp", 2, 4);
    try_decor(&mut objects, "plant", 9, 7);

    // Kitchen corner (top right): counter run, stool, plant.
    try_decor(&mut objects, "counter", 25, 2);
    try_decor(&mut objects, "counter", 26, 2);
    try_decor(&mut objects, "counter", 27, 2);
    try_decor(&mut objects, "counter", 31, 2);
    try_decor(&mut objects, "stool", 29, 4);
    try_decor(&mut objects, "plant", 23, 5);

    // Centre hall: lamps and plants framing the topic display.
    try_decor(&mut objects, "lamp", door_x - 4, 3);
    try_decor(&mut objects, "lamp", door_x + 4, 3);
    try_decor(&mut objects, "plant", door_x - 2, 3);
    try_decor(&mut objects, "plant", door_x + 2, 3);

    // Library wall fillers between the folder shelves.
    for x in [12, 14, 20, 22] {
        try_decor(&mut objects, "shelf_decor", x, 1);
    }

    // Bedroom nook (bottom left): bed, wardrobe, lamp.
    try_decor(&mut objects, "bed", 3, h - 6);
    try_decor(&mut objects, "wardrobe", 6, h - 8);
    try_decor(&mut objects, "lamp", 2, h - 5);

    // Living corner (bottom right): shelves, plants, stool.
    try_decor(&mut objects, "shelf_decor", w - 3, h - 4);
    try_decor(&mut objects, "shelf_decor", w - 5, h - 4);
    try_decor(&mut objects, "plant", w - 3, h - 6);
    try_decor(&mut objects, "stool", w - 6, h - 6);

    // Theme accents for variety.
    match plan.theme {
        "garden" => {
            try_decor(&mut objects, "plant", 12, h - 4);
            try_decor(&mut objects, "plant", 14, h - 6);
            try_decor(&mut objects, "plant", 20, h - 4);
        }
        "archive" => {
            try_decor(&mut objects, "shelf_decor", 11, h - 4);
            try_decor(&mut objects, "shelf_decor", 13, h - 4);
        }
        "laboratory" => {
            try_decor(&mut objects, "counter", 12, h - 5);
            try_decor(&mut objects, "counter", 21, h - 5);
        }
        _ => {}
    }

    // Wall-mounted paintings on the back wall.
    place(&mut objects, decor("painting", 10, 0));
    place(&mut objects, decor("painting", w - 11, 0));

    (tiles, objects)
}

// ------------------------------------------------------------------ generation

fn escape_like_pattern(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

fn count_all_files_conn(conn: &Connection) -> Result<usize, String> {
    conn.query_row(
        "SELECT COUNT(*) FROM filesystem_entries WHERE entry_type = 'file'",
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as usize)
    .map_err(|e| format!("Could not count files: {}", e))
}

/// District gating counts *recalled* notes (at least one correct practice
/// answer), not notes merely opened. Research: docs/research/D01, D06, D08 —
/// ten opened files must not unlock the whole campus.
fn count_recalled_pieces_conn(conn: &Connection) -> Result<u32, String> {
    conn.query_row(
        "SELECT COUNT(DISTINCT entry_id) FROM recall_events WHERE correct = 1",
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u32)
    .map_err(|e| format!("Could not count recalled notes: {}", e))
}

fn count_files_under_path_conn(conn: &Connection, relative_path: &str) -> Result<usize, String> {
    let prefix = if relative_path.is_empty() {
        String::new()
    } else {
        format!("{}/", relative_path)
    };
    let pattern = format!("{}%", escape_like_pattern(&prefix));
    conn.query_row(
        "SELECT COUNT(*) FROM filesystem_entries
         WHERE entry_type = 'file' AND relative_path LIKE ?1 ESCAPE '\\'",
        rusqlite::params![pattern],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as usize)
    .map_err(|e| format!("Could not count files under '{}': {}", relative_path, e))
}

fn extension_counts_under_path_conn(
    conn: &Connection,
    relative_path: &str,
) -> Result<HashMap<String, usize>, String> {
    let prefix = if relative_path.is_empty() {
        String::new()
    } else {
        format!("{}/", relative_path)
    };
    let pattern = format!("{}%", escape_like_pattern(&prefix));
    let mut stmt = conn
        .prepare(
            "SELECT COALESCE(LOWER(extension), ''), COUNT(*)
             FROM filesystem_entries
             WHERE entry_type = 'file' AND relative_path LIKE ?1 ESCAPE '\\'
             GROUP BY 1",
        )
        .map_err(|e| format!("Could not prepare extension counts: {}", e))?;
    let rows = stmt
        .query_map(rusqlite::params![pattern], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(|e| format!("Could not count extensions: {}", e))?;
    let mut counts = HashMap::new();
    for row in rows {
        let (ext, count) = row.map_err(|e| format!("Could not read extension count: {}", e))?;
        counts.insert(ext, count.max(0) as usize);
    }
    Ok(counts)
}

/// Generate and persist the full world inside an existing connection /
/// transaction. Returns the number of non-overworld regions created.
///
/// Determinism: every seed derives from the root path string and (for
/// interiors) the stable relative path of the region folder, never from
/// AUTOINCREMENT ids.
pub fn generate_world_into(
    conn: &Connection,
    root_path: &str,
    root_name: &str,
    root_entry_id: i64,
) -> Result<u32, String> {
    generate_world_internal(conn, root_path, root_name, root_entry_id, None)
}

/// Region ids from a previous world, reused so region ids (and therefore the
/// saved player region, discovered regions and map travel) stay valid when the
/// world is refreshed after an incremental rescan or a layout upgrade.
struct PreservedRegion {
    id: i64,
    source_entry_id: Option<i64>,
    source_path: Option<String>,
}

struct PreservedRegions {
    overworld_id: Option<i64>,
    /// Existing non-overworld regions ordered by id.
    regions: Vec<PreservedRegion>,
}

/// True when two relative folder paths are equal or one contains the other.
fn paths_related(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() {
        return a == b;
    }
    if a == b {
        return true;
    }
    a.strip_prefix(b).is_some_and(|rest| rest.starts_with('/'))
        || b.strip_prefix(a).is_some_and(|rest| rest.starts_with('/'))
}

/// Choose an existing region id for each candidate folder. Matching goes from
/// the exact source folder, to a related parent/child folder, to any unused old
/// id, so region ids never shift while a previous id is available.
fn assign_preserved_region_ids(
    candidates: &[(FsEntry, usize)],
    preserved: Option<&PreservedRegions>,
) -> Vec<Option<i64>> {
    let mut assigned: Vec<Option<i64>> = vec![None; candidates.len()];
    let Some(preserved) = preserved else {
        return assigned;
    };
    let mut used: HashSet<i64> = HashSet::new();
    // 1. Same source folder entry (or the same relative path when the entry
    //    was replaced and got a new id).
    for (i, (entry, _)) in candidates.iter().enumerate() {
        let hit = preserved.regions.iter().find(|region| {
            !used.contains(&region.id)
                && (region.source_entry_id == Some(entry.id)
                    || region.source_path.as_deref() == Some(entry.relative_path.as_str()))
        });
        if let Some(region) = hit {
            assigned[i] = Some(region.id);
            used.insert(region.id);
        }
    }
    // 2. The layout moved regions to a parent or child folder (for example a
    //    big folder split into subject regions): keep the old id on the
    //    closest related region.
    for (i, (entry, _)) in candidates.iter().enumerate() {
        if assigned[i].is_some() {
            continue;
        }
        let best = preserved
            .regions
            .iter()
            .filter(|region| !used.contains(&region.id))
            .filter_map(|region| {
                let old_path = region.source_path.as_deref()?;
                if paths_related(old_path, &entry.relative_path) {
                    Some((old_path.len(), region.id))
                } else {
                    None
                }
            })
            .max_by_key(|(len, id)| (*len, *id));
        if let Some((_, id)) = best {
            assigned[i] = Some(id);
            used.insert(id);
        }
    }
    // 3. Reuse remaining old ids in order instead of allocating new rows.
    for slot in assigned.iter_mut() {
        if slot.is_some() {
            continue;
        }
        let next = preserved
            .regions
            .iter()
            .find(|region| !used.contains(&region.id))
            .map(|region| region.id);
        if let Some(id) = next {
            *slot = Some(id);
            used.insert(id);
        }
    }
    assigned
}

/// Keep the saved player region and discovered regions pointing at regions
/// that still exist after the refresh.
fn remap_player_state_conn(
    conn: &Connection,
    valid_ids: &HashSet<i64>,
    overworld_id: i64,
) -> Result<(), String> {
    if let Some(saved) = db::get_state_conn(conn, "player_region")? {
        if let Ok(id) = saved.trim().parse::<i64>() {
            if id != 0 && !valid_ids.contains(&id) {
                db::set_state_conn(conn, "player_region", &overworld_id.to_string())?;
            }
        }
    }
    if let Some(saved) = db::get_state_conn(conn, "discovered_regions")? {
        if let Ok(ids) = serde_json::from_str::<Vec<i64>>(&saved) {
            let kept: Vec<i64> = ids
                .into_iter()
                .filter(|id| valid_ids.contains(id))
                .collect();
            let json = serde_json::to_string(&kept)
                .map_err(|e| format!("Could not serialize discovered regions: {}", e))?;
            if json != saved {
                db::set_state_conn(conn, "discovered_regions", &json)?;
            }
        }
    }
    Ok(())
}

/// Rebuild the world maps/objects from the current index while keeping the
/// existing region ids for the same source folders. Regions whose source
/// folder disappeared are removed.
pub fn regenerate_world_preserving_regions_into(
    conn: &Connection,
    root_path: &str,
    root_name: &str,
    root_entry_id: i64,
) -> Result<u32, String> {
    let mut overworld_id: Option<i64> = None;
    let mut existing: Vec<PreservedRegion> = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT wr.id, wr.source_entry_id, wr.is_overworld, e.relative_path
                 FROM world_regions wr
                 LEFT JOIN filesystem_entries e ON e.id = wr.source_entry_id
                 ORDER BY wr.id ASC",
            )
            .map_err(|e| format!("Could not read existing regions: {}", e))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, Option<i64>>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("Could not read existing regions: {}", e))?;
        for row in rows {
            let (id, source, is_overworld, source_path) =
                row.map_err(|e| format!("Could not read region row: {}", e))?;
            if is_overworld != 0 {
                if overworld_id.is_none() {
                    overworld_id = Some(id);
                }
            } else {
                existing.push(PreservedRegion {
                    id,
                    source_entry_id: source,
                    source_path,
                });
            }
        }
    }
    // Old maps/objects are rebuilt from scratch; region rows stay for reuse.
    conn.execute_batch("DELETE FROM world_objects; DELETE FROM world_maps;")
        .map_err(|e| format!("Could not clear old world layout: {}", e))?;
    let preserved = PreservedRegions {
        overworld_id,
        regions: existing,
    };
    generate_world_internal(conn, root_path, root_name, root_entry_id, Some(&preserved))
}

fn generate_world_internal(
    conn: &Connection,
    root_path: &str,
    root_name: &str,
    root_entry_id: i64,
    preserved: Option<&PreservedRegions>,
) -> Result<u32, String> {
    let seed_u = fnv1a(root_path);
    let seed = seed_u as i64;

    // Top-level folders -> regions (alphabetical), unless one top-level folder
    // dominates the tree and contains several populated subject folders: then
    // those subject folders become the regions instead.
    let top_folders = db::get_child_folders_conn(conn, root_entry_id)?;
    let total_indexed_files = count_all_files_conn(conn)?;
    let mut top_counts: Vec<usize> = Vec::with_capacity(top_folders.len());
    for folder in &top_folders {
        top_counts.push(count_files_under_path_conn(conn, &folder.relative_path)?);
    }

    let mut largest_top_index: Option<usize> = None;
    let mut largest_top_count = 0usize;
    for (i, &count) in top_counts.iter().enumerate() {
        if count > largest_top_count {
            largest_top_count = count;
            largest_top_index = Some(i);
        }
    }

    let (selected_folders, selected_counts) = match largest_top_index {
        Some(index) => {
            let child_folders = db::get_child_folders_conn(conn, top_folders[index].id)?;
            let mut child_counts: Vec<usize> = Vec::with_capacity(child_folders.len());
            for folder in &child_folders {
                child_counts.push(count_files_under_path_conn(conn, &folder.relative_path)?);
            }
            if should_use_child_regions(total_indexed_files, largest_top_count, &child_counts) {
                (child_folders, child_counts)
            } else {
                (top_folders, top_counts)
            }
        }
        None => (top_folders, top_counts),
    };

    // Populated folders first (stable, so alphabetical order is preserved
    // within each group); empty folders remain as regions afterwards.
    let mut candidates: Vec<(FsEntry, usize)> =
        selected_folders.into_iter().zip(selected_counts).collect();
    candidates.sort_by_key(|(_, count)| *count == 0);

    // Reuse ids from the previous world so existing region ids and the saved
    // player region stay valid across rescans and layout upgrades.
    let preserved_ids = assign_preserved_region_ids(&candidates, preserved);

    // Overworld region row (source_entry_id is null for the overworld per contract).
    let overworld_description = format!(
        "The overworld of {}. Every top-level folder is a place to explore.",
        root_name
    );
    let overworld_region_id = match preserved.and_then(|p| p.overworld_id) {
        Some(id) => {
            db::update_region_conn(
                conn,
                id,
                root_name,
                None,
                "overworld",
                &overworld_description,
                true,
                accent_hue(root_name),
            )?;
            id
        }
        None => db::insert_region_conn(
            conn,
            root_name,
            None,
            "overworld",
            &overworld_description,
            true,
            accent_hue(root_name),
        )?,
    };
    let mut used_region_ids: Vec<i64> = vec![overworld_region_id];

    // Region rows for each selected folder.
    let mut plans: Vec<RegionPlan> = Vec::new();
    for (index, (entry, _file_count)) in candidates.into_iter().enumerate() {
        let keyword_theme = detect_theme(&entry.name).0;
        let theme = if keyword_theme == "village" {
            let ext_counts = extension_counts_under_path_conn(conn, &entry.relative_path)?;
            let total: usize = ext_counts.values().sum();
            let code = extension_group_count(&ext_counts, CODE_EXTENSIONS);
            let notes = extension_group_count(&ext_counts, NOTE_EXTENSIONS);
            let data = extension_group_count(&ext_counts, DATA_EXTENSIONS);
            content_theme(&entry.name, total, code, notes, data)
        } else {
            keyword_theme
        };
        let suffix = theme_suffix(theme);
        let display_name = format!("{} {}", entry.name, suffix);
        let description = region_description(theme, &entry.name);
        let hue = accent_hue(&entry.name);
        let region_id = match preserved_ids.get(index).copied().flatten() {
            Some(id) => {
                db::update_region_conn(
                    conn,
                    id,
                    &display_name,
                    Some(entry.id),
                    theme,
                    &description,
                    false,
                    hue,
                )?;
                id
            }
            None => db::insert_region_conn(
                conn,
                &display_name,
                Some(entry.id),
                theme,
                &description,
                false,
                hue,
            )?,
        };
        used_region_ids.push(region_id);
        plans.push(RegionPlan {
            entry,
            region_id,
            display_name,
            theme,
            description,
        });
    }

    // Overworld map + objects (districts derive from current knowledge count;
    // buildings whose folder vanished come back as derelict shells).
    let knowledge_pieces = count_recalled_pieces_conn(conn)?;
    let retired = retire_vanished_buildings_conn(conn, &used_region_ids)?;
    let (mut ow_tiles, ow_objects) =
        generate_overworld(seed_u, root_name, &plans, knowledge_pieces, &retired);
    sanitize_overworld_tiles(&mut ow_tiles, OVERWORLD_WIDTH, OVERWORLD_HEIGHT);
    db::insert_map_conn(
        conn,
        overworld_region_id,
        OVERWORLD_WIDTH,
        OVERWORLD_HEIGHT,
        &ow_tiles,
        seed,
    )?;
    for obj in &ow_objects {
        db::insert_object_conn(
            conn,
            overworld_region_id,
            obj.linked_entry_id,
            obj.target_region_id,
            obj.object_type,
            &obj.name,
            obj.position_x,
            obj.position_y,
            obj.interaction_type,
            obj.subtitle.as_deref(),
            obj.variant.as_deref(),
        )?;
    }

    // Interiors (all data preloaded from the same connection/transaction).
    for plan in &plans {
        let child_folders = db::get_child_folders_conn(conn, plan.entry.id)?;
        let mut subfolders: Vec<(FsEntry, usize)> = Vec::with_capacity(child_folders.len());
        for folder in child_folders {
            let notes = count_files_under_path_conn(conn, &folder.relative_path)?;
            subfolders.push((folder, notes));
        }
        let book_files = db::get_region_book_files_conn(
            conn,
            plan.entry.id,
            MAX_BOOK_SUBFOLDERS,
            MAX_BOOKS as u32,
        )?;
        let region_seed = derive_seed(seed_u, &plan.entry.relative_path);
        let (tiles, objects) = generate_interior(region_seed, plan, &subfolders, &book_files);
        db::insert_map_conn(
            conn,
            plan.region_id,
            REGION_WIDTH,
            REGION_HEIGHT,
            &tiles,
            region_seed as i64,
        )?;
        for obj in &objects {
            db::insert_object_conn(
                conn,
                plan.region_id,
                obj.linked_entry_id,
                obj.target_region_id,
                obj.object_type,
                &obj.name,
                obj.position_x,
                obj.position_y,
                obj.interaction_type,
                obj.subtitle.as_deref(),
                obj.variant.as_deref(),
            )?;
        }
    }

    // Incremental refresh: remove region rows that no longer map to a folder.
    if preserved.is_some() {
        let kept: HashSet<i64> = used_region_ids.iter().copied().collect();
        let mut stale_ids: Vec<i64> = Vec::new();
        {
            let mut stmt = conn
                .prepare("SELECT id FROM world_regions")
                .map_err(|e| format!("Could not list regions for cleanup: {}", e))?;
            let rows = stmt
                .query_map([], |row| row.get::<_, i64>(0))
                .map_err(|e| format!("Could not list regions for cleanup: {}", e))?;
            for row in rows {
                let id = row.map_err(|e| format!("Could not read region id: {}", e))?;
                if !kept.contains(&id) {
                    stale_ids.push(id);
                }
            }
        }
        for id in stale_ids {
            conn.execute(
                "DELETE FROM world_regions WHERE id = ?1",
                rusqlite::params![id],
            )
            .map_err(|e| format!("Could not remove stale region: {}", e))?;
        }
        // Keep the saved player state pointing at a region that still exists.
        let valid_ids: HashSet<i64> = used_region_ids.iter().copied().collect();
        remap_player_state_conn(conn, &valid_ids, overworld_region_id)?;
    }

    // App state.
    db::set_state_conn(conn, "root_path", root_path)?;
    db::set_state_conn(conn, "root_entry_id", &root_entry_id.to_string())?;
    db::set_state_conn(conn, "world_seed", &seed.to_string())?;
    db::set_state_conn(conn, "world_layout_version", WORLD_LAYOUT_VERSION)?;
    db::set_state_conn(
        conn,
        DISTRICT_SIGNATURE_KEY,
        &district_signature(knowledge_pieces),
    )?;

    let _ = (plans.len(), PLAYER_SPAWN);

    Ok(plans.len() as u32)
}

/// Convenience wrapper: generate + persist the world in its own transaction.
pub fn generate_world(
    db: &Db,
    root_path: &str,
    root_name: &str,
    root_entry_id: i64,
) -> Result<u32, String> {
    db.with_connection_mut(|conn| {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Could not start world transaction: {}", e))?;
        let regions = generate_world_into(&tx, root_path, root_name, root_entry_id)?;
        tx.commit()
            .map_err(|e| format!("Could not commit world data: {}", e))?;
        Ok(regions)
    })
}

// ------------------------------------------------------------------ loading

/// Build a full `RegionDetail` for a region row.
pub fn build_region_detail(db: &Db, region: &WorldRegion) -> Result<RegionDetail, String> {
    let map = db
        .get_map(region.map_id)?
        .ok_or_else(|| "Map data is missing for this region.".to_string())?;
    let objects: Vec<WorldObject> = db.get_objects(region.id)?;
    let (subfolders, files) = if region.is_overworld {
        // The overworld has no source folder (sourceEntryId = null); root files
        // are delivered separately via WorldState.rootFiles.
        (Vec::new(), Vec::new())
    } else {
        match region.source_entry_id {
            Some(folder_id) => {
                let subfolders = db.get_child_folders(folder_id)?;
                let files = db.get_files_under(folder_id, 500)?;
                (subfolders, files)
            }
            None => (Vec::new(), Vec::new()),
        }
    };
    Ok(RegionDetail {
        region: region.clone(),
        map,
        objects,
        subfolders,
        files,
    })
}

// ------------------------------------------------------------------ v0.2 overlay

fn overlay_candidates() -> Vec<(i32, i32)> {
    let mut out = Vec::new();
    // Around the plaza, close to the fountain, noticeboard and search terminal.
    let cy = PLAZA_CENTER.1;
    for y in [cy - 2, cy - 1, cy + 1, cy + 2, cy - 3, cy + 3] {
        for dx in [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6] {
            out.push((PLAZA_CENTER.0 + dx, y));
        }
    }
    // Fallback: scan the whole plaza and nearby walkable tiles.
    for y in (PLAZA_MIN_Y - 1)..=(PLAZA_MAX_Y + 1) {
        for x in (PLAZA_MIN_X - 1)..=(PLAZA_MAX_X + 1) {
            out.push((x, y));
        }
    }
    out
}

/// Tile judgement shared by the overlay placement helpers: a walkable tile
/// that is not structural (no walls, water, void, doorway or carpet strip).
fn is_overlay_walkable_tile(t: u8) -> bool {
    !matches!(
        t,
        TILE_WATER | TILE_WALL | TILE_WALL_WINDOW | TILE_DOORWAY | TILE_CARPET | TILE_VOID
    )
}

/// Deterministic candidate tiles for an interior study desk. Side/corner tiles
/// come first so the desk never sits in the central walking lanes, and the
/// doorway column is always excluded.
fn interior_desk_candidates(w: i32, h: i32) -> Vec<(i32, i32)> {
    let mut out: Vec<(i32, i32)> = Vec::new();
    let door_x = w / 2;
    let rows = [2, 3, h - 4, h - 5, 4, 5];
    let cols = [2, w - 3, 3, w - 4];
    for &y in &rows {
        for &x in &cols {
            if in_bounds(x, y, w, h) && x != door_x {
                out.push((x, y));
            }
        }
    }
    for y in 2..=h - 3 {
        for x in 2..=w - 3 {
            if x != door_x {
                out.push((x, y));
            }
        }
    }
    let mut seen = HashSet::new();
    out.retain(|c| seen.insert(*c));
    out
}

/// Ensure a region interior has exactly one study desk. Existing desks (and all
/// baseline objects) are never moved; a desk is only inserted when the region
/// has none yet and a free walkable tile is available.
fn ensure_region_study_desk(conn: &Connection, region_id: i64, map_id: i64) -> Result<(), String> {
    let objects = db::get_objects_conn(conn, region_id)?;
    if objects.iter().any(|o| o.object_type == "study_desk") {
        return Ok(());
    }
    let map = match db::get_map_conn(conn, map_id)? {
        Some(m) => m,
        None => return Ok(()),
    };
    let occupied: HashSet<(i32, i32)> = objects
        .iter()
        .map(|o| (o.position_x, o.position_y))
        .collect();
    let portal = objects.iter().find(|o| o.object_type == "portal");

    for (x, y) in interior_desk_candidates(map.width, map.height) {
        if !in_bounds(x, y, map.width, map.height) {
            continue;
        }
        let t = map.tile_data[(y * map.width + x) as usize];
        if !is_overlay_walkable_tile(t) || occupied.contains(&(x, y)) {
            continue;
        }
        // Keep the doorway/portal approach clear.
        if let Some(p) = portal {
            if (p.position_x - x).abs() <= 1 && (p.position_y - y).abs() <= 1 {
                continue;
            }
        }
        db::insert_object_conn(
            conn,
            region_id,
            None,
            None,
            "study_desk",
            "Study Desk",
            x,
            y,
            "open_study_desk",
            Some("Revise topics and recent documents"),
            None,
        )?;
        return Ok(());
    }
    Ok(())
}

/// Sync the dynamic world overlay (Archivist npc + virtual collection
/// cabinets + study desks) on the overworld and in every region interior.
/// Idempotent: existing overlay objects are only replaced when the collection
/// set changed; non-overlay objects are never touched or moved. Study desks
/// are only inserted when missing, so repeated scans keep them in place.
pub fn sync_overlay_conn(conn: &Connection) -> Result<(), String> {
    let overworld = match conn
        .query_row(
            "SELECT id, map_id FROM world_regions WHERE is_overworld = 1 ORDER BY id ASC LIMIT 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()
        .map_err(|e| format!("Could not load overworld: {}", e))?
    {
        Some(v) => v,
        None => return Ok(()),
    };
    let (overworld_id, map_id) = overworld;

    let collections = crate::content::list_virtual_collections_conn(conn)?;
    let objects = db::get_objects_conn(conn, overworld_id)?;
    let existing_overlay: Vec<_> = objects
        .iter()
        .filter(|o| o.object_type == "npc" || o.object_type == "cabinet_virtual")
        .collect();
    let existing_npc = existing_overlay
        .iter()
        .find(|o| o.object_type == "npc")
        .is_some();
    let existing_cabs: Vec<Option<i64>> = existing_overlay
        .iter()
        .filter(|o| o.object_type == "cabinet_virtual")
        .map(|o| o.collection_id)
        .collect();
    // Self-heal: a study desk sharing a tile with another object (older builds
    // could place it on the Archivist's tile) is removed so placement reruns.
    let mut desk_overlaps = false;
    if let Some(desk) = objects.iter().find(|o| o.object_type == "study_desk") {
        desk_overlaps = objects.iter().any(|o| {
            o.object_type != "study_desk"
                && o.position_x == desk.position_x
                && o.position_y == desk.position_y
        });
        if desk_overlaps {
            conn.execute(
                "DELETE FROM world_objects WHERE id = ?1",
                rusqlite::params![desk.id],
            )
            .map_err(|e| format!("Could not remove overlapping study desk: {}", e))?;
        }
    }
    let existing_desk = !desk_overlaps
        && objects
            .iter()
            .find(|o| o.object_type == "study_desk")
            .is_some();
    let desired_ids: Vec<Option<i64>> = collections.iter().map(|c| Some(c.id)).collect();
    let npc_cabs_in_sync = existing_npc && existing_cabs == desired_ids;

    if !npc_cabs_in_sync || !existing_desk {
        let map = db::get_map_conn(conn, map_id)?;
        let walkable = |x: i32, y: i32| -> bool {
            match &map {
                Some(m) if x >= 0 && y >= 0 && x < m.width && y < m.height => {
                    let t = m.tile_data[(y * m.width + x) as usize];
                    is_overlay_walkable_tile(t)
                }
                _ => false,
            }
        };
        // Everything that is not about to be re-created (including an existing
        // study desk) stays occupied so overlay pieces never overlap.
        let mut occupied: HashSet<(i32, i32)> = objects
            .iter()
            .filter(|o| {
                // npc/cabinets are only excluded when they are about to be
                // deleted and re-created; otherwise they stay occupied so the
                // study desk can never land on the Archivist's tile.
                npc_cabs_in_sync || !(o.object_type == "npc" || o.object_type == "cabinet_virtual")
            })
            .map(|o| (o.position_x, o.position_y))
            .collect();
        let mut candidates: Vec<(i32, i32)> = overlay_candidates()
            .into_iter()
            .filter(|(x, y)| walkable(*x, *y) && !occupied.contains(&(*x, *y)))
            .collect();
        // De-duplicate while preserving order.
        let mut seen = HashSet::new();
        candidates.retain(|c| seen.insert(*c));
        let mut next_pos = |occupied: &mut HashSet<(i32, i32)>| -> Option<(i32, i32)> {
            while let Some(pos) = candidates.first().copied() {
                candidates.remove(0);
                if !occupied.contains(&pos) {
                    occupied.insert(pos);
                    return Some(pos);
                }
            }
            None
        };

        if !npc_cabs_in_sync {
            // Delete old NPC/cabinet overlay objects only (never baseline objects,
            // and keep an existing study desk in place).
            conn.execute(
                "DELETE FROM world_objects WHERE region_id = ?1 AND object_type IN ('npc','cabinet_virtual')",
                rusqlite::params![overworld_id],
            )
            .map_err(|e| format!("Could not clear old overlay: {}", e))?;

            // Archivist NPC.
            if let Some((nx, ny)) = next_pos(&mut occupied) {
                db::insert_object_full_conn(
                    conn,
                    overworld_id,
                    None,
                    None,
                    "npc",
                    "Archivist",
                    nx,
                    ny,
                    "open_assistant",
                    Some("Ask about your library"),
                    None,
                    None,
                )?;
            }
            // One cabinet_virtual per collection (max 6).
            for coll in collections.iter().take(6) {
                if let Some((cx, cy)) = next_pos(&mut occupied) {
                    db::insert_object_full_conn(
                        conn,
                        overworld_id,
                        None,
                        None,
                        "cabinet_virtual",
                        &coll.title,
                        cx,
                        cy,
                        "open_collection",
                        Some(&coll.description),
                        Some("virtual"),
                        Some(coll.id),
                    )?;
                }
            }
        }

        // Overworld study desk: place once in the plaza if a free tile exists.
        if !existing_desk {
            if let Some((dx, dy)) = next_pos(&mut occupied) {
                db::insert_object_conn(
                    conn,
                    overworld_id,
                    None,
                    None,
                    "study_desk",
                    "Study Desk",
                    dx,
                    dy,
                    "open_study_desk",
                    Some("Revise topics and recent documents"),
                    None,
                )?;
            }
        }
    }

    // Every non-overworld region interior gets one study desk.
    let mut stmt = conn
        .prepare("SELECT id, map_id FROM world_regions WHERE is_overworld = 0 ORDER BY id ASC")
        .map_err(|e| format!("Could not list regions: {}", e))?;
    let regions: Vec<(i64, i64)> = stmt
        .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)))
        .map_err(|e| format!("Could not read regions: {}", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Could not read region rows: {}", e))?;
    drop(stmt);
    for (region_id, region_map_id) in regions {
        ensure_region_study_desk(conn, region_id, region_map_id)?;
    }

    Ok(())
}

/// Sync the overlay using the shared DB handle (no-op if unchanged).
pub fn sync_overlay_db(db: &Db) -> Result<(), String> {
    db.with_connection_mut(|conn| sync_overlay_conn(conn))
}

/// Repaint overworld district plots from the current knowledge-piece count.
/// Returns true when the unlocked set changed and the map/objects were
/// rewritten. Idempotent: repeated calls with the same knowledge count are a
/// fast no-op, and the result is deterministically derived from the stored
/// overworld seed.
pub fn sync_district_plots_conn(conn: &Connection) -> Result<bool, String> {
    let knowledge_pieces = count_recalled_pieces_conn(conn)?;
    let signature = district_signature(knowledge_pieces);
    if db::get_state_conn(conn, DISTRICT_SIGNATURE_KEY)?.as_deref() == Some(signature.as_str()) {
        return Ok(false);
    }

    let overworld = conn
        .query_row(
            "SELECT id, map_id FROM world_regions WHERE is_overworld = 1 ORDER BY id ASC LIMIT 1",
            [],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .optional()
        .map_err(|e| format!("Could not load overworld: {}", e))?;
    let Some((overworld_id, map_id)) = overworld else {
        return Ok(false);
    };
    let Some(map) = db::get_map_conn(conn, map_id)? else {
        return Ok(false);
    };

    let seed = map.seed as u64;
    let mut tiles = map.tile_data.clone();
    let mut district_objects: Vec<ObjectSpec> = Vec::new();
    apply_district_plots(
        &mut tiles,
        map.width,
        map.height,
        &mut district_objects,
        seed,
        knowledge_pieces,
    );

    let tile_json = serde_json::to_string(&tiles)
        .map_err(|e| format!("Could not serialize overworld tiles: {}", e))?;
    conn.execute(
        "UPDATE world_maps SET tile_data = ?1 WHERE id = ?2",
        rusqlite::params![tile_json, map_id],
    )
    .map_err(|e| format!("Could not update overworld map: {}", e))?;
    conn.execute(
        "DELETE FROM world_objects WHERE region_id = ?1 AND variant LIKE 'district:%'",
        rusqlite::params![overworld_id],
    )
    .map_err(|e| format!("Could not clear old district objects: {}", e))?;
    for obj in &district_objects {
        db::insert_object_conn(
            conn,
            overworld_id,
            obj.linked_entry_id,
            obj.target_region_id,
            obj.object_type,
            &obj.name,
            obj.position_x,
            obj.position_y,
            obj.interaction_type,
            obj.subtitle.as_deref(),
            obj.variant.as_deref(),
        )?;
    }
    db::set_state_conn(conn, DISTRICT_SIGNATURE_KEY, &signature)?;
    Ok(true)
}

/// Sync district plots using the shared DB handle.
pub fn sync_district_plots_db(db: &Db) -> Result<bool, String> {
    db.with_connection_mut(|conn| sync_district_plots_conn(conn))
}

/// Load the persisted world from SQLite. Returns `None` when no root is indexed.
pub fn load_world_state(db: &Db) -> Result<Option<WorldState>, String> {
    let root_path = match db.get_state("root_path")? {
        Some(p) if !p.is_empty() => p,
        _ => return Ok(None),
    };
    let root_entry_id = match db.root_entry_id()? {
        Some(id) => id,
        None => return Ok(None),
    };
    let root_name = db
        .get_entry(root_entry_id)?
        .map(|e| e.name)
        .unwrap_or_else(|| crate::scanner::root_display_name(std::path::Path::new(&root_path)));

    // Worlds built by an older layout version are rebuilt once in place, so
    // richer maps appear without a manual rescan or a lost player position.
    let layout_current =
        db.get_state("world_layout_version")?.as_deref() == Some(WORLD_LAYOUT_VERSION);
    if !layout_current {
        db.with_connection_mut(|conn| {
            let tx = conn
                .transaction()
                .map_err(|e| format!("Could not start world upgrade: {}", e))?;
            regenerate_world_preserving_regions_into(&tx, &root_path, &root_name, root_entry_id)?;
            tx.commit()
                .map_err(|e| format!("Could not commit world upgrade: {}", e))?;
            Ok(())
        })?;
    }

    let _ = sync_district_plots_db(db);
    let _ = sync_overlay_db(db);
    let overworld_row = match db.get_overworld_region()? {
        Some(r) => r,
        None => return Ok(None),
    };
    let overworld = build_region_detail(db, &overworld_row)?;
    let regions = db.list_regions()?;
    let root_files = db.get_child_files(root_entry_id)?;
    let seed = db
        .get_state("world_seed")?
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or_else(|| fnv1a(&root_path) as i64);

    Ok(Some(WorldState {
        root_name,
        root_path: crate::scanner::strip_verbatim_prefix(PathBuf::from(&root_path))
            .to_string_lossy()
            .to_string(),
        root_entry_id,
        overworld,
        regions,
        root_files,
        seed,
    }))
}

/// Load a single region (or the overworld) as `RegionDetail`.
pub fn load_region(db: &Db, region_id: i64) -> Result<RegionDetail, String> {
    let region = db
        .get_region(region_id)?
        .ok_or_else(|| format!("Region {} was not found.", region_id))?;
    build_region_detail(db, &region)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn child_regions_used_for_dominant_populated_folder() {
        // Textbooks holds 1552 of 1578 files (>= 60%) and has several
        // subject children with >= 3 files each.
        assert!(should_use_child_regions(
            1578,
            1552,
            &[420, 300, 250, 200, 100, 2, 0]
        ));
        // Exact 60% boundary is inclusive.
        assert!(should_use_child_regions(100, 60, &[10, 10, 10]));
        // 59% is below the dominance threshold.
        assert!(!should_use_child_regions(100, 59, &[10, 10, 10]));
        // Needs at least three children that each hold >= 3 files.
        assert!(!should_use_child_regions(100, 60, &[10, 10, 2]));
        assert!(!should_use_child_regions(100, 60, &[10, 2, 2]));
        assert!(!should_use_child_regions(100, 60, &[]));
        // No files at all never triggers descent.
        assert!(!should_use_child_regions(0, 0, &[0, 0, 0]));
    }

    #[test]
    fn content_theme_fallback_uses_extension_counts() {
        // Code-heavy (>= 50%).
        assert_eq!(content_theme("Chemistry", 10, 5, 0, 0), "laboratory");
        assert_eq!(content_theme("Chemistry", 10, 6, 4, 0), "laboratory");
        assert_eq!(content_theme("Chemistry", 10, 4, 6, 0), "archive");
        // Notes/markdown/text (>= 50%).
        assert_eq!(content_theme("Psychology", 10, 0, 5, 0), "archive");
        // Spreadsheets/data (>= 40%).
        assert_eq!(content_theme("Economics", 10, 0, 0, 4), "observatory");
        assert_eq!(content_theme("Economics", 10, 0, 0, 3), "village");
        // Admin-like folder names become districts even with few files.
        assert_eq!(content_theme("Admin matters", 0, 0, 0, 0), "district");
        assert_eq!(content_theme("Student_Registrar", 1, 0, 0, 0), "district");
        assert_eq!(content_theme("Finance", 8, 4, 0, 0), "laboratory");
        // Fewer than 3 files without a stronger signal -> garden.
        assert_eq!(content_theme("notes", 0, 0, 0, 0), "garden");
        assert_eq!(content_theme("notes", 2, 0, 0, 0), "garden");
        // Mixed content with enough files -> village.
        assert_eq!(content_theme("Misc", 10, 3, 3, 3), "village");
        assert_eq!(content_theme("Misc", 3, 1, 1, 0), "village");
    }

    #[test]
    fn theme_suffix_matches_theme_label() {
        assert_eq!(theme_suffix("observatory"), "Observatory");
        assert_eq!(theme_suffix("laboratory"), "Laboratory");
        assert_eq!(theme_suffix("archive"), "Archive");
        assert_eq!(theme_suffix("garden"), "Garden");
        assert_eq!(theme_suffix("district"), "District");
        assert_eq!(theme_suffix("village"), "Village");
    }

    #[test]
    fn sync_overlay_places_one_study_desk_and_is_idempotent() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "filequest_overlay_test_{}_{}",
            std::process::id(),
            nanos
        ));
        let db = Db::open(dir.join("test.db")).expect("open test db");

        let result: Result<(), String> = db.with_connection_mut(|conn| {
            let ow_id = db::insert_region_conn(conn, "World", None, "overworld", "desc", true, 0)?;
            let ow_tiles = vec![TILE_PATH; (OVERWORLD_WIDTH * OVERWORLD_HEIGHT) as usize];
            db::insert_map_conn(conn, ow_id, OVERWORLD_WIDTH, OVERWORLD_HEIGHT, &ow_tiles, 1)?;
            db::insert_object_conn(
                conn, ow_id, None, None, "fountain", "Fountain", 20, 14, "inspect", None, None,
            )?;

            let reg_id =
                db::insert_region_conn(conn, "Maths", None, "observatory", "desc", false, 0)?;
            let tiles = generate_interior_tiles("observatory", 42);
            let w = REGION_WIDTH;
            let h = REGION_HEIGHT;
            db::insert_map_conn(conn, reg_id, w, h, &tiles, 42)?;
            let portal_x = w / 2;
            let portal_y = h - 2;
            db::insert_object_conn(
                conn,
                reg_id,
                None,
                None,
                "portal",
                "Exit to Overworld",
                portal_x,
                portal_y,
                "enter_overworld",
                None,
                None,
            )?;

            sync_overlay_conn(conn)?;

            let ow_objects = db::get_objects_conn(conn, ow_id)?;
            let reg_objects = db::get_objects_conn(conn, reg_id)?;
            assert_eq!(
                ow_objects
                    .iter()
                    .filter(|o| o.object_type == "study_desk")
                    .count(),
                1
            );
            assert_eq!(
                reg_objects
                    .iter()
                    .filter(|o| o.object_type == "study_desk")
                    .count(),
                1
            );
            let desk = reg_objects
                .iter()
                .find(|o| o.object_type == "study_desk")
                .expect("interior desk");
            assert_eq!(desk.interaction_type, "open_study_desk");
            assert_eq!(desk.name, "Study Desk");
            let portal = reg_objects
                .iter()
                .find(|o| o.object_type == "portal")
                .expect("portal baseline");
            assert_eq!((portal.position_x, portal.position_y), (portal_x, portal_y));
            assert!(
                (desk.position_x - portal_x).abs() > 1 || (desk.position_y - portal_y).abs() > 1,
                "desk must not block the portal"
            );
            assert_eq!(
                reg_objects.len(),
                2,
                "only the baseline portal plus one study desk"
            );

            let signature = |objs: &[WorldObject]| -> Vec<(String, i32, i32)> {
                objs.iter()
                    .map(|o| (o.object_type.clone(), o.position_x, o.position_y))
                    .collect()
            };
            let ow_sig = signature(&ow_objects);
            let reg_sig = signature(&reg_objects);

            // Second call must be a no-op: identical objects at identical tiles.
            sync_overlay_conn(conn)?;
            assert_eq!(signature(&db::get_objects_conn(conn, ow_id)?), ow_sig);
            assert_eq!(signature(&db::get_objects_conn(conn, reg_id)?), reg_sig);
            Ok(())
        });

        let _ = std::fs::remove_dir_all(&dir);
        result.expect("overlay sync");
    }

    #[test]
    fn biomes_are_deterministic_and_cover_all_zones() {
        let seed = 0x5eed_1234_u64;
        // North band: west is autumn woods, east is snowfield.
        assert_eq!(biome_for_tile(5, 4, seed), Biome::AutumnWoods);
        assert_eq!(biome_for_tile(60, 4, seed), Biome::Snowfield);
        // The lake sits in the west/south-west band.
        assert_eq!(biome_for_tile(10, 20, seed), Biome::Lakeside);
        // The rest is meadow.
        assert_eq!(biome_for_tile(40, 20, seed), Biome::Meadow);
        // Deterministic: repeated calls give the same biome at every tile.
        for y in 0..OVERWORLD_HEIGHT {
            for x in 0..OVERWORLD_WIDTH {
                assert_eq!(biome_for_tile(x, y, seed), biome_for_tile(x, y, seed));
            }
        }
        assert_eq!(Biome::Meadow.key(), "meadow");
        assert_eq!(Biome::AutumnWoods.key(), "autumn");
        assert_eq!(Biome::Snowfield.key(), "snowfield");
        assert_eq!(Biome::Lakeside.key(), "lakeside");
    }

    #[test]
    fn stale_layout_regenerates_to_current_overworld_on_load() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let root = std::env::temp_dir().join(format!(
            "filequest_layout_test_{}_{}",
            std::process::id(),
            nanos
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("Notes")).unwrap();
        std::fs::write(
            root.join("Notes").join("Biology.md"),
            "# Cells\nMitochondria release energy.",
        )
        .unwrap();
        let db_path = root.with_extension("db");
        let _ = std::fs::remove_file(&db_path);
        let db = Db::open(&db_path).unwrap();
        let status =
            std::sync::Arc::new(std::sync::Mutex::new(crate::models::ScanStatus::default()));
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        crate::scanner::scan_root(&db, &root.to_string_lossy(), &status, &cancel).unwrap();
        let root_id: i64 = db
            .with_connection_mut(|conn| {
                conn.query_row(
                    "SELECT id FROM filesystem_entries WHERE relative_path = ''",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())
            })
            .unwrap();
        generate_world(&db, &root.to_string_lossy(), "layout_test", root_id).unwrap();

        // Simulate a save made by layout version 6: the old 40x28 square map.
        db.with_connection_mut(|conn| -> Result<(), String> {
            let ow_id: i64 = conn
                .query_row(
                    "SELECT id FROM world_regions WHERE is_overworld = 1",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            conn.execute("DELETE FROM world_maps WHERE region_id = ?1", [ow_id])
                .map_err(|e| e.to_string())?;
            let old_tiles = vec![TILE_PATH; 40 * 28];
            db::insert_map_conn(conn, ow_id, 40, 28, &old_tiles, 7)?;
            db::set_state_conn(conn, "world_layout_version", "6")?;
            Ok(())
        })
        .unwrap();

        let world = load_world_state(&db)
            .expect("load world")
            .expect("world exists");
        let map = &world.overworld.map;
        assert_eq!((map.width, map.height), (OVERWORLD_WIDTH, OVERWORLD_HEIGHT));
        assert_eq!(
            map.tile_data.len(),
            (OVERWORLD_WIDTH * OVERWORLD_HEIGHT) as usize
        );
        assert!(overworld_tiles_are_valid(
            &map.tile_data,
            map.width,
            map.height
        ));
        assert_eq!(
            db.get_state("world_layout_version").unwrap().as_deref(),
            Some(WORLD_LAYOUT_VERSION)
        );
        assert_eq!(WORLD_LAYOUT_VERSION, "8");

        drop(db);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn overworld_is_large_natural_and_free_of_corrupt_ground() {
        let seed = 0x5eed_1234_u64;
        let w = OVERWORLD_WIDTH;
        let h = OVERWORLD_HEIGHT;
        assert!(w > 50 && h > 40, "the overworld should be a wide place");
        let (tiles, _objects) = generate_overworld(seed, "Campus", &[], 0, &[]);
        assert_eq!(tiles.len(), (w * h) as usize);
        assert!(overworld_tiles_are_valid(&tiles, w, h));
        assert!(is_walkable_tile(
            tiles[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)]
        ));
        assert!(is_walkable_tile(
            tiles[idx(PLAZA_CENTER.0, PLAZA_CENTER.1, w)]
        ));

        // The coast is wavy, not a square water border: some row-2 tiles are land.
        let land_on_row_two = (0..w)
            .filter(|&x| tiles[idx(x, 2, w)] != TILE_WATER)
            .count();
        assert!(
            land_on_row_two > 0,
            "land must reach past the old square border"
        );
        // The outer ring is always water (the player can never reach the canvas edge).
        for x in 0..w {
            assert_eq!(tiles[idx(x, 0, w)], TILE_WATER);
            assert_eq!(tiles[idx(x, h - 1, w)], TILE_WATER);
        }

        // No road, stone or sand ids ever appear as base ground: only grass-family
        // tiles, water, the plaza, the ponds' shores or district plots.
        let natural = |t: u8| {
            matches!(
                t,
                TILE_GRASS | TILE_GRASS_ALT | TILE_GRASS_TUFTS | TILE_GRASS_PEBBLES
            )
        };
        let mut natural_count = 0usize;
        for &t in &tiles {
            if natural(t) {
                natural_count += 1;
            } else {
                assert!(
                    matches!(
                        t,
                        TILE_WATER | TILE_SAND | TILE_PATH | TILE_PATH_ALT | TILE_PATH_ALT2
                    ),
                    "unexpected ground tile id {}",
                    t
                );
            }
        }
        assert!(
            natural_count > ((w * h) / 2) as usize,
            "most of the island is open ground"
        );

        // Sanitizer repairs bad ids and un-walkable anchors.
        let mut broken = tiles.clone();
        broken[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)] = TILE_WATER;
        broken[0] = 250;
        sanitize_overworld_tiles(&mut broken, w, h);
        assert_eq!(broken[0], TILE_GRASS);
        assert!(overworld_tiles_are_valid(&broken, w, h));
        assert!(is_walkable_tile(
            broken[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)]
        ));
    }

    #[test]
    fn district_unlock_thresholds_and_signature() {
        assert_eq!(unlocked_district_count(0), 0);
        assert_eq!(district_signature(0), "0000");
        assert_eq!(unlocked_district_count(1), 1);
        assert_eq!(district_signature(1), "1000");
        assert_eq!(unlocked_district_count(3), 2);
        assert_eq!(district_signature(3), "1100");
        assert_eq!(unlocked_district_count(6), 3);
        assert_eq!(district_signature(6), "1110");
        assert_eq!(unlocked_district_count(10), DISTRICTS.len());
        assert_eq!(district_signature(10), "1111");
        assert_eq!(district_signature(999), "1111");
        assert!(!district_unlocked(DISTRICTS.len(), 999));
    }

    fn district_object_names(objects: &[ObjectSpec]) -> Vec<&str> {
        objects
            .iter()
            .filter(|o| {
                o.variant
                    .as_deref()
                    .is_some_and(|v| v.starts_with("district:"))
            })
            .map(|o| o.name.as_str())
            .collect()
    }

    fn walkable_tile(id: u8) -> bool {
        !matches!(
            id,
            TILE_WATER | TILE_WALL | TILE_WALL_WINDOW | TILE_DOORWAY | TILE_VOID
        )
    }

    fn reachable_from_plaza(tiles: &[u8], w: i32, h: i32) -> HashSet<(i32, i32)> {
        let mut seen = HashSet::new();
        let mut queue = std::collections::VecDeque::new();
        let start = PLAZA_CENTER;
        seen.insert(start);
        queue.push_back(start);
        while let Some((x, y)) = queue.pop_front() {
            for (dx, dy) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
                let (nx, ny) = (x + dx, y + dy);
                if !in_bounds(nx, ny, w, h) {
                    continue;
                }
                if seen.contains(&(nx, ny)) || !walkable_tile(tiles[idx(nx, ny, w)]) {
                    continue;
                }
                seen.insert((nx, ny));
                queue.push_back((nx, ny));
            }
        }
        seen
    }

    #[test]
    fn overworld_district_plots_unlock_with_knowledge() {
        let seed = 42_u64;
        let w = OVERWORLD_WIDTH;
        let h = OVERWORLD_HEIGHT;
        let (locked_tiles, locked_objects) = generate_overworld(seed, "Campus", &[], 0, &[]);
        let (open_tiles, open_objects) = generate_overworld(seed, "Campus", &[], 10, &[]);

        let locked_names = district_object_names(&locked_objects);
        let open_names = district_object_names(&open_objects);
        for def in &DISTRICTS {
            assert!(
                locked_names.contains(&format!("Locked Plot: {}", def.name).as_str()),
                "locked district {} should have a locked sign",
                def.name
            );
            assert!(
                open_names.contains(&format!("District Sign: {}", def.name).as_str()),
                "unlocked district {} should have a district sign",
                def.name
            );
            assert!(
                open_names.contains(&format!("{} Shrine", def.name).as_str()),
                "unlocked district {} should have a shrine",
                def.name
            );
        }
        assert!(
            locked_objects.iter().all(|o| o.object_type != "shrine"),
            "no district should be developed at zero knowledge"
        );
        assert_eq!(
            open_objects
                .iter()
                .filter(|o| o.object_type == "shrine")
                .count(),
            DISTRICTS.len()
        );
        assert_ne!(locked_tiles, open_tiles, "plots should repaint on unlock");

        // Deterministic layout for a given seed + knowledge count.
        let (again_tiles, again_objects) = generate_overworld(seed, "Campus", &[], 10, &[]);
        assert_eq!(open_tiles, again_tiles);
        assert_eq!(open_objects.len(), again_objects.len());

        // Every district plot stays reachable from the plaza, locked or not.
        for (tiles, label) in [(&locked_tiles, "locked"), (&open_tiles, "unlocked")] {
            let reachable = reachable_from_plaza(tiles, w, h);
            for def in &DISTRICTS {
                assert!(
                    reachable.contains(&(def.plot_x + 1, def.plot_y + 3)),
                    "{} district {} sign tile not reachable",
                    label,
                    def.name
                );
            }
        }
    }

    #[test]
    fn sync_district_plots_repaints_once_per_unlock_change() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "filequest_district_sync_test_{}_{}",
            std::process::id(),
            nanos
        ));
        let db = Db::open(dir.join("test.db")).expect("open test db");

        let result: Result<(), String> = db.with_connection_mut(|conn| {
            let seed = 77_i64;
            let (tiles, objects) = generate_overworld(seed as u64, "Campus", &[], 0, &[]);
            let ow_id = db::insert_region_conn(conn, "World", None, "overworld", "desc", true, 0)?;
            db::insert_map_conn(conn, ow_id, OVERWORLD_WIDTH, OVERWORLD_HEIGHT, &tiles, seed)?;
            for obj in &objects {
                db::insert_object_conn(
                    conn,
                    ow_id,
                    obj.linked_entry_id,
                    obj.target_region_id,
                    obj.object_type,
                    &obj.name,
                    obj.position_x,
                    obj.position_y,
                    obj.interaction_type,
                    obj.subtitle.as_deref(),
                    obj.variant.as_deref(),
                )?;
            }
            // A non-district object must survive every district repaint.
            db::insert_object_conn(
                conn, ow_id, None, None, "fountain", "Fountain", 20, 14, "inspect", None, None,
            )?;

            // First sync paints the locked state and stores its signature.
            assert!(sync_district_plots_conn(conn)?);
            assert!(!sync_district_plots_conn(conn)?, "second sync is a no-op");
            let ow_objects = db::get_objects_conn(conn, ow_id)?;
            assert_eq!(
                ow_objects
                    .iter()
                    .filter(|o| o.object_type == "shrine")
                    .count(),
                0
            );

            // Add one recalled knowledge piece: only Meadow Commons unlocks.
            let insert_piece = |conn: &Connection, n: usize| -> Result<(), String> {
                let entry_id = db::insert_entry_conn(
                    conn,
                    &db::NewEntry {
                        parent_id: None,
                        name: format!("note_{}.md", n),
                        relative_path: format!("note_{}.md", n),
                        absolute_path: format!("/tmp/note_{}.md", n),
                        extension: Some("md".to_string()),
                        entry_type: "file".to_string(),
                        file_size: Some(10),
                        modified_at: None,
                        last_scanned_at: 1,
                    },
                )
                .map_err(|e| e.to_string())?;
                conn.execute(
                    "INSERT INTO knowledge_pieces (entry_id, topic, text, kind, found_at)
                     VALUES (?1, 'Maths', 'x', 'concept', 1)",
                    rusqlite::params![entry_id],
                )
                .map_err(|e| e.to_string())?;
                // Districts gate on recall evidence, so mark one correct recall.
                conn.execute(
                    "INSERT INTO recall_events (entry_id, correct, at) VALUES (?1, 1, 1)",
                    rusqlite::params![entry_id],
                )
                .map_err(|e| e.to_string())?;
                Ok(())
            };
            insert_piece(conn, 0)?;

            assert!(sync_district_plots_conn(conn)?);
            assert!(!sync_district_plots_conn(conn)?);
            let ow_objects = db::get_objects_conn(conn, ow_id)?;
            let shrines: Vec<&WorldObject> = ow_objects
                .iter()
                .filter(|o| o.object_type == "shrine")
                .collect();
            assert_eq!(shrines.len(), 1);
            assert_eq!(shrines[0].name, "Meadow Commons Shrine");
            assert!(
                ow_objects.iter().any(|o| o.name == "Fountain"),
                "non-district objects must be preserved"
            );
            assert_eq!(
                db::get_state_conn(conn, DISTRICT_SIGNATURE_KEY)?.as_deref(),
                Some("1000")
            );

            // Push the count past every threshold: all four districts unlock.
            for n in 1..DISTRICTS.len() * 3 {
                insert_piece(conn, n)?;
            }
            assert!(sync_district_plots_conn(conn)?);
            assert!(!sync_district_plots_conn(conn)?);
            let ow_objects = db::get_objects_conn(conn, ow_id)?;
            assert_eq!(
                ow_objects
                    .iter()
                    .filter(|o| o.object_type == "shrine")
                    .count(),
                DISTRICTS.len()
            );
            assert!(
                ow_objects
                    .iter()
                    .all(|o| !o.name.starts_with("Locked Plot:")),
                "no locked signs remain once every district is open"
            );
            assert_eq!(
                db::get_state_conn(conn, DISTRICT_SIGNATURE_KEY)?.as_deref(),
                Some("1111")
            );

            // Repainted tiles match a fresh generation at the same knowledge count.
            let map_id: i64 = conn
                .query_row(
                    "SELECT map_id FROM world_regions WHERE id = ?1",
                    rusqlite::params![ow_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            let map = db::get_map_conn(conn, map_id)?.expect("overworld map");
            let (expected_tiles, _) = generate_overworld(
                seed as u64,
                "Campus",
                &[],
                count_recalled_pieces_conn(conn)?,
                &[],
            );
            assert_eq!(map.tile_data, expected_tiles);
            Ok(())
        });

        let _ = std::fs::remove_dir_all(&dir);
        result.expect("district plot sync");
    }

    #[test]
    fn sixteen_building_slots_all_place_buildings_on_walkable_ground() {
        for seed in [1_u64, 42, 999] {
            let plans: Vec<RegionPlan> = (0..MAX_BUILDINGS)
                .map(|i| {
                    let name = format!("Subject {}", i);
                    let entry = FsEntry {
                        id: 1000 + i as i64,
                        parent_id: None,
                        name: name.clone(),
                        relative_path: name.clone(),
                        absolute_path: format!("/tmp/{}", name),
                        extension: None,
                        entry_type: "folder".to_string(),
                        file_size: None,
                        modified_at: None,
                    };
                    RegionPlan {
                        entry,
                        region_id: i as i64 + 1,
                        display_name: name,
                        theme: "village",
                        description: "desc".to_string(),
                    }
                })
                .collect();
            let (tiles, objects) = generate_overworld(seed, "Campus", &plans, 0, &[]);
            let buildings: Vec<&ObjectSpec> = objects
                .iter()
                .filter(|o| o.object_type == "building")
                .collect();
            assert_eq!(
                buildings.len(),
                MAX_BUILDINGS,
                "seed {}: every region should get a building",
                seed
            );
            let mut seen = HashSet::new();
            for building in &buildings {
                let (bx, by) = (building.position_x, building.position_y);
                assert!(
                    seen.insert((bx, by)),
                    "duplicate building slot at {bx},{by}"
                );
                assert!(
                    is_walkable_tile(tiles[idx(bx, by, OVERWORLD_WIDTH)]),
                    "seed {}: building entrance at {bx},{by} is not walkable",
                    seed
                );
                let roof = tiles[idx(bx, by - 2, OVERWORLD_WIDTH)];
                assert!(
                    is_walkable_tile(roof),
                    "seed {}: building footprint at {bx},{} is on water",
                    seed,
                    by - 2
                );
            }
        }
    }

    /// Every interactive interior object (books, room doors, topic display,
    /// study desk) must be reachable from the portal — either on, or adjacent
    /// to, a walkable tile reachable from the entrance (docs/research/D09).
    #[test]
    fn interior_books_and_doors_are_reachable_from_the_portal() {
        let entry = |id: i64, name: &str, rel: &str, kind: &str| FsEntry {
            id,
            parent_id: Some(1),
            name: name.to_string(),
            relative_path: rel.to_string(),
            absolute_path: format!("/tmp/{}", rel),
            extension: if kind == "file" {
                name.rsplit('.').next().map(|e| e.to_string())
            } else {
                None
            },
            entry_type: kind.to_string(),
            file_size: Some(10),
            modified_at: None,
        };

        for theme in [
            "observatory",
            "laboratory",
            "archive",
            "garden",
            "district",
            "village",
        ] {
            for seed in [1_u64, 7, 42, 999] {
                let plan = RegionPlan {
                    entry: entry(1, "Bio", "Bio", "folder"),
                    region_id: 1,
                    display_name: "Bio".to_string(),
                    theme,
                    description: "Test region".to_string(),
                };
                let books: Vec<FsEntry> = (0..8)
                    .map(|n| {
                        entry(
                            100 + n,
                            &format!("note{}.md", n),
                            &format!("Bio/note{}.md", n),
                            "file",
                        )
                    })
                    .collect();
                let (tiles, objects) = generate_interior(seed, &plan, &[], &books);
                let w = REGION_WIDTH;
                let h = REGION_HEIGHT;

                let portal = objects
                    .iter()
                    .find(|o| o.object_type == "portal")
                    .expect("interior has a portal");
                let start = (portal.position_x, portal.position_y);
                assert!(
                    is_walkable_tile(tiles[idx(start.0, start.1, w)]),
                    "{theme}/{seed}: portal tile must be walkable"
                );

                let mut reachable: HashSet<(i32, i32)> = HashSet::new();
                let mut queue = std::collections::VecDeque::new();
                reachable.insert(start);
                queue.push_back(start);
                while let Some((x, y)) = queue.pop_front() {
                    for (dx, dy) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
                        let (nx, ny) = (x + dx, y + dy);
                        if !in_bounds(nx, ny, w, h) || reachable.contains(&(nx, ny)) {
                            continue;
                        }
                        if !is_walkable_tile(tiles[idx(nx, ny, w)]) {
                            continue;
                        }
                        reachable.insert((nx, ny));
                        queue.push_back((nx, ny));
                    }
                }

                let usable = |x: i32, y: i32| {
                    (-1..=1).any(|dy| (-1..=1).any(|dx| reachable.contains(&(x + dx, y + dy))))
                };

                for obj in objects.iter().filter(|o| {
                    matches!(
                        o.object_type,
                        "book" | "door" | "knowledge_display" | "study_desk"
                    )
                }) {
                    assert!(
                        usable(obj.position_x, obj.position_y),
                        "{theme}/{seed}: {} '{}' at ({},{}) is unreachable",
                        obj.object_type,
                        obj.name,
                        obj.position_x,
                        obj.position_y
                    );
                }
            }
        }
    }
}
