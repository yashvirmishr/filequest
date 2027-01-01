# FileQuest World Generation 2.0 — Stage 0 Plan

**Status:** Stage 0 (audit + architecture + asset strategy + agent plan). Docs-only PR:
no code, test, CI or asset changes. Baseline: `dev` at `b65513f`. (The desktop-only runtime
changes - mock removal, desktop e2e - live on `feat/desktop-only-runtime` and land through their
own PR, not this one.)
**Brief:** large Pokémon-style RPG overworld, mixed artwork (AI-generated + free packs),
hybrid generation (procedural geography + modular landmarks), cozy look, 16x16 grid,
Phaser 3.90 + Tauri 2 kept, no regeneration that loses user data.

---

## 1. Implementation audit (what actually exists today)

### 1.1 World generation — `src-tauri/src/world.rs` (129,969 bytes, one module)

| Area | Reality | Implication for 2.0 |
|---|---|---|
| Size | Overworld **72x52** tiles (3744). Region interior 34x24. Brief's "40x28" is stale. | Campus + 4 biomes already have a 72x52 canvas; "large" means *using it properly* (dense composition), optionally 96x64 in a later bump. |
| Tiles | IDs 0–22 (`TILE_GRASS`..`TILE_PLANK_ALT`), persisted as JSON `Vec<u8>` in `world_maps.tile_data`. | Append-only ID registry; 0–22 must never be renumbered. |
| Biomes | `Biome {Meadow, AutumnWoods, Snowfield, Lakeside}`; `biome_for_tile(x,y,seed)` = **hard y-bands** (`NORTH_BAND_MAX_Y=15`, `LAKESIDE_MAX_Y=42`) split by a seeded wobble of ±1–2 tiles. | Zones exist but borders are near-straight lines and ground is a single grass tile per biome. Needs wavy zone edges + biome ground/tilesets. |
| Districts | 4 fixed 4x4 plots (`DISTRICTS`: Meadow Commons x46 y34, Autumn Grove x6 y8, Lakeside Landing x26 y36, Frostpeak Terrace x63 y7), unlocked by knowledge thresholds 1/3/6/10, signature in `world_district_signature`. | Plots stay fixed landmarks; they get real dressing, not new mechanics. |
| Generation | `generate_overworld` steps: (1) coast via `coast_threshold` + noise, sand ring, biome ground, forced water outer ring; (2) two ponds; (3) plaza paving (x28–43, y23–31); (4) district plots; (5) building slots (`BUILDING_SLOTS`, 16 max); (6) L-shaped roads from entrances to plaza; (7) objects: buildings, plaza fixtures, benches, lanterns, biome coastal belt, district dressing, sparse scatter. | Already deterministic and staged. 2.0 replaces steps 1, 5, 6 with a plan-driven pipeline while keeping the same output types. |
| Determinism | `fnv1a`, splitmix64 `Rng`, `derive_seed(seed, tag)`, `value_noise`; every RNG is seeded by tag. | Keep this. New code must also avoid iteration over `HashMap`/`HashSet` in output-affecting order. |
| Versioning | `WORLD_LAYOUT_VERSION = "8"` stored in `app_state`; mismatch triggers regeneration; `regenerate_world_preserving_regions_into` reuses region IDs by source entry/relative path; `retired_buildings.v1` keeps shells of removed folders. | This is the migration mechanism. 2.0 bumps to `"9"` **once**, in the campus PR. |
| Public API | `generate_world`, `generate_world_into`, `regenerate_world_preserving_regions_into`, `generate_world_internal`, `build_region_detail`, `sync_overlay_conn/db`, `sync_district_plots_conn/db`, `load_world_state`, `load_region`, `generate_interior`. | Signatures stay; module split re-exports them from `world/mod.rs`. |

### 1.2 Persistence — `src-tauri/src/db.rs`

- Tables: `world_regions` (id, name, source_entry_id, theme, description, map_id, is_overworld, accent_hue), `world_maps` (region_id, width, height, tile_data TEXT, seed), `world_objects` (id, region_id, linked_entry_id, target_region_id, object_type, name, position_x/y, interaction_type, subtitle, variant, collection_id).
- `PRAGMA user_version` = 2. `app_state` holds `world_layout_version`, `world_district_signature`, `retired_buildings.v1`, player state, AI settings.
- **No schema change is needed for World Gen 2.0.** New tile kinds go into `tile_data` bytes; new landmark/prop kinds are just new `object_type` string values in `world_objects`, already free-form. `variant` can carry biome/theme.
- Delete-index path deliberately preserves `retired_buildings.v1` and other derived keys; untouched.

### 1.3 Rendering — `src/game/scenes/WorldScene.ts` (59 KB), `src/game/tiles.ts`, `src/game/createGame.ts`

- One `TilemapLayer` built via `make.tilemap` + `createLayer(0)`; terrain frame index == tile ID (contract in `src/contracts/game.ts` comment).
- Water animated by cycling `water` sheet frames. Camera: `CAMERA_ZOOM` + round pixels, `startFollow` lerp 0.12, bounds = map size. Depths: 980 / 999500 layers.
- `tiles.ts`: `NON_WALKABLE_TILE_IDS = [4,8,9,12]`, `BLOCKING_OBJECT_TYPES` set, BFS `findTilePath`, `INTERACT_RANGE_TILES = 1.5`, building anchor = bottom-centre entrance of 3x3 footprint. New tiles must either join the walkable or non-walkable list explicitly.
- React bridge `WorldScreen.tsx` (56 KB) owns panels; Phaser emits semantic events. Keep the split.

### 1.4 Art pipeline today

- Runtime: **5 sheets only** — `tiles/terrain.png` (23 frames), `sprites/water.png` (4 frames), `sprites/player.png`, `sprites/buildings.png` (6 x 48x48), `sprites/objects.png` (28 frames). `public/assets/manifest.json` is flat (id, file, category, width/height, frameWidth/Height, frames, frameNames, collision, source, licence).
- Source: 4 CC0 Kenney packs under `assets_raw/kenney/` (`tiny-town`, `tiny-dungeon`, `roguelike-rpg-pack`, `micro-roguelike`) fetched by `tools/fetch_assets.mjs`; `tools/process_assets.mjs` (Node + pngjs) composes sheets with palette `P`, writes manifest and `docs/ART_CREDITS.md`. Raw packs never modified.
- Gaps vs brief: manifest has no `tileset`, `biomes`, `animation` fields; no validator; no biome tile varieties; no animated props; buildings all 48x48 theme-only.

### 1.5 Testing today

- `cargo test` covers worldgen invariants and reachability; `vitest` covers TS mirrors (`districts.ts`, `tiles.ts`, `worldTheme.ts`).
- `npm run test:e2e` = `e2e/desktop.e2e.ts`: real Tauri app over WebView2 CDP with fixture folder + temp DB (Windows, CI job `desktop-e2e`). Good home for before/after screenshots.

### 1.6 What is missing for the brief

1. No separation between **geography** and **landmarks** — everything is inline in `generate_overworld`.
2. Biome borders are flat bands; ground has one tile per biome; no transition tiles.
3. Buildings are placed on fixed slots (§`BUILDING_SLOTS`) with uniform 3x3 footprints; no distinct campus composition, no landmark identity per biome.
4. Props are single-frame, biome-scatter is sparse (deliberately non-blocking), so large areas read as empty colour.
5. Manifest/schema/attribution rules for new sources (including AI-generated) do not exist yet.

---

## 2. Proposed architecture

### 2.1 Module split of `world.rs` (behaviour-preserving, PR 2)

```
src-tauri/src/world/
  mod.rs        re-exports the current pub API (callers untouched)
  rng.rs        fnv1a, Rng, derive_seed, value_noise, hash_unit, coast_threshold
  tiles.rs      tile id constants + TILE_REGISTRY (id -> key, walkable, biome tags)
  theme.rs      detect_theme, content_theme, suffixes
  biome.rs      Biome, biome_for_tile, biome_ground_tile, biome_scatter_kind, biome_edge_kind, transition masks
  districts.rs  DISTRICTS, DistrictDef, district_unlocked, apply_district_plot(s)
  layout.rs     WorldPlan, CampusPlan, Landmark, RoadGraph, anchor placement rules
  overworld.rs  generate_overworld (consumes WorldPlan)
  interior.rs   generate_interior_tiles, generate_interior, build_region_detail
  persist.rs    load_world_state, load_region, sync_overlay_*, sync_district_plots_*
  tests/        integration determinism + reachability tests
```

Rules: pure moves first, zero behaviour change, `cargo test` green, same `WORLD_LAYOUT_VERSION`.
No new crate dependencies.

### 2.2 Hybrid generation model

```
seed + folder list
      │
      ▼
WorldPlan (deterministic data only)          ← "modular" half
  zones:     4 biome zones (origin, half-extent, wavy edge amplitude, seed tag)
  campus:    rect + plaza + building anchors + road graph nodes/edges
  landmarks: id, kind, biome, anchor, footprint, clearance, object/tile recipe
  districts: fixed 4 plots (unchanged ids/thresholds/coords)
  reserved:  footprints of water/ponds/plaza/slots
      │
      ▼
paint_* stages (procedural)                   ← "procedural" half
  1 coast + water ring       (value noise, seeded)
  2 biome ground + wavy zone borders + transition tiles (autotile mask 4-bit)
  3 ponds + shore
  4 plaza + campus paths     (carved along RoadGraph, 2-tile wide, reserved first)
  5 district plots
  6 building slots / landmark assembly (must be in reserved, entrance on path)
  7 props: campus dressing, biome belts, scatter (density target per zone)
      │
      ▼
validate (Rust): size, tile range, spawn walkable, BFS spawn→every entrance/portal/plot edge,
                 no object on reserved tiles, no building overlap
      │ fail → fall back to previous template, never panic, never produce an unwinnable map
      ▼
(Vec<u8> tiles, Vec<ObjectSpec>)
```

- **Determinism contract:** every stage creates `Rng::new(derive_seed(seed, "<stage>"))`; output-affecting collections are `Vec` or `BTreeMap/BTreeSet`; no wall-clock, no ambient RNG, no float trig. New noise uses integer hash values (existing `value_noise` kept for compatibility but pinned by hash tests).
- **Autotiling:** tile IDs ≥ 23 are ground-transition variants (e.g. grass→sand, meadow→autumn, autumn→snow, snow→sand/water). Phaser continues to render **frame = tile ID**, so `terrain.png` simply grows; the manifest lists every frame name and biome.
- **Transition width:** ~2 tiles, organic wobble from a dedicated noise field, never a straight band.

### 2.3 Contracts owned by the integration lead

| Contract | File | Change rule |
|---|---|---|
| Tile ID registry | `world/tiles.rs` + `src-tauri`↔`src/game/tiles.ts` mirror | Append-only. New ID requires: Rust const, TS walkability list update, `terrain.png` frame, manifest entry. |
| Object types | `src/contracts/types.ts` `ObjectType` + `BLOCKING_OBJECT_TYPES` + `OBJECT_FRAMES` | New prop = new ObjectType string + blocking flag + manifest frame. |
| Asset keys / sheets | `src/contracts/game.ts` `ASSET_KEYS` | New sheet requires manifest entry + preload line + schema validation. |
| Manifest | `public/assets/manifest.json` (+ schema §3.3) | Validator must pass in `npm test`. |
| Layout version | `WORLD_LAYOUT_VERSION` | Bumped exactly once per merged visual change; never mid-PR-series. |

### 2.4 Migration & data-safety strategy

- `WORLD_LAYOUT_VERSION "8" → "9"` in the campus PR only. Existing flow (`regenerate_world_preserving_regions_into`) rebuilds maps/objects while **reusing region IDs** by source entry > relative path > order, keeps `retired_buildings.v1`, and is idempotent.
- No SQLite schema migration. No change to `user_version` (2).
- Learning data lives in `knowledge_pieces`, `recall_events`, `study_items`, `virtual_collections` — untouched by worldgen; add a test asserting row counts survive regeneration.
- Player save: on load, if saved tile is blocked, clamp to nearest walkable tile from spawn (small pure helper + test).
- **Building spatial memory:** existing buildings keep their approximate places. The v8
  `BUILDING_SLOTS` table is kept as `BUILDING_SLOTS_V8`; each v9 campus anchor must stay within
  **4 tiles** (Chebyshev) of the v8 slot that building occupied, in the same slot order, and
  `region_id` / entry matching is unchanged. A test pins `|v9_anchor - v8_slot| <= 4` for every
  reused region and asserts every v8 slot still maps to a walkable entrance. If an anchor is
  blocked (pond, district plot, plaza edge), the campus plan re-routes around it instead of moving
  the building further; the only fallback is a one-time Archivist notice explaining the new
  campus. New buildings in empty slots are unconstrained.
- District keys/names/thresholds/coords are frozen (tests pin them).

---

## 3. Asset requirements & how assets are made or obtained

### 3.1 Needs per biome and campus (target sheets, not one-off pictures)

| Need | Frame size | Sheet | Source plan |
|---|---|---|---|
| Campus + Meadow ground/base (grass variants, path, plaza, soil, flowers) | 16x16 | `terrain.png` frames 0–22 + 23+ | Existing palette composition + new variants from Tiny Town / Pixel Platformer |
| Autumn Woods ground (leaf litter, russet path, dark grass) + transition tiles | 16x16 | `terrain.png` appended | AI sheet → palette-quantised → composed |
| Lakeside ground (wet grass, pebbles, boardwalk planks) + shore transitions | 16x16 | `terrain.png` appended | Palette composition + AI |
| Snowfield ground (snow, packed snow path, ice edge) + transitions | 16x16 | `terrain.png` appended | AI sheet → palette-quantised |
| Water animation (base + shore shimmer) | 16x16 | `water.png` extended | Programmatic (existing pattern) |
| Biome props (tree/bush/rock/flower variants per biome, reeds, snowy pine, maple, willow) | 16x16, 16x32, 32x32 | `props_meadow.png`, `props_autumn.png`, `props_lakeside.png`, `props_snowfield.png` | Mostly existing Kenney frames recoloured/palette-swapped + AI originals for larger trees |
| Campus landmarks (Observatory, Lab, Archive, Garden, District, Village + biome shrines) | 48x48 and 64x64 | `buildings.png` extended or `buildings_campus.png` | AI-generated at 64x64, down-checked against 16px grid, palette-locked; base of existing 48x48 kept |
| Biome landmarks (grove arch, lake dock, frost cairn, campus gate, noticeboard cluster, lantern posts, fountain) | 16x16..64x64 | `landmarks.png` | Mixed: Kenney parts + AI |
| Interior/furniture kit (already exists partly) | 16x16 | `objects.png` extended | Existing |

Hard rules (all sources): 16x16 base grid, larger sprites exact multiples of 16 (16/32/48/64),
transparent background, no anti-aliasing, project palette lock (max 24 colours per sheet),
no text baked into sprites, nearest-neighbour only, no flat pre-rendered maps.

### 3.2 Sourcing strategy (in priority order)

1. **Existing CC0 Kenney packs first** — `assets_raw/kenney/*` are already fetched and credited.
   Extend `tools/fetch_assets.mjs` with a verified shortlist (each added only after its shipped
   `License.txt` confirms CC0): e.g. `tiny-ski` (snow), `roguelike-modern-city` (campus paving and
   street furniture), `pixel-platformer-farm` (foliage), `tiny-farm` if available. Fetch script
   records pack name, URL, download date and licence text hash.
2. **Programmatic palette composition** (`tools/process_assets.mjs`) — the proven path for ground
   tiles, transitions, recolours and animated water. Cheapest, always on-palette, no licensing
   risk. Default for anything tile-like.
3. **Other free packs (OpenGameArt / itch.io)** — only when the pack page states **CC0** (preferred)
   or CC-BY 4.0 with attribution. Never CC-BY-SA/GPL/unknown. Each pack gets its licence file kept
   verbatim in `assets_raw/<vendor>/<pack>/` and a row in `docs/ART_CREDITS.md`.
4. **AI-generated originals** — used for what composition cannot do well: landmark buildings
   (48/64px), distinctive trees, biome landmark props, NPC variety. Never shipped raw: every piece
   is generated on a 16px-multiple canvas, down-scaled/palette-quantised through a scripted step
   (no anti-aliasing, alpha thresholded, palette snapped to project palette), then placed into a
   sheet by `process_assets.mjs`. Recorded as `source: "ai:<tool> <YYYY-MM-DD> <prompt-id>"`,
   `licence: "Original-CC0"` (see 3.2.1). No third-party characters, logos or living-artist
   styles; human review before commit. Rejected pieces fall back to composed CC0 tiles.

#### 3.2.1 Art provenance policy change (lands before M2)

This plan **changes the documented art policy** from "CC0 Kenney packs only" to
"CC0/Original first, CC-BY only with in-app attribution". That change is deliberate (the brief
asks for mixed AI + free-pack artwork) and is tracked explicitly so it cannot contradict the
current docs:

| Doc today | Says today | Amendment (same PR as the first non-Kenney asset, M2) |
|---|---|---|
| `docs/ART_CREDITS.md` | All raw art is Kenney CC0; no other third-party art used. | Add "Other free packs" table (pack, URL, licence, licence-file hash, retrieval date) and "Generated originals (AI-assisted)" table (asset id, frames, tool, date, prompt id, reviewer). Kenney section unchanged. |
| `docs/ARCHITECTURE.md` §6 | `licence` is always `"CC0-1.0"`; source is always a Kenney pack. | Document the extended manifest fields (`tileset`, `biomes`, `animation`) and the licence enum below; require `attribution` for CC-BY. |
| `docs/V0.2.0_BLUEPRINT.md` §2.6 "Do not modify" | Lists "CC0 asset provenance + manifest licence fields". | Narrow the invariant to "**truthful** provenance: every shipped frame traces to a raw pack licence file or a recorded original, and manifest licence/source always match the credits". Amend the line in the same PR - never leave a contradicting invariant. |

Rules once amended:

- **Sheet-level truth:** every manifest entry states one `licence`. If a sheet mixes sources,
  split the sheet, or record per-frame provenance in `source` with the strictest licence in the
  `licence` field. A CC-BY frame is never hidden behind `CC0-1.0`.
- **AI disclosure:** AI-assisted characters are disclosed in `docs/ART_CREDITS.md` under
  "Generated originals (AI-assisted)" and in `manifest.json` via `source: "ai:<tool> <date>
  <prompt-id>"` and `licence: "Original-CC0"` (project-original output released CC0-1.0; no
  third-party pack). The credits text names which sheets contain AI-assisted originals - no
  silent inclusion.
- **CC-BY attribution is shown in-app:** a CC-BY-4.0 asset may not ship until the app displays
  its attribution. No credits UI exists today, so M2 adds a small read-only "Art credits" overlay
  (pause menu -> Credits) rendered from the manifest + `ART_CREDITS.md` via a generated bundled
  module (offline, no network): pack, author, licence, licence URL and "changes were made".
  `CC-BY-4.0` entries without an `attribution` field fail the validator.
- **Fallback:** any AI or third-party piece that fails human review (off-style, unreadable at
  16px, licence unclear) is replaced by palette-composed tiles from existing CC0 sources. If the
  review, licence check or credits overlay is not ready, M2 ships CC0/Original only and drops
  the CC-BY/AI entries - the world still completes.
- **No policy by surprise:** until the M2 PR updates all three docs above, nothing beyond the
  current Kenney CC0 + programmatic originals is added to `public/assets/`.

### 3.3 Manifest schema (extended, backward compatible)

Every entry in `public/assets/manifest.json` must have:

```json
{
  "id": "terrain",
  "file": "assets/tiles/terrain.png",
  "category": "tiles",
  "width": 368, "height": 16,
  "frameWidth": 16, "frameHeight": 16,
  "frames": 23,
  "frameNames": ["grass", "..."],
  "tileset": "campus-meadow",
  "biomes": ["meadow", "campus"],
  "animation": null,
  "collision": { "shape": "none", "width": 0, "height": 0, "offsetX": 0, "offsetY": 0 },
  "source": "Kenney CC0 tiny-town frames 0,2,40,48,72; composed by tools/process_assets.mjs",
  "licence": "CC0-1.0"
}
```

- `tileset`: string id grouping frames that belong together (`campus-meadow`, `autumn`, `lakeside`,
  `snowfield`, `interior`, `props`, …).
- `biomes`: array of biome keys from `Biome::key()` or `"campus"` / `"interior"` / `"*"`.
- `animation`: `{ "frameRate": 5, "repeat": -1, "frames": [0,1,2,3] }` or `null`.
- `collision`: unchanged shape (none / rect + offsets).
- `licence` enum enforced by validator: `CC0-1.0`, `CC-BY-4.0` (requires `attribution` field),
  `Original-CC0` for AI/programmatic originals.
- Validator (`tools/validate_assets.mjs`, run in `npm test`): file exists, declared dims match PNG,
  `frames * frameWidth == width`, unique ids, valid licence enum, `biomes ⊆ {campus, interior,
  meadow, autumn, lakeside, snowfield, *}`, every `OBJECT_FRAMES`/`BUILDING_FRAMES` index in range.

Attribution flow: `process_assets.mjs` regenerates the table section of `docs/ART_CREDITS.md` from
the manifest + raw pack licence files; a CI check fails if the doc and manifest disagree.

---

## 4. Agent ownership & dependencies

Six agents + one integration lead (owns shared contracts, merges, PR order).

| # | Agent | Owns (files) | Produces | Depends on |
|---|---|---|---|---|
| 0 | **Integration lead** | `src/contracts/*`, `world/tiles.rs` registry, `WORLD_LAYOUT_VERSION`, manifest schema, PR/merge order | Contract changes, merge decisions | — |
| 1 | **World Architecture** | `world/mod.rs`, `rng.rs`, `tiles.rs`, `theme.rs`, `persist.rs`, `layout.rs` (types only), determinism harness | Module split, `WorldPlan` types, validator API, migration tests | Lead (contracts) |
| 2 | **Asset Pipeline** | `tools/fetch_assets.mjs`, `tools/process_assets.mjs`, `tools/validate_assets.mjs`, `public/assets/**`, `docs/ART_CREDITS.md` | New sheets, palette-quantise step for AI art, manifest entries, validator | Lead (schema), Architect (tile ID list) |
| 3 | **Procedural Geography** | `world/biome.rs`, `world/overworld.rs` stages 1–3 and 7 | Wavy zone borders, biome ground/transitions, coast, density-tuned scatter | Architect (`WorldPlan`, tiles) |
| 4 | **Modular Map Assembly** | `world/layout.rs` (builders), `world/districts.rs`, `world/overworld.rs` stages 4–6 | Campus plan, landmark recipes/anchors, roads, reachability validator | Architect, Geography (reserved masks) |
| 5 | **Phaser Integration** | `src/game/scenes/WorldScene.ts`, `src/game/assets.ts` (new), `src/game/tiles.ts`, `src/game/createGame.ts` | Frame/biome lookup, new sheets preload, animated props, water, camera/depth/perf, no React rerender regressions | Lead (contracts), Asset Pipeline (manifest) |
| 6 | **Visual QA/Testing** | `e2e/desktop.e2e.ts` additions, `src-tauri/tests`, screenshot baseline, `docs/WORLD_GEN_2.0_QA.md` | Determinism hash tests, reachability tests, before/after screenshots, perf check, bug reports | All (runs continuously) |

File-conflict rule: only one agent edits a given file at a time, in the order **Architect → (Geography ∥ Assembly) → Phaser**. Geography and Assembly never edit each other's files; shared edits to `overworld.rs` happen in separate PRs. Asset Pipeline may run in parallel from M1 once the tile ID list is frozen in the plan.

---

## 5. Milestones (staged PRs into `dev`)

| Milestone | PR content | Exit criteria |
|---|---|---|
| **M0** (this PR) | `docs/WORLD_GEN_2.0_PLAN.md` | Doc reviewed; no code touched. |
| **M1** Architecture | Split `world.rs` into modules; `WorldPlan` types + no-op plan consuming current output; validator + determinism hash tests; migration/learning-data tests. Version stays `"8"`. | `cargo test` green, generated bytes identical to baseline for pinned seeds. |
| **M2** Asset pipeline v2 | Policy-doc amendments (§3.2.1) + in-app "Art credits" overlay; manifest schema + validator in `npm test`; `fetch_assets` verified packs; AI palette-quantise step with composed-tile fallback; autumn + lakeside + snowfield ground/transition frames (appended IDs 23+); `props_<biome>` sheets; `ART_CREDITS` regeneration. | Validator green; `npm test`, `tsc`; sheets reviewed on a contact sheet; credits overlay lists every pack and AI-assisted sheet; CC-BY present only with in-app attribution. |
| **M3** Central campus + Meadow Commons (P0 hero) | `WorldLayoutVersion "9"`; campus plan (plaza, gates, paths, landmark slots, biome belt), Meadow Commons dressing, transition tiles wired in geography, reachability validator enforced. | Reachability + determinism tests; before/after screenshots (desktop e2e or window capture); existing e2e green. |
| **M4** Interaction validation | e2e coverage: enter building, open note, district unlock, knowledge display, search, save/reload position, rescan preserves world. Fix bugs found. | `npm run test:e2e` green incl. new checks; `cargo test`. |
| **M5** Autumn Woods + Lakeside (P1) | Zone reshaping with wavy borders, biome props, district dressing, lakeside dock landmark. | Tests + screenshots per biome. |
| **M6** Snowfield + animation + polish | Snow tiles, animated props (lantern flicker, leaves, water edges), landmark buildings 64px, perf pass. | Tests, screenshots, frame budget check. |

P0 = M1–M4. If time runs out after M3, the campus + Meadow Commons is the shippable win.

---

## 6. Risks & compatibility

| Risk | Likelihood | Mitigation |
|---|---|---|
| Layout bump moves a player's building / loses progression | Med | Reuse existing `regenerate_world_preserving_regions_into` (keeps region IDs, linked entries, retired shells); clamp saved position to walkable; test row counts of learning tables across regen. |
| Layout bump breaks spatial memory (familiar buildings jump) | Med | v9 anchors stay within 4 tiles of the v8 `BUILDING_SLOTS` position in the same slot order (§2.4); test pins the distance; one-time Archivist notice if any move is unavoidable. |
| Determinism drift across platforms/compilers | Med | Integer-only hash noise for new code; pinned byte hashes per seed; avoid float trig; avoid `HashMap` output order. |
| Reachability regression (blocked building, sealed biome) | Med | Rust validator runs in generation + tests; BFS from spawn to every building entrance, portal, district plot edge; fallback template on failure. |
| Tile ID / frame mismatch between Rust, TS and `terrain.png` | Med | Append-only registry + manifest validator + test that `terrain.png` frame count ≥ max tile ID + 1. |
| Asset licence contamination / broken CC0 promise | Low | Policy docs amended in the same PR as the first non-Kenney asset (§3.2.1); CC0/Original preferred; CC-BY only with in-app credits overlay + `ART_CREDITS`; validator licence enum + required `attribution`; raw licence files kept; `ART_CREDITS` diff check. |
| AI art looks off-style / pixel mush | Med | Quantise pipeline, palette lock, 16px grid, review contact sheet before merge; rejected pieces replaced by composed CC0 tiles; AI sheets disclosed in credits. |
| `world.rs` merge conflicts with other agents | Med | Pure-move split early (M1); module ownership table; no parallel edits to same file. |
| Desktop e2e slow/flaky on CI | Med | Keep e2e additions small; worldgen determinism/reachability mostly in `cargo test`; screenshots optional artifact, not a gate unless stable. |
| Scope overrun before deadline | High | Strict P0 order; one excellent campus + Meadow Commons; P1 only after M4 is green. |
| Manifest grows beyond Phaser sheet limits | Low | Sheets ≤ 4096px wide (256 16px frames); split into new sheets past that. |

**Compatibility guarantees:** existing public Rust signatures unchanged; `user_version` stays 2;
district definitions frozen; offline-first (zero network at runtime — asset fetching is a dev-time
script only); no new npm/cargo dependency without lead approval; no streak/urgency/loss mechanics.

---

## 7. First PR after this one (M1 scope)

1. `git switch -c refactor/world-module-split` off `dev`.
2. Move code from `src-tauri/src/world.rs` into `src-tauri/src/world/*.rs` with `mod.rs`
   re-exporting every current public item; **no logic edits**.
3. Add `world/layout.rs` with `WorldPlan`/`CampusPlan`/`Landmark`/`RoadGraph` structs and a
   `plan_from_seed` that reproduces today's constants exactly, without wiring it into generation yet.
4. Add tests: bytes-hash determinism for 4 seeds, reachability validator over current overworld,
   regeneration preserves region ids and `knowledge_pieces` count.
5. Run `cargo test`, `cargo fmt --check`, `npx tsc --noEmit`, `npm test`; push branch, open PR into `dev`.
