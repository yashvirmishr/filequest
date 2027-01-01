# FileQuest Wiki

**Your files. Your world.**

FileQuest turns a local school directory into a cozy top-down pixel-art RPG you can explore — while remaining a real, read-only file explorer. Folders become regions, documents become books and shelves, and optional on-device or cloud AI helps you understand what is inside.

| | |
|---|---|
| Version | **0.5.0 (in development)** |
| Stack | Tauri 2 · Rust · React 19 · TypeScript · Vite 7 · Phaser 3.90 · Tailwind CSS 4 · SQLite (rusqlite) |
| Platform | Windows (desktop app) |
| Repository | [yashvirmishr/filequest](https://github.com/yashvirmishr/filequest) |

## Wiki map

| Page | What it covers |
|---|---|
| [Getting Started](Getting-Started) | Install, run, build, troubleshooting |
| [Controls](Controls) | Keyboard, mouse and touch controls |
| [Architecture](Architecture) | Stack, data flow, database schema, IPC commands |
| [World Generation](World-Generation) | How folders become regions and how the map is built |
| [Search & AI](Search-and-AI) | Full-text and hybrid search, the Archivist, providers, privacy |
| [File Management](File-Management) | Browsing, previews, incremental rescan, safety guarantees |
| [Study Workflow](Study-Workflow) | Study list, notes, the Study Desk |
| [Development](Development) | Tests, CI, asset pipeline, project layout |
| [Changelog](Changelog) | What changed in each version |

## At a glance

### World
- A deterministic, persistent overworld (40×28 tiles) with a subject building for each top-level folder, plus themed interiors (34×24 tiles).
- 16×16 tile grid, 4-direction player animation, collision, camera follow, fade transitions, click-to-walk and click-a-building-to-enter.
- Terrain: seeded **biomes** (meadow, autumn woods, lakeside, snowfield), grass/path variants, two ponds, forest edge, animated water, flowers, lamps, signposts. Every interior has its own floor pattern, rug and themed wall furniture.
- **Knowledge-gated districts**: four plots that start as locked, overgrown patches and develop into themed mini-districts as you find knowledge pieces (1 / 3 / 6 / 10). The HUD shows what the next one needs.
- Player position, discovered regions and favourites persist between sessions.
- Region title card on arrival, flickering lanterns and warm drifting motes.

### Intelligence (works offline by default)
- **Content indexing** for txt, md, code, csv, json, html, docx and PDFs — scanned PDFs are OCR'd when Tesseract is installed.
- **Hybrid semantic search**: on-demand chunk embeddings fused with SQLite FTS5 results via reciprocal rank fusion.
- **Document insight**: deterministic doc type, subject, topics, key points and related documents — no AI key needed.
- **Archivist NPC**: a multi-turn, grounded assistant with validated, clickable source citations and an offline fallback.
- **Questmaster**: quests for credits, live progress, and periodic check-ins that need no AI provider.
- **Janitor Juniper**: a read-only tidy-up plan (duplicates, old notes, huge files, empty folders).
- **Clerk Quill**: suggests what to study next from your quests, study list, collections and recents.
- **Study Desk**: a focused revision workspace with topic chips, recent documents and quick actions.
- **AI providers** (optional): `none` · `local` (Ollama / LM Studio) · `openai-compatible` · `google` (Gemini). API keys live in the Windows Credential Manager.

### Study workflow
- **Study list** per file: To study → Studying → Done, with a short note, saved in SQLite.
- **Study Desk** in every region and the overworld shows the study list, topic chips and recent documents; the HUD chip **Study list: N to go** opens it anywhere.

### File management & safety
- Conventional browser (sort, filter, breadcrumbs, copy path), previews, recents and favourites.
- **Incremental rescan** ("Sync changes") keeps unchanged ids and updates the world in place.
- **Duplicate finder** for files with identical extracted text.
- Read-only by design: FileQuest never moves, renames or deletes your files, and makes no network requests unless you explicitly enable an AI provider.

## Quick start

```bash
npm install
npm run tauri dev      # desktop app (Vite on :1420 + Rust)
```

Full instructions: [Getting Started](Getting-Started).

## Deeper documentation in the repository

- `docs/ARCHITECTURE.md` — contracts, commands, schema, world rules
- `docs/V0.2.0_BLUEPRINT.md` — audit, roadmap, AI/world/test plans
- `docs/V0.2.0_ENHANCEMENT.md` — v0.2.0 feature sprint record
- `docs/V0.2.0_COMPLETION.md` — requirements audit and release report
- `docs/ART_CREDITS.md` — asset provenance (all CC0 1.0)

> The pages in this wiki are mirrored from `docs/wiki/` in the repository so they can be versioned with the code.
