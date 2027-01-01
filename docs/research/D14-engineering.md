# D14 — Local-first systems & engineering architecture

> Research brief for FileQuest v0.5.0. Persistence + migration, determinism, incremental rescan, contract parity, path confinement, crash safety, test strategy.
> Read with `docs/V0.5.0_SCOPE.md` §10 and `docs/RESEARCH_MAP.md` D14.

---

## 1. What the evidence and practice say

**F1. Local-first = the local copy is the source of truth, and one write = one transaction.** Kleppmann (DDIA ch. 2, 7, 11): a store is trustworthy only when invariants are enforced by the storage layer, not by caller discipline. Whole logical operations (scan → index → world regen) belong in a single transaction; mutations must be idempotent; a reader must never see half a migration. *Confidence: high.* FileQuest already complies in `perform_scan` (`scanner.rs:912-996`) and `perform_incremental_scan` (`scanner.rs:660-890`).

**F2. Forward compatibility beats perfect migrations.** DDIA ch. 4: schema evolution is the normal case. SQLite's guidance is `PRAGMA user_version` plus an append-only list of steps, each *atomic* and *idempotent* — a crashed migration is the failure mode that bricks an install, and idempotent means re-running step N must not error. *Confidence: high.* Gap: `db.rs::migrate` (`db.rs:502-538`) is versioned but not transaction-wrapped and contains a non-idempotent `ALTER TABLE … ADD COLUMN` (`db.rs:74`).

**F3. Deep module, narrow interface (Ousterhout).** `db.rs` is exemplary — `Db::open` hides WAL, FKs, integrity check, quarantine and migration behind one call. `world.rs` (3,496 lines, 30+ pub fns) is the counter-example: `lib.rs`, `scanner.rs` and `commands.rs` all reach into it. Split along the seams its own tests already suggest: pure `worldgen` (seeded, no SQL) / `world_persist` / `world_overlay`. *Confidence: high.*

**F4. Determinism must be enforced, not hoped for.** Seeded worldgen is a pure function `(seed, knowledge) -> tiles`; it stays pure only if the seed is a stable hash of the root path (never `SystemTime`/`rand`) *and* a test regenerates and diffs. Both hold (`world.rs:1-8`, `fnv1a`, `Rng`, `derive_seed`; `world_district_plots_unlock_with_knowledge` asserts `open_tiles == again_tiles`). Missing: cross-seed property testing (Claessen & Hughes) — tests use seeds `42`, `0x5eed_1234`, `77`, i.e. a sample of one. *Confidence: high.*

**F5. Reachability is a graph invariant, so test it as a graph.** v0.5 §4 demands "every book must be reachable from the entrance (BFS reachability test)" — a property over *all* generated interiors, which fixture tests miss. `tests/pathfinding.test.ts` tests the pathfinder; `world.rs:3272` has a plaza BFS helper applied only to district sign tiles, never to bookshelves or doorways. *Confidence: high.*

**F6. Incremental rescan correctness = reuse ids, drop only derived data.** The classic failure is "the diff deletes what the walk merely failed to read." FileQuest guards it: deletion is skipped when `walk.capped || had_read_errors` (`scanner.rs:790-793`), and changed rows keep their id via `update_entry_conn` so `linked_entry_id` and region links stay valid. Correct, non-obvious, and it needs the comment it has. *Confidence: high.*

**F7. Contract parity is a test, not a type annotation.** `mockApi: FileQuestApi & FileQuestApiV2` (`mockApi.ts:1337`) makes `tsc` catch missing TS methods; nothing catches a renamed Rust command or a stale `invoke` name. Testing-trophy (Dodds): bugs live at the integration seam, so test the seam. Cheap gate: parse `generate_handler!` in `lib.rs` against `invoke<...>("…")` in `api.ts` and assert set equality. *Confidence: high.*

**F8. Path confinement fails closed and is tested adversarially.** Resolve the id in the backend, canonicalize *both* endpoints, compare component-wise with `starts_with`. Windows trap: `canonicalize` returns `\\?\C:\…`, hence `strip_verbatim_prefix` (`scanner.rs:105`). `is_path_inside_root` (`commands.rs:29-35`) returns `false` on any canonicalize error. Tested at `backend_tests.rs:957` and `:920`. *Confidence: high.* Hole: no rule forbids writes into the root except one helper.

**F9. Crash-safe = derived data is disposable, user progress is not.** Nygard (*Release It!*): ask of any state "what happens if this is gone?" Index and map tiles are derived → regenerate freely. `player_region`, `discovered_regions`, `retired_buildings.v1`, `ai_*` are not. `clear_all_conn` (`db.rs:560-571`) runs `DELETE FROM app_state`, wiping all of them in one statement — the largest data-loss path in the app. *Confidence: high.*

**F10. 10k-file scale is a latency budget.** Ousterhout: the complexity that matters is *perceived* complexity — stall on the UI thread. Risks: (a) `load_world_state` regenerating the world synchronously inside a *getter* (`world.rs:2871-2886`); (b) content extraction sharing the single `Mutex<Connection>` every command needs; (c) unbounded `get_files_under`. `MAX_ENTRIES = 20_000` (`scanner.rs:22`) is real and `walk.capped` is reported, but no UI surface shows truncation — the student silently sees a partial village. *Confidence: medium-high.*

**F11. Silent failure kills a demo.** Feathers: add seams (tests at the boundary) before changing behaviour. 87 `.ok()` / `let _ =` sites exist in Rust; most are benign best-effort cleanup, but two are load-bearing: `let _ = sync_district_plots_db(db)` and `let _ = sync_overlay_db(db)` in `load_world_state` (`world.rs:2888-2889`). A missing study desk becomes a mystery mid-story. *Confidence: high.*

**F12. Hackathon pragmatism: the gate list is the product.** Value order is (1) loses user data, (2) breaks the demo, (3) slows the next agent, (4) aesthetics. Tags below are [H]igh / [N]ormal / [L]ow by that order. *Confidence: high.*

---

## 2. Current implementation audit

**Schema & versioning.** `PRAGMA user_version` = **5**, forward-only steps `SCHEMA_V1..V5` (`db.rs:17-140`, `db.rs:502-538`), additive, each bumping `user_version` after its batch. `WORLD_LAYOUT_VERSION = "7"` (`world.rs:61`) lives in `app_state["world_layout_version"]` and is correctly independent of the SQL version. `app_state` holds **16 untyped `TEXT` keys**: `root_path`, `root_entry_id`, `world_seed`, `world_layout_version`, `world_district_signature`, `retired_buildings.v1`, `content_index_version`, `scanner_cleanup_version`, `player_region`, `player_x`, `player_y`, `discovered_regions`, `ai_enabled`, `ai_provider`, `ai_endpoint`, `ai_model`. Every reader re-parses and silently defaults: `root_entry_id()` → `.parse().ok()`, `world_seed` → `fnv1a(root)` (a *different village* on the same folder).

**Migration defects.** (a) Not transaction-wrapped — a crash inside `SCHEMA_V2` leaves `user_version = 1` with `collection_id` already present, and the next open fails on `duplicate column name`, which `is_corruption_error` (`db.rs:414-424`) does not recognise, so the DB is *not* quarantined and the app simply refuses to open. (b) No test opens a v1 database and migrates it.

**Boot path** (`lib.rs:48-140`). Thread → 1,500 ms sleep → a *second* raw `rusqlite::Connection` for reads → `sync_overlay_db` → possibly an incremental scan; the cleanup branch `return`s unconditionally.

**Path validation & read-only.** `is_path_inside_root` + `resolve_validated_entry` (`commands.rs:29-93`): both endpoints canonicalized, fail-closed. `open_path`/`reveal_path` are shell-free (`open` crate; `explorer /select,"<one quoted arg>"`) — no interpolation. Exactly one writer exists: `write_note_file` (`create_note`), confined to `<root>/Inbox` or one sanitised folder, never overwriting (tested, `commands.rs:814`, `:844`). **No other code path writes inside the root** — that is what makes "read-only" true, and no test asserts it as a property.

**Worldgen invariants & coverage.** 39 in-crate Rust tests (world 10, content 12, extract 9, scanner 4, commands 2, knowledge 2) + 26 integration tests in `src-tauri/tests/{backend,v2,v4}_tests.rs` ⇒ **~65 Rust**; **~162 vitest** cases over 21 files; **1** Playwright smoke chain. Covered: overworld tile validity + sanitizer, district reachability from the plaza, district repaint idempotence, layout upgrade preserving region ids and player region, incremental add/change/remove, noise-dir skipping, path containment, long paths, derelict building on folder removal, malformed map JSON. **Not covered:** interior/book reachability (the v0.5 §4 rule), `retired_buildings` cap and malformed-payload handling, migration from v1, multi-seed sampling, `MAX_ENTRIES` truncation semantics, `clear_all` state preservation. `db.rs` has **zero** unit tests.

**Contract parity.** Compile-time only (`mockApi` is typed). **No test** compares the 48 `commands::*` entries in `generate_handler!` (`lib.rs:141-190`) against the 45 `invoke("…")` calls in `api.ts`; `mockApi.test.ts`'s "world generation contract parity" block checks *shape*, not names. `#[serde(rename_all = "camelCase")]` drift is invisible to both `tsc` and `cargo test` — the highest-probability bug in the contract layer.

**CI gates.** Enforced on `windows-latest`: `tsc --noEmit`, `npm test`, `vite build`, Playwright chromium + `test:e2e`, `cargo test`. **Missing vs `V0.5.0_SCOPE.md` §10:** `cargo clippy`, `cargo fmt --check`. Also missing: per-job `timeout-minutes` (a stalled Playwright burns the 6h default), and `tauri-build` runs only on `workflow_dispatch`, so the packaged app is never verified per-PR.

**Flaky / long risks.** `tests/_tutordebug.test.ts` is a scratch diagnostics file with `console.log`s that runs in CI. Playwright `retries: 1` on CI masks real flakes, and the smoke test is one ~60-step chain (20+ `expect`s) so a single copy change fails the gate; 90 s test timeout, 60 s server boot, no job ceiling. Every `world.rs` test builds a full 72×52 overworld, making `cargo test` the slowest gate.

**Silent-failure inventory (highest value first).** 1) `clear_all_conn` → `DELETE FROM app_state` wipes progress, derelict buildings and AI config. 2) `load_world_state` → `let _ = sync_district_plots_db` / `let _ = sync_overlay_db`. 3) `parse_retired_buildings` `.unwrap_or_default()` on malformed JSON (`world.rs:288`) is then *overwritten* on the next save, permanently erasing history. 4) `app_state` parses default silently — a corrupt `world_seed` changes the village. 5) `lib.rs` boot thread swallows `sync_overlay_db`. 6) Truncation at `MAX_ENTRIES` is reported but never surfaced.

---

## 3. Deep-rooted suggestions (prioritised)

**[H] S1 — Make migration atomic and idempotent.** `db.rs::migrate`: wrap the loop in `unchecked_transaction()`; lift the `ALTER TABLE … ADD COLUMN collection_id` out of `SCHEMA_V2` behind a `PRAGMA table_info` guard. Tests: fresh open, v1→current, re-run is a no-op, failed mid-migration still re-opens. Touches `db.rs:74, 502-538`.

**[H] S2 — Stop `clear_index` from erasing non-derived state.** `db.rs::clear_all_conn`: delete `filesystem_entries` (cascade covers the rest) plus only the derived keys (`root_*`, `world_seed`, `world_layout_version`, `world_district_signature`, `content_index_version`, `scanner_cleanup_version`); keep `player_*`, `discovered_regions`, `retired_buildings.v1`, `ai_*`. Express both sets as named constants so they cannot drift.

**[H] S3 — Un-swallow the world sync errors.** `load_world_state`: replace the two `let _ =` with `?`, or record `last_overlay_error` in `app_state` so the HUD can say "décor sync failed — rescan". Make `parse_retired_buildings` return `Err` and leave the raw text untouched instead of defaulting to `[]`.

**[H] S4 — Add the Rust↔TS parity gate.** New `tests/contractParity.test.ts`: regex `commands::(\w+)` out of `generate_handler!` in `lib.rs` and `invoke<…>\("(\w+)"` out of `api.ts`, assert set equality and print the diff; also assert every name is a method on `mockApi`. ~30 lines, kills a whole bug class.

**[H] S5 — Interior reachability as a property test.** Generalise `world.rs::tests::reachable_from_plaza` into `reachable_tiles(tiles, w, h, start)` and loop `for seed in 0..16 { for knowledge in [0,1,3,6,10] { assert every bookshelf, book, portal and desk tile is reachable from the doorway } }` — the v0.5 §4 acceptance criterion written as code.

**[N] S6 — Split `world.rs`.** Pure generation (`fnv1a`, `Rng`, `derive_seed`, `hash_unit`, `value_noise`, `coast_threshold`, `biome_for_tile`, `generate_overworld`, `generate_interior_tiles`) → `world/generate.rs`; SQL sync (`sync_overlay_conn`, `sync_district_plots_conn`, `retire_vanished_buildings_conn`) → `world/sync.rs`; `load_world_state`/`load_region` stay in `world/mod.rs`. Zero behaviour change, one commit, then the swarm can parallelise.

**[N] S7 — Take world upgrade off the read path.** `load_world_state` must not write: move the layout-version check into `lib.rs` boot + `scan_directory`, and return `needs_upgrade: bool` instead.

**[N] S8 — Add the missing CI gates.** `cargo fmt --all -- --check`, `cargo clippy -- -D warnings`, `timeout-minutes: 20` per job, plus `cargo build --release -p filequest` in the `rust` job so link errors are caught per-PR.

**[N] S9 — Prove "read-only" as a property.** Integration test: snapshot `(path, size, mtime)` for every file in a fixture tree, run scan + rescan + worldgen + content index + `create_note`, assert the snapshot is unchanged except inside `Inbox`. This single test *is* the safety story and can be quoted on stage.

**[N] S10 — Report scan truncation.** When `walk.capped`, store `app_state["last_scan_truncated"] = "1"` and show "indexed first 20,000 files".

**[L] S11 — Delete `tests/_tutordebug.test.ts`** and split the Playwright smoke chain into 2–3 tests so one copy change does not fail everything.

**[L] S12 — Type the `app_state` keys.** `pub mod keys` in `db.rs` with `const` names plus `fn is_derived(key) -> bool` — S2 depends on it.

---

## 4. Grounding comments (exact text to paste)

`src-tauri/src/db.rs`, above `fn migrate`:
```rust
// Migrations are append-only and must be idempotent: a crash between a batch and
// its `user_version` bump means the batch runs again on the next open. Never add a
// statement here that errors when replayed (e.g. a bare ALTER TABLE ADD COLUMN).
```

`src-tauri/src/db.rs`, above `clear_all_conn`:
```rust
// Clearing the index deletes DERIVED data only (entries, regions, maps, content).
// Player progress, retired buildings and AI settings are not derived — wiping them
// here would destroy a student's world, so they are deliberately left in app_state.
```

`src-tauri/src/world.rs`, above `WORLD_LAYOUT_VERSION`:
```rust
// Layout version is independent of the SQL schema version: bump it only when the
// generated geometry must replace the existing map. Region ids and saved player
// state survive the upgrade by design (see regenerate_world_preserving_regions).
```

`src-tauri/src/world.rs`, above `retire_vanished_buildings_conn`:
```rust
// Removing a folder must never erase the memory of it: the building is remembered
// here and redrawn as a derelict shell. A name that reappears on disk stops being
// derelict and is dropped from the list.
```

`src-tauri/src/scanner.rs`, above the removal guard in `perform_incremental_scan`:
```rust
// Never delete index rows when the walk was truncated or hit read errors: an
// unreadable folder looks exactly like a deleted one, and dropping rows would
// silently destroy region links and the student's saved position.
```

`src-tauri/src/commands.rs`, above `is_path_inside_root`:
```rust
// Fail closed: if either side cannot be canonicalized (missing, permission denied),
// the path counts as outside the root. Both sides are canonicalized so a symlink or
// `..` segment cannot escape the folder the student chose.
```

`src-tauri/src/world.rs`, above `fnv1a`:
```rust
// Determinism contract: every tile and object position is a pure function of the
// root path hash. No SystemTime, no `rand`. Re-scanning the same folder must
// reproduce the identical village pixel for pixel.
```

`src/lib/mockApi.ts`, above `export const mockApi`:
```ts
// mockApi is the browser-side twin of the Rust commands and is typed as
// FileQuestApi & FileQuestApiV2, so `tsc` catches missing methods. It cannot catch
// a renamed Rust command — that is what tests/contractParity.test.ts guards.
```

---

## 5. Checks & metrics

| Gate | Command | Today |
|---|---|---|
| Typecheck | `npx tsc --noEmit` | ✅ |
| Unit (frontend) | `npm test` | ✅ ~162 cases |
| Build | `npm run build:vite` | ✅ |
| E2E smoke | `npm run test:e2e` | ✅ 90 s |
| Rust tests | `cargo test --manifest-path src-tauri/Cargo.toml` | ✅ ~65 cases |
| Format | `cargo fmt --all -- --check` | ❌ add |
| Lint | `cargo clippy -- -D warnings` | ❌ add |
| Contract parity | `vitest tests/contractParity.test.ts` | ❌ add |

**New tests, in priority order.** 1) `db_tests.rs::migration_from_v1_to_current` — hand-build a v1 DB, open via `Db::open`, assert `user_version == 5` and all tables exist; open twice. 2) `db_tests.rs::migration_is_crash_resilient` — fail after the `ALTER TABLE`, reopen, assert no `duplicate column name`. 3) `db_tests.rs::clear_all_preserves_progress` — seed `player_region`, `discovered_regions`, `retired_buildings.v1`, `ai_provider`; assert they survive while `root_path` is gone. 4) `world.rs::all_interior_objects_reachable_across_seeds` (S5). 5) `world.rs::every_bookshelf_and_book_sits_on_a_walkable_tile` — cheaper neighbour of #4. 6) `backend_tests.rs::read_only_property_holds` (S9). 7) `tests/contractParity.test.ts` (S4). 8) `backend_tests.rs::scan_truncation_is_recorded` — cap lowered behind `cfg(test)`. 9) `world.rs::retired_buildings_survive_a_malformed_payload`. 10) `tests/serdeParity.test.ts` — assert TS `WorldState`/`RegionDetail` field names match the Rust `serde` output.

**Metrics to instrument:** scan→first-frame time at 1k/5k/10k files (target < 400 ms, world regen off the UI thread); `app_state` keys that can silently default (aim 0); `.ok()` / `let _ =` on read/write critical paths (87 total, aim 0 on critical paths); `cargo test` wall time (keep < ~3 min).

---

## 6. Open questions / risks

- **R1 — Is `clear_index` user-facing?** If it is reachable from the menu, S2 is not optional; confirm the call site before changing semantics.
- **R2 — Windows `MAX_PATH`.** `long_paths_scan_and_validate` passes, but a 260-char failure surfaces as "no longer exists on disk". Needs an honest message.
- **R3 — Day boundaries / timezone.** Daily goals live in the frontend; any `new Date().toISOString().slice(0,10)` is UTC and rolls over at the wrong hour for a student in IST. Not audited here — flagging for the quest brief.
- **R4 — `MAX_RETIRED_BUILDINGS = 4`.** Scope says removal must not delete history; a cap is defensible but *is* silent deletion. Confirm with design.
- **R5 — Two connections to one SQLite file.** WAL + `busy_timeout(5s)` makes it safe in practice, but the raw connection in `lib.rs` bypasses the corruption quarantine. Prefer `db.get_state(...)` through the managed `Db`.
- **R6 — serde camelCase drift** is the highest-probability contract bug; test #10 is the only guard.
- **R7 — No PBT library.** `Cargo.toml` has no `proptest`/`quickcheck`; hand-rolled seed loops (S5) cover the need without a new dependency.
- **R8 — No file watcher.** `notify` is not a dependency, so v0.5 §2.1's "Inbox rescans automatically" is unimplemented. Decide explicitly: a poll on window focus is far cheaper to ship than a watcher and is indistinguishable in a 3-minute demo.
