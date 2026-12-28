# Architecture

## Stack

| Layer | Technology |
|---|---|
| Desktop shell | Tauri 2 (Rust) |
| Frontend shell | React 19 + TypeScript + Vite 7 |
| Game | Phaser 3.90 (top-down pixel world) |
| Styling | Tailwind CSS 4 + pixel fonts (`Press Start 2P`, `VT323`) |
| Backend | Rust — SQLite via `rusqlite` (bundled), FTS5 |
| AI (optional) | Provider trait: `Noop`, OpenAI-compatible (local or cloud), Google Gemini |
| Assets | Kenney CC0 packs composed by `tools/process_assets.mjs` |

## Data flow

```
React shell (screens, panels, data fetching)
   │  invoke<T>("cmd", args)  ────────────┐        ┌───────────────┐
   │  emits GameEvent                       │        │  Rust backend │
   ▼                                        ▼        │  (src-tauri)  │
Phaser game (scenes: Overworld / Region)  api.ts ──▶ │  SQLite + FS  │
                                                     └───────────────┘
```

- **Rust is the source of truth.** The frontend never computes filesystem data and never sends absolute paths except the one initial `rootPath` chosen by the native directory picker.
- World layout (regions, map tiles, object positions) is generated deterministically **in Rust** and persisted in SQLite, so restarts show the identical map.
- Phaser renders a `RegionDetail` and emits semantic events. React owns all panels (interaction prompt, file preview, search, region browser, map overlay).

## Rust modules (`src-tauri/src`)

| Module | Responsibility |
|---|---|
| `commands.rs` | All Tauri commands (thin, validated) |
| `scanner.rs` | Recursive directory scan, incremental rescan, content/tree indexing |
| `world.rs` | Deterministic world generation (overworld, interiors, objects, themes) |
| `extract.rs` | Text extraction: txt/md/code/csv/json/html/docx/PDF (+ Tesseract OCR) |
| `content.rs` | Background content index, FTS5 search, insight, collections, duplicates |
| `chunk.rs` | Text chunking for embeddings |
| `ai/mod.rs`, `ai/provider.rs` | Provider abstraction, config, keyring storage |
| `ai/embeddings.rs` | Chunk embeddings build + hybrid search |
| `ai/assistant.rs` | Multi-turn grounded Archivist, citations, offline fallback |
| `db.rs` | Schema + migrations (v1, v2, v3), safe recovery |
| `models.rs` | Serde camelCase structs shared with TS contracts |

## Frontend modules (`src`)

| Path | Responsibility |
|---|---|
| `contracts/` | Types shared with the backend (single source of truth for IPC) |
| `lib/api.ts` | `invoke` wrappers + automatic browser mock switch |
| `lib/mockApi.ts` | Fake "School" dataset for browser-only preview |
| `game/` | Phaser scenes, tiles, click-to-move utilities, React↔Phaser bridge |
| `components/` | Screens, HUD, panels (preview, search, assistant, AI settings…) |
| `lib/format.ts`, `lib/worldTheme.ts`, `lib/sound.ts`, `lib/storage.ts` | Pure helpers, theme mapping, WebAudio cues, local prefs |

## Database schema

Migrations are applied idempotently using `PRAGMA user_version`.

**v1 — filesystem + world**

- `filesystem_entries` — every indexed file/folder (`id`, `parent_id`, `name`, `relative_path`, `absolute_path`, `extension`, `entry_type`, `file_size`, `modified_at`, `last_scanned_at`)
- `world_regions` — one per top-level folder + overworld (`theme`, `description`, `map_id`, `is_overworld`, `accent_hue`)
- `world_maps` — `width`, `height`, `tile_data` (JSON tile ids), `seed`
- `world_objects` — interactive objects (`linked_entry_id`, `target_region_id`, `object_type`, `position_x/y`, `interaction_type`, `subtitle`, `variant`)
- `app_state` — `root_path`, `root_entry_id`, `world_seed`, `world_layout_version`

**v2 — content & intelligence**

- `document_content` — extracted text per entry
- `document_chunks` + `document_chunks_fts` (FTS5) — searchable chunks
- `document_classifications` — deterministic doc type / subject / topics / key points
- `virtual_collections` + `virtual_collection_items` — topic clusters ("AI Collections")

**v3 — semantic + assistant**

- `document_embeddings` — chunk vectors
- `assistant_messages` — persisted Archivist conversation

**v4 — study workflow**

- `study_items` — one row per file on the study list (`entry_id` PK, `status` todo/doing/done, `note`, timestamps; cascades with `filesystem_entries`)

## IPC commands

All commands live in `commands.rs`, are registered in `lib.rs`, and return `Result<T, String>` with human-readable errors. Rust args are `snake_case`, JS passes `camelCase`.

**v0.1 — files & world**

`select_root_directory`, `scan_directory`, `get_scan_status`, `cancel_scan`, `get_directory_tree`, `get_file_metadata`, `open_file`, `reveal_file`, `search_files`, `get_world_state`, `get_region`, `clear_index`, `get_last_root`

**v0.2 — search, AI, rescan**

`rescan_directory`, `get_file_preview`, `search_content`, `start_content_index`, `cancel_content_index`, `get_content_status`, `get_ai_status`, `set_ai_config`, `test_ai_connection`, `delete_ai_data`, `get_document_insight`, `summarize_file`, `get_related_files`, `semantic_search`, `get_virtual_collections`, `ask_assistant`, `get_player_state`, `save_player_state`, `ask_assistant_turn`, `get_assistant_history`, `clear_assistant_history`, `find_duplicates`, `get_embedding_status`, `start_embedding_index`, `cancel_embedding_index`

**v0.3 — study list**

`list_study_items`, `set_study_item`, `remove_study_item`

## Security model

- Every entry id is resolved through SQLite. Absolute paths never come from the frontend after the initial picker.
- `open_file` / `reveal_file` canonicalize the stored path and verify it is inside the stored root and is a file.
- Read-only: FileQuest never moves, renames or deletes files.
- No network requests unless an AI provider is explicitly enabled; cloud providers require explicit consent.
- API keys are stored in the Windows Credential Manager — never in SQLite or the frontend.
- Errors are human-readable messages, never panics.

## Tests

- `npm test` — Vitest (contracts, format, mock API, pathfinding, world theme, v2 features)
- `npm run test:rust` — `cargo test` (scanner, DB, world determinism, path containment, extraction, FTS, duplicates, rescan)

See [Development](Development) for CI and the asset pipeline.
