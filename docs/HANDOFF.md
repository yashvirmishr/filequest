# FileQuest — session handoff (v0.5.0-dev)

## Branches
- `main` — the main site / stable release. Only pushed, working builds land here (currently v0.3.0, `55cbe5f`).
- `dev` — current dev build (`0.5.0-dev`). All v0.4/v0.5 work lives here; day-to-day commits go here first.
- `experimental` — sandbox for risky/spike work (e.g. Google Drive/Classroom). Branch off `dev`, cherry-pick back only what works.
- Flow: work on `experimental` → merge into `dev` when proven → promote `dev` → `main` for a release.
- CI (`.github/workflows/ci.yml`) runs on push to `main`, `dev` and `experimental`.

## Goal
Turn FileQuest (Tauri 2 + Rust + React 19 + TS + Vite 7 + Phaser 3.90 + Tailwind 4 + SQLite) into a study companion: cozy pixel-art village that grows with knowledge, Archivist/Questmaster NPC giving quests for credits, in-app reader, rich interiors, vast world. Deadline: early Jan 2026 (SyntaxHacks 2026).

## Shipped this cycle (all committed, gates green)
- `ecde228` interiors v2: 34x24 rooms, 10 new sprites + 7 new tiles, decor objects non-interactive (`interactionType: "decor"`), `WORLD_LAYOUT_VERSION="4"`, `MAX_BOOKS=16`.
- `0c67aa0` HUD diet (single Menu button, pause menu holds the rest) + `FileReader.tsx` clean in-app reader.
- `efeab22` Questmaster: Undertale-style dialogue, 2 pre-made quests, typed request (<=2 follow-ups), live progress, completion credits, active quest tracker.
- `076dc6d` Setup wizard (`SetupScreen.tsx`): 1 tools -> 2 AI setup -> 3 Build your village (folder + Inbox name stored in `filequest.inbox.v1`); `ArchivistTutorial.tsx` first-run dialogue, replay from pause menu (`filequest.tutorial.v1`).
- `0ac16d4` Shop: `src/lib/shop.ts`, `ShopPanel.tsx` — outfits + decor bought with Questmaster credits, equip per kind, village level every 5 knowledge pieces.
- `e608c99` Village decor: `src/lib/villageDecor.ts` injects equipped lanterns/flowerbeds/fountain into overworld detail (non-mutating; skipped by interactions).

## Verification
`npx tsc --noEmit` OK; `npm test` 12 files / 108 tests; `npm run test:e2e` OK; `cargo test` 25 tests OK.

## Remaining backlog (by branch)

| Branch | Item | Notes |
|---|---|---|
| `main` | Promote v0.5.0 release | Only when the dev milestone is complete: merge `dev` → `main`, bump version off `-dev`, build installers, tag. No feature work on `main`. |
| `dev` | Vast world: biomes + districts unlocking with knowledge | `src-tauri/src/world.rs`; currently only an interior *theme* called `district`, not world districts. |
| `dev` | Closed/broken-down building when a folder is removed | Rescan already deletes vanished entries; keep the building as a derelict sprite instead. |
| `dev` | Janitor & Clerk characters | Reuse Questmaster dialogue box styles (`.qm-*`). |
| `dev` | Questmaster periodic check-ins | Remembers quest/progress state; needs a suggestion/check-in pass without an AI provider. |
| `dev` | Nested folders → rooms/doors in interiors | Lighter slice is acceptable per scope §4. |
| `dev` | Final verification + polish pass | tsc, vitest, e2e, cargo test, clippy, fmt; screenshots/docs. |
| `experimental` | Google Drive / Google Classroom linking | Explicitly out of scope for v0.5.0; separate spike. |
| `experimental` | AI-backed Questmaster quest parsing (optional) | Deterministic parser already ships; AI version is optional risk work. |

Done: outfits visible on the player sprite (`705d13e`, tint + `filequest:outfit` event).

## Key files
`src-tauri/src/world.rs`, `src/App.tsx`, `src/components/{SetupScreen,ArchivistTutorial,ShopPanel,PauseMenu,WorldScreen,QuestMasterDialogue,FileReader}.tsx`, `src/lib/{shop,villageDecor,questmaster}.ts`, `tests/`, `e2e/smoke.e2e.ts`, `docs/V0.5.0_SCOPE.md`.

## Concurrency / environment
Git Bash on Windows; use `node` for scripts (no python). Other agent processes may linger — check `git status` before edits. Prefer small logical commits.
