//! Deterministic world generator.
//!
//! Every map tile and object position is derived from an FNV-1a hash of the
//! root path (+ region names) through a small splitmix64 RNG. No `rand`, no
//! `SystemTime` is used for layout, so re-scanning the same root always yields
//! the identical world.

use std::collections::HashSet;
use std::path::PathBuf;

use rusqlite::{Connection, OptionalExtension};

use crate::db::{
    self, Db,
};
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

pub const OVERWORLD_WIDTH: i32 = 40;
pub const OVERWORLD_HEIGHT: i32 = 28;
pub const REGION_WIDTH: i32 = 28;
pub const REGION_HEIGHT: i32 = 20;

pub const MAX_BUILDINGS: usize = 12;
pub const MAX_BOOKSHELVES: usize = 8;
pub const MAX_BOOKS: usize = 12;
pub const MAX_BOOK_SUBFOLDERS: usize = 3;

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
            } else if rng.chance(18) {
                tiles[idx(x, y, w)] = TILE_GRASS_ALT;
            }
        }
    }

    // 2. Pond with sand ring (never near the outer border).
    for y in (POND_CENTER.1 - POND_RY - 1)..=(POND_CENTER.1 + POND_RY + 1) {
        for x in (POND_CENTER.0 - POND_RX - 1)..=(POND_CENTER.0 + POND_RX + 1) {
            if !in_bounds(x, y, w, h) || x < 2 || y < 2 || x >= w - 2 || y >= h - 2 {
                continue;
            }
            let dx = (x - POND_CENTER.0) as f32 / (POND_RX as f32 + 0.6);
            let dy = (y - POND_CENTER.1) as f32 / (POND_RY as f32 + 0.6);
            let d = dx * dx + dy * dy;
            if d <= 1.0 {
                tiles[idx(x, y, w)] = TILE_WATER;
            } else if d <= 1.8 {
                tiles[idx(x, y, w)] = TILE_SAND;
            }
        }
    }

    // 3. Paths: L-shaped roads from every building entrance to the plaza centre.
    let building_regions: Vec<&RegionPlan> = regions.iter().take(MAX_BUILDINGS).collect();
    let center = PLAZA_CENTER;
    for (i, region) in building_regions.iter().enumerate() {
        let (bx, by) = BUILDING_SLOTS[i];
        let _ = region;
        // Vertical segment from the entrance to the plaza row.
        let (y0, y1) = if by < center.1 { (by, center.1) } else { (center.1, by) };
        for y in y0..=y1 {
            if in_bounds(bx, y, w, h) && y >= 2 && y < h - 2 {
                tiles[idx(bx, y, w)] = if rng.chance(12) { TILE_PATH_ALT } else { TILE_PATH };
            }
        }
        // Horizontal segment along the plaza row to the centre.
        let (x0, x1) = if bx < center.0 { (bx, center.0) } else { (center.0, bx) };
        for x in x0..=x1 {
            if in_bounds(x, center.1, w, h) && x >= 2 && x < w - 2 {
                tiles[idx(x, center.1, w)] = if rng.chance(12) { TILE_PATH_ALT } else { TILE_PATH };
            }
        }
    }

    // 4. Plaza (paths first so the plaza overwrites them cleanly).
    for y in PLAZA_MIN_Y..=PLAZA_MAX_Y {
        for x in PLAZA_MIN_X..=PLAZA_MAX_X {
            if in_bounds(x, y, w, h) {
                tiles[idx(x, y, w)] = if (x + y) % 2 == 0 { TILE_PATH } else { TILE_PATH_ALT };
            }
        }
    }
    // Ensure the plaza centre and spawn are walkable.
    tiles[idx(center.0, center.1, w)] = TILE_PATH;
    tiles[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)] = TILE_PATH;

    // 5. Building entrances must be path tiles.
    for i in 0..building_regions.len() {
        let (bx, by) = BUILDING_SLOTS[i];
        if in_bounds(bx, by, w, h) {
            tiles[idx(bx, by, w)] = TILE_PATH;
        }
    }

    // Occupancy set to keep decorations off roads, plaza, pond and buildings.
    let mut occupied: HashSet<(i32, i32)> = HashSet::new();
    for (x, y) in &BUILDING_SLOTS[..building_regions.len()] {
        for dx in -1..=1 {
            for dy in -2..=0 {
                occupied.insert((x + dx, y + dy));
            }
        }
    }
    for y in 0..h {
        for x in 0..w {
            let t = tiles[idx(x, y, w)];
            if t != TILE_GRASS && t != TILE_GRASS_ALT {
                occupied.insert((x, y));
            }
        }
    }

    // 6. Objects.
    let mut objects: Vec<ObjectSpec> = Vec::new();

    // Buildings.
    for (i, region) in building_regions.iter().enumerate() {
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

    // Scattered decorations (deterministic).
    let decor_kinds: [(&str, &str, &str); 6] = [
        ("tree", "Tree", "Rustles softly in the breeze."),
        ("bush", "Bush", "A tidy little shrub."),
        ("rock", "Rock", "A mossy old stone."),
        ("flower", "Flower", "A bright wildflower."),
        ("tree", "Tree", "Shades the path."),
        ("flower", "Flower", "Smells faintly of spring."),
    ];
    let mut decor_placed = 0usize;
    let mut attempts = 0usize;
    while decor_placed < 34 && attempts < 600 {
        attempts += 1;
        let x = rng.range(3, w - 4);
        let y = rng.range(3, h - 4);
        if occupied.contains(&(x, y)) {
            continue;
        }
        let t = tiles[idx(x, y, w)];
        if t != TILE_GRASS && t != TILE_GRASS_ALT {
            continue;
        }
        let kind = decor_kinds[decor_placed % decor_kinds.len()];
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
    let mut rng = Rng::new(derive_seed(seed, &format!("interior:{}", theme)));
    let mut tiles = vec![floor; (w * h) as usize];

    for y in 0..h {
        for x in 0..w {
            let border = x == 0 || y == 0 || x == w - 1 || y == h - 1;
            if border {
                let window = ((x % 5 == 2) && (y == 0 || y == h - 1))
                    || ((y % 4 == 2) && (x == 0 || x == w - 1));
                tiles[idx(x, y, w)] = if window {
                    TILE_WALL_WINDOW
                } else {
                    TILE_WALL
                };
            } else {
                // Subtle deterministic floor variation around the theme's base.
                let alt = if floor == TILE_STONE { TILE_PLANK } else { TILE_STONE };
                if rng.chance(4) {
                    tiles[idx(x, y, w)] = alt;
                }
            }
        }
    }

    // Doorway at bottom centre + carpet strip leading up into the room.
    let door_x = w / 2; // 14
    tiles[idx(door_x, h - 1, w)] = TILE_DOORWAY;
    for y in (h - 4)..(h - 1) {
        tiles[idx(door_x, y, w)] = TILE_CARPET;
    }
    // A small carpet patch in the middle of the room.
    for y in 8..=10 {
        for x in 12..=16 {
            if in_bounds(x, y, w, h) {
                tiles[idx(x, y, w)] = TILE_CARPET;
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

    (tiles, objects)
}

// ------------------------------------------------------------------ generation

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
    let seed_u = fnv1a(root_path);
    let seed = seed_u as i64;

    // Top-level folders -> regions (alphabetical).
    let top_folders = db::get_child_folders_conn(conn, root_entry_id)?;

    // Overworld region row (source_entry_id is null for the overworld per contract).
    let overworld_region_id = db::insert_region_conn(
        conn,
        root_name,
        None,
        "overworld",
        &format!(
            "The overworld of {}. Every top-level folder is a place to explore.",
            root_name
        ),
        true,
        accent_hue(root_name),
    )?;

    // Region rows for each top-level folder.
    let mut plans: Vec<RegionPlan> = Vec::new();
    for entry in top_folders {
        let (theme, suffix) = detect_theme(&entry.name);
        let display_name = format!("{} {}", entry.name, suffix);
        let description = region_description(theme, &entry.name);
        let hue = accent_hue(&entry.name);
        let region_id = db::insert_region_conn(
            conn,
            &display_name,
            Some(entry.id),
            theme,
            &description,
            false,
            hue,
        )?;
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

    // App state.
    db::set_state_conn(conn, "root_path", root_path)?;
    db::set_state_conn(conn, "root_entry_id", &root_entry_id.to_string())?;
    db::set_state_conn(conn, "world_seed", &seed.to_string())?;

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

/// Sync the dynamic world overlay (Archivist npc + virtual collection
/// cabinets) on the overworld. Idempotent: existing overlay objects are only
/// replaced when the collection set changed; non-overlay objects are never
/// touched or moved.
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
    let existing_npc = existing_overlay.iter().find(|o| o.object_type == "npc").is_some();
    let existing_cabs: Vec<Option<i64>> = existing_overlay
        .iter()
        .filter(|o| o.object_type == "cabinet_virtual")
        .map(|o| o.collection_id)
        .collect();
    let desired_ids: Vec<Option<i64>> = collections.iter().map(|c| Some(c.id)).collect();
    if existing_npc && existing_cabs == desired_ids {
        return Ok(()); // already in sync (idempotent)
    }

    let map = db::get_map_conn(conn, map_id)?;
    let walkable = |x: i32, y: i32| -> bool {
        match &map {
            Some(m) if x >= 0 && y >= 0 && x < m.width && y < m.height => {
                let t = m.tile_data[(y * m.width + x) as usize];
                !matches!(t, TILE_WATER | TILE_WALL | TILE_WALL_WINDOW | TILE_VOID)
            }
            _ => false,
        }
    };
    let mut occupied: HashSet<(i32, i32)> = objects
        .iter()
        .filter(|o| !(o.object_type == "npc" || o.object_type == "cabinet_virtual"))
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

    // Delete old overlay objects only.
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
    let _ = sync_overlay_db(db);
    let overworld_row = match db.get_overworld_region()? {
        Some(r) => r,
        None => return Ok(None),
    };
    let overworld = build_region_detail(db, &overworld_row)?;
    let regions = db.list_regions()?;
    let root_files = db.get_child_files(root_entry_id)?;
    let root_entry = db.get_entry(root_entry_id)?;
    let root_name = root_entry
        .map(|e| e.name)
        .unwrap_or_else(|| crate::scanner::root_display_name(std::path::Path::new(&root_path)));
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
