//! Part of the deterministic world generator (split from `world.rs`).
//!
//! World Gen 2.0 overworld pipeline. The map is built in ordered stages:
//!
//! 1. **Coast + biome ground** — organic coastline, sand ring, then the ground
//!    tile family of whichever region the tile belongs to.
//! 2. **Water** — the Lakeside lake, the Snowfield frozen lake, a meadow pond
//!    and a river that drains the frozen lake down to the southern coast.
//! 3. **Campus Town** — a cobbled town ground around the hub, the paved
//!    central plaza and the inlaid streets that connect the buildings.
//! 4. **District plots** — the four knowledge-gated plots (fixed coordinates).
//! 5. **Buildings + streets** — the 16 campus building slots and the streets
//!    that tie each entrance to the plaza.
//! 6. **Regional trails** — one winding trail from the plaza to each district,
//!    bridged wherever it crosses the river.
//! 7. **Landmarks and props** — biome vegetation, flowers, rocks, lanterns,
//!    signage and the hand-placed landmark set for each region.
//!
//! Every stage draws from its own seeded `Rng`, so the same root path always
//! produces byte-identical output.

use super::*;

pub(crate) fn generate_overworld(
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

    paint_terrain(&mut tiles, w, h, seed);
    paint_water(&mut tiles, w, h, seed);
    paint_campus(&mut tiles, w, h, seed);

    // ---------------------------------------------------------------- reserved
    // Everything that is not natural ground is reserved so later dressing never
    // paints over water, beaches, paving or the plaza.
    let mut occupied: HashSet<(i32, i32)> = HashSet::new();
    for y in 0..h {
        for x in 0..w {
            if !is_natural_ground(tiles[idx(x, y, w)]) {
                occupied.insert((x, y));
            }
        }
    }

    // ------------------------------------------------------- 4. district plots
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

    // ---------------------------------------------------- 5. buildings + slots
    let building_count = regions.len().min(MAX_BUILDINGS);
    let derelict_count = retired
        .len()
        .min(MAX_RETIRED_BUILDINGS)
        .min(MAX_BUILDINGS - building_count);
    let slot_count = building_count + derelict_count;
    let derelict_slots = &BUILDING_SLOTS[building_count..building_count + derelict_count];

    // Reserve the 3x3 footprint of every occupied slot (the bottom row stays
    // walkable: it holds the entrance tile the player stands on).
    let mut footprint: HashSet<(i32, i32)> = HashSet::new();
    for &(bx, by) in &BUILDING_SLOTS[..slot_count] {
        for dx in -1..=1 {
            for dy in -2..=0 {
                footprint.insert((bx + dx, by + dy));
                occupied.insert((bx + dx, by + dy));
            }
        }
        // The entrance tile itself is always paved and walkable.
        if in_bounds(bx, by, w, h) {
            tiles[idx(bx, by, w)] = TILE_PLAZA_TILE;
        }
    }

    // Inlaid campus streets from every entrance back to the plaza.
    for &(bx, by) in &BUILDING_SLOTS[..slot_count] {
        let tx = bx.clamp(PLAZA_MIN_X, PLAZA_MAX_X);
        let ty = by.clamp(PLAZA_MIN_Y, PLAZA_MAX_Y);
        paint_street(&mut tiles, w, h, (bx, by), (tx, ty), &footprint, &mut rng);
    }

    // ------------------------------------------------------- 6. regional trails
    // One trail from the plaza out to each knowledge district, so every region
    // is reachable on foot and the river gets a bridge wherever a trail crosses.
    for def in &DISTRICTS {
        let target = nearest_plot_tile(def, PLAZA_CENTER);
        let origin = plaza_exit_toward(target, PLAZA_CENTER);
        paint_trail(&mut tiles, w, h, origin, target, seed, &mut rng);
    }
    // A second trail out to the Lakeside pavilion so the shoreline is walkable.
    paint_trail(
        &mut tiles,
        w,
        h,
        plaza_exit_toward(LAKE_CENTER, PLAZA_CENTER),
        (LAKE_CENTER.0, LAKE_CENTER.1 - LAKE_RY - 2),
        seed,
        &mut rng,
    );

    // Re-derive the reserved set: trails just turned natural ground into paths.
    for y in 0..h {
        for x in 0..w {
            if !is_natural_ground(tiles[idx(x, y, w)]) {
                occupied.insert((x, y));
            }
        }
    }

    // ------------------------------------------------------------------ objects
    let mut objects: Vec<ObjectSpec> = Vec::new();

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

    // A readable signpost beside each campus building describing the folder.
    for (i, region) in regions.iter().take(building_count).enumerate() {
        let (bx, by) = BUILDING_SLOTS[i];
        for (sx, sy) in [
            (bx + 2, by),
            (bx - 2, by),
            (bx + 2, by - 1),
            (bx - 2, by - 1),
        ] {
            if !in_bounds(sx, sy, w, h) || footprint.contains(&(sx, sy)) {
                continue;
            }
            if !is_natural_ground(tiles[idx(sx, sy, w)]) {
                continue;
            }
            push_object(
                &mut objects,
                "sign",
                format!("Signpost: {}", region.display_name),
                sx,
                sy,
                "inspect",
                &region.description,
                Some("signpost"),
            );
            break;
        }
    }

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

    // ---- Campus plaza fixtures ------------------------------------------------
    push_object(
        &mut objects,
        "fountain",
        "Fountain",
        PLAZA_CENTER.0,
        PLAZA_CENTER.1,
        "inspect",
        "The heart of the plaza",
        Some("fountain"),
    );
    push_object(
        &mut objects,
        "noticeboard",
        "Noticeboard",
        PLAZA_MIN_X + 2,
        PLAZA_MIN_Y + 1,
        "open_noticeboard",
        "Recent and root files",
        Some("notice_board"),
    );
    push_object(
        &mut objects,
        "computer",
        "Search Terminal",
        PLAZA_MAX_X - 1,
        PLAZA_MIN_Y + 1,
        "open_search",
        "Search your library",
        None,
    );
    push_object(
        &mut objects,
        "sign",
        format!("{} Central Archive", root_name),
        PLAZA_MIN_X + 2,
        PLAZA_MAX_Y - 1,
        "inspect",
        "Every folder becomes a region of this world",
        Some("signpost"),
    );
    for (bx, by) in [
        (PLAZA_MIN_X + 4, PLAZA_MAX_Y - 1),
        (PLAZA_MAX_X - 3, PLAZA_MAX_Y - 1),
    ] {
        push_object(
            &mut objects,
            "bench",
            "Bench",
            bx,
            by,
            "inspect",
            "A good spot to rest",
            Some("bench"),
        );
    }
    // Lanterns on the plaza corners plus midpoints along each edge.
    for (lx, ly) in [
        (PLAZA_MIN_X, PLAZA_MIN_Y),
        (PLAZA_MAX_X, PLAZA_MIN_Y),
        (PLAZA_MIN_X, PLAZA_MAX_Y),
        (PLAZA_MAX_X, PLAZA_MAX_Y),
        (PLAZA_CENTER.0, PLAZA_MIN_Y),
        (PLAZA_CENTER.0, PLAZA_MAX_Y),
    ] {
        push_object(
            &mut objects,
            "lantern",
            "Lantern",
            lx,
            ly,
            "inspect",
            "Warm amber light",
            Some("lamp_post"),
        );
    }
    // Campus furniture around the plaza rim.
    for (fx, fy, prop, name, sub) in [
        (
            PLAZA_MAX_X,
            PLAZA_MAX_Y - 3,
            "stall_market",
            "Market Stall",
            "A student stall beside the plaza",
        ),
        (
            PLAZA_MIN_X + 1,
            PLAZA_CENTER.1,
            "well",
            "Old Well",
            "The campus well, still full",
        ),
        (
            PLAZA_MAX_X - 1,
            PLAZA_MAX_Y - 1,
            "planter_flowers",
            "Plaza Planter",
            "Flowers in a stone border",
        ),
        (
            PLAZA_MIN_X,
            PLAZA_MIN_Y + 3,
            "planter_flowers",
            "Plaza Planter",
            "Flowers in a stone border",
        ),
    ] {
        push_object(
            &mut objects,
            "plant",
            name,
            fx,
            fy,
            "inspect",
            sub,
            Some(prop),
        );
    }

    objects.extend(district_objects);

    // ---- Regional landmarks ---------------------------------------------------
    place_landmarks(&mut objects, &mut occupied, tiles.as_slice(), w, h);

    // ---- Biome props (trees, bushes, flowers, rocks) --------------------------
    place_props(
        &mut objects,
        &mut occupied,
        tiles.as_slice(),
        seed,
        w,
        h,
        &mut rng,
    );

    (tiles, objects)
}

// ---------------------------------------------------------------------------
// Stage 1 — terrain
// ---------------------------------------------------------------------------

fn paint_terrain(tiles: &mut [u8], w: i32, h: i32, seed: u64) {
    for y in 0..h {
        for x in 0..w {
            let d = edge_distance(x, y, w, h);
            let shore = coast_threshold(seed, x, y);
            let i = idx(x, y, w);
            if d < 1.0 || d < shore {
                tiles[i] = TILE_WATER;
            } else if d < shore + 1.4 {
                let biome = biome_for_tile(x, y, seed);
                tiles[i] = match biome_shore_tile(biome) {
                    TILE_LAKESIDE_SAND => TILE_LAKESIDE_SAND_ALT,
                    other => other,
                };
            } else {
                let biome = biome_for_tile(x, y, seed);
                tiles[i] = biome_ground_tile(biome, seed, x, y);
            }
        }
    }
    // The outer ring is always water so the player can never reach the canvas edge.
    for x in 0..w {
        tiles[idx(x, 0, w)] = TILE_WATER;
        tiles[idx(x, h - 1, w)] = TILE_WATER;
    }
    for y in 0..h {
        tiles[idx(0, y, w)] = TILE_WATER;
        tiles[idx(w - 1, y, w)] = TILE_WATER;
    }
}

// ---------------------------------------------------------------------------
// Stage 2 — water
// ---------------------------------------------------------------------------

fn paint_water(tiles: &mut [u8], w: i32, h: i32, seed: u64) {
    // The Lakeside lake: a wide organic basin with a sand bank.
    paint_water_body(
        tiles,
        w,
        h,
        seed,
        "lake",
        LAKE_CENTER,
        LAKE_RX,
        LAKE_RY,
        TILE_WATER,
        TILE_LAKESIDE_SAND,
        TILE_LAKESIDE_SAND_ALT,
    );
    // The Snowfield frozen lake: walkable ice ringed with packed snow.
    paint_water_body(
        tiles,
        w,
        h,
        seed,
        "frozen-lake",
        FROZEN_LAKE_CENTER,
        FROZEN_LAKE_RX,
        FROZEN_LAKE_RY,
        TILE_SNOW_ICE,
        TILE_SNOW_PLAIN,
        TILE_SNOW_PLAIN,
    );
    // A small meadow pond.
    paint_water_body(
        tiles,
        w,
        h,
        seed,
        "pond",
        POND_CENTER,
        POND_RX,
        POND_RY,
        TILE_WATER,
        TILE_MEADOW_DIRT,
        TILE_MEADOW_DIRT_ALT,
    );
    paint_river(tiles, w, h, seed);
}

/// An organic ellipse of water (or ice) with a themed shoreline ring.
#[allow(clippy::too_many_arguments)]
fn paint_water_body(
    tiles: &mut [u8],
    w: i32,
    h: i32,
    seed: u64,
    tag: &str,
    center: (i32, i32),
    rx: i32,
    ry: i32,
    water: u8,
    shore_a: u8,
    shore_b: u8,
) {
    let (cx, cy) = center;
    for y in (cy - ry - 3)..=(cy + ry + 3) {
        for x in (cx - rx - 3)..=(cx + rx + 3) {
            if !in_bounds(x, y, w, h) {
                continue;
            }
            let dx = (x - cx) as f32 / (rx as f32 + 0.6);
            let dy = (y - cy) as f32 / (ry as f32 + 0.6);
            let wobble = (value_noise(seed, tag, x, y, 2.8) - 0.5) * 0.5;
            let d = dx * dx + dy * dy + wobble;
            let i = idx(x, y, w);
            if d <= 1.0 {
                tiles[i] = water;
            } else if d <= 1.42 && tiles[i] != water {
                tiles[i] = if (x + y) % 2 == 0 { shore_a } else { shore_b };
            }
        }
    }
}

/// A river that drains the frozen lake down to the southern coast.
fn paint_river(tiles: &mut [u8], w: i32, h: i32, seed: u64) {
    let start_y = FROZEN_LAKE_CENTER.1 + FROZEN_LAKE_RY;
    for y in start_y..h {
        let t = (y - start_y) as f32 / (h - start_y) as f32;
        let base = 57.0 + 9.0 * t;
        let wobble = (value_noise(seed, "river", 0, y, 6.0) - 0.5) * 9.0;
        let cx = (base + wobble).round() as i32;
        let half = if value_noise(seed, "river-width", 0, y, 5.0) > 0.55 {
            1
        } else {
            0
        };
        for dx in (0..=half + 1).rev() {
            let x = cx - dx + 1;
            if !in_bounds(x, y, w, h) {
                continue;
            }
            let i = idx(x, y, w);
            if tiles[i] != TILE_WATER {
                tiles[i] = TILE_WATER;
            }
        }
        // A thin shore on both banks so the water reads as a river, not a seam.
        for bx in [cx - half - 1, cx + 2] {
            if !in_bounds(bx, y, w, h) {
                continue;
            }
            let i = idx(bx, y, w);
            if tiles[i] == TILE_WATER || !is_natural_ground(tiles[i]) {
                continue;
            }
            let biome = biome_for_tile(bx, y, seed);
            tiles[i] = match biome_shore_tile(biome) {
                TILE_LAKESIDE_SAND => TILE_LAKESIDE_SAND_ALT,
                other => other,
            };
        }
    }
}

// ---------------------------------------------------------------------------
// Stage 3 — the campus town
// ---------------------------------------------------------------------------

fn paint_campus(tiles: &mut [u8], w: i32, h: i32, seed: u64) {
    // Cobbled town ground inside the organic campus footprint, with a few
    // green pockets left as lawns and courtyards.
    for y in 0..h {
        for x in 0..w {
            if !is_campus_tile(x, y, seed) {
                continue;
            }
            let i = idx(x, y, w);
            if !is_natural_ground(tiles[i]) {
                continue;
            }
            let lawn = value_noise(seed, "campus-lawn", x, y, 4.0);
            let grain = value_noise(seed, "campus-grain", x, y, 1.8);
            tiles[i] = if lawn > 0.76 {
                // A garden lawn pocket.
                if grain > 0.55 {
                    TILE_MEADOW_FLOWERS
                } else {
                    TILE_MEADOW_GRASS_ALT
                }
            } else if grain > 0.6 {
                TILE_CAMPUS_COBBLE_ALT
            } else {
                TILE_CAMPUS_COBBLE
            };
        }
    }

    // The paved central plaza: a two-tile checkerboard of plaza slabs.
    for y in PLAZA_MIN_Y..=PLAZA_MAX_Y {
        for x in PLAZA_MIN_X..=PLAZA_MAX_X {
            if !in_bounds(x, y, w, h) {
                continue;
            }
            let i = idx(x, y, w);
            let edge = x == PLAZA_MIN_X || x == PLAZA_MAX_X || y == PLAZA_MIN_Y || y == PLAZA_MAX_Y;
            tiles[i] = if edge {
                TILE_CAMPUS_COBBLE_ALT
            } else if ((x / 2) + (y / 2)) % 2 == 0 {
                TILE_PLAZA_TILE
            } else {
                TILE_PLAZA_TILE_ALT
            };
        }
    }
    // A 5x5 inlaid court around the fountain.
    for dy in -2..=2 {
        for dx in -2..=2 {
            let x = PLAZA_CENTER.0 + dx;
            let y = PLAZA_CENTER.1 + dy;
            if !in_bounds(x, y, w, h) {
                continue;
            }
            if dx.abs() == 2 || dy.abs() == 2 {
                tiles[idx(x, y, w)] = TILE_CAMPUS_COBBLE_DARK;
            }
        }
    }
    for (ax, ay) in [PLAYER_SPAWN, PLAZA_CENTER] {
        if in_bounds(ax, ay, w, h) {
            tiles[idx(ax, ay, w)] = TILE_PLAZA_TILE;
        }
    }
}

/// Paint a 1-tile inlaid street between two points without crossing building
/// footprints. The path runs along the longer axis first, then cuts across.
fn paint_street(
    tiles: &mut [u8],
    w: i32,
    h: i32,
    from: (i32, i32),
    to: (i32, i32),
    footprint: &HashSet<(i32, i32)>,
    rng: &mut Rng,
) {
    let (x0, y0) = from;
    let (x1, y1) = to;
    let mut paints: Vec<(i32, i32)> = Vec::new();
    for x in x0.min(x1)..=x0.max(x1) {
        paints.push((x, y0));
    }
    for y in y0.min(y1)..=y0.max(y1) {
        paints.push((x1, y));
    }
    for (px, py) in paints {
        if !in_bounds(px, py, w, h) {
            continue;
        }
        if footprint.contains(&(px, py)) {
            continue;
        }
        let i = idx(px, py, w);
        if !is_walkable_tile(tiles[i]) {
            continue;
        }
        tiles[i] = campus_street_tile(rng);
    }
}

// ---------------------------------------------------------------------------
// Stage 6 — regional trails
// ---------------------------------------------------------------------------

/// The point on the plaza rim nearest a target tile.
fn plaza_exit_toward(target: (i32, i32), center: (i32, i32)) -> (i32, i32) {
    let dx = target.0 - center.0;
    let dy = target.1 - center.1;
    if dx.abs() >= dy.abs() {
        if dx >= 0 {
            (PLAZA_MAX_X, center.1.clamp(PLAZA_MIN_Y, PLAZA_MAX_Y))
        } else {
            (PLAZA_MIN_X, center.1.clamp(PLAZA_MIN_Y, PLAZA_MAX_Y))
        }
    } else if dy >= 0 {
        (center.0.clamp(PLAZA_MIN_X, PLAZA_MAX_X), PLAZA_MAX_Y)
    } else {
        (center.0.clamp(PLAZA_MIN_X, PLAZA_MAX_X), PLAZA_MIN_Y)
    }
}

/// The tile of a district plot closest to a point (the plot edge the trail ends on).
fn nearest_plot_tile(def: &DistrictDef, toward: (i32, i32)) -> (i32, i32) {
    let tx = toward.0.clamp(def.plot_x, def.plot_x + def.plot_w - 1);
    let ty = toward.1.clamp(def.plot_y, def.plot_y + def.plot_h - 1);
    (tx, ty)
}

/// True when a tile lies inside one of the knowledge district plots.
fn in_any_district_plot(x: i32, y: i32) -> bool {
    DISTRICTS.iter().any(|d| {
        x >= d.plot_x && x < d.plot_x + d.plot_w && y >= d.plot_y && y < d.plot_y + d.plot_h
    })
}

/// A winding regional trail: natural ground becomes the biome's road tile and
/// any water it crosses becomes a bridge, so both banks stay connected.
fn paint_trail(
    tiles: &mut [u8],
    w: i32,
    h: i32,
    from: (i32, i32),
    to: (i32, i32),
    seed: u64,
    rng: &mut Rng,
) {
    let (x0, y0) = from;
    let (x1, y1) = to;

    let mut paints: Vec<(i32, i32, bool)> = Vec::new();
    if (x1 - x0).abs() >= (y1 - y0).abs() {
        let step = if x1 >= x0 { 1 } else { -1 };
        let mut x = x0;
        loop {
            let wob = (value_noise(seed, "trail-v", x, y0, 5.0) - 0.5) * 2.4;
            paints.push((x, (y0 as f32 + wob).round() as i32, true));
            if x == x1 {
                break;
            }
            x += step;
        }
        let step = if y1 >= y0 { 1 } else { -1 };
        let mut y = y0;
        loop {
            paints.push((x1, y, false));
            if y == y1 {
                break;
            }
            y += step;
        }
    } else {
        let step = if y1 >= y0 { 1 } else { -1 };
        let mut y = y0;
        loop {
            let wob = (value_noise(seed, "trail-h", x0, y, 5.0) - 0.5) * 2.4;
            paints.push(((x0 as f32 + wob).round() as i32, y, false));
            if y == y1 {
                break;
            }
            y += step;
        }
        let step = if x1 >= x0 { 1 } else { -1 };
        let mut x = x0;
        loop {
            paints.push((x, y1, true));
            if x == x1 {
                break;
            }
            x += step;
        }
    }

    for (px, py, horizontal) in paints {
        if !in_bounds(px, py, w, h) {
            continue;
        }
        // A district plot keeps its own surface: the trail ends at its edge so
        // the plot looks identical whether it was painted by a fresh
        // generation or re-painted by `sync_district_plots`.
        if in_any_district_plot(px, py) {
            continue;
        }
        let i = idx(px, py, w);
        let current = tiles[i];
        if current == TILE_WATER {
            // Bridges match the direction the trail is running.
            tiles[i] = if horizontal {
                TILE_BRIDGE_H
            } else {
                TILE_BRIDGE_V
            };
        } else if is_natural_ground(current) {
            let biome = biome_for_tile(px, py, seed);
            tiles[i] = biome_path_tile(biome, rng);
        }
    }
}

// ---------------------------------------------------------------------------
// Stage 7 — landmarks and props
// ---------------------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
fn push_object(
    objects: &mut Vec<ObjectSpec>,
    object_type: &'static str,
    name: impl Into<String>,
    x: i32,
    y: i32,
    interaction_type: &'static str,
    subtitle: &str,
    prop: Option<&str>,
) {
    objects.push(ObjectSpec {
        linked_entry_id: None,
        target_region_id: None,
        object_type,
        name: name.into(),
        position_x: x,
        position_y: y,
        interaction_type,
        subtitle: Some(subtitle.to_string()),
        variant: prop.map(|p| p.to_string()),
    });
}

/// Find the nearest free natural-ground tile to an anchor, searching rings
/// outwards. Deterministic: rings are scanned in a fixed order.
fn nearest_free_ground(
    tiles: &[u8],
    occupied: &HashSet<(i32, i32)>,
    w: i32,
    h: i32,
    cx: i32,
    cy: i32,
    radius: i32,
) -> Option<(i32, i32)> {
    for r in 0..=radius {
        for dy in -r..=r {
            for dx in -r..=r {
                if dx.abs() != r && dy.abs() != r {
                    continue;
                }
                let x = cx + dx;
                let y = cy + dy;
                if !in_bounds(x, y, w, h) || occupied.contains(&(x, y)) {
                    continue;
                }
                if is_natural_ground(tiles[idx(x, y, w)]) {
                    return Some((x, y));
                }
            }
        }
    }
    None
}

/// One hand-placed landmark set per region, plus the campus gates.
#[allow(clippy::too_many_arguments)]
fn place_landmarks(
    objects: &mut Vec<ObjectSpec>,
    occupied: &mut HashSet<(i32, i32)>,
    tiles: &[u8],
    w: i32,
    h: i32,
) {
    // (anchor x, anchor y, object type, name, prop, subtitle)
    let all: &[(i32, i32, &'static str, &str, &str, &str)] = &[
        // ---- Lakeside: pavilion on the lake's north shore --------------------
        (
            LAKE_CENTER.0 + LAKE_RX - 1,
            LAKE_CENTER.1 - LAKE_RY - 2,
            "fountain",
            "Lakeside Pavilion",
            "gazebo_lake",
            "A wooden pavilion with a wide view over the water.",
        ),
        (
            LAKE_CENTER.0 - LAKE_RX + 1,
            LAKE_CENTER.1 - LAKE_RY - 1,
            "bench",
            "Lakeside Bench",
            "bench_lake",
            "A quiet place to watch the water.",
        ),
        // ---- Snowfield: a statue over the frozen lake ------------------------
        (
            FROZEN_LAKE_CENTER.0,
            FROZEN_LAKE_CENTER.1 - FROZEN_LAKE_RY - 2,
            "fountain",
            "Frost Monument",
            "fountain_frozen",
            "A frozen memorial at the top of the valley.",
        ),
        (
            FROZEN_LAKE_CENTER.0 + FROZEN_LAKE_RX + 1,
            FROZEN_LAKE_CENTER.1,
            "plant",
            "Snowman",
            "snowman",
            "Somebody still keeps an eye on the snow.",
        ),
        // ---- Autumn Woods: hidden ruins and a woodland shrine ---------------
        (
            DISTRICTS[1].plot_x + 8,
            DISTRICTS[1].plot_y + 3,
            "rock",
            "Woodland Ruins",
            "ruin_stone",
            "Half-buried stones from the old grove.",
        ),
        (
            DISTRICTS[1].plot_x + 6,
            DISTRICTS[1].plot_y + 7,
            "lantern",
            "Grove Lantern",
            "lantern_warm",
            "Amber light between the trunks.",
        ),
        // ---- Meadow Commons: an open pavilion and an old well ---------------
        (
            DISTRICTS[0].plot_x + 4,
            DISTRICTS[0].plot_y + 8,
            "fountain",
            "Meadow Pavilion",
            "pavilion_green",
            "A dry walk on the brow of the hill.",
        ),
        (
            DISTRICTS[0].plot_x + 9,
            DISTRICTS[0].plot_y + 4,
            "plant",
            "Meadow Well",
            "well",
            "Water clear enough to see the sky.",
        ),
        // ---- Campus gates: a stone gate where each region begins -------------
        (
            PLAZA_MIN_X - 6,
            PLAZA_CENTER.1,
            "sign",
            "West Gate",
            "gate_stone",
            "Campus gate — Autumn Woods and Lakeside from here.",
        ),
        (
            PLAZA_MAX_X + 6,
            PLAZA_CENTER.1,
            "sign",
            "East Gate",
            "gate_stone",
            "Campus gate — Snowfield and Meadow Commons from here.",
        ),
        (
            PLAZA_CENTER.0,
            PLAZA_MIN_Y - 4,
            "sign",
            "North Gate",
            "gate_wood",
            "Campus gate — the road up the ridge.",
        ),
        (
            PLAZA_CENTER.0,
            PLAZA_MAX_Y + 4,
            "sign",
            "South Gate",
            "gate_wood",
            "Campus gate — the road to the commons.",
        ),
    ];

    for &(ax, ay, object_type, name, prop, subtitle) in all {
        let Some((x, y)) = nearest_free_ground(tiles, occupied, w, h, ax, ay, 5) else {
            continue;
        };
        occupied.insert((x, y));
        push_object(
            objects,
            object_type,
            name.to_string(),
            x,
            y,
            "inspect",
            subtitle,
            Some(prop),
        );
    }
}

/// Deterministic biome vegetation: clusters of trees, scattered bushes, flower
/// patches and rocks. Blocking props (trees, rocks) are only ever placed on a
/// tile that is not needed as a corridor, so the map can never be sealed off.
fn place_props(
    objects: &mut Vec<ObjectSpec>,
    occupied: &mut HashSet<(i32, i32)>,
    tiles: &[u8],
    seed: u64,
    w: i32,
    h: i32,
    rng: &mut Rng,
) {
    for y in 2..(h - 2) {
        for x in 2..(w - 2) {
            if occupied.contains(&(x, y)) {
                continue;
            }
            let t = tiles[idx(x, y, w)];
            if !is_natural_ground(t) {
                continue;
            }
            let biome = biome_for_tile(x, y, seed);
            // Forest density comes from a coarse noise field so trees form
            // believable groves instead of an even sprinkle.
            let density = value_noise(seed, "forest-density", x, y, 7.0);
            let scatter = value_noise(seed, "scatter", x, y, 2.4);
            let roll = rng.below(1000);
            let tree_chance = match biome {
                Biome::AutumnWoods => 190,
                Biome::Snowfield => 110,
                Biome::Lakeside => 70,
                Biome::Meadow => 55,
            };
            let threshold = tree_chance as f32 * (0.35 + density * 1.3);
            if (roll as f32) < threshold && scatter > 0.34 {
                let prop = biome_tree_prop(biome, rng);
                occupied.insert((x, y));
                push_object(
                    objects,
                    "tree",
                    tree_name(biome),
                    x,
                    y,
                    "inspect",
                    "Rustles softly in the breeze.",
                    Some(prop),
                );
                continue;
            }
            // Non-blocking undergrowth: bushes, flowers, ferns, mushrooms.
            if roll < 60 && scatter < 0.62 {
                let prop = biome_undergrowth_prop(biome, rng);
                occupied.insert((x, y));
                push_object(
                    objects,
                    "flower",
                    "Wildflower",
                    x,
                    y,
                    "inspect",
                    "A bright wildflower.",
                    Some(prop),
                );
            } else if roll < 78 && scatter < 0.40 {
                let prop = biome_rock_prop(biome, rng);
                occupied.insert((x, y));
                push_object(
                    objects,
                    "rock",
                    "Stone",
                    x,
                    y,
                    "inspect",
                    "A weathered old stone.",
                    Some(prop),
                );
            }
        }
    }
}

fn tree_name(biome: Biome) -> &'static str {
    match biome {
        Biome::Meadow => "Old Tree",
        Biome::AutumnWoods => "Maple Tree",
        Biome::Snowfield => "Snowy Pine",
        Biome::Lakeside => "Willow Tree",
    }
}

fn biome_tree_prop(biome: Biome, rng: &mut Rng) -> &'static str {
    let picks: &[&str] = match biome {
        Biome::Meadow => &["tree_oak", "tree_round", "tree_round2", "tree_oak2"],
        Biome::AutumnWoods => &[
            "tree_autumn_orange",
            "tree_autumn_red",
            "tree_autumn_yellow",
            "tree_autumn_tall",
            "tree_autumn_big",
        ],
        Biome::Snowfield => &["tree_snow_pine", "tree_snow_fir", "tree_snow_pine2"],
        Biome::Lakeside => &[
            "tree_willow",
            "tree_lake",
            "tree_lake_cherry",
            "tree_lake_pine",
        ],
    };
    picks[rng.below(picks.len() as u32) as usize]
}

fn biome_undergrowth_prop(biome: Biome, rng: &mut Rng) -> &'static str {
    let picks: &[&str] = match biome {
        Biome::Meadow => &[
            "flower_yellow",
            "flower_white",
            "flower_pink",
            "grass_tuft",
            "bush_meadow",
            "bush_flower",
        ],
        Biome::AutumnWoods => &[
            "bush_autumn",
            "bush_autumn_red",
            "mushroom_red",
            "mushroom_brown",
            "fern",
            "bush_berry",
        ],
        Biome::Snowfield => &["snow_mound", "snow_mound2", "bush_green", "rock_snow"],
        Biome::Lakeside => &[
            "reed",
            "reed_cattail",
            "flower_blue",
            "flower_white",
            "bush_lake",
        ],
    };
    picks[rng.below(picks.len() as u32) as usize]
}

fn biome_rock_prop(biome: Biome, rng: &mut Rng) -> &'static str {
    let picks: &[&str] = match biome {
        Biome::Meadow => &["rock_gray", "rock_big", "rock_small"],
        Biome::AutumnWoods => &["rock_autumn", "rock_mossy", "stump", "log"],
        Biome::Snowfield => &["rock_snow", "snow_mound"],
        Biome::Lakeside => &["rock_lake", "rock_gray"],
    };
    picks[rng.below(picks.len() as u32) as usize]
}

/// True for tile ids the player can stand on (water, walls and void block).
pub(crate) fn is_walkable_tile(t: u8) -> bool {
    is_walkable_tile_id(t)
}

/// Anti-corruption guard: repair a generated overworld before it is saved.
pub fn sanitize_overworld_tiles(tiles: &mut [u8], w: i32, h: i32) {
    if w <= 0 || h <= 0 || tiles.len() != (w * h) as usize {
        return;
    }
    for tile in tiles.iter_mut() {
        if *tile > MAX_TILE_ID {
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
    let all_known = tiles.iter().all(|&t| t <= MAX_TILE_ID);
    let spawn_ok = in_bounds(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w, h)
        && is_walkable_tile(tiles[idx(PLAYER_SPAWN.0, PLAYER_SPAWN.1, w)]);
    let plaza_ok = in_bounds(PLAZA_CENTER.0, PLAZA_CENTER.1, w, h)
        && is_walkable_tile(tiles[idx(PLAZA_CENTER.0, PLAZA_CENTER.1, w)]);
    all_known && spawn_ok && plaza_ok
}
