# Development

## Project layout

```
src/                    React shell, contracts, Phaser game, UI components
  contracts/            Shared TS contracts (source of truth for IPC)
  game/                 Phaser scenes, tiles, click-to-move, React↔Phaser bridge
  components/           Screens, HUD, panels (preview, search, assistant, AI settings …)
  lib/                  api.ts (Tauri invoke + mock), format, theme, storage, sound
src-tauri/              Rust backend: commands, SQLite migrations, scanner, worldgen,
                        content extraction/FTS5, AI provider layer
public/assets/          Runtime sprite sheets + manifest (CC0 Kenney + composed)
assets_raw/kenney/      Raw CC0 packs (git-ignored; re-fetch with the script)
tools/                  Asset pipeline scripts
tests/                  Vitest suites
docs/                   ARCHITECTURE.md, blueprints/reports, wiki source pages
```

## Build & test

```bash
npm run build:vite        # typecheck + production web build
npm test                  # Vitest (5 suites, 77 tests)
npm run test:rust         # cargo test in src-tauri
npm run tauri dev         # run the desktop app
npm run tauri build       # MSI + NSIS installers
```

Rust tests live in `src-tauri/tests/` (`backend_tests.rs`, `v2_tests.rs`) plus module unit tests. They cover scanning a temp fixture directory, DB round-trips, world determinism, path-traversal rejection, search escaping, incremental rescan, extraction/chunking, duplicates, FTS, the AI noop flow and the study list. Fixtures create their own temp dirs and never touch user data.

## CI (`.github/workflows/ci.yml`)

| Job | Runs on | Steps |
|---|---|---|
| `frontend` | push / PR to `main` | `npm ci` → `tsc --noEmit` → `npm test` → `npm run build:vite` |
| `rust` | push / PR to `main` | `cargo test --manifest-path src-tauri/Cargo.toml` |
| `tauri-build` | `workflow_dispatch` | `npm run tauri build`, uploads NSIS bundles as an artifact |

## Asset pipeline

- `assets_raw/kenney/` holds the raw CC0 packs (Tiny Town, Tiny Dungeon, Roguelike/RPG Pack, Micro Roguelike) — not committed.
- `node tools/fetch_assets.mjs` re-downloads them.
- `node tools/process_assets.mjs` composes the runtime spritesheets, `public/assets/manifest.json` and app icons (`pngjs`, nearest-neighbour, 16px grid).
- `public/assets/manifest.json` records frame layout, collision, source pack and licence for every sheet.
- All third-party art is **CC0 1.0** — see `docs/ART_CREDITS.md`.

## Adding an IPC command (checklist)

1. Add/extend structs in `src-tauri/src/models.rs` (`#[serde(rename_all = "camelCase")]`).
2. Implement the `#[tauri::command]` in `src-tauri/src/commands.rs` — validate inputs, return `Result<T, String>` with a human-readable error.
3. Register it in `tauri::generate_handler![...]` in `src-tauri/src/lib.rs`.
4. Add a typed wrapper in `src/lib/api.ts` and a matching mock in `src/lib/mockApi.ts` (keeps the browser preview working).
5. Mirror the TypeScript type in `src/contracts/`.
6. Add a backend test.

## Rules of the codebase

- **Rust is the source of truth.** Frontend never sends absolute paths after the initial picker.
- **Read-only.** No file write/move/rename/delete. Only `open_file` / `reveal_file` hand off to the OS.
- **Deterministic world.** Seeded RNG only — never `rand::random` or clock-based seeds.
- **Offline by default.** Any network request requires an explicitly enabled AI provider and consent.
- **Errors are messages, not panics.**
- **Never fake data.** A `book` object must link a real indexed entry id.

## Documentation map

| Doc | Contents |
|---|---|
| `README.md` | overview, setup, scripts, troubleshooting |
| `docs/ARCHITECTURE.md` | full contracts, schema, world rules |
| `docs/V0.2.0_BLUEPRINT.md` | audit, roadmap, AI/world/test plans |
| `docs/V0.2.0_ENHANCEMENT.md` | v0.2.0 feature sprint record |
| `docs/V0.2.0_COMPLETION.md` | requirements audit and release report |
| `docs/V0.2.0_VALIDATION.md` | live validation report |
| `docs/ART_CREDITS.md` | asset provenance |
| `docs/wiki/` | source of this wiki |
