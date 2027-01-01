# FileQuest

**Your files. Your world.**

FileQuest turns a local school directory into a cozy top-down pixel-art RPG you can explore — while remaining a real, read-only file explorer. Folders become regions, documents become books and shelves, and optional on-device/cloud AI helps you understand what is inside.

Version: **0.5.0-dev** · Stack: Tauri 2 · Rust · React 19 · TypeScript · Vite 7 · Phaser 3.90 · Tailwind CSS 4 · SQLite (rusqlite)

---

## Features

### World
- **World Gen 2.0**: a 72×52 overworld built as a central **Campus Town** hub with four explorable
  regions around it — **Autumn Woods** (north-west), **Snowfield** (north-east), **Lakeside**
  (south-west) and **Meadow Commons** (south-east). Region borders wander organically instead of
  following straight lines, and each region has its own ground tile family.
- **Campus Town**: a paved plaza with a fountain, noticeboard, search terminal, market stall,
  benches and lanterns, ringed by up to 16 building slots (one per top-level folder), joined by
  inlaid streets and marked by stone and wooden gates onto each region.
- **Geography**: a large Lakeside lake with a sand bank, a walkable frozen lake in the Snowfield,
  a meadow pond, and a river that drains the frozen lake down to the southern coast — bridged
  wherever a regional trail crosses it. Wooden structures (pavilion, gazebo, ruins, monument,
  well) mark each region.
- **Biome dressing**: trees, undergrowth and rocks placed from a forest-density field, so Autumn
  Woods is a dense maple forest, the Snowfield holds frosted pines, and the Meadows stay open.
  Every prop is drawn from a per-prop atlas (tall trees, lanterns, fountains…), depth-sorted so
  the player walks behind a trunk and in front of a fence.
- **Ambient weather**: falling leaves in Autumn Woods, snow in the Snowfield, fireflies by the
  Lakeside, drifting pollen over the Meadow — one emitter per region, only the region under the
  camera emits, and it is disabled under reduced-motion.
- Deterministic and persistent: the same folder always produces the same world, an older layout
  is rebuilt once without losing region ids, discovered regions or learning data.
- 16×16 tile grid, 4-direction player animation, tile + object collision, camera follow with
  adaptive zoom, fade zone transitions. Building name plaques label the campus.
- Themed interiors: each region's interior has its own floor pattern, rug shape and wall
  furniture (star lanterns and meteorites in observatories, herb planters in laboratories,
  reading lamps in archives, flower beds in gardens).
- Interact with doors, shelves, books, noticeboard, search terminal, and the Archivist NPC (`WASD`/arrows, `E`, `TAB`, `M`, `ESC`). Click or tap the ground to walk there; click a building to walk to it and enter.
- Highlight-in-world: search results can jump you to the right region and pulse the matching object.
- Zone title card announces each region as you enter; lanterns flicker and warm motes drift over the campus.
- Player region/position persists between sessions. The map upgrade is automatic: a world built by an older layout is rebuilt once while keeping your discovered regions and position.

### Intelligence (works offline by default)
- **Content indexing**: extracts text from txt, md, code, csv, json, html, docx and PDFs (native text). Scanned image-only PDFs are OCR'd with [Tesseract](https://tesseract-ocr.github.io/) when it is installed (set `FILEQUEST_TESSERACT` or put `tesseract` on PATH). Without Tesseract they fail cleanly with a message that says how to enable OCR. Images get inline previews.
- **Hybrid semantic search**: chunk embeddings are built on demand (AI Settings → Build embeddings; provider-agnostic: `nomic-embed-text` for local, `gemini-embedding-001` for Google, `text-embedding-3-small` for OpenAI-compatible, override with `FILEQUEST_EMBEDDING_MODEL`) and fused with FTS5 via reciprocal rank fusion; falls back to keyword search when unavailable.
- **Full-text search (SQLite FTS5)** with ranked matches and snippets — no AI key required.
- **Deterministic document insight**: doc type, subject, topics, key points; related documents by topic/name similarity.
- **AI-provided insight (optional)**: summaries, classification, assistant answers grounded in your files with source references.
- **AI Collections**: topic clusters (virtual collections) shown as glowing cabinets in the overworld and listed in the Noticeboard.
- **Archivist NPC** (multi-turn, persisted conversation): answers questions grounded in retrieved excerpts with validated, clickable source citations; follow-up questions keep context. Without an AI provider it answers offline with a deterministic library search (`Library (offline)` badge).
- **Study Desk** (one per region + overworld): a focused revision workspace with topic chips from your collections, recent documents and quick actions.
- **AI provider layer**: `none` (default) · `local` (Ollama / LM Studio OpenAI-compatible endpoint) · `openai-compatible` (any compatible endpoint) · `google` (Google Gemini via Google AI Studio API key) — keys stored in the Windows Credential Manager, never in SQLite or the frontend).

### Study workflow
- **Study list**: add any file from its preview (**Add to study list**) and track it as *To study → Studying → Done* with a short note. It lives in SQLite, survives restarts, and clears itself when a file disappears in a sync.
- **Study Desk**: the world's desk (or the HUD chip **Study list: N to go**) shows your study list with one-click *Start / Done / Reopen*, plus topic chips and recent documents.

### File management
- Welcome → select folder → live scan → world generation flow.
- Conventional browser with sorting, kind filters, breadcrumbs, copy path.
- **Incremental rescan**: Pause → **Sync changes** picks up files and folders added, changed or removed since the last scan without clearing the index. Unchanged entries keep their ids, and the world refreshes in place. The app also checks quietly when the window regains focus (and every two minutes) and only refreshes when something changed.
- **Duplicate finder**: the Noticeboard lists files whose extracted text is identical, with size and copy count, so you can review them.
- Search palette with **Names** / **Contents** / **AI** modes; previews with text, code, images; Open in OS / Reveal in file manager; recents & favourites persisted.
- Small WebAudio sound cues for interaction and travel, with a **Sound: On/Off** toggle in the pause menu.

### Safety
- All file access is validated in Rust and confined to the chosen root.
- The app never moves, renames or deletes files (read-only by design, except opening the file in its OS app).
- No network requests at all unless you explicitly enable an AI provider; cloud providers require explicit consent and show what is sent.
- **Your data** (pause menu) shows what is stored locally, exports a JSON copy, and can delete AI-generated data (summaries, topics, embeddings, assistant history, AI settings, API key) or forget local settings. The app never uploads anything unless you turn AI on.

---

## Setup & run

**Prerequisites** (Windows): Node 24+, Rust toolchain with the MSVC target (pinned via `src-tauri/rust-toolchain.toml`), Microsoft Visual C++ Build Tools, WebView2 runtime.

```bash
npm install
npm run tauri dev      # desktop app (Vite on :1420 + Rust)
```

Production build:

```bash
npm run tauri build    # installers in src-tauri/target/release/bundle/{msi,nsis}/
```

FileQuest is a **desktop app only** — it reads your real folders through the Rust
backend. Opening the Vite dev URL in a plain browser tab shows a "Desktop app
required" card; there is no browser fallback or fake data.

### Scripts

| Script | Purpose |
|---|---|
| `npm run tauri dev` | Run the desktop app |
| `npm run tauri build` | Build Windows installers (MSI + NSIS) |
| `npm run build:vite` | Typecheck + production web build |
| `npm test` | Vitest unit tests (pure TS logic) |
| `npm run test:rust` | Rust backend tests (real database, real files) |
| `node tools/fetch_assets.mjs` | Re-download the CC0 Kenney asset packs |
| `node tools/process_assets.mjs` | Regenerate runtime sprite sheets, manifest and icons |

---

## Using AI (optional)

1. Open **Pause (Esc) → AI Settings** (or the gear in the HUD).
2. Tick **Enable AI features** (explicit consent).
3. Choose a provider:
   - **Local**: endpoint `http://localhost:11434/v1` (Ollama) or `http://localhost:1234/v1` (LM Studio), model e.g. `llama3.1` or whatever you have pulled. Nothing leaves your PC.
   - **OpenAI-compatible**: your endpoint + model + API key (stored in the OS credential store; write-only from the UI).
   - **Google Gemini (AI API)**: paste an API key from Google AI Studio; the default endpoint is `https://generativelanguage.googleapis.com/v1beta/openai` and the default model `gemini-3.5-flash-lite` (both editable).
4. **Test connection**, then **Save**.
5. Use **Summarise this document** in a file preview, the **AI** tab in search, or talk to the Archivist NPC.

Without a provider, everything except the AI-labelled actions keeps working: content search, insights, related documents, and AI collections (deterministic topic clusters).

---

## Project layout

```
src/                    React shell, contracts, Phaser game, UI components
  contracts/            Shared TS contracts (source of truth for IPC)
  game/                 Phaser scenes, tiles, React↔Phaser bridge
  components/           Screens, HUD, panels (preview, search, assistant, AI settings …)
  lib/                  api.ts (Tauri invoke), format, theme, storage
src-tauri/              Rust backend: commands, SQLite migrations, scanner, worldgen,
                        content extraction/FTS5, AI provider layer
public/assets/          Runtime sprite sheets + manifest (CC0 Kenney + composed)
assets_raw/kenney/      Raw CC0 packs (git-ignored; re-fetch with the script above)
tools/                  Asset pipeline scripts
tests/                  Vitest suites
docs/                   ARCHITECTURE.md, wiki/ (GitHub wiki source), research briefs,
                        blueprints, reports, ART_CREDITS.md, E2E.md
```

## Documentation

- **[Wiki](https://github.com/yashvirmishr/filequest/wiki)** — Getting Started, Controls, Architecture, World Generation, Search & AI, File Management, Development, Changelog (source in `docs/wiki/`)
- `docs/ARCHITECTURE.md` — contracts, commands, schema, world rules
- `docs/V0.2.0_BLUEPRINT.md` — audit, roadmap, AI/world/test plans
- `docs/V0.2.0_ENHANCEMENT.md` — v0.2.0 intelligence + experience sprint record
- `docs/V0.2.0_COMPLETION.md` — v0.2.0 requirements audit and release report
- `docs/ART_CREDITS.md` — asset provenance (all CC0 1.0)

## Troubleshooting

- **`dlltool.exe not found` / sqlite build errors** — the bundled SQLite needs MSVC. `src-tauri/rust-toolchain.toml` pins `stable-x86_64-pc-windows-msvc`; if your install lacks it: `rustup toolchain install stable-x86_64-pc-windows-msvc`.
- **Database location** — `%APPDATA%\com.filequest.app\filequest.db`. A corrupt DB is renamed to `filequest.db.corrupt-<ts>` and recreated automatically. Override the path with `FILEQUEST_DB_PATH`.
- **Scanned PDF shows a notice** — scanned (image-only) PDFs need Tesseract OCR. Install Tesseract OCR and add `tesseract` to PATH, or set `FILEQUEST_TESSERACT` to `tesseract.exe`. Without it, the preview and content indexing show a clear "OCR is unavailable" message. Supported page images: JPEG and uncompressed/Flate-compressed bitmaps (JBIG2/CCITT/JPX-only PDFs are not OCR'd).
- **AI key** — set via AI Settings (keyring) or the `FILEQUEST_AI_API_KEY` environment variable as a fallback.

## Credits

Art composed from Kenney CC0 packs (Tiny Town, Tiny Dungeon, Roguelike/RPG Pack, Micro Roguelike) — see `docs/ART_CREDITS.md`. All third-party licences are CC0 1.0.
