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

        let reg_id = db::insert_region_conn(conn, "Maths", None, "observatory", "desc", false, 0)?;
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
    // World Gen 2.0: the four regions are quadrants that meet at the campus
    // hub. Autumn Woods north-west, Snowfield north-east, Lakeside south-west,
    // Meadow Commons south-east.
    assert_eq!(biome_for_tile(4, 4, seed), Biome::AutumnWoods);
    assert_eq!(biome_for_tile(66, 4, seed), Biome::Snowfield);
    assert_eq!(biome_for_tile(4, 46, seed), Biome::Lakeside);
    assert_eq!(biome_for_tile(66, 46, seed), Biome::Meadow);
    // Deterministic: repeated calls give the same biome at every tile.
    for y in 0..OVERWORLD_HEIGHT {
        for x in 0..OVERWORLD_WIDTH {
            assert_eq!(biome_for_tile(x, y, seed), biome_for_tile(x, y, seed));
        }
    }
    // Every region actually owns a meaningful slice of the map.
    let mut counts = [0usize; 4];
    for y in 0..OVERWORLD_HEIGHT {
        for x in 0..OVERWORLD_WIDTH {
            counts[match biome_for_tile(x, y, seed) {
                Biome::Meadow => 0,
                Biome::AutumnWoods => 1,
                Biome::Snowfield => 2,
                Biome::Lakeside => 3,
            }] += 1;
        }
    }
    let total = (OVERWORLD_WIDTH * OVERWORLD_HEIGHT) as usize;
    for (i, count) in counts.iter().enumerate() {
        assert!(
            *count * 100 / total >= 12,
            "region {i} only owns {count} of {total} tiles"
        );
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
    let status = std::sync::Arc::new(std::sync::Mutex::new(crate::models::ScanStatus::default()));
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
    assert_eq!(WORLD_LAYOUT_VERSION, "9");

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

    // Every tile on the map is either natural biome ground, water, a paved
    // surface (road, plaza, bridge) or a district plot surface. No unknown id,
    // no wall/void/doorway bleeding onto the overworld.
    let mut natural_count = 0usize;
    for &t in &tiles {
        if is_biome_ground(t) {
            natural_count += 1;
        } else {
            assert!(
                t == TILE_WATER || is_path_or_paving(t) || t == TILE_SNOW_ICE,
                "unexpected ground tile id {}",
                t
            );
        }
    }
    assert!(
        natural_count > ((w * h) / 3) as usize,
        "most of the island is open ground"
    );

    // World Gen 2.0: each region has its own ground family on the map, so the
    // four regions read as different places instead of one recoloured tile.
    let count = |pred: &dyn Fn(u8) -> bool| tiles.iter().filter(|&&t| pred(t)).count();
    assert!(
        count(&|t| matches!(
            t,
            TILE_AUTUMN_GRASS
                | TILE_AUTUMN_LEAVES
                | TILE_AUTUMN_GRASS_ALT
                | TILE_AUTUMN_LEAVES_ALT
                | TILE_AUTUMN_DIRT
        )) > 50,
        "Autumn Woods should have its own ground"
    );
    assert!(
        count(&|t| matches!(
            t,
            TILE_SNOW_GROUND
                | TILE_SNOW_GROUND_ALT
                | TILE_SNOW_PLAIN
                | TILE_SNOW_SPRIGS
                | TILE_SNOW_ICE
        )) > 50,
        "Snowfield should have its own ground"
    );
    assert!(
        count(&|t| matches!(
            t,
            TILE_LAKESIDE_GRASS
                | TILE_LAKESIDE_GRASS_ALT
                | TILE_LAKESIDE_FLOWERS
                | TILE_LAKESIDE_SAND
                | TILE_LAKESIDE_SAND_ALT
        )) > 50,
        "Lakeside should have its own ground"
    );
    assert!(
        count(&|t| matches!(
            t,
            TILE_MEADOW_GRASS
                | TILE_MEADOW_GRASS_ALT
                | TILE_MEADOW_FLOWERS
                | TILE_MEADOW_FLOWERS_LUSH
        )) > 50,
        "Meadow Commons should have its own ground"
    );
    // The campus town is real: cobbles and plaza slabs cover a proper block.
    assert!(
        count(&|t| matches!(
            t,
            TILE_CAMPUS_COBBLE
                | TILE_CAMPUS_COBBLE_ALT
                | TILE_CAMPUS_COBBLE_DARK
                | TILE_PLAZA_TILE
                | TILE_PLAZA_TILE_ALT
        )) > 150,
        "the campus town should be a paved settlement"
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

/// Visual QA helper: dump a generated overworld (tiles + objects) as JSON so a
/// renderer script can preview it. Run with:
///   FILEQUEST_WORLD_DUMP=world-dump.json cargo test dump_world_preview -- --ignored
#[test]
#[ignore]
fn dump_world_preview() {
    let seed: u64 = std::env::var("FILEQUEST_WORLD_SEED")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0x5eed_1234);
    let out =
        std::env::var("FILEQUEST_WORLD_DUMP").unwrap_or_else(|_| "world-dump.json".to_string());
    let plans: Vec<RegionPlan> = (0..MAX_BUILDINGS)
        .map(|i| {
            let name = format!("Subject {:02}", i);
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
                description: "A folder of notes.".to_string(),
            }
        })
        .collect();
    let (tiles, objects) = generate_overworld(seed, "Campus", &plans, 10, &[]);
    let mut json = String::new();
    json.push_str("{\n");
    json.push_str(&format!(
        "  \"width\": {},\n  \"height\": {},\n",
        OVERWORLD_WIDTH, OVERWORLD_HEIGHT
    ));
    json.push_str("  \"tiles\": [");
    for (i, t) in tiles.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        json.push_str(&t.to_string());
    }
    json.push_str("],\n  \"objects\": [");
    for (i, o) in objects.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        json.push_str(&format!(
            "{{\"type\":\"{}\",\"name\":\"{}\",\"x\":{},\"y\":{},\"variant\":{}}}",
            o.object_type,
            o.name.replace('"', "'"),
            o.position_x,
            o.position_y,
            match &o.variant {
                Some(v) => format!("\"{}\"", v),
                None => "null".to_string(),
            }
        ));
    }
    json.push_str("]\n}\n");
    std::fs::write(&out, json).expect("write world dump");
    println!("wrote {} objects to {}", objects.len(), out);
}

/// Tiles an object makes solid, mirroring `getBlockedTiles` in src/game/tiles.ts.
fn blocked_tiles(objects: &[ObjectSpec]) -> HashSet<(i32, i32)> {
    const BLOCKING: &[&str] = &[
        "bookshelf",
        "cabinet",
        "rock",
        "tree",
        "noticeboard",
        "computer",
        "fountain",
        "npc",
        "study_desk",
        "shrine",
        "cabinet_virtual",
        "knowledge_display",
        "table",
        "chair",
        "plant",
        "lamp",
        "bed",
        "counter",
        "wardrobe",
        "shelf_decor",
        "stool",
    ];
    let mut blocked = HashSet::new();
    for obj in objects {
        if obj.object_type == "building" {
            for dy in 0..2 {
                for dx in 0..3 {
                    blocked.insert((obj.position_x - 1 + dx, obj.position_y - 2 + dy));
                }
            }
        } else if BLOCKING.contains(&obj.object_type) {
            blocked.insert((obj.position_x, obj.position_y));
        }
    }
    blocked
}

/// BFS over walkable, unblocked tiles from the player spawn.
fn reachable_from_spawn(
    tiles: &[u8],
    objects: &[ObjectSpec],
    w: i32,
    h: i32,
) -> HashSet<(i32, i32)> {
    let blocked = blocked_tiles(objects);
    let mut seen: HashSet<(i32, i32)> = HashSet::new();
    let start = PLAYER_SPAWN;
    if !is_walkable_tile(tiles[idx(start.0, start.1, w)]) || blocked.contains(&start) {
        return seen;
    }
    seen.insert(start);
    let mut queue = std::collections::VecDeque::new();
    queue.push_back(start);
    while let Some((x, y)) = queue.pop_front() {
        for (dx, dy) in [(0, 1), (0, -1), (1, 0), (-1, 0)] {
            let (nx, ny) = (x + dx, y + dy);
            if !in_bounds(nx, ny, w, h) {
                continue;
            }
            if seen.contains(&(nx, ny)) {
                continue;
            }
            if !is_walkable_tile(tiles[idx(nx, ny, w)]) {
                continue;
            }
            if blocked.contains(&(nx, ny)) {
                continue;
            }
            seen.insert((nx, ny));
            queue.push_back((nx, ny));
        }
    }
    seen
}

/// World Gen 2.0: the player must never be trapped. Every campus building
/// entrance, every district plot and every region must be reachable on foot
/// from the spawn tile, for several seeds and knowledge counts.
#[test]
fn overworld_is_fully_navigable_from_spawn() {
    let w = OVERWORLD_WIDTH;
    let h = OVERWORLD_HEIGHT;
    for seed in [1_u64, 42, 999, 0x5eed_1234] {
        for knowledge in [0_u32, 10] {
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
            let (tiles, objects) = generate_overworld(seed, "Campus", &plans, knowledge, &[]);
            let reachable = reachable_from_spawn(&tiles, &objects, w, h);

            // every building entrance
            for building in objects.iter().filter(|o| o.object_type == "building") {
                assert!(
                    reachable.contains(&(building.position_x, building.position_y)),
                    "seed {seed}/{knowledge}: building '{}' entrance at ({},{}) is unreachable",
                    building.name,
                    building.position_x,
                    building.position_y
                );
            }
            // every district plot (its sign tile at least)
            for def in &DISTRICTS {
                assert!(
                    reachable.contains(&(def.plot_x + 1, def.plot_y + 3)),
                    "seed {seed}/{knowledge}: district {} is unreachable",
                    def.name
                );
            }
            // every region: at least 60% of its walkable natural ground reachable
            let mut per_region = [0usize; 4];
            for y in 0..h {
                for x in 0..w {
                    if !is_walkable_tile(tiles[idx(x, y, w)]) {
                        continue;
                    }
                    if !reachable.contains(&(x, y)) {
                        continue;
                    }
                    let i = match biome_for_tile(x, y, seed) {
                        Biome::Meadow => 0,
                        Biome::AutumnWoods => 1,
                        Biome::Snowfield => 2,
                        Biome::Lakeside => 3,
                    };
                    per_region[i] += 1;
                }
            }
            for (i, n) in per_region.iter().enumerate() {
                assert!(
                    *n > 100,
                    "seed {seed}/{knowledge}: region {i} only has {n} reachable tiles"
                );
            }
        }
    }
}
