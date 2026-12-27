# FileQuest

**Your files. Your world.**

FileQuest turns a local school directory into a cozy top-down pixel-art RPG you can explore — while remaining a real, read-only file explorer. Folders become regions, documents become books and shelves, and optional on-device/cloud AI helps you understand what is inside.

Version: **0.2.0** · Stack: Tauri 2 · Rust · React 19 · TypeScript · Vite 7 · Phaser 3.90 · Tailwind CSS 4 · SQLite (rusqlite)

---

## Features

### World
- Deterministic, persistent overworld (40×28 tiles) with subject buildings for each top-level folder and interiors per region (28×20).
- 16×16 tile grid, 4-direction player animation, tile + object collision, camera follow with adaptive zoom, fade zone transitions.
- Interact with doors, shelves, books, noticeboard, search terminal, and the Archivist NPC (`WASD`/arrows, `E`, `TAB`, `M`, `ESC`).
- Highlight-in-world: search results can jump you to the right region and pulse the matching object.
- Player region/position persists between sessions.

### Intelligence (works offline by default)
- **Content indexing**: extracts text from txt, md, code, csv, json, html, docx and PDFs (native text; scanned image-only PDFs are reported as failures, no OCR); images get inline previews.
- **Hybrid semantic search**: chunk embeddings are built on demand (AI Settings → Build embeddings; provider-agnostic: `nomic-embed-text` for local, `text-embedding-004` for Google, `text-embedding-3-small` for OpenAI-compatible, override with `FILEQUEST_EMBEDDING_MODEL`) and fused with FTS5 via reciprocal rank fusion; falls back to keyword search when unavailable.
- **Full-text search (SQLite FTS5)** with ranked matches and snippets — no AI key required.
- **Deterministic document insight**: doc type, subject, topics, key points; related documents by topic/name similarity.
- **AI-provided insight (optional)**: summaries, classification, assistant answers grounded in your files with source references.
- **AI Collections**: topic clusters (virtual collections) shown as glowing cabinets in the overworld and listed in the Noticeboard.
- **Archivist NPC** (multi-turn, persisted conversation): answers questions grounded in retrieved excerpts with validated, clickable source citations; follow-up questions keep context. Without an AI provider it answers offline with a deterministic library search (`Library (offline)` badge).
- **Study Desk** (one per region + overworld): a focused revision workspace with topic chips from your collections, recent documents and quick actions.
- **AI provider layer**: `none` (default) · `local` (Ollama / LM Studio OpenAI-compatible endpoint) · `openai-compatible` (any compatible endpoint) · `google` (Google Gemini via Google AI Studio API key) — keys stored in the Windows Credential Manager, never in SQLite or the frontend).

### File management
- Welcome → select folder → live scan → world generation flow.
- Conventional browser with sorting, kind filters, breadcrumbs, copy path.
- Search palette with **Names** / **Contents** / **AI** modes; previews with text, code, images; Open in OS / Reveal in file manager; recents & favourites persisted.

### Safety
- All file access is validated in Rust and confined to the chosen root.
- The app never moves, renames or deletes files (read-only by design, except opening the file in its OS app).
- No network requests at all unless you explicitly enable an AI provider; cloud providers require explicit consent and show what is sent.
- "Delete all AI data" wipes every AI-derived table and restores the v0.1 world layout.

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

Browser-only UI preview (mock data, no Tauri):

```bash
npm run dev:vite       # http://127.0.0.1:1420
```

### Scripts

| Script | Purpose |
|---|---|
| `npm run tauri dev` | Run the desktop app |
| `npm run tauri build` | Build Windows installers (MSI + NSIS) |
| `npm run build:vite` | Typecheck + production web build |
| `npm test` | Vitest unit / contract tests |
| `npm run test:rust` | Rust backend tests |
| `node tools/fetch_assets.mjs` | Re-download the CC0 Kenney asset packs |
| `node tools/process_assets.mjs` | Regenerate runtime sprite sheets, manifest and icons |

---

## Using AI (optional)

1. Open **Pause (Esc) → AI Settings** (or the gear in the HUD).
2. Tick **Enable AI features** (explicit consent).
3. Choose a provider:
   - **Local**: endpoint `http://localhost:11434/v1` (Ollama) or `http://localhost:1234/v1` (LM Studio), model e.g. `llama3.1` or whatever you have pulled. Nothing leaves your PC.
   - **OpenAI-compatible**: your endpoint + model + API key (stored in the OS credential store; write-only from the UI).
   - **Google Gemini (AI API)**: paste an API key from Google AI Studio; the default endpoint is `https://generativelanguage.googleapis.com/v1beta/openai` and the default model `gemini-2.5-flash` (both editable).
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
  lib/                  api.ts (Tauri invoke + mock), format, theme, storage
src-tauri/              Rust backend: commands, SQLite migrations, scanner, worldgen,
                        content extraction/FTS5, AI provider layer
public/assets/          Runtime sprite sheets + manifest (CC0 Kenney + composed)
assets_raw/kenney/      Raw CC0 packs (git-ignored; re-fetch with the script above)
tools/                  Asset pipeline scripts
tests/                  Vitest suites
docs/                   ARCHITECTURE.md, V0.2.0_BLUEPRINT.md, V0.2.0_ENHANCEMENT.md, ART_CREDITS.md
```

## Documentation

- `docs/ARCHITECTURE.md` — contracts, commands, schema, world rules
- `docs/V0.2.0_BLUEPRINT.md` — audit, roadmap, AI/world/test plans
- `docs/V0.2.0_ENHANCEMENT.md` — v0.2.0 intelligence + experience sprint record
- `docs/V0.2.0_COMPLETION.md` — v0.2.0 requirements audit and release report
- `docs/ART_CREDITS.md` — asset provenance (all CC0 1.0)

## Troubleshooting

- **`dlltool.exe not found` / sqlite build errors** — the bundled SQLite needs MSVC. `src-tauri/rust-toolchain.toml` pins `stable-x86_64-pc-windows-msvc`; if your install lacks it: `rustup toolchain install stable-x86_64-pc-windows-msvc`.
- **Database location** — `%APPDATA%\com.filequest.app\filequest.db`. A corrupt DB is renamed to `filequest.db.corrupt-<ts>` and recreated automatically. Override the path with `FILEQUEST_DB_PATH`.
- **PDF preview shows a notice** — PDF text extraction is included, but scanned (image-only) PDFs have no text layer, so there is nothing to show. Open those files with the OS app instead.
- **AI key** — set via AI Settings (keyring) or the `FILEQUEST_AI_API_KEY` environment variable as a fallback.

## Credits

Art composed from Kenney CC0 packs (Tiny Town, Tiny Dungeon, Roguelike/RPG Pack, Micro Roguelike) — see `docs/ART_CREDITS.md`. All third-party licences are CC0 1.0.
