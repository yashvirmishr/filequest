# FileQuest — Implementation Report (v0.1.0, MVP)

Project root: `C:\Users\yashv\OneDrive\Desktop\Everything (1)\Everything (1).W\Yashvir\totally random stuff\AI BS\Projects\filequest_SytaxHacks2026`

## 1. What works right now

Verified by running the real Tauri app (`npm run tauri dev`) and against the Rust test suite:

- Desktop app launches (Tauri 2 + React 19 + Vite 7 + Phaser 3.90 + Rust + SQLite).
- Welcome → directory selection → live scanning → world generation → overworld → subject region flow works with the real backend.
- A real school folder tree is scanned and indexed into SQLite (observed: 1,913 entries from `school/Textbooks`), no files modified.
- Overworld renders (40×28 tiles), subject buildings (3×3), plaza, pond, paths, decorations.
- Player movement + 4-direction animation, camera follow + dynamic zoom, tile/object collision.
- Interact (`E`) with buildings → enter region; interior has portal, bookshelves per subfolder, books for real files.
- File metadata panel and `open_file` / `reveal_file` through the OS (shell-free opener, root-validated).
- Search palette (`TAB`) via `search_files`; conventional file browser panel; noticeboard; map overlay with travel; pause menu with "Change folder".
- World is deterministic and persisted: same root → same map coordinates (regression-tested across rescans).
- Browser mock mode: `npm run dev:vite` runs the whole UI without Tauri using an in-memory fake "School" tree.

## 2. Architecture (as built)

```
React shell (screens, panels, data)  ──invoke──▶  Rust backend (src-tauri) ──▶ SQLite + filesystem
        │ emits GameEvent                                    │
        ▼                                                    ▼
Phaser game (BootScene, WorldScene)                deterministic worldgen
```

- **Contracts** (lead-owned, single source of truth): `src/contracts/types.ts`, `src/contracts/game.ts`, `docs/ARCHITECTURE.md`.
- **Rust ↔ JS**: 13 Tauri commands — `select_root_directory`, `scan_directory`, `get_scan_status`, `cancel_scan`, `get_directory_tree`, `get_file_metadata`, `open_file`, `reveal_file`, `search_files`, `get_world_state`, `get_region`, `clear_index`, `get_last_root`.
- **SQLite tables**: `filesystem_entries`, `world_regions`, `world_maps`, `world_objects`, `app_state`. DB at `%APPDATA%\com.filequest.app\filequest.db`; override with `FILEQUEST_DB_PATH`.
- **Coordinate convention**: building `positionX/Y` = entrance tile (bottom-centre of 3×3 footprint, solid tiles are the 2 rows above the doorway). All other objects occupy one tile.
- **Tile ids**: 0 grass, 1 grass_alt, 2 path, 3 path_alt, 4 water(blocked), 5 sand, 6 plank, 7 stone, 8 wall(blocked), 9 window wall(blocked), 10 doorway, 11 carpet, 12 void(blocked).
- **World generation** (Rust, deterministic, seeded by FNV-1a of root path): overworld 40×28 with up to 12 building slots; one interior per top-level folder, 28×20, walls + floor + portal + up to 8 shelves (direct subfolders) + up to 12 books linked to real file ids.
- **Themes by folder keyword**: math/physics/astro → Observatory, chem/bio/lab → Laboratory, psych/history/geo/philo → Archive, english/literature/art/music → District, hindi/language → Garden, default → Village/District.
- **Security**: only the folder picker supplies an absolute path; everything else is by `entryId`. Canonical-path containment check before opening; files are never moved/renamed/deleted; per-entry fallbacks never follow symlinks; scan is cancellable and transactional.

## 3. Component ownership (agent swarm)

| Agent | Role | Files |
|---|---|---|
| Lead (1) | architecture, contracts, configs, review, integration, launch | `src/contracts/**`, `docs/ARCHITECTURE.md`, `vite.config.ts`, `tsconfig.json`, `index.html`, `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `src-tauri/rust-toolchain.toml` |
| Worker 1 (2) | Rust backend | `src-tauri/Cargo.toml`, `build.rs`, `src/*.rs`, `tests/backend_tests.rs` |
| Worker 2 (3) | Phaser engine | `src/game/**` |
| Worker 3 (4) | React UI | `src/App.tsx`, `src/main.tsx`, `src/styles.css`, `src/lib/**`, `src/components/**` |
| Worker 4 (5) | Art pipeline (Kenney CC0) | `tools/process_assets.mjs`, `public/assets/**`, `src-tauri/icons/**`, `docs/ART_CREDITS.md` |
| Reviewers (6–8) | code review | read-only: backend, game, UI passes |

Earlier worker-4 failure (image batch limit) was resumed and finished.

## 4. Art pipeline

- Source: Kenney CC0 packs (Tiny Town, Tiny Dungeon, Roguelike RPG Pack, Micro Roguelike) downloaded to `assets_raw/kenney/` via `tools/fetch_assets.mjs`.
- `tools/process_assets.mjs` composes the runtime sheets (Node + pngjs; Python unavailable):
  - `public/assets/tiles/terrain.png` 208×16 (13 tiles)
  - `public/assets/sprites/player.png` 64×96 (4 dirs × 4 frames, 16×24)
  - `public/assets/sprites/buildings.png` 288×48 (6 themes, 48×48)
  - `public/assets/sprites/objects.png` 224×16 (14 object types)
  - `public/assets/manifest.json` (dimensions, frames, collision boxes, source, licence CC0-1.0)
  - app icons in `src-tauri/icons/` including `icon.ico`
- Credits in `docs/ART_CREDITS.md`.

## 5. Review findings fixed after first integration

- Command injection in Windows `open_file` (`cmd /C start` replaced by shell-free `open` crate).
- Verbatim `\\?\` path no longer passed to the OS opener.
- Building anchor mismatch (Rust entrance-tile vs game top-left) unified everywhere (game, mock, MapOverlay).
- Interior seed now derived from relative paths (rescan no longer changes layouts).
- Scan + worldgen now one SQLite transaction; cancelled/failed scan preserves previous index; concurrent-scan guard.
- `ScanState::Done` only after worldgen commits; validation failures set `Error`.
- Overworld region `source_entry_id = NULL` and no longer loads the full file list.
- Malformed `tile_data` returns an error; `search_files` limit 0 returns empty.
- Game: boot-time controller calls accepted, Tab capture removed (typing in modals works), key-repeat guard on `E`, resize-aware camera zoom, StrictMode-safe destroy, `zone_changed` only on real zone changes, fresh interaction lookup.
- UI: travel re-entrancy guard, no duplicate `zone_changed` fetch/double apply, folder breadcrumbs root crumb, stale search results discarded, scanning poll stopped on terminal state, Back cancels backend scan, prompt clears when walking away, kind badge uses backend `FileMetadata.kind`, error boundary added.

Checks after fixes: `tsc --noEmit` clean, `vite build` OK, `cargo test` 9/9 OK, real app launched and used.

## 6. Known limitations / not done yet

- No README yet, no production `tauri build` bundle test yet, no frontend Vitest test files yet (only Rust tests exist), repo is not a git repository yet.
- No AI features (by design for MVP): no NPC assistant, no semantic search, no auto-categorisation beyond keyword themes.
- Regions beyond 12 top-level folders get no overworld building (reachable via map overlay travel and file browser panel).
- Region interiors show at most 8 subfolder shelves and 12 books; deeper files only via the folder browser panel.
- Player position is not persisted between launches (world layout is).
- No sound/music, no save slots, no settings screen.
- No live filesystem watcher: files added after scanning require a rescan ("Change folder").
- Asset art is composed from CC0 Kenney tiles plus some procedurally composed sprites; not a bespoke full tileset.
- Only Windows was tested (MSVC toolchain pinned via `src-tauri/rust-toolchain.toml` because bundled SQLite needs it).

## 7. How to launch

```bash
cd "C:\Users\yashv\OneDrive\Desktop\Everything (1)\Everything (1).W\Yashvir\totally random stuff\AI BS\Projects\filequest_SytaxHacks2026"
npm install            # only if node_modules is missing
npm run tauri dev      # launches the desktop app (Vite on :1420 + Rust)
```

Browser-only UI preview (mock data, no Tauri): `npm run dev:vite` → http://127.0.0.1:1420

Other scripts: `npm run tauri build` (bundled app), `npm test` (vitest, to be added), `npm run test:rust`, `node tools/fetch_assets.mjs`, `node tools/process_assets.mjs`.
