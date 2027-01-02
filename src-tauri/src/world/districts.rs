//! Part of the deterministic world generator (split from `world.rs`).

use super::*;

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

pub(crate) fn district_object(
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
pub(crate) fn apply_district_plot(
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
                locked_district_tile(def.biome, &mut rng)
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

pub(crate) fn apply_district_plots(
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
