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
- `cf1dcbf` Vast world: seeded biomes (meadow / autumn woods / lakeside / snowfield) + 4 knowledge-gated district plots (thresholds 1/3/6/10) that start locked and develop in place; `WORLD_LAYOUT_VERSION="6"`.
- `29c5880` Janitor Juniper + Clerk Quill NPCs (`src/lib/{janitor,clerk,villageCharacters,catalog}.ts`, `{Janitor,Clerk}Dialogue.tsx`) and Questmaster periodic check-ins (`checkInCandidates`/`isCheckInDue`/`selectCheckIn`, no AI provider needed). New knowledge pulls a fresh world state so unlocked districts repaint in place.
- `803f172` Overworld HUD district hint (`src/lib/districts.ts` mirrors the Rust `DISTRICTS` table), `loadAllEntries` Set dedupe, wiki for v0.5.0 (biomes, districts, NPCs, changelog).
- `72e3af6` Derelict buildings: a removed folder keeps a tinted, unenterable shell (`variant: "derelict"`, `interaction: "inspect"`) on the next free building slot; remembered in `app_state` `retired_buildings.v1`, deduped, swept when the folder returns.
- `fe12cee` Nested folders become rooms: one `door` per direct subfolder with a `Room · N notes` sign (new `door` object type, wardrobe sprite). `cargo fmt` clean; clippy warnings in touched code cleared.

## Verification
`npx tsc --noEmit` OK; `npm test` 16 files / 129 tests; `npm run test:e2e` OK (26s); `cargo test` all suites OK (lib 50, backend 16, v2 4, v4 6); `cargo fmt --check` clean; `cargo clippy --all-targets` 23 pre-existing warnings (mostly `extract.rs`, `ai/`). Observed on screen: overworld HUD reads `0/4 Next district: Meadow Commons — 1 more knowledge piece`.

## Remaining backlog (by branch)

| Branch | Item | Notes |
|---|---|---|
| `main` | Promote v0.5.0 release | Only when the dev milestone is complete: merge `dev` → `main`, bump version off `-dev`, build installers, tag. No feature work on `main`. |
| `dev` | Clippy sweep | 23 pre-existing warnings left (complex types, collapsible-if, a few in `extract.rs` / `ai/`). |
| `dev` | ~~Remove mock data and mock API~~ | Done: `mockApi.ts` deleted, desktop-only browser gate, mock tests ported to Rust, and a **real desktop e2e harness** (`npm run test:e2e`, Tauri + WebView2 CDP, `docs/E2E.md`) landed + CI job. |
| `experimental` | Google Drive / Google Classroom linking | Explicitly out of scope for v0.5.0; separate spike. |
| `experimental` | AI-backed Questmaster quest parsing (optional) | Deterministic parser already ships; AI version is optional risk work. |

Done: outfits visible on the player sprite (`705d13e`, tint + `filequest:outfit` event).

## Key files

Project skills for agents live in `.agents/skills/` (index: `.agents/skills/README.md`);
evidence briefs in `docs/research/` (start with `00-SYNTHESIS.md` and `CLAIMS_LEDGER.md`).`src-tauri/src/world.rs`, `src/App.tsx`, `src/components/{SetupScreen,ArchivistTutorial,ShopPanel,PauseMenu,WorldScreen,QuestMasterDialogue,FileReader}.tsx`, `src/lib/{shop,villageDecor,questmaster}.ts`, `tests/`, `e2e/smoke.e2e.ts`, `docs/V0.5.0_SCOPE.md`.

## Concurrency / environment
Git Bash on Windows; use `node` for scripts (no python). Other agent processes may linger — check `git status` before edits. Prefer small logical commits.

## Research pass & P0 fixes (this session)

- Added `docs/research/` (14 evidence briefs + `00-SYNTHESIS.md` + `CLAIMS_LEDGER.md`), `docs/RESEARCH_MAP.md`, and project skills in `.agents/skills/`.
- P0 fixes landed: quest baselines + claim-once-per-day + cap; midnight carry for in-flight quests; `recall_events` schema v6 + mastery ladder; districts gate on recalled notes; transactional migrations + `clear_all` preserves player progress; legacy `ask_assistant` removed; hybrid RRF fused on chunk ids; honest privacy copy + Your data panel; a11y/reader fixes; curriculum detection fixes; interior reachability test.
- Gates: `tsc` clean; vitest 194; cargo test 59 lib + 17 + 4 + 7; `cargo fmt --check` clean; smoke e2e passes.
- Tutor slice landed (`41bd85d` review/note-deck/trial modules, `37699c5` tutors): every building has a themed tutor NPC that opens an 8-bit menu (quiz / fill the blanks / flashcards) or the high-resolution study screen (note left, question right, real source sentence as the explanation, 1–4 + Enter). `e2e/tutor.e2e.ts` now passes; `tsc` clean, vitest 23 files / 194 tests.
