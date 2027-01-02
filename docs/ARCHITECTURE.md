# FileQuest — Architecture & Shared Contracts

> Owner of this document: **Integration Lead (Agent 1)**. Agents must not edit files listed under
> "Lead-owned" without coordinating.

## 1. Top-level structure

```
filequest_SytaxHacks2026/
├─ index.html                 lead-owned
├─ package.json / vite.config.ts / tsconfig.json   lead-owned
├─ src/
│  ├─ contracts/              LEAD-OWNED (types.ts, game.ts) — single source of truth
│  ├─ lib/                    UI agent (api.ts, mockApi.ts, format.ts, worldTheme.ts)
│  ├─ components/             UI agent
│  ├─ game/                   GAME agent
│  ├─ App.tsx, main.tsx, styles.css   UI agent
├─ src-tauri/                 BACKEND agent
│  ├─ Cargo.toml, build.rs, src/*.rs
│  ├─ tauri.conf.json, capabilities/default.json  lead-owned
│  └─ icons/                  ART agent
├─ public/assets/             ART agent (generated sheets + manifest.json)
├─ assets_raw/kenney/         raw CC0 packs (already downloaded, do not modify)
├─ tools/                     ART agent (process_assets.mjs); fetch_assets.mjs lead-owned
├─ tests/                     QA agent
├─ docs/                      lead-owned + QA/ARCHITECTURE
└─ README.md                  lead-owned
```

## 2. Runtime flow

```
React shell (screens, panels, data fetching)
   │  invoke<T>("cmd", args)  ────────────┐        ┌───────────────┐
   │  emits GameEvent                       │        │  Rust backend │
   ▼                                        ▼        │  (src-tauri)  │
Phaser game (scenes: Overworld / Region)  api.ts ──▶ │  SQLite + FS  │
                                                     └───────────────┘
```

- **Rust is the source of truth.** The frontend never computes filesystem data and never sends
  absolute paths except the one initial `rootPath` chosen by the native directory picker.
- World layout (regions, map tiles, object positions) is generated deterministically **in Rust**
  and persisted in SQLite, so restarts show the identical map.
- Phaser only renders `RegionDetail` and emits semantic events. React handles all panels
  (interaction prompt, file preview, search, region browser, map overlay).

## 3. Shared TypeScript contracts (`src/contracts/types.ts`, `src/contracts/game.ts`)

Key types (see files for the full definitions):

| Type | Purpose |
|---|---|
| `FsEntry` | One indexed file/folder. `id`, `parentId`, `name`, `relativePath`, `absolutePath`, `extension`, `entryType`, `fileSize`, `modifiedAt` |
| `ScanSummary` / `ScanStatus` | Result of a scan and live progress |
| `WorldObject` | Interactive object placed on a map. `linkedEntryId` → real `FsEntry` (or null for decor). `targetRegionId` for buildings |
| `WorldMapData` | `width`, `height`, `tileData[]` (row-major tile ids), `seed` |
| `WorldRegion` | `id`, `name`, `theme`, `description`, `sourceEntryId`, `mapId`, `isOverworld`, `accentHue` |
| `RegionDetail` | `region`, `map`, `objects`, `subfolders`, `files` |
| `WorldState` | `rootName`, `rootPath`, `rootEntryId`, `overworld` (a `RegionDetail`), `regions`, `rootFiles`, `seed` |

### Tile ids (`WorldMapData.tileData`)

| id | meaning | walkable |
|----|---------|----------|
| 0 | grass | yes |
| 1 | grass_alt | yes |
| 2 | path | yes |
| 3 | path_alt | yes |
| 4 | water | **no** |
| 5 | sand | yes |
| 6 | plank floor (interior) | yes |
| 7 | stone floor (interior) | yes |
| 8 | interior wall | **no** |
| 9 | interior wall with window | **no** |
| 10 | doorway (interior exit / entrance mat) | yes |
| 11 | carpet | yes |
| 12 | void/black (outside bounds) | **no** |
| 13 | grass with tufts | yes |
| 14 | grass with pebbles | yes |
| 15 | path_alt2 (worn stone) | yes |
| 16 | checker floor (interior) | yes |
| 17 | plank floor dark (interior) | yes |
| 18 | rug red (interior) | yes |
| 19 | rug teal (interior) | yes |
| 20 | wall art (interior) | yes |
| 21 | rug cream (interior) | yes |
| 22 | plank floor alt (interior) | yes |
| 23 | meadow_grass | yes |
| 24 | meadow_grass_alt | yes |
| 25 | meadow_flowers | yes |
| 26 | meadow_flowers_lush | yes |
| 27 | meadow_dirt (Meadow road) | yes |
| 28 | meadow_dirt_alt (Meadow road) | yes |
| 29 | autumn_grass | yes |
| 30 | autumn_grass_alt | yes |
| 31 | autumn_leaves | yes |
| 32 | autumn_leaves_alt | yes |
| 33 | autumn_dirt (Autumn road) | yes |
| 34 | autumn_path (Autumn road) | yes |
| 35 | lakeside_grass | yes |
| 36 | lakeside_grass_alt | yes |
| 37 | lakeside_flowers | yes |
| 38 | lakeside_sand (Lakeside shore) | yes |
| 39 | lakeside_sand_alt (Lakeside shore) | yes |
| 40 | lakeside_cobble (Lakeside road) | yes |
| 41 | snow_ground | yes |
| 42 | snow_ground_alt | yes |
| 43 | snow_plain (Snowfield shore) | yes |
| 44 | snow_sprigs | yes |
| 45 | snow_ice (frozen lake, walkable) | yes |
| 46 | snow_cobble (Snowfield road) | yes |
| 47 | snow_cobble_alt (Snowfield road) | yes |
| 48 | campus_cobble | yes |
| 49 | campus_cobble_alt | yes |
| 50 | plaza_tile | yes |
| 51 | plaza_tile_alt | yes |
| 52 | campus_cobble_dark (inlaid street) | yes |
| 53 | stone_grass_edge | yes |
| 54 | sand_grass_edge | yes |
| 55 | bridge_h | yes |
| 56 | bridge_v | yes |

`water.png` is a separate 4-frame 16×16 sheet animated over water tile 4.

The tile registry is **append-only**: `MAX_TILE_ID` (56) must equal the last frame index in
`terrain.png`, and both sides of the mirror (`src-tauri/src/world/tiles.rs`
`NON_WALKABLE_TILE_IDS` and `src/game/tiles.ts` `NON_WALKABLE_TILE_IDS`) must list the same
blocking ids. World Gen 2.0 ids 23..56 are the per-region ground families (meadow, autumn,
lakeside, snowfield), campus paving, terrain transitions and bridges.

### Object types & interaction types

`objectType` ∈ `building | portal | bookshelf | book | cabinet | noticeboard | computer | tree | bush | rock | lantern | fountain | sign | flower | bench`

`interactionType` ∈ `enter_region | enter_overworld | open_file | open_folder | open_noticeboard | open_search | inspect`

- `building` (overworld) → `enter_region`, `targetRegionId` set.
- `portal` (inside a region) → `enter_overworld` (returns to overworld).
- `bookshelf` / `cabinet` (region) → `open_folder`, `linkedEntryId` = subfolder.
- `book` (region) → `open_file`, `linkedEntryId` = the file. **Never fake**: must link a real entry.
- `noticeboard` (overworld) → `open_noticeboard`.
- `computer` (overworld) → `open_search`.
- decoration → `inspect` (flavour text only, `linkedEntryId: null`).

## 4. Rust ↔ JS command contract

All commands live in `src-tauri/src/commands.rs`, are registered in `lib.rs`
(`tauri::generate_handler![...]`) and return `Result<T, String>` (errors are human-readable).
Argument names are snake_case in Rust and become camelCase in JS. **Exact signatures:**

| JS invocation (`invoke`) | Rust fn | Returns |
|---|---|---|
| `select_root_directory` `{}` | `select_root_directory()` | `Option<String>` — chosen absolute path |
| `scan_directory` `{ rootPath }` | `scan_directory(root_path: String)` | `ScanSummary` |
| `get_scan_status` `{}` | `get_scan_status()` | `ScanStatus` |
| `cancel_scan` `{}` | `cancel_scan()` | `()` |
| `get_directory_tree` `{ parentId }` | `get_directory_tree(parent_id: Option<i64>)` | `Vec<FsEntry>` (direct children; `null` = children of root folder) |
| `get_file_metadata` `{ entryId }` | `get_file_metadata(entry_id: i64)` | `FileMetadata` |
| `open_file` `{ entryId }` | `open_file(entry_id: i64)` | `()` — opens with OS default handler |
| `reveal_file` `{ entryId }` | `reveal_file(entry_id: i64)` | `()` — shows in OS file manager |
| `search_files` `{ query, limit }` | `search_files(query: String, limit: u32)` | `Vec<FsEntry>` (files first, then folders, name match, case-insensitive, capped at `limit`) |
| `get_world_state` `{}` | `get_world_state()` | `Option<WorldState>` (loads persisted world from SQLite; `null` if none) |
| `get_region` `{ regionId }` | `get_region(region_id: i64)` | `RegionDetail` |
| `clear_index` `{}` | `clear_index()` | `()` — wipes DB + resets scan state |
| `get_last_root` `{}` | `get_last_root()` | `Option<String>` |

Serde: every model struct uses `#[serde(rename_all = "camelCase")]`.
`u64`/`i64` ids serialize as JS numbers (safe; ids are small).

### Backend internals (backend agent)

- `db.rs`: `rusqlite` (bundled). DB file at `app_data_dir()/filequest.db` (resolved via
  `AppHandle::path().app_data_dir()`; fall back to std::env::temp_dir when unavailable).
  Overridable with env `FILEQUEST_DB_PATH` for tests.
- Schema (migration v1, executed idempotently with `user_version`):

```sql
CREATE TABLE IF NOT EXISTS filesystem_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  absolute_path TEXT NOT NULL,
  extension TEXT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('file','folder')),
  file_size INTEGER,
  modified_at INTEGER,
  last_scanned_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fs_parent ON filesystem_entries(parent_id);
CREATE INDEX IF NOT EXISTS idx_fs_name ON filesystem_entries(name);
CREATE INDEX IF NOT EXISTS idx_fs_relative ON filesystem_entries(relative_path);

CREATE TABLE IF NOT EXISTS world_regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  source_entry_id INTEGER REFERENCES filesystem_entries(id) ON DELETE SET NULL,
  theme TEXT NOT NULL,
  description TEXT NOT NULL,
  map_id INTEGER NOT NULL,
  is_overworld INTEGER NOT NULL DEFAULT 0,
  accent_hue INTEGER NOT NULL DEFAULT 30
);
CREATE TABLE IF NOT EXISTS world_maps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  region_id INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  tile_data TEXT NOT NULL,          -- JSON array of tile ids
  seed INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS world_objects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  region_id INTEGER NOT NULL REFERENCES world_regions(id) ON DELETE CASCADE,
  linked_entry_id INTEGER REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  target_region_id INTEGER,
  object_type TEXT NOT NULL,
  name TEXT NOT NULL,
  position_x INTEGER NOT NULL,
  position_y INTEGER NOT NULL,
  interaction_type TEXT NOT NULL,
  subtitle TEXT,
  variant TEXT
);
CREATE INDEX IF NOT EXISTS idx_obj_region ON world_objects(region_id);
CREATE INDEX IF NOT EXISTS idx_obj_entry ON world_objects(linked_entry_id);

CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- keys: root_path, root_entry_id, world_seed
```

- `scanner.rs`: recursive walk from root, skipping symlinks (don't follow), inaccessible dirs
  logged into `errors`, cap at 20 000 entries (configurable), updates `ScanStatus` atomically
  every ~50 entries; respects an `AtomicBool` cancel flag. Always excludes the app's own
  `node_modules`/`target`/`.git`? NO — do not silently hide user folders; instead cap entries.
- `world.rs`: deterministic generator (seeded by FNV-1a hash of root path + region names).

  **Overworld map** — `width = 40`, `height = 28` (tiles). Outer 2-tile water border, mixed grass
  (plain/tufts/pebbles), dirt-path ring/roads with three path variants linking buildings, two ponds,
  a forest edge just inside the water border, a plaza in the centre with the noticeboard,
  search computer and fountain, central archive sign, district dressing (themed plants/lamps),
  a readable signpost beside every building, and trees/bushes/rocks/flowers scattered
  deterministically (seeded RNG — never `rand::random`). Buildings for each top-level folder are
  placed around the plaza on a deterministic layout grid (up to 12 regions; extra folders are
  reachable via the noticeboard/browser panel). Building sprite is 3×3 tiles; its *entrance tile*
  (bottom-centre) triggers `enter_region`. Player spawn: centre plaza (walkable tile).
  Objects: 1 `building` per region, 1 `noticeboard`, 1 `computer`, 1 `fountain`, ≥1 `sign`,
  ≥10 decoration objects.
  Path tiles must connect plaza → each building entrance (simple L-shaped roads; water never
  overwrites a path).

  **Region interior** — `width = 28`, `height = 20`. Wall border (tiles 8/9), theme floor pattern
  (stone compass ring, lab bench lanes, archive plank, garden checker, village stone walkway),
  a theme rug shape, carpet strip at entrance, `portal` at bottom-centre (`enter_overworld`),
  one `bookshelf`/`cabinet` per direct subfolder (max 8, placed along the walls, ordered
  alphabetically), themed wall furniture (lanterns, benches, flowers, rocks; non-structural tiles
  only), and `book` objects for files directly in the region folder or in the first
  subfolders (max 12 books spread on floor/stands; each linked to a real file entry id). Files
  deeper than that remain accessible via the React browser panel. If a region has zero files,
  place a `sign` saying the folder is empty.

  **Theme detection** — keyword match (case-insensitive) on the folder name:
  `math|phys|astron|stats` → `observatory` (label suffix "Observatory"),
  `chem|bio|sci|lab` → `laboratory` ("Laboratory"),
  `psych|history|geo|philo|archive` → `archive` ("Archive"),
  `eng|liter|read|writ|hindi|french|spanish|lang|sans|art|music` → `district`/`garden`
  (`lang|garden|hindi|sanskrit` → `garden` "Garden"; `art|music|drama` → `district` "District"),
  default → `village` ("District").
  Region display name = `<Folder name> <suffix>` (e.g. "Mathematics Observatory").
  `accentHue` = deterministic 0..360 from folder name hash.

  World seed = FNV-1a(rootPath) as i64; persisted in `app_state`.
  `world_layout_version` in `app_state` lets an existing world rebuild once after a layout
  change, keeping region ids, discovered regions and the saved player position.
  **Stability**: re-scanning the same root keeps identical coordinates (seed derived from root path
  + index position, not from timestamps).

- **Security**: every entry id is resolved through SQLite; absolute paths never come from the
  frontend after the initial picker. `open_file` re-validates that the stored path is inside the
  stored root (canonicalize both, check `starts_with`), and that it is a file. `search_files`
  and all other queries only read DB rows. No file is ever written/moved/deleted. Errors are
  `Err("human readable message")`, never panics. `open_file` uses the OS opener
  (`cmd /C start "" <path>` on Windows, `open` on macOS, `xdg-open` on Linux) with
  `Command::new(...).arg(path)` — no shell interpolation of unescaped user strings.

- **Tests**: `cargo test` in `src-tauri` must cover: scanning a temp fixture dir, DB round-trip,
  world determinism (same input → same tile data & object coordinates), path-traversal rejection,
  search. Fixture helper creates its own temp dir, never touches user data.

## 5. React ↔ Phaser contract (`src/contracts/game.ts`)

- `ASSET_KEYS` and `OBJECT_FRAMES` / `BUILDING_FRAMES` define spritesheet frame indices.
- React renders `<PhaserGame detail={currentDetail} onEvent={handleEvent} controllerRef={ref} />`.
  - `detail` is the `RegionDetail` to display (overworld or region).
  - `onEvent(GameEvent)` delivers `interact` (React opens the prompt / preview panel),
    `enter_region` (React calls `get_region` then `controller.setZone`), `exit_region`,
    `zone_changed`, `hotkey` (search `Tab`/`F`, map `M`, pause `Esc`), `ready`, `error`.
  - `controllerRef.current` is a `GameController` (`loadDetail`, `setZone`, `getPlayerTile`,
    `setInputEnabled`, `destroy`).
- Input: WASD/arrows move, `E` interact, `Esc` pause/close, `M` map, `Tab` search.
  Movement: velocity-based (150 px/s), 16px tile size, player body 12×10 px anchored at feet,
  collides with non-walkable tile ids and solid object footprints (buildings 3×2 bottom area,
  bookshelves 1×1, etc.). Camera follows with lerp + bounds; zoom 2.5 (roundPixels true).
- Interact zone: the nearest interactable object within 1.25 tiles of the player's tile, facing
  direction preferred. Shows a `[E]` hint via event `interact`? No — Phaser draws the highlight
  + prompt marker itself; React shows the contextual panel when `interact` fires.

## 6. Assets (ART agent)

Source packs (CC0, Kenney): `assets_raw/kenney/{tiny-town,tiny-dungeon,roguelike-rpg-pack,micro-roguelike}`.
`tools/process_assets.mjs` (Node, no Python available) must compose **final sheets under
`public/assets/`** using the exact layout required by `src/contracts/game.ts`:

| File | Sheet layout | Frame meaning |
|---|---|---|
| `public/assets/tiles/terrain.png` | 16×16 tiles, 57 frames in 1 row (912×16) | frame id == `WorldMapData.tileData` value (0..56) |
| `public/assets/sprites/player.png` | 16×24 frames, 4 cols × 4 rows: rows = down, left, right, up; cols = walk frames | top-down character with idle + 3 walk frames |
| `public/assets/sprites/buildings.png` | 48×48 frames, 16 frames in 1 row | order: observatory, laboratory, archive, district, garden, village, … (see `BUILDING_FRAMES`) |
| `public/assets/sprites/objects.png` | 16×16 frames, index == `OBJECT_FRAMES[type]` (0..27) | building, cabinet, book, noticeboard, computer, portal, tree, bush, rock, lantern, fountain, sign, flower, bench, npc, study_desk, shrine, cabinet_virtual, table, chair, plant, lamp, bed, counter, wardrobe, painting, shelf_decor, stool |
| `public/assets/sprites/props.png` + `props.json` | TexturePacker **hash atlas**, per-frame sizes | World Gen 2.0 world props. An object whose `variant` equals an atlas frame name (`tree_oak`, `lamp_post`, `fountain`, …) renders that frame instead of the 16×16 glyph |
| `public/assets/sprites/particles.png` + `particles.json` | 12×12 atlas | ambient particle sprites (fireflies, autumn leaves, snow, sparkles) |
| `public/assets/sprites/waterfall.png` + `waterfall.json` | 56×72 × 5 frames | animated waterfall landmark |
| `public/assets/manifest.json` | — | array of `{ id, file, category, width, height, frameWidth, frameHeight, frames, frameNames, tileset, biomes, animation, collision, source, licence }` |

`tools/validate_assets.mjs` checks every manifest entry (file exists, declared dimensions match the
PNG, `frames * frameWidth == width`, valid licence enum, known biome keys). Raw source sheets for
the World Gen 2.0 art live in `assets_raw/New Generated/` and are cut by
`tools/extract_world_assets.mjs` (config: `tools/world_assets.config.mjs`).

- **No anti-aliasing, nearest-neighbour only, 16px grid aligned, transparent PNGs.**
- `collision`: `{ shape: "none" | "box", width, height, offsetX, offsetY }` in source pixels.
- `source` = `"Kenney CC0 pack: <pack> (<tile ids>); composed by tools/process_assets.mjs"`,
  `licence` = `"CC0-1.0"`. Never invent a licence.
- The World Gen 2.0 plan (`docs/WORLD_GEN_2.0_PLAN.md` §3.2.1) extends the manifest with
  `tileset`, `biomes` and `animation`, and widens the licence enum to `CC-BY-4.0` (requires
  `attribution` + in-app credits) and `Original-CC0` (disclosed AI/programmatic originals).
  That lands in the PR adding the first non-Kenney asset; until then the line above stands.
- Also write `src-tauri/icons/{32x32.png,128x128.png,icon.png,icon.ico}` (simple FileQuest emblem).
- Raw packs stay untouched in `assets_raw/`.

Use `pngjs` (devDependency may be added by the art agent: `npm i -D pngjs`).

## 7. UI design language (UI agent)

Cozy indie-RPG, warm palette (`#2b1d2a` ink, `#f4e4c1` parchment, `#e08a3c` amber, `#6b9e5e`
moss, `#3f6c8e` deep water), pixel fonts (`@fontsource/press-start-2p` for headings,
`@fontsource/vt323` for body/UI). Tailwind v4 (`@import "tailwindcss";` in `src/styles.css`, the
`@tailwindcss/vite` plugin is already configured). The game viewport is always the main focus;
panels are chunky framed overlays with 2–4px borders and hard drop shadows (no soft blur).
Screens: `welcome → select → scanning → generating → world`.

- `src/lib/api.ts`: `invoke` wrappers using `@tauri-apps/api/core`, **plus** a browser mock
  (`src/lib/mockApi.ts`) that is used automatically when `window.__TAURI_INTERNALS__` is absent
  (so `npm run dev:vite` is visually testable in a normal browser with a fake "School" tree).
  The mock must return data with the exact shapes above.
- Directory picker: `@tauri-apps/plugin-dialog` `open({ directory: true })`; in mock mode return
  a fake path `"C:/School"`.
- Search palette (Tab), map overlay (M), pause (Esc), region browser panel (non-game access to
  folders/files, always available), file preview with metadata + Open / Reveal buttons.

## 8. Ownership

| Agent | Owns |
|---|---|
| Lead | `src/contracts/**`, `docs/ARCHITECTURE.md`, root configs, `README.md`, final integration |
| Backend | `src-tauri/**` (excl. tauri.conf.json, capabilities) |
| Game | `src/game/**` |
| UI | `src/App.tsx`, `src/main.tsx`, `src/styles.css`, `src/lib/**`, `src/components/**` |
| Art | `tools/process_assets.mjs`, `public/assets/**`, `src-tauri/icons/**`, `public/assets/manifest.json` |
| QA | `tests/**`, `scripts/qa*`, `docs/QA_REPORT.md` |

---

## v0.2.0 additive layer (see docs/V0.2.0_ENHANCEMENT.md)

The 13 original commands, v1 tables, tile ids and world coordinates are unchanged. v0.2.0 adds:
- Migration v2: `document_content`, `document_chunks`, `document_chunks_fts` (FTS5),
  `document_classifications`, `virtual_collections`, `virtual_collection_items`.
- Modules: `extract.rs` (offline text extraction), `chunk.rs`, `content.rs` (background
  incremental content index on its own connection), `ai/` (provider trait: Noop /
  OpenAI-compatible; API key in OS keyring).
- Commands (`FileQuestApiV2`): `rescan_directory` (incremental entry diff; keeps unchanged ids,
  invalidates derived content of changed/removed files, refreshes the world while preserving
  region ids), `get_file_preview`, `search_content`, `start_content_index`,
  `cancel_content_index`, `get_content_status`, `get_ai_status`, `set_ai_config`,
  `test_ai_connection`, `delete_ai_data`, `get_document_insight`, `summarize_file`,
  `get_related_files`, `semantic_search`, `get_virtual_collections`, `ask_assistant`,
  `get_player_state`, `save_player_state`.
- World overlay: one `npc` (Archivist, `open_assistant`) and `cabinet_virtual` objects
  (`open_collection`, `collectionId`) placed on free overworld tiles; baseline object
  coordinates are never modified.
- Content indexing resumes automatically on boot when the index contains documents but no
  content/classification rows (pre-v0.2 worlds).
