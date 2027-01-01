# FileQuest Research Swarm — Synthesis (14 briefs)

> Combined output of the 14 domain agents (`D01`…`D15/16`). This file is the
> decision layer: what the evidence says we must fix, in what order, and where
> the code comments point. The briefs live beside this file.

## What was produced

| Brief | Domain | Lines | Headline |
|---|---|---|---|
| `D01-learning-science.md` | Learning science | 250 | "Knowing" = opened once; no spacing is even representable |
| `D02-motivation-habit.md` | Motivation, habit | 248 | Quest counter bugs; reward vacuum; no streaks is correct |
| `D04-diversity-safeguarding.md` | Diversity, safeguarding | 242 | 6 contrast fails, no text resize, no under-18 consent, sound on by default |
| `D05-curriculum.md` | Curriculum expertise | 211 | 5 verified inference bugs; TS and Rust subject vocab never meet |
| `D06-assessment.md` | Assessment, mastery | 209 | "Mastered" is coverage; no practice answer is ever stored |
| `D07-organization-ir.md` | PIM, IR | 249 | RRF fuses lists keyed on different ids; filenames not indexed; 500-file cap |
| `D08-game-design.md` | Game design, economy | 250 | Two infinite-credit loops; opening a file pays, recalling pays 0 |
| `D09-world-design.md` | World, level design | 199 | Reachability test half-tested; map hides biomes; >12 folders have no building |
| `D10-narrative-characters.md` | Narrative, NPCs | 241 | Typewriter in 2 components only, no skip; FK 3.3 too low; Wren identity mixup |
| `D11-ux-reader-a11y.md` | UX, reader, a11y | 219 | Escape closes the wrong layer; reader collapses code; measure 90 chars |
| `D12-art-game-feel.md` | Art, game feel | 250 | Biomes invisible; non-integer zoom; no reward cue; contrast fails |
| `D13-ai-tutoring.md` | AI, tutoring | 250 | Legacy `ask_assistant` ungrounded; citations file-level; no eval harness |
| `D14-engineering.md` | Engineering | 174 | `clear_all_conn` wipes `app_state`; migrate not transactional; no parity test |
| `D15-ethics-measurement.md` | Ethics, measurement | 250 | Pause-menu privacy copy is false; "Delete all AI data" is partial |

**Total: 3,242 lines, 14/14 domains, ~90 prioritised suggestions, 60+ paste-ready comments.**

---

## The 13 P0 fixes (do these before any new feature)

Ordered by *damage if left*:

### 1. The quest economy pays twice and forever  — D08, D02
`questmaster.ts::questProgress` returns the absolute daily count, so every
active quest completes from the *same* actions, and `announce()` in
`QuestMasterDialogue.tsx` pays each one again with no claim record.
**≈20✦ per three clicks, unbounded.**
**Fix:** add `baseline` (counter value when the quest is accepted), make
progress `counter − baseline`, add `claimed: Record<id, dayKey>`, cap
`active` at 3.

### 2. "Knowledge piece" is one file-open; "mastered" is 100% coverage — D01, D06, D02
`knowledge.rs::mark_file_found_conn` uses `INSERT OR IGNORE` on first preview;
unreadable files still count ("Opened a note"). `learnerProfile.ts:327
masteryState` labels a topic `mastered` when every file in it was opened.
**Fix (honest ladder):** Seen → Recognised → Recalled → Retained → Used.
Add recall evidence columns to `knowledge_pieces` (`attempts`,
`last_recalled_at`, `next_due_at`, `strength`); rename the label to
**coverage** until a recall exists; give districts and village level the
*recalled* count (with `world.rs::DISTRICTS` + its hard-coded tests moved in
the same commit).

### 3. Districts unlock on ten empty files — D08, D09, D01
Thresholds 1/3/6/10 count *opened* pieces. Ten `.txt` files unlock all four
districts and reach village level 2.
**Fix:** switch the count to recalled pieces (see #2), update
`districts.ts`, `world.rs::DISTRICTS`, and `world.rs` tests
(`district_signature(1)=="1000"`, `(10)=="1111"`).

### 4. `clear_all_conn` wipes `app_state` — D14
`db.rs:560` does `DELETE FROM app_state`, destroying `player_region`,
`discovered_regions`, `retired_buildings.v1` and every `ai_*` setting.
**Fix:** delete only the AI/index tables; keep `app_state` world keys.

### 5. Migration is not transactional and not idempotent — D14
`db.rs::migrate` runs `ALTER TABLE … ADD COLUMN` outside a transaction. A
crash mid-`SCHEMA_V2` makes every later open fail with `duplicate column
name`, which `is_corruption_error` does not recognise → app never starts.
**Fix:** wrap each schema step in a transaction, or make the ALTER guarded.

### 6. Legacy `ask_assistant` is still a registered command — D13
`ai/mod.rs:592` has no `<excerpt>` wrapping, no injection escaping, no
refusal detection, and **silently attaches the top-3 retrieval hits as
sources when the model cited nothing** — ungrounded text presented as sourced.
**Fix:** remove it from `generate_handler!` + `api.ts` + `mockApi.ts`, or
route it to `ask_turn`. Never attach sources the model did not cite.

### 7. Hybrid search mixes two id namespaces — D07
`hybrid_search_core` (ai/mod.rs) keys lexical hits by `l:{entry_id}:{snippet}`
and semantic hits by `c:{chunk_id}` — same chunk can never agree, so RRF is a
reshuffle. Filenames/paths are not indexed at all, and `MAX_INDEX_FILES = 500`
silently truncates everything after the 500th file alphabetically.
**Fix:** key both retrievers on `(entry_id, chunk_id)`; index name + relative
path; make the cap visible and configurable.

### 8. Privacy copy is false; "Delete all AI data" is partial — D15
`PauseMenu.tsx:101` says *"FileQuest only reads folder and file names"* — it
extracts text, OCRs, and sends excerpts on consent. `delete_ai_data` leaves
`document_content`, `document_chunks`, `knowledge_pieces`, `study_items` and
all 12 `localStorage` keys (including the profile's `signals[].source`).
**Fix:** correct the sentence, add a real "Your data" panel (export + delete
all + what leaves the device), disclose that file **names and folder paths**
are sent to cloud providers, add a one-line under-18 consent statement.

### 9. Measured accessibility failures — D04, D11, D12
- Contrast: `text-ink/45` 2.65:1, `.px-btn-danger` 3.26:1, focus ring 1.63:1,
  3 of 5 `STATE_COLOR` values < 3:1, water-on-deep 3.21:1, title-card 3.96:1.
- No text-resize path (fixed `px` throughout; `zoomHotkeysEnabled` unset).
- `prefers-reduced-motion` honoured in CSS but **not** in Phaser tweens or
  `cam.pan`.
- `sound.ts` defaults to **on** with a sawtooth error cue; only a global mute.
- No focus trap in `PanelFrame.tsx`; progress bars `aria-hidden` with no
  `progressbar` role.
**Fix:** contrast tokens, a root `--ui-scale` + Tauri zoom hotkey, a
reduced-motion check in the scene, sound default off or a first-run choice,
focus trap, `progressbar` roles.

### 10. Reader closes the wrong layer and eats code — D11
`FileReader.tsx:26-36` registers a capture `Escape` listener *after*
`PanelFrame.useEscapeLayer` (`stopImmediatePropagation` wins), so one Esc can
close the whole preview. `ReadableText` joins every non-heading line with a
space → `.py/.ts/.json` notes render as one run-on paragraph. Measure is
~90 chars (target 50–75).
**Fix:** export `useEscapeLayer` and register the reader on it; render code
blocks with `<pre>`; clamp measure to ~`60ch`.

### 11. Worldgen invariants are half-tested; the map lies — D09, D12, D14
The only BFS test checks district sign tiles; nothing asserts interior books,
doors, portals or desks are reachable, and the test's local `walkable_tile`
diverges from production (`TILE_DOORWAY`). `MapOverlay::TILE_COLORS` paints
`grass_tufts`/`grass_pebbles` the same green so biomes/districts are
invisible. Regions past 12 have no building (`take(MAX_BUILDINGS)`).
16-book / 8-door / 3-subfolder truncation is silent. `mockApi.ts` worldgen has
drifted from Rust.
**Fix:** one reachability test over *every* walkable object ≥1 per room; fix
map colours; surface truncation counters; keep mock in parity.

### 12. Curriculum detection has five verified bugs — D05
Devanagari alias is dead (word-boundary); `"A Level Physics 9702 Paper 4"`
resolves to IGCSE (first-match tie); `"AS level mechanics"` produces
`"AS LEVEL"` which `GRADE_OPTIONS` rejects; `micro_organisms`, `base and
height`, `economics essay` false-positive; topic extraction rejects short
terms (`ATP`, `DNA`, `pH`) and all Devanagari.
**Fix:** a syllabus-code table shared by `detectCurriculum` and topic naming,
explicit tie-break scores, let `content.rs::is_topic_term` accept short
science acronyms and Unicode, unify the TS 12-subject list with Rust
`subject_for()`.

### 13. Quests die at midnight mid-flight — D02
`quests.ts::normalizeQuestState` discards the whole state when `day` changes,
so a quest at 4/5 becomes 0/5 with no message — the classic goal-gradient reset.
**Fix:** carry in-flight quests across the day boundary (roll baseline), or
explain the reset in the dialogue.

---

## Second wave [N] — the depth layer

1. **Retrieval everywhere.** `lesson.ts::buildLesson` is the strongest asset in
   the repo (cloze from real text) and is only reachable from `TutorDialogue`.
   Reuse it for `buildQuiz` (content-first, not "which file?"); add
   `isAmbiguousItem` filter; interleave across topics.
2. **Spacing scheduler.** `src/lib/review.ts` (Leitner, intervals [0,1,3,7,16]).
3. **Implementation-intention prompt.** A `plan?: string` in the quest-issue
   phase (Gollwitzer & Sheeran d ≈ 0.65) — deterministic, no AI.
4. **Reward honesty.** Pay for recall, not for opening; add a retention tier
   so the economy doesn't go silent after 10 pieces; the shop is one-off and
   saturates in ~6 days.
5. **A tutor, not an answer machine.** `ask_turn` should give hints
   (`hintFor` fading) before a full answer (assistance dilemma).
6. **Evaluation harness.** Fixture corpus with named metrics: retrieval recall@6,
   citation precision, quote validity = 1.00, abstention recall, false
   abstention, latency. Add unit-level invariants in the existing
   `tests/` style.
7. **Onboarding.** First-run has ~9 instruction surfaces; trial step order
   (`note → region → villager`) asks a hard verb before its prerequisite.
   Reorder; move the Questmaster "I want to do something else" behind the
   first note.
8. **Dialogue.** Use the typewriter + a skip-on-input everywhere; voice the
   `regionTutors.ts` copy; resolve `Archivist Wren` vs `Questmaster Wren`.

---

## Cross-domain conflicts, resolved

| Tension | Briefs | Resolution |
|---|---|---|
| "Knowledge piece" should require recall vs. demo needs instant feedback in 3 minutes | D01/D06 vs D08/D09 | **Two clocks:** *coverage* (instant, what you opened) and *retention* (recalled, spaced, what unlocks districts). Show both in the journal. |
| Should the economy pay per knowledge piece? | D02/D08 | Yes, but only for **recalled** pieces; opening already pays through quests — don't pay twice. |
| Streaks: motivation tool or guilt machine? | D02/D04 | No streak mechanic exists — keep it that way and **say so** in the demo. |
| The reader may break the pixel aesthetic for readability | D11/D04 | Yes: reader typography (system/sans, 17–19px, 60ch) overrides pixel display fonts; the world keeps the pixel look. |
| AI-driven quest parsing vs deterministic | D13/D08 | Keep `parsePlayerQuest` deterministic; AI is optional and must validate into the same schema. |
| Age gate vs age-agnostic copy | D04/D16 | One consent line for under-18 + cloud AI; no birthdate collection. |

---

## Grounding comments added to the code (index)

These are short, evidence-citing comments placed above the functions they
explain. The full rationale for each is in the linked brief.

| File | Comment anchor | Brief |
|---|---|---|
| `src-tauri/src/knowledge.rs` | module header | D01, D06 |
| `src-tauri/src/ai/mod.rs` | `ask_assistant` | D13, D16 |
| `src-tauri/src/db.rs` | `migrate`, `clear_all_conn` | D14 |
| `src/lib/studyPractice.ts` | `extractSentences`, `buildQuiz` | D01, D06 |
| `src/lib/quests.ts` | `normalizeQuestState` | D02 |
| `src/lib/questmaster.ts` | `questProgress` | D02, D08 |
| `src/lib/districts.ts` | `DISTRICTS` | D01, D08 |
| `src/lib/learnerProfile.ts` | `masteryState` | D05, D06 |
| `src/lib/shop.ts` | `SHOP_ITEMS` | D08 |
| `src/lib/trial.ts` | module header | D01, D10 |
| `src/components/PauseMenu.tsx` | privacy footer | D16 |

---

## Open questions the swarm could not answer (need a human/metric)

1. Exam dates / syllabus specificities for the students you actually have.
2. Is the demo laptop fast enough for `ask_turn` p95 < 2s with a local model?
3. Do the inferred curriculum labels feel helpful or presumptuous to students?
4. What is the real retention at 2 weeks (needs a pilot, not a guess)?
5. Which of the 16 "cozy" design questions survive an actual 3-minute demo
   audience?

---

## Next step

Land the 13 P0s in this order: **#1 (economy) → #2/#3 (mastery ladder) → #4/#5
(db safety) → #6/#7 (AI/search grounding) → #8 (privacy copy) → #9/#10
(a11y + reader) → #11/#12 (worldgen + curriculum) → #13 (midnight)**. Each
P0 already has a brief with exact functions, comment text and acceptance
checks. Total estimated effort: 2–3 focused days; #1, #4, #6, #8 are
under an hour each.

---

## Landing log (P0 status)

| # | Item | Status | What changed |
|---|---|---|---|
| 1 | Quest economy exploit | ✅ done | `baseline` at accept + `claimed` per day + `MAX_ACTIVE_QUESTS=3`; pre-made targets no longer state-derived (`questmaster.ts`, `QuestMasterDialogue.tsx`). Tests: `questmaster.test.ts` |
| 2 | Knowledge piece = one open | ✅ done (ladder) | Schema v6 `recall_events`; `record_recall` command; `recallCount` / `firstRecalledAt` / `lastRecalledAt` on pieces; journal `recalled` + `totalRecalled`; `src/lib/mastery.ts` ladder (Seen → Recognised → Recalled → Retained); profile label `Mastered` → `All opened`; practice UIs record answers (quiz + card self-grade) |
| 3 | Districts unlock on 10 opens | ✅ done | `world.rs` counts distinct recalled notes (`count_recalled_pieces_conn`); Rust district test fixture inserts recall events; HUD hint uses `totalRecalled` and says "recalled notes" |
| 13 | Midnight reset of in-flight quests | ✅ done | `quests.ts` keeps `previousCounts` for one day; `rebaseQuestsForDay` carries progress (negative baseline) across midnight; legacy baseline clamp fixed |
| 4 | `clear_all_conn` wipes `app_state` | ✅ done | Now deletes only `DERIVED_APP_STATE_KEYS` (root/world seed/layout/signature/index versions); `player_*`, `discovered_regions`, `retired_buildings.v1`, `ai_*` survive. Test: `db::tests::clear_all_keeps_player_progress_and_ai_settings` |
| 5 | Migration not transactional / non-idempotent ALTER | ✅ done | `apply_migration` wraps each step + `user_version` in a transaction; the v2 `ALTER TABLE` is guarded by `has_column`. Tests: `migrates_from_v1_to_current_and_reopens_cleanly`, `migrations_survive_a_half_applied_v2_alter` |
| 6 | Legacy `ask_assistant` ungrounded | ✅ done | Removed the Tauri command, the Rust fn and the TS API/mock method; the only assistant path is the grounded `ask_assistant_turn` (offline works). Test updated in `v2_tests.rs` / `v2.test.ts` |
| 7 | RRF mixes id namespaces / silent cap | ✅ done | `ContentHit.chunk_id` (from FTS, `#[serde(skip)]`); shared `rrf_key()` so lexical + semantic hits on the same chunk fuse; `FILEQUEST_MAX_INDEX_FILES` override + `content_index_truncated` state key; test `rrf_keys_agree_between_lexical_and_semantic_hits` |
| 8 | False privacy copy / partial delete | ✅ done | Pause-menu footer is honest; new **Your data** panel (`YourDataPanel.tsx`) shows what is stored, exports JSON, deletes AI-generated data and forgets local settings; AI consent copy now discloses names/paths + under-18 line; README corrected |
| 9 | Measured a11y failures | ✅ mostly done | Contrast: `.px-btn-danger` (#a83a52), focus two-tone ring, STATE_COLOR darkened, archive/district badge colours, text-ink/45→70, title-card 60→75. Progress bars get `progressbar` roles. Font-size path: Tauri `zoomHotkeysEnabled` + Ctrl +/- . `PanelFrame` focus trap. Sound defaults **off**. `prefers-reduced-motion` now honoured in Phaser (motes, ambient tweens, dust, cam.pan) |
| 10 | Reader escape/code/measure | ✅ done | `FileReader` joins the shared `useEscapeLayer` stack; code/config files render as a `<pre>` block; measure ~60ch; headings are real h1–h3 |
| 11 | Worldgen invariants / map | ✅ mostly done | Reachability test (6 themes × 4 seeds); map colours for grass_tufts/pebbles; **16 building slots** (+ layout v8, test `sixteen_building_slots_all_place_buildings_on_walkable_ground`); biome tint on the overworld tilemap (Autumn/Snowfield/Lakeside tinted patch of `biome_for_tile`); opened notes glow via `loadRecents()`. Still open: mock worldgen drift (other agent's domain) |
| 12 | Curriculum detection bugs | ✅ done | `SYLLABUS_CODES` (9702 → A-Level…) beats keyword ties; `detectGrade` normalises AS/A2; Devanagari subject alias fixed; removed false-positive terms (acid/base/essay/micro/supply/demand); Rust `is_topic_term` is Unicode-aware + short-acronym whitelist. Tests in `learnerProfile.test.ts` |
