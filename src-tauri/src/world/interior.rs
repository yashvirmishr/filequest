//! Part of the deterministic world generator (split from `world.rs`).

use super::*;

pub(crate) fn interior_floor(theme: &str) -> u8 {
    match theme {
        "observatory" => TILE_STONE,
        "laboratory" => TILE_CHECKER,
        "archive" => TILE_PLANK,
        "garden" => TILE_PLANK_ALT,
        _ => TILE_PLANK,
    }
}

pub(crate) fn theme_rug(theme: &str) -> u8 {
    match theme {
        "archive" => TILE_RUG_RED,
        "observatory" | "laboratory" => TILE_RUG_TEAL,
        _ => TILE_RUG_CREAM,
    }
}

/// Deterministic slots for books in tidy shelf rows along the left and right
/// walls (3 books per row per side, alternating sides per row).
pub(crate) fn book_slots(w: i32) -> Vec<(i32, i32)> {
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

pub(crate) fn generate_interior_tiles(theme: &str, seed: u64) -> Vec<u8> {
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

pub(crate) fn generate_interior(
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
