# D09 — World, level & interior design

> Evidence brief for RESEARCH_MAP §D9 ("makes the map legible"). Audience: whoever touches `src-tauri/src/world.rs`, `src/game/scenes/WorldScene.ts`, `src/game/tiles.ts`, `src/lib/districts.ts`, `src/lib/villageDecor.ts`, `src/lib/worldTheme.ts`, `src/components/MapOverlay.tsx`, `src/lib/mockApi.ts` (worldgen parity). Interior *art/density* belongs to D12; this brief owns structure.

**The one sentence that matters:** the world already has a landmark-dense centre (the plaza) and legible knowledge-gated districts, but its **connective wayfinding tissue** is missing — the map cannot show biomes or districts, ~55% of the overworld is never on screen, and no test proves every book reachable — so players navigate from screenshot memory instead of from the world.

---

## 1. What the evidence says

**F1. A place is readable through five elements, not through size.** Lynch, *The Image of the City* (1960): **paths, edges, districts, nodes, landmarks**; legibility = ease of forming a coherent mental image. *Confidence: High* as framework, *Medium* as measurement (sketch-map + recognition tasks). Mapping here: paths = the L-roads; edges = coast and ponds; districts = biomes + knowledge plots; nodes = plaza + fountain; landmarks = 3×3 folder buildings with signposts. All five exist in `world.rs` — so Lynch's method only asks whether players can *recall* them (§5).

**F2. Without a strong image the world is learned as one route, not a map.** At 72×52 tiles with a 40×22.5-tile viewport that predicts players memorise *plaza → my three buildings* while the other nine slots are "the far bit". *Confidence: Medium.* A district the player cannot *see* from a node is not a wayfinding aid.

**F3. Affordances must be perceived, not merely true.** Gibson (1979); Norman (1988, 2013) separates affordance from **signifier**. *Confidence: High.* A book *is* openable, but nothing on the tile says so until the reactive `[E]` marker appears (inside 1.5 tiles only). Stardew Valley / A Short Hike add *ambient* signifiers — glow, plaque, label. *Confidence: Medium-High* (expert practice + genre consensus).

**F4. Level-design craft is a checklist.** Kelly (*The Art of Level Design*), Totten (*Level Design*; Naughty Dog GDC 2013): one critical path, a focal point per space, landmark sightlines, open↔tight beats, **no invisible or unreachable content**, teach in a safe space. *Confidence: Medium-High (expert consensus, thin formal evidence)* — and it maps straight onto gaps G1/G3/G4.

**F5. Navigation mixes a "place map" and a "route" strategy.** Tolman; Thorndyke & Hayes (1982) — route learning yields worse metric knowledge than survey learning; Partanen et al. on landmarks. *Confidence: Medium.* Give survey learners an honest survey view (§3.3) and route learners an anchor ("the plaza is south") on every signpost (§3.10).

**F6. Cozy interiors read through focal point + zoning, not density.** Stardew rooms work because each furnishing belongs to a **named zone**, surfaces change at zone boundaries (rug, checker) and each zone carries one hero object. Past ~35–45% blocked floor a room feels cramped and pathfinding degrades. *Confidence: Medium* (practice-derived; no controlled study — don't over-claim in the demo).

**F7. Procedural generation is trustworthy only when deterministic *and* verified.** Shaker, Togelius & Nelson (*PCG in Games*) separate generate from **verify**. *Confidence: High.* FileQuest is deterministic (FNV-1a + splitmix64, no clock, `WORLD_LAYOUT_VERSION`, `district_signature`); verification is the missing half (G1).

**F8. Walking is tedious relative to *decision content*, not distance.** Murray, "Why walk?"; level-design consensus. *Confidence: Medium.* 16 px tiles at `PLAYER_SPEED = 150` ⇒ **9.4 tiles/s**; the longest overworld trip is ≈76 tiles ≈ **8.1 s** and passes the plaza, ponds and a district — a beat, not a chore. The contentless leg (east grass) is the one that needs a landmark.

**F9. A zone transition owes the player a frame.** Jenkins, *Game Design as Narrative Architecture* (2004), plus the portable invariant: never land the player somewhere without knowing (a) where they are and (b) the way back. *Confidence: High* for the invariant, *Medium* for implementation. FileQuest has fade + 2 s title card + a portal one tile above the doorway — it holds for "which room", not for "where in the world" (G6).

**F10. A knowledge-gated reward must be visible from where it is earned.** PENS competence loop (Rigby & Ryan); D08 §1. *Confidence: Medium-High.* Meadow Commons (46,34) is ~29 tiles from the plaza's north edge — invisible when knowledge piece #1 arrives (G10).

**F11. A second, hand-written world generator is a parity hazard.** *Confidence: High* (engineering): `mockApi.ts` has already drifted (G11), so demo/offline users see an older world. **F12. Signage beats memory — if it names the thing the player cares about.** *Confidence: Medium:* `"Room · 7 notes"` is good, an unrecognised subfolder name is not.

---

## 2. Current implementation audit (verified in code)

### 2.1 `generate_overworld` rules, in generation order

| Rule | Value |
|---|---|
| Grid | **72 × 52** = 3744 tiles, 16 px (`OVERWORLD_WIDTH/HEIGHT`, `TILE_SIZE`) |
| Coast | `d < coast_threshold` → water, `+1.3` → sand; threshold `1.7 + noise(scale 9)×(±2)` ⇒ shore ≤ **3.7** tiles |
| Biomes | `y≤15` Autumn (x<split) / Snowfield (x≥split, ±2 wobble); `x≥50 ∧ y≤22` Snowfield; `y≤42` Lakeside (x≤split, ±1) else Meadow |
| Ponds | (18,37) rx4 ry3; (55,35) rx3 ry2; sand ring at 1.45 |
| Plaza | x28–43 × y23–31 (**144 tiles**), centre (36,27), spawn (36,29) |
| Districts | 4 plots **4×4**, thresholds **1 / 3 / 6 / 10**; locked = overgrown + sign, unlocked = path border + shrine/lantern/bench/flowers + sign |
| Buildings | ≤ **12** fixed entrance slots, 3×3 footprint, **entrance = bottom-centre**; `getBlockedTiles` blocks the 3×2 above it |
| Roads | L-shape entrance→plaza row→plaza column; skips occupied, water, beach and districts |
| Dressing | edge belt `d ≤ coast+4.2`, 14% **blocking** tree/bush/rock; ≤ **26** non-blocking flowers/bushes (≤1800 attempts) |
| Seed | `fnv1a(root_path)` → `derive_seed(…,"overworld")`; no clock anywhere |

District plots are reserved *before* roads and dressing (verified: no plot/road/building collision). Regions = top-level folders, unless one dominates and holds several populated children (`should_use_child_regions`).

### 2.2 Interior rules (`generate_interior_tiles` + `generate_interior`)

- **34 × 24 = 816** tiles (inner 32×22 = 704); doorway `(17,23)`, portal `(17,22)`, spawn one tile above the portal (`findSpawnTile`).
- Surfaces by theme: `interior_floor` (stone / checker / plank / plank_alt), `theme_rug` (red / teal / cream); windows at top x∈{6,27} and sides y∈{7,16}; framed art at `door_x±7`.
- Zones painted deterministically: kitchen checker (top-right 11×5), dining rug (2–9 × 4–7), centre mat under the topic display, **library aisle rugs at even y=8..14**, bedroom rug, entry runner.
- Subfolder **doors on the top wall y=1**, x ∈ {3,5,7,9,24,26,28,30}, label `"Room · N notes"`, capped at **8**.
- **Books** from `book_slots(w)`: x ∈ {3,4,5} ∪ {28,29,30}, y ∈ {8,10,12,14} = **24 slots**, filled **in DB order** (`get_region_book_files_conn`: child files alphabetical, then ≤3 subfolder trees), capped at `MAX_BOOKS = 16`.
- ~30 fixed `try_decor` placements (table/chair/lamp/plant/counter/stool/bed/wardrobe/shelf_decor/painting) + 3 theme accents, all through a `spacing_ok` entry-lane guard and one `place` closure that refuses occupied tiles ⇒ no self-overlap, deterministic.
- **No reachability test** (G1).

### 2.3 Strengths (keep, and say so)

1. **Clock-free determinism** — identical world every rescan; layout version + `district_signature` make repaint idempotent (`sync_district_plots_conn`).
2. **A real node exists** — plaza + fountain + noticeboard + terminal + 4 lanterns, and it is the spawn: the best possible first frame (F1).
3. **Districts explain themselves** — name, blurb, threshold, plus a sign stating how many pieces are left. Most cozy games never explain a locked area.
4. **Zoned interiors** with an entry-lane invariant — right instinct, right guard.
5. **Graceful removal** — derelict shells keep their slot instead of vanishing, and the blocking-vs-walkover split (`BLOCKING_OBJECT_TYPES`) is complete.

### 2.4 Legibility gaps (evidence → gap)

- **G1 — Reachability is only half-verified.** The sole BFS test (`reachable_from_plaza`) covers **district sign tiles only**; nothing asserts building entrances, overworld objects, or any interior book/door/portal/desk. Its local `walkable_tile` also excludes `TILE_DOORWAY` while production `is_walkable_tile` allows it — a divergence that can hide a real failure. *(F7)*
- **G2 — The map cannot show biomes or districts.** `MapOverlay`'s `TILE_COLORS` paints `grass_tufts (13)` and `grass_pebbles (14)` the *same* `#6b9e5e` as grass ⇒ **Snowfield and AutumnWoods are invisible on the map**, district plots render as plain grass-or-path squares, and locked ≠ unlocked is indistinguishable. Travel is a text list of region names, so "where do I go for my notes" has no spatial answer. *(F1, F5)*
- **G3 — Regions past 12 have no building.** `plans` covers *all* selected folders, but `building_count = regions.len().min(MAX_BUILDINGS)` and buildings are `regions.iter().take(building_count)` ⇒ region 13+ exists only as a row, reachable solely through the ungated map "Travel". Silently unwalkable content. *(F4, F9)*
- **G4 — Silent truncation.** 16 books, 8 room doors, 3 subfolder trees, with **no in-world counter** saying "showing 16 of 41". A student who cannot find their own file in the world stops trusting the metaphor. *(F4)*
- **G5 — Opened notes don't glow.** V0.5.0 §4 asks for it; `WorldObject` has no opened/found field and `buildObjects` tints only outfit/derelict/characters. The signal exists client-side (`loadRecents()`, max 10) and server-side (knowledge pieces) — just unwired. *(F3)*
- **G6 — Map only in the pause menu.** No mini-map, no compass, no "you are here" during play; viewport 40×22.5 of 72×52 ⇒ **~55% of the width ever visible**. *(F2)*
- **G7 — Unreachable clicks fail silently.** `handlePointerDown` returns on `path === null` with no marker and no sound: a bug is indistinguishable from a wall. *(F3)*
- **G8 — "Room" doors open a list, not a room.** `open_folder` → `{kind:"folder"}` overlay: the label promises a room at the exact moment the metaphor is tested. *(F3, F9)*
- **G9 — Book order is arbitrary, not topical.** DB order; with ≥16 root files **no subfolder note is ever visible as a book**, and shelf neighbours are filenames rather than topics — against V0.5.0 §4 ("grouped next to their room doorway / on shelves by topic"). *(F6, F12)*
- **G10 — The first unlock is off-screen** from the first note (29 tiles away). *(F10)*
- **G11 — Mock worldgen drifted.** `mockApi.ts` shares dimensions and the entrance convention but has **no districts, biomes, derelicts, furniture kit, knowledge_display or study desk**, and scatters 12 books at `BOOK_SPOTS` instead of shelf rows. Dev/offline ≠ shipped. *(F11)*
- **G12 — 16 books leave a ragged shelf.** `book_slots` reserves 24 slots (4 rows × 6); `MAX_BOOKS=16` fills y=8 (6), y=10 (6) and 4 of 6 in y=12, leaving y=14 empty — the first thing read as "broken". *(F6)*

---

## 3. Deep-rooted suggestions (prioritised, file-tied)

**P0 — demo path**

1. **[H] Finish the reachability invariant.** Assert BFS reachability for every building entrance, every overworld object tile, and every interior `book`/`door`/`portal`/`knowledge_display`/`study_desk` from `(door_x, h-3)`; unify the test helper with `is_walkable_tile`. `world.rs` tests + `is_walkable_tile`. *(F7, G1)*
2. **[H] Open/closed book state.** Add `withVillageStates(detail)` beside `withVillageDecor` (same non-mutating pattern) tinting books by membership in `loadRecents()` — opened `0xffe9a8`, unopened `0x8f8794`; consume it in `WorldScene.buildObjects`. *(F3, G5)*
3. **[H] Make the map honest.** In `MapOverlay.tsx` give 13/14 distinct tints (snow `#9fb6c9`, autumn `#8a7a4a`), outline district plots (locked dashed dark, unlocked district accent) and draw region names on buildings. A snowfield that reads as a meadow is a navigation failure, not a palette nit. *(F1, F5, G2)*
4. **[H] Stop truncating silently.** In `generate_interior`, when `book_files.len() > MAX_BOOKS` or subfolders > `MAX_BOOKSHELVES`, place one `sign` via the existing `place` closure: `"Showing 16 of 41 notes — see the Noticeboard for the rest"`. *(F4, G4)*
5. **[H] Cap `plans` at `MAX_BUILDINGS`** (or add slots), and when more regions exist place a plaza sign ("N folders have no building yet"). Never leave a region without a walkable door. `generate_overworld` step 5. *(F4, G3)*
6. **[H] Signal unreachable clicks** — on `path === null` shake a 1-frame marker at the clicked tile. `WorldScene.handlePointerDown`. *(F3, G7)*

**P1 — next**

7. **[N] Group books under their room door.** Make `book_slots(w)` return one column band per subfolder aligned with `shelf_xs[i]` (centre reserved for the topic display), which needs `get_region_book_files_conn` to return *labelled groups* rather than a flat list. `world.rs::book_slots` / `generate_interior` / `db.rs`. *(F6, F12, G9)*
8. **[N] Put the first district on screen** — move `meadow-commons` to the plaza's east exit (≈45,25); keep `world.rs::DISTRICTS` and `districts.ts` in the same commit. *(F10, G10)*
9. **[N] Fix shelf symmetry** — `MAX_BOOKS` 16 → 18 or 24 so no row is partial (`world.rs`). *(F6, G12)*
10. **[N] Anchor route learners** — append a direction to each building's signpost subtitle ("the plaza is south"), computed once from `(bx,by)` vs `PLAZA_MIN/MAX` in `generate_overworld`. *(F5)*
11. **[N] Mini-map or off-screen chevron** — extract `MapOverlay`'s render loop into `src/lib/mapRender.ts` and reuse it for a 4 px/tile corner minimap. `WorldScreen.tsx` HUD. *(F2)*
12. **[N] Close mock parity** — port districts + furniture kit + shelf rows into `mockApi.buildRegionDetail`, or move the layout into a shared `src/lib/worldSpec.ts` that a Rust parity test checks. *(F11, G11)*

**P2 — long horizon**

13. **[L] A survey view** (one key): full 72×52, region names, biome tints, district states, discovered pips — also the §5 sketch-map instrument. *(F1, F5)*
14. **[L] Room doors that are rooms** — lazy 34×24 sub-interiors; the lighter slice is allowed, but the metaphor pays for itself. *(F3, F9, G8)*
15. **[L] Reachability as a build gate** — ~50 synthetic seeds, attempt every object, fail the build on any unreachable target (F7's verify half made an invariant).

---

## 4. Grounding comments (paste-ready)

`src-tauri/src/world.rs`, above `BUILDING_SLOTS`:
```rust
/// Twelve fixed entrance tiles, not a packing algorithm: a legible village is
/// remembered as *names on a ring around the plaza* (Lynch's landmarks), so the
/// slots stay stable across rescans and read as "north row / west row".
```

`src-tauri/src/world.rs`, above `fn book_slots`:
```rust
/// Books live in shelf columns, never scattered: a note you can see is a note you
/// will open (Norman: an affordance needs a signifier). The grid is fixed so the
/// room reads the same on every visit — *my* library, not a new room.
```

`src-tauri/src/world.rs`, above `apply_district_plot`:
```rust
/// A locked plot must explain itself: the sign states the threshold and how many
/// pieces are left, because a knowledge-gated reward whose rule is invisible reads
/// as a bug, not a promise (PENS competence loop).
```

`src-tauri/src/world.rs`, in `generate_interior`, above the decor block:
```rust
/// Decor is placed by zone (kitchen, dining, library, bed nook) behind a fixed
/// entry-lane guard — coziness is *named zones with one hero object each*, not
/// density. Zone boundaries are floor-material changes, so the room reads with no
/// label at 2x zoom.
```

`src/game/scenes/WorldScene.ts`, above `CAMERA_ZOOM`:
```ts
/** 2x keeps sprites crisp but shows only ~40x22 tiles, so the overworld is a world
 *  you pan across: every reward must also be findable off-screen — see the map
 *  overlay and the district hint in the HUD. */
```

`src/components/MapOverlay.tsx`, above `TILE_COLORS`:
```ts
// Every tile id needs its own colour or the map lies: grass_tufts/pebbles carry
// biome information, so they must not reuse the plain-grass green — a snowfield
// that reads as a meadow is a navigation failure, not a palette nit.
```

`src/lib/districts.ts`, above `DISTRICTS`:
```ts
/** Mirror of world::DISTRICTS. Thresholds are the only thing the two files must
 *  agree on (D08 T6 asserts parity); plot positions live in Rust because the plot
 *  is painted into tiles, not into the UI. */
```

`src/lib/mockApi.ts`, above `BUILDING_SPOTS`:
```ts
// Parity hazard: this file owns a second, hand-written world generator. Keep the
// dimensions, the entrance convention (bottom-centre of the 3x3) and the district
// thresholds identical to world.rs, or offline/demo users see a different world.
```

---

## 5. Checks / metrics

**A. Reachability (CI, must be green).** `R1` overworld BFS from `PLAYER_SPAWN` reaches every building entrance, every sign/door/fountain/noticeboard/computer/desk tile, and all four district sign tiles (locked *and* unlocked). `R2` interior BFS from the spawn reaches every `book`, `door`, `knowledge_display`, `study_desk`, `portal` — per theme, for 0/1/16/40-book folders. `R3` parity: `districts.ts` thresholds === `world::DISTRICTS`; `mockApi` dimensions === Rust constants; test helper `walkable_tile` === `is_walkable_tile`. `R4` determinism: 20 fixed seeds × 2 runs → identical tiles **and** identical `(object_type, x, y)` multisets.

**B. Density heuristics (assert, don't eyeball) — 34×24 interior.** `D1` blocked tiles / 704 ≤ **0.15** (today ≈ 0.04–0.07). `D2` entry corridor (`|x−17| ≤ 1 ∧ y ≥ 19`) blocked = **0**. `D3` each zone (kitchen, dining, library, bedroom) holds ≥ 1 decor object and no object floats between zones. `D4` `MAX_BOOKS ≤ book_slots(34).len()` and `MAX_BOOKS % 6 == 0`. `D5` overworld solid objects ≤ **12%** of land tiles; the plaza holds ≥ 6 interactables (today: fountain, board, terminal, sign, 2 benches, 4 lanterns).

**C. Wayfinding playtest (6–8 students, 10 min, think-aloud — recall/completion tasks, not opinions).** (1) *Sketch-map*: "draw the village from memory" → plaza, 4 biomes, ≥3 buildings, ≥1 district. (2) *Find-it*: "open the note from Chemistry › Unit 3" → **≤45 s, ≤1 wrong turn**. (3) *Return*: "get back where you started" without the map overlay. (4) *Landmark recall*: name 3 walkable things — anything that isn't a building is a failed landmark. (5) *Unlock notice*: after the first note, "did anything in the world change?" — "no" confirms G10. (6) *Map honesty*: show `MapOverlay`, ask "where is the snow?" — today: "there's no snow". (7) *Count disbelief*: with 40 notes, "how many notes are in this building?" — 16 visible; answering 16 means they will blame their own filing (G4).

**D. Local telemetry (opt-in export).** `menu_map_opened` vs `walked_tiles`; clicks resolving to `path === null` (G7); interactions per zone transition (healthy: 1 building → 2–4 books).

---

## 6. Open questions / risks

- **Is the world too big for the camera?** 40×22.5 of 72×52 is a panning world, not a strolling one. If playtest (2)/(3) shows players living in the map overlay, widen the overworld zoom (≈1.75) or ship the §3.13 survey view — measure before choosing.
- **Region count is unbounded, buildings are not** (G3). Decide the contract: 12 buildings means "≤12 regions", or the plaza needs an annex/overflow sign.
- **Mock drift (G11) will regenerate** with every `world.rs` feature; a shared world spec is the only durable cure — until then, every layout commit needs a parity test.
- **"Room" ≠ room (G8)** is metaphor debt: rename the label ("Shelf · 7 notes") or build the sub-interior; the middle state is the worst of both.
- **Density is a D12 constraint too.** §5 B's 15% ceiling is a *structural* budget; if F6's 35–45% is ever confirmed, the rooms are the wrong *size* for their content (34×24 for 16 books) and the answer is zone-scaled sub-rooms, not more furniture.
- **No evidence for the exact numbers.** 12/16/8/4 and 1/3/6/10 are demo tuning; the median note count of a real student folder is unknown (D08 flags the same), so `MAX_BOOKS = 16` may be 100% of one student's folder and 8% of another's. Measure before believing it.
- **Colour-only encoding** of biomes and the map legend excludes colour-blind players (D11); add shape, or a hovered-tile text label.
- **Determinism vs delight.** Nothing in the layout ever surprises — that is what makes the world trustworthy (F7), but a rescan gives no discovery moment. Put novelty in *knowledge-gated reveals*, already the design's strongest idea.
