# Changelog

Notable changes by version. The full history is in the repository commit log.

## v0.5.0 — in development (a village that grows with you)

**World**
- Overworld biomes: meadow, autumn woods, lakeside and snowfield, seeded so a root always yields the same layout.
- Four **knowledge-gated districts** (Meadow Commons, Autumn Grove, Lakeside Landing, Frostpeak Terrace) that start as locked overgrown plots and develop as you find knowledge pieces. The overworld HUD shows `unlocked/total` and what the next district needs.
- Interiors v2: 34 × 24 rooms with new sprites, tiles and non-interactive decor.
- Equipped shop outfits tint the player sprite and update live.
- Village decor: equipped lanterns, flowerbeds and the fountain appear in the overworld.

**Characters**
- **Questmaster**: Undertale-style dialogue, pre-made quests, typed requests, live progress, completion credits and an active quest tracker.
- **Questmaster check-ins**: periodic reminders about your quests and study list, generated deterministically — no AI provider needed.
- **Janitor Juniper**: a read-only tidy-up plan — duplicates, old notes, huge files and empty folders, with handled state remembered. He never deletes, moves or renames anything.
- **Clerk Quill**: suggests what to study next from your quests, study list, topic collections and recents, and can add the pick to your study list.

**Onboarding**
- Setup wizard: tools → AI setup → build your village (folder + Inbox name).
- First-run Archivist tutorial, replayable from the pause menu.
- Shop: outfits and decor bought with Questmaster credits; village level every 5 knowledge pieces.
- In-app reader (`FileReader`) with a single-Menu HUD.

## v0.3.0 — study workflow + world polish

**Study list (new)**
- Add any file from its preview to the study list: *To study → Studying → Done* with a short note.
- Stored in SQLite (migration v4, `study_items`), cascades when a file leaves the index.
- Commands: `list_study_items`, `set_study_item`, `remove_study_item`.

**Study Desk**
- Shows the study list with Start / Done / Reopen, topic chips and recent documents.
- HUD chip **Study list: N to go** opens the desk from anywhere.

**World polish**
- Region title card on zone changes.
- Lantern flicker and drifting warm motes over the overworld.

## v0.2.x — released in the feature batch

**Safety & reliability**
- OCR for scanned image-only PDFs via Tesseract (`FILEQUEST_TESSERACT` or PATH); clean "OCR unavailable" notice when missing.
- Incremental rescan ("Sync changes"): added/changed/removed entries with stable ids; quiet background sync on window focus and every two minutes.
- Search hardening: source validation, semantic labels, cosine floor, safe DB recovery.

**World & game feel**
- Richer overworld: grass and path variants, two ponds, forest edge, animated water, flowers, lamps, signposts.
- Themed interiors with floor patterns, rugs and themed furniture; richer wall dressing.
- Click or tap the ground to walk there (BFS pathfinding); click a building to walk to it and enter.
- Automatic world-layout migration: old worlds rebuild once while keeping discovered regions and player position.
- WebAudio sound cues with a Sound On/Off toggle in the pause menu.

**Intelligence**
- Hybrid semantic search tuning, quoted-phrase content search, natural-language content search and follow-up context.
- Meaningful deterministic summaries (skips PDF exam headers) with re-index.
- Duplicate finder in the noticeboard.

**UI**
- Noticeboard, preview and settings polish; AI settings default model updated.

## v0.2.0

**Intelligence + experience sprint**
- Content extraction (txt, md, code, csv, json, html, docx, PDF), chunking, SQLite FTS5 search with ranked snippets.
- Inline file previews.
- AI provider layer with explicit consent: `none`, `local`, `openai-compatible`, `google`; API key in the OS keyring.
- Hybrid semantic search with on-demand chunk embeddings fused via reciprocal rank fusion.
- Deterministic document insight: doc type, subject, topics, key points, related documents.
- Multi-turn grounded Archivist with validated citations and offline fallback.
- Virtual collections ("AI Collections") and the Study Desk workspace.
- Highlight-in-world search results and player state persistence.
- Reliability & UX sprint: long path handling, clear-index race fixes, DB hygiene, modal/keyboard fixes, search preserve, recents, transitions, labels, player v2, water animation, Vitest suite, CI.
- Migrations v2 and v3 (content, collections, embeddings, assistant messages).

## v0.1.0

- Initial release: folder scan into SQLite, deterministic world generation (overworld + one interior per top-level folder), exploration with keyboard, search palette, folder browser, file previews, open/reveal only (read-only), world persistence.
- Stack: Tauri 2, React 19, Phaser 3, Rust, SQLite.
