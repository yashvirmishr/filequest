//! Part of the deterministic world generator (split from `world.rs`).

use super::*;

/// Bump when the generated map layout should replace worlds built by older
/// versions (existing region ids and player state stay valid).
/// v8: 16 building slots (folders beyond 12 get a home too).
/// v7: bigger natural world, no square ocean border, coherent terrain.
pub(crate) const WORLD_LAYOUT_VERSION: &str = "9";

/// Key under which the current district unlock signature is stored so the
/// overworld only repaints districts when the unlocked set actually changes.
pub(crate) const DISTRICT_SIGNATURE_KEY: &str = "world_district_signature";

/// Buildings whose folder vanished are remembered here so the overworld can
/// keep a derelict shell instead of silently erasing the house.
pub(crate) const RETIRED_BUILDINGS_KEY: &str = "retired_buildings.v1";

pub(crate) const MAX_RETIRED_BUILDINGS: usize = 4;

/// One building left behind by a folder that is no longer on disk.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct RetiredBuilding {
    pub(crate) name: String,
    pub(crate) theme: String,
}

pub(crate) fn parse_retired_buildings(raw: Option<String>) -> Vec<RetiredBuilding> {
    let Some(text) = raw else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<RetiredBuilding>>(&text).unwrap_or_default()
}

pub(crate) fn load_retired_buildings_conn(conn: &Connection) -> Vec<RetiredBuilding> {
    parse_retired_buildings(
        db::get_state_conn(conn, RETIRED_BUILDINGS_KEY)
            .ok()
            .flatten(),
    )
}

pub(crate) fn save_retired_buildings_conn(
    conn: &Connection,
    list: &[RetiredBuilding],
) -> Result<(), String> {
    let json = serde_json::to_string(list)
        .map_err(|e| format!("Could not store retired buildings: {}", e))?;
    db::set_state_conn(conn, RETIRED_BUILDINGS_KEY, &json)
}

/// Remember the buildings of regions that no longer exist, and forget the ones
/// whose folder came back. Returns the list the overworld should draw.
pub(crate) fn retire_vanished_buildings_conn(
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

pub(crate) fn escape_like_pattern(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

pub(crate) fn count_all_files_conn(conn: &Connection) -> Result<usize, String> {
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
pub(crate) fn count_recalled_pieces_conn(conn: &Connection) -> Result<u32, String> {
    conn.query_row(
        "SELECT COUNT(DISTINCT entry_id) FROM recall_events WHERE correct = 1",
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u32)
    .map_err(|e| format!("Could not count recalled notes: {}", e))
}

pub(crate) fn count_files_under_path_conn(
    conn: &Connection,
    relative_path: &str,
) -> Result<usize, String> {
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

pub(crate) fn extension_counts_under_path_conn(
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
pub(crate) struct PreservedRegion {
    pub(crate) id: i64,
    pub(crate) source_entry_id: Option<i64>,
    pub(crate) source_path: Option<String>,
}

pub(crate) struct PreservedRegions {
    pub(crate) overworld_id: Option<i64>,
    /// Existing non-overworld regions ordered by id.
    pub(crate) regions: Vec<PreservedRegion>,
}

/// True when two relative folder paths are equal or one contains the other.
pub(crate) fn paths_related(a: &str, b: &str) -> bool {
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
pub(crate) fn assign_preserved_region_ids(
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
pub(crate) fn remap_player_state_conn(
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

pub(crate) fn generate_world_internal(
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

pub(crate) fn overlay_candidates() -> Vec<(i32, i32)> {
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
pub(crate) fn is_overlay_walkable_tile(t: u8) -> bool {
    !matches!(
        t,
        TILE_WATER | TILE_WALL | TILE_WALL_WINDOW | TILE_DOORWAY | TILE_CARPET | TILE_VOID
    )
}

/// Deterministic candidate tiles for an interior study desk. Side/corner tiles
/// come first so the desk never sits in the central walking lanes, and the
/// doorway column is always excluded.
pub(crate) fn interior_desk_candidates(w: i32, h: i32) -> Vec<(i32, i32)> {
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
pub(crate) fn ensure_region_study_desk(
    conn: &Connection,
    region_id: i64,
    map_id: i64,
) -> Result<(), String> {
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
