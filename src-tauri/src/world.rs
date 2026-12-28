//! Deterministic world generator.
//!
//! Every map tile and object position is derived from an FNV-1a hash of the
//! root path (+ region names) through a small splitmix64 RNG. No `rand`, no
//! `SystemTime` is used for layout, so re-scanning the same root always yields
//! the identical world.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use rusqlite::{Connection, OptionalExtension};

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

pub const OVERWORLD_WIDTH: i32 = 40;
pub const OVERWORLD_HEIGHT: i32 = 28;
pub const REGION_WIDTH: i32 = 28;
pub const REGION_HEIGHT: i32 = 20;

pub const MAX_BUILDINGS: usize = 12;
pub const MAX_BOOKSHELVES: usize = 8;
pub const MAX_BOOKS: usize = 12;
pub const MAX_BOOK_SUBFOLDERS: usize = 3;

/// Bump when the generated map layout should replace worlds built by older
/// versions (existing region ids and player state stay valid).
const WORLD_LAYOUT_VERSION: &str = "3";

// Plaza bounds (inclusive).
const PLAZA_MIN_X: i32 = 15;
const PLAZA_MAX_X: i32 = 24;
const PLAZA_MIN_Y: i32 = 11;
const PLAZA_MAX_Y: i32 = 17;
const PLAZA_CENTER: (i32, i32) = (20, 14);
const PLAYER_SPAWN: (i32, i32) = (20, 16);

/// Entrance tile (bottom-centre of the 3x3 footprint) for up to 12 buildings.
const BUILDING_SLOTS: [(i32, i32); MAX_BUILDINGS] = [
    (10, 8),
    (16, 7),
    (24, 7),
    (30, 8),
    (6, 13),
    (6, 19),
    (34, 13),
    (34, 19),
    (10, 22),
    (17, 23),
    (24, 23),
    (31, 22),
];

/// The pond (water) is an ellipse around this tile.
const POND_CENTER: (i32, i32) = (12, 16);
const POND_RX: i32 = 2;
const POND_RY: i32 = 2;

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
    if total_files > 0 && code_files * 2 >= total_files {
        "laboratory"
    } else if total_files > 0 && note_files * 2 >= total_files {
        "archive"
    } else if total_files > 0 && data_files * 10 >= total_files * 4 {
        "observatory"
    } else if {
        let lower = folder_name.to_lowercase();
        ADMIN_NAME_KEYWORDS.iter().any(|k| lower.contains(k))
    } {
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
    hue: i64,
}

fn idx(x: i32, y: i32, width: i32) -> usize {
    (y * width + x) as usize
}

fn in_bounds(x: i32, y: i32, w: i32, h: i32) -> bool {
    x >= 0 && y >= 0 && x < w && y < h
}

fn is_grass(t: u8) -> bool {
    matches!(
        t,
        TILE_GRASS | TILE_GRASS_ALT | TILE_GRASS_TUFTS | TILE_GRASS_PEBBLES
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

// ------------------------------------------------------------------ overworld

fn generate_overworld(
    seed: u64,
    root_name: &str,
    regions: &[RegionPlan],
) -> (Vec<u8>, Vec<ObjectSpec>) {
    let w = OVERWORLD_WIDTH;
    let h = OVERWORLD_HEIGHT;
    let mut tiles = vec![TILE_GRASS; (w * h) as usize];
    let mut rng = Rng::new(derive_seed(seed, "overworld"));

    // 1. Grass field with deterministic variation. Outer 2-tile water border.
    for y in 0..h {
        for x in 0..w {
            let border = x < 2 || y < 2 || x >= w - 2 || y >= h - 2;
            if border {
                tiles[idx(x, y, w)] = TILE_WATER;
            } else {
                let roll = rng.below(100);
                tiles[idx(x, y, w)] = if roll < 18 {
                    TILE_GRASS_ALT
                } else if roll < 24 {
                    TILE_GRASS_TUFTS
                } else if roll < 29 {
                    TILE_GRASS_PEBBLES
                } else {
                    TILE_GRASS
                };
            }
        }
    }

    // 2. Ponds with sandy shore (main pond on the left, a small one on the right).
    let ponds: [((i32, i32), i32, i32); 2] = [(POND_CENTER, POND_RX, POND_RY), ((30, 17), 2, 1)];
    for ((cx, cy), rx, ry) in ponds {
        for y in (cy - ry - 1)..=(cy + ry + 1) {
            for x in (cx - rx - 1)..=(cx + rx + 1) {
                if !in_bounds(x, y, w, h) || x < 2 || y < 2 || x >= w - 2 || y >= h - 2 {
                    continue;
                }
                let dx = (x - cx) as f32 / (rx as f32 + 0.6);
                let dy = (y - cy) as f32 / (ry as f32 + 0.6);
                let d = dx * dx + dy * dy;
                if d <= 1.0 {
                    tiles[idx(x, y, w)] = TILE_WATER;
                } else if d <= 1.8 && tiles[idx(x, y, w)] != TILE_WATER {
                    tiles[idx(x, y, w)] = TILE_SAND;
                }
            }
        }
    }

    // 3. Paths: L-shaped roads from every building entrance to the plaza centre.
    let building_count = regions.len().min(MAX_BUILDINGS);
    let center = PLAZA_CENTER;
    for i in 0..building_count {
        let (bx, by) = BUILDING_SLOTS[i];
        // Vertical segment from the entrance to the plaza row.
        let (y0, y1) = if by < center.1 {
            (by, center.1)
        } else {
            (center.1, by)
        };
        for y in y0..=y1 {
            if in_bounds(bx, y, w, h) && y >= 2 && y < h - 2 {
                tiles[idx(bx, y, w)] = path_tile(&mut rng);
            }
        }
        // Horizontal segment along the plaza row to the centre.
        let (x0, x1) = if bx < center.0 {
            (bx, center.0)
        } else {
            (center.0, bx)
        };
        for x in x0..=x1 {
            if in_bounds(x, center.1, w, h) && x >= 2 && x < w - 2 {
                tiles[idx(x, center.1, w)] = path_tile(&mut rng);
            }
        }
    }

    // 4. Plaza (paths first so the plaza overwrites them cleanly).
    for y in PLAZA_MIN_Y..=PLAZA_MAX_Y {
        for x in PLAZA_MIN_X..=PLAZA_MAX_X {
            if in_bounds(x, y, w, h) {
                tiles[idx(x, y, w)] = if (x + y) % 2 == 0 {
                    TILE_PATH
                } else {
                    TILE_PATH_ALT
                };
            }
        }
    }
    // Ensure the plaza centre and spawn are walkable.
    tiles[idx(center.0, center.1, w)] = TILE_PATH;
    tiles[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)] = TILE_PATH;

    // 5. Building entrances must be path tiles.
    for i in 0..building_count {
        let (bx, by) = BUILDING_SLOTS[i];
        if in_bounds(bx, by, w, h) {
            tiles[idx(bx, by, w)] = TILE_PATH;
        }
    }

    // Occupancy set to keep decorations off roads, plaza, pond and buildings.
    let mut occupied: HashSet<(i32, i32)> = HashSet::new();
    for (x, y) in &BUILDING_SLOTS[..building_count] {
        for dx in -1..=1 {
            for dy in -2..=0 {
                occupied.insert((x + dx, y + dy));
            }
        }
    }
    for y in 0..h {
        for x in 0..w {
            if !is_grass(tiles[idx(x, y, w)]) {
                occupied.insert((x, y));
            }
        }
    }

    // 6. Objects.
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

    // Plaza fixtures.
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "fountain",
        name: "Fountain".to_string(),
        position_x: 20,
        position_y: 14,
        interaction_type: "inspect",
        subtitle: Some("The heart of the plaza".to_string()),
        variant: None,
    });
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "noticeboard",
        name: "Noticeboard".to_string(),
        position_x: 16,
        position_y: 11,
        interaction_type: "open_noticeboard",
        subtitle: Some("Recent and root files".to_string()),
        variant: None,
    });
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "computer",
        name: "Search Terminal".to_string(),
        position_x: 23,
        position_y: 11,
        interaction_type: "open_search",
        subtitle: Some("Search your library".to_string()),
        variant: None,
    });
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "sign",
        name: format!("{} Central Archive", root_name),
        position_x: 16,
        position_y: 16,
        interaction_type: "inspect",
        subtitle: Some("Every folder becomes a region of this world".to_string()),
        variant: None,
    });
    // Benches.
    for (bx, by) in [(18, 11), (22, 17)] {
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
    for (lx, ly) in [(15, 11), (15, 17), (24, 11), (24, 17)] {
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

    let is_free_grass = |occupied: &HashSet<(i32, i32)>, x: i32, y: i32| -> bool {
        if !in_bounds(x, y, w, h) || occupied.contains(&(x, y)) {
            return false;
        }
        is_grass(tiles[idx(x, y, w)]) && x >= 3 && y >= 3 && x <= w - 4 && y <= h - 4
    };

    // Lush forest edge just inside the water border (non-blocking bushes and
    // trees placed only where the border rows are not on a road).
    for y in 2..=(h - 3) {
        for x in 2..=(w - 3) {
            let on_edge = x == 2 || x == w - 3 || y == 2 || y == h - 3;
            if !on_edge || !is_free_grass(&occupied, x, y) {
                continue;
            }
            if rng.chance(22) {
                occupied.insert((x, y));
                let (kind, name) = if rng.chance(60) {
                    ("tree", "Old Tree")
                } else {
                    ("bush", "Hedge")
                };
                objects.push(ObjectSpec {
                    linked_entry_id: None,
                    target_region_id: None,
                    object_type: kind,
                    name: name.to_string(),
                    position_x: x,
                    position_y: y,
                    interaction_type: "inspect",
                    subtitle: Some("Part of the campus green.".to_string()),
                    variant: None,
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
            if !is_free_grass(&occupied, ox, oy) {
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
            if !is_free_grass(&occupied, sx, sy) {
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

    // Scattered decorations (deterministic).
    let decor_kinds: [(&str, &str, &str); 8] = [
        ("tree", "Tree", "Rustles softly in the breeze."),
        ("bush", "Bush", "A tidy little shrub."),
        ("rock", "Rock", "A mossy old stone."),
        ("flower", "Flower", "A bright wildflower."),
        ("tree", "Tree", "Shades the path."),
        ("flower", "Flower", "Smells faintly of spring."),
        ("bush", "Bush", "A soft green bush."),
        ("flower", "Flower", "A cluster of wildflowers."),
    ];
    let mut decor_placed = 0usize;
    let mut attempts = 0usize;
    while decor_placed < 52 && attempts < 900 {
        attempts += 1;
        let x = rng.range(3, w - 4);
        let y = rng.range(3, h - 4);
        if !is_free_grass(&occupied, x, y) {
            continue;
        }
        // Pick a kind with the RNG so clusters vary between scans/roots.
        let kind = decor_kinds[rng.below(decor_kinds.len() as u32) as usize];
        occupied.insert((x, y));
        objects.push(ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: kind.0,
            name: kind.1.to_string(),
            position_x: x,
            position_y: y,
            interaction_type: "inspect",
            subtitle: Some(kind.2.to_string()),
            variant: None,
        });
        decor_placed += 1;
    }

    (tiles, objects)
}

// ------------------------------------------------------------------ interiors

fn interior_floor(theme: &str) -> u8 {
    match theme {
        "observatory" | "laboratory" | "archive" => TILE_STONE,
        _ => TILE_PLANK,
    }
}

fn generate_interior_tiles(theme: &str, seed: u64) -> Vec<u8> {
    let w = REGION_WIDTH;
    let h = REGION_HEIGHT;
    let floor = interior_floor(theme);
    let alt = if floor == TILE_STONE {
        TILE_PLANK
    } else {
        TILE_STONE
    };
    let mut rng = Rng::new(derive_seed(seed, &format!("interior:{}", theme)));
    let mut tiles = vec![floor; (w * h) as usize];
    let cx = w / 2;
    let cy = 10;

    for y in 0..h {
        for x in 0..w {
            let border = x == 0 || y == 0 || x == w - 1 || y == h - 1;
            if border {
                let window = ((x % 5 == 2) && (y == 0 || y == h - 1))
                    || ((y % 4 == 2) && (x == 0 || x == w - 1));
                tiles[idx(x, y, w)] = if window { TILE_WALL_WINDOW } else { TILE_WALL };
            } else {
                // Theme-specific floor pattern so every interior has its own feel.
                let mut tile = floor;
                match theme {
                    "observatory" => {
                        let ring = (x - cx).abs() + (y - cy).abs();
                        if ring == 7 || ring == 8 {
                            tile = alt;
                        } else if rng.chance(3) {
                            tile = alt;
                        }
                    }
                    "laboratory" => {
                        if (y % 4 == 0 && x > 2 && x < w - 3) || rng.chance(4) {
                            tile = alt;
                        }
                    }
                    "archive" => {
                        if rng.chance(7) {
                            tile = alt;
                        }
                    }
                    "garden" => {
                        if (x + y) % 5 == 0 || rng.chance(5) {
                            tile = alt;
                        }
                    }
                    _ => {
                        // Stone walkway from the door towards the centre rug.
                        if (x == cx || x == cx - 1) && y >= 11 && y < h - 1 {
                            tile = alt;
                        } else if rng.chance(4) {
                            tile = alt;
                        }
                    }
                }
                tiles[idx(x, y, w)] = tile;
            }
        }
    }

    // Doorway at bottom centre + carpet strip leading up into the room.
    let door_x = w / 2; // 14
    tiles[idx(door_x, h - 1, w)] = TILE_DOORWAY;
    for y in (h - 4)..(h - 1) {
        tiles[idx(door_x, y, w)] = TILE_CARPET;
    }

    // Theme-specific rug shapes in the middle of the room.
    let mut paint = |x: i32, y: i32| {
        if in_bounds(x, y, w, h) {
            tiles[idx(x, y, w)] = TILE_CARPET;
        }
    };
    match theme {
        "archive" => {
            // Long study runner from the shelves to the door.
            for y in 5..(h - 2) {
                for x in 13..=15 {
                    paint(x, y);
                }
            }
        }
        "observatory" => {
            // Compass-cross rug under the dome.
            for y in 8..=10 {
                for x in 12..=16 {
                    paint(x, y);
                }
            }
            for y in 5..=13 {
                for x in 13..=15 {
                    paint(x, y);
                }
            }
        }
        "garden" => {
            for y in 8..=10 {
                for x in 12..=16 {
                    paint(x, y);
                }
            }
            for (x, y) in [
                (11, 7),
                (11, 8),
                (11, 9),
                (11, 10),
                (17, 7),
                (17, 8),
                (17, 9),
                (17, 10),
            ] {
                paint(x, y);
            }
        }
        "laboratory" => {
            for y in 9..=11 {
                for x in 13..=15 {
                    paint(x, y);
                }
            }
        }
        _ => {
            for y in 8..=10 {
                for x in 12..=16 {
                    paint(x, y);
                }
            }
        }
    }

    tiles
}

/// Pick up to `count` book positions on interior floor tiles with some spacing.
fn choose_book_positions(rng: &mut Rng, count: usize) -> Vec<(i32, i32)> {
    let w = REGION_WIDTH;
    let mut candidates: Vec<(i32, i32)> = Vec::new();
    for y in 2..=15 {
        for x in 2..=25 {
            if x == w / 2 && y >= 8 {
                continue;
            }
            candidates.push((x, y));
        }
    }
    // Deterministic Fisher-Yates shuffle.
    for i in (1..candidates.len()).rev() {
        let j = rng.below((i + 1) as u32) as usize;
        candidates.swap(i, j);
    }
    let mut placed: Vec<(i32, i32)> = Vec::new();
    for spacing in [2i32, 1i32] {
        for &c in &candidates {
            if placed.len() >= count {
                break;
            }
            if placed.contains(&c) {
                continue;
            }
            let too_close = placed
                .iter()
                .any(|p| (p.0 - c.0).abs() < spacing && (p.1 - c.1).abs() < spacing);
            if !too_close {
                placed.push(c);
            }
        }
        if placed.len() >= count {
            break;
        }
    }
    placed.truncate(count);
    placed
}

fn generate_interior(
    seed: u64,
    plan: &RegionPlan,
    subfolders: &[FsEntry],
    book_files: &[FsEntry],
) -> (Vec<u8>, Vec<ObjectSpec>) {
    let w = REGION_WIDTH;
    let mut tiles = generate_interior_tiles(plan.theme, seed);
    // Seed from the stable relative path (never from AUTOINCREMENT ids) so that
    // re-scanning the same root yields identical book positions.
    let mut rng = Rng::new(derive_seed(
        seed,
        &format!("region:positions:{}", plan.entry.relative_path),
    ));
    let mut objects: Vec<ObjectSpec> = Vec::new();

    // Portal at bottom-centre (on the carpet, just above the doorway).
    let door_x = w / 2;
    let portal_y = REGION_HEIGHT - 2;
    tiles[idx(door_x, portal_y, w)] = TILE_CARPET;
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type: "portal",
        name: "Exit to Overworld".to_string(),
        position_x: door_x,
        position_y: portal_y,
        interaction_type: "enter_overworld",
        subtitle: Some("Return to the plaza".to_string()),
        variant: Some(plan.theme.to_string()),
    });

    // Bookshelves / cabinets for direct subfolders (max 8, alphabetical order).
    for (i, sub) in subfolders.iter().take(MAX_BOOKSHELVES).enumerate() {
        let (sx, sy) = BOOKSHELF_SLOTS[i];
        let is_cabinet = i % 2 == 1;
        objects.push(ObjectSpec {
            linked_entry_id: Some(sub.id),
            target_region_id: None,
            object_type: if is_cabinet { "cabinet" } else { "bookshelf" },
            name: sub.name.clone(),
            position_x: sx,
            position_y: sy,
            interaction_type: "open_folder",
            subtitle: Some("Folder".to_string()),
            variant: Some(plan.theme.to_string()),
        });
    }

    // Books linked to real files (max 12).
    let book_count = book_files.len().min(MAX_BOOKS);
    let positions = choose_book_positions(&mut rng, book_count);
    for (i, file) in book_files.iter().take(book_count).enumerate() {
        let (bx, by) = positions[i];
        objects.push(ObjectSpec {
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
        });
    }

    // Empty folder sign.
    if book_files.is_empty() {
        let (sx, sy) = (door_x + 4, 9);
        objects.push(ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: "sign",
            name: "Empty folder".to_string(),
            position_x: sx,
            position_y: sy,
            interaction_type: "inspect",
            subtitle: Some(format!("{} has no files yet.", plan.entry.name)),
            variant: Some(plan.theme.to_string()),
        });
    }

    // Topic display in the main hall: one knowledge_display per building.
    // Placed high in the centre of the hall so the whole room can see it.
    let display_candidates: [(i32, i32); 10] = [
        (door_x, 3),
        (door_x, 2),
        (door_x - 2, 3),
        (door_x + 2, 3),
        (door_x - 4, 3),
        (door_x + 4, 3),
        (door_x, 4),
        (door_x - 2, 2),
        (door_x + 2, 2),
        (door_x - 3, 2),
    ];
    let mut occupied_for_display: HashSet<(i32, i32)> = objects
        .iter()
        .map(|o| (o.position_x, o.position_y))
        .collect();
    for (dx, dy) in display_candidates {
        if !in_bounds(dx, dy, w, REGION_HEIGHT)
            || occupied_for_display.contains(&(dx, dy))
            || (dx == door_x && (dy - portal_y).abs() <= 1)
        {
            continue;
        }
        let t = tiles[idx(dx, dy, w)];
        if matches!(
            t,
            TILE_WALL | TILE_WALL_WINDOW | TILE_DOORWAY | TILE_CARPET | TILE_VOID
        ) {
            continue;
        }
        occupied_for_display.insert((dx, dy));
        objects.push(ObjectSpec {
            linked_entry_id: None,
            target_region_id: None,
            object_type: "knowledge_display",
            name: "Topic Display".to_string(),
            position_x: dx,
            position_y: dy,
            interaction_type: "open_journal",
            subtitle: Some("See the topics you have found".to_string()),
            variant: Some(plan.theme.to_string()),
        });
        break;
    }

    // Theme furniture along the walls (non-structural, never on the rug,
    // door lane or existing objects).
    let themed_furniture: &[(&str, &str, &str)] = match plan.theme {
        "observatory" => &[
            (
                "lantern",
                "Star Lantern",
                "A lantern shaped like a little moon.",
            ),
            ("lantern", "Star Lantern", "It hums with a soft glow."),
            ("flower", "Moonflower", "Blooms only under the dome."),
            ("flower", "Moonflower", "Pale petals that face the sky."),
            ("rock", "Meteorite", "A cool stone from far away."),
        ],
        "laboratory" => &[
            (
                "lantern",
                "Work Lamp",
                "Bright enough for late experiments.",
            ),
            ("rock", "Mineral Sample", "A labelled specimen on a stand."),
            (
                "flower",
                "Glass Fern",
                "A fern that thrives in humid rooms.",
            ),
            (
                "bush",
                "Herb Planter",
                "Fresh herbs for the next practical.",
            ),
        ],
        "archive" => &[
            ("lantern", "Reading Lamp", "A warm lamp for quiet study."),
            (
                "bench",
                "Reading Bench",
                "A quiet seat between the shelves.",
            ),
            ("lantern", "Reading Lamp", "The wick flickers gently."),
            ("flower", "Dusty Rose", "Pressed between old pages."),
        ],
        "garden" => &[
            ("flower", "Wildflower", "A bright patch of petals."),
            ("flower", "Wildflower", "It leans towards the window."),
            ("bush", "Berry Bush", "A few ripe berries dot the leaves."),
            ("bush", "Berry Bush", "A soft green shrub."),
            ("flower", "Lavender", "The room smells faintly of it."),
            ("flower", "Daisy", "A cheerful little bloom."),
        ],
        "district" => &[
            ("bench", "Study Bench", "A seat for a quick read."),
            ("flower", "Window Box", "Flowers boxed by the pane."),
            ("lantern", "Hall Lantern", "Light for the evening crowd."),
            ("bush", "Potted Shrub", "A neat little plant."),
        ],
        _ => &[
            ("bench", "Town Bench", "A cosy spot to rest."),
            ("flower", "Garden Flower", "A homely splash of colour."),
            ("lantern", "Porch Lantern", "A welcoming amber glow."),
            ("bush", "Shrub", "Trimmed with care."),
        ],
    };
    let mut occupied: HashSet<(i32, i32)> = objects
        .iter()
        .map(|o| (o.position_x, o.position_y))
        .collect();
    let portal_pos = (door_x, REGION_HEIGHT - 2);
    let mut candidates: Vec<(i32, i32)> = Vec::new();
    for y in [
        2,
        3,
        4,
        REGION_HEIGHT - 5,
        REGION_HEIGHT - 4,
        REGION_HEIGHT - 3,
    ] {
        for x in [
            2,
            3,
            4,
            REGION_WIDTH - 5,
            REGION_WIDTH - 4,
            REGION_WIDTH - 3,
        ] {
            candidates.push((x, y));
        }
    }
    for y in [2, REGION_HEIGHT - 4] {
        for x in 5..REGION_WIDTH - 5 {
            candidates.push((x, y));
        }
    }
    let mut placed_furniture = 0usize;
    for (x, y) in candidates {
        if placed_furniture >= themed_furniture.len() {
            break;
        }
        if !in_bounds(x, y, REGION_WIDTH, REGION_HEIGHT)
            || occupied.contains(&(x, y))
            || (x == door_x || (x - door_x).abs() <= 1 && (y - REGION_HEIGHT).abs() <= 3)
        {
            continue;
        }
        if (x - portal_pos.0).abs() <= 1 && (y - portal_pos.1).abs() <= 1 {
            continue;
        }
        let t = tiles[idx(x, y, REGION_WIDTH)];
        if matches!(
            t,
            TILE_WALL | TILE_WALL_WINDOW | TILE_DOORWAY | TILE_CARPET | TILE_VOID
        ) {
            continue;
        }
        let (kind, name, subtitle) = themed_furniture[placed_furniture];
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
            variant: Some(plan.theme.to_string()),
        });
        placed_furniture += 1;
    }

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
    let mut candidates: Vec<(FsEntry, usize)> = selected_folders
        .into_iter()
        .zip(selected_counts.into_iter())
        .collect();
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
            hue,
        });
    }

    // Overworld map + objects.
    let (ow_tiles, ow_objects) = generate_overworld(seed_u, root_name, &plans);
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
        let subfolders = db::get_child_folders_conn(conn, plan.entry.id)?;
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

    let _ = (
        &plans.iter().map(|p| (&p.description, p.hue)).count(),
        PLAYER_SPAWN,
    );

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
    // Around the plaza, close to the fountain and noticeboard.
    for y in [12, 13, 15, 16, 11, 17] {
        for x in [18, 19, 17, 20, 16, 21, 15, 22, 23, 24] {
            out.push((x, y));
        }
    }
    // Fallback: scan the plaza and nearby walkable tiles.
    for y in 10..=18 {
        for x in 14..=25 {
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
}
