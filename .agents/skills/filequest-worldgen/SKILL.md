---
name: filequest-worldgen
description: Change FileQuest's world, interiors, biomes, districts, room doors, building lifecycle, tiles, camera or map overlay safely. Use when editing src-tauri/src/world.rs, src/game/*, districts.ts, villageDecor.ts, worldTheme.ts or MapOverlay.tsx.
---

# Worldgen & level design rules

Evidence: `docs/research/D09-world-design.md`, `D12-art-game-feel.md`.
Claims: row 19 in `CLAIMS_LEDGER.md`.

## Invariants

1. **Deterministic**: same inputs (folders, knowledge, layout version) → same
   world. Seeded PRNG only; never `rand::random()` in worldgen.
2. **Layout changes bump `WORLD_LAYOUT_VERSION`**; the migration path must keep
   discovered regions and player position (see `world.rs` + `app_state`).
3. **Everything reachable**: every book, door, portal, desk must be reachable
   from the entrance (BFS). The current test only checks district sign tiles and
   uses a local `walkable_tile` that diverges from production (`TILE_DOORWAY`).
4. **Folder ↔ building identity is stable**: a folder keeps its building; a
   removed folder becomes a tinted **derelict**, not deleted history (swept when
   the folder returns).
5. **Nested folders become room doors**; never scatter notes randomly — group
   by topic/subfolder. Readability beats density.
6. **No silent truncation**: 16 books / 8 doors / 3 subfolder levels are limits
   with no in-world counter. Surface them or raise them.

## Known gaps to fix

- `MapOverlay.tsx` gives `grass_tufts`/`grass_pebbles` the same colour as grass
  → snowfield/autumn/lakeside and district plots are invisible on the map.
- Biomes are visually invisible: `biome_for_tile` uses only the grass family
  (tiles 0/1/13/14). Need real snow/autumn/lake ground tiles through the asset
  pipeline.
- `WorldScene.updateCameraZoom` uses non-integer zoom on some viewports —
  snap to integer scale to keep the 16px pixel grid.
- Regions past 12 have no building (`take(MAX_BUILDINGS)`); fixed book shelves
  leave gaps (y=14 empty, y=12 half-full).
- `mockApi.ts` worldgen has drifted from Rust (no districts/biomes/furniture) —
  keep parity for demo/offline users.
- "Opened notes glow" (scope §4) is not implemented; `loadRecents()` is the cheap signal.

## Editing checklist

- [ ] Touching `world.rs::DISTRICTS`? Update `src/lib/districts.ts` **and** the
      hard-coded Rust `district_signature` tests in the same commit.
- [ ] New tile or sprite? Go through `tools/fetch_assets.mjs` /
      `tools/process_assets.mjs`, update manifest, `docs/ART_CREDITS.md`, wiki tile table.
- [ ] Any layout change → bump `WORLD_LAYOUT_VERSION` and verify the rebuild
      keeps the player's progress.
- [ ] Reachability test covers the new object type.
- [ ] Walk it: 60-second playtest — find the folder, enter a building, reach a book.
- [ ] Run `cargo test`, `npm test`, `npm run test:e2e`.

## Files

`src-tauri/src/world.rs` · `src/game/scenes/WorldScene.ts` · `src/game/tiles.ts` ·
`src/game/createGame.ts` · `src/lib/{districts,villageDecor,worldTheme}.ts` ·
`src/components/MapOverlay.tsx` · `src/lib/mockApi.ts`
