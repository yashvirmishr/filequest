# D08 — Game design: loops, systems, economy, progression

**Question.** Is FileQuest's economy a currency of *learning* or of *clicking*? Do the
thresholds (1/3/6/10), prices (20–40 ✦) and rewards (10–20 ✦) produce a motivating curve
— or a farmable one?

**Read for:** `src/lib/{shop,quests,questmaster,districts,trial,villageDecor,useDailyQuests,clerk,janitor}.ts`,
`src/components/{ShopPanel,QuestMasterDialogue,NoticeboardPanel}.tsx`, `src-tauri/src/world.rs`
(`DISTRICTS`), `src-tauri/src/{knowledge,db}.rs`, `docs/wiki/Study-Workflow.md`.
**Tags:** `[H]` do first · `[N]` needs a pilot/decision · `[L]` longer-horizon.

## 1. What the evidence says

**MDA** (Hunicke, LeBlanc & Zubek 2004): design from the intended *feeling* backwards.
FileQuest's aesthetics are **fantasy** (a village of my own notes), **expression** (it's
*mine*), **submission** (a cozy pastime). *High as a lens, not evidence.*

**Self-determination / PENS** (Rigby & Ryan; Deci & Ryan): enjoyment tracks felt
**autonomy, competence, relatedness** — here: the typed quest (`parsePlayerQuest`), a quest
80–90% likely to finish today with visible progress, and Wren *remembering*
(`lastCheckInProgress`). *High; moderate effect sizes.* **Flow** (Csikszentmihalyi): clear
goal + immediate feedback + matched challenge → one verb, one number, ~5 minutes; a target
of 10 on day one breaks it. *High as description, low as prescription.* **Quest legibility**
(Schell lenses 2/68; Fullerton; Salen & Zimmerman): a goal needs a verb the player owns, a
target, and a **decidable** completion test they can judge without the game's help.

**Overjustification** — Deci, Koestner & Ryan (1999; 128 experiments): expected, contingent
tangible rewards *undermine* intrinsic motivation for already-interesting tasks
(engagement-contingent *d* = −0.40; completion *d* = −0.36; performance *d* = −0.28); verbal
praise was positive. Boundary: strongest for interesting tasks, weaker for dull ones.
*High in the lab, medium in the field.* **Consequence:** paying ✦ primarily for "open a
note" is exactly the case that bites. Reward the deeper verb.

**Reward schedules** (Hopkins; Ferster & Skinner): variable-ratio is the most persistent —
and is the shape of a slot machine. The cozy resolution is **fixed cost, variable prize**:
the player always knows their earnings, and a small surprise is added *on top*.

**Economy** (Adams & Dormans): faucets → currencies → sinks, with a rate, a ceiling and no
closed loops. Four failure modes: (1) **faucet exploit**, (2) **dead currency**,
(3) **ceiling exhaustion** (finite catalog ⇒ currency becomes an unread score),
(4) **misaligned faucet** (the cheapest action pays best). Single-player, no trade ⇒
inflation is harmless; (1), (3) and especially (4) matter — (4) *is* learning-alignment.

**Progression/gating** (Rouse; Hodent, *The Gamer's Brain*): each unlock should be a
session-visible event, and the *next* goal must be legible while the current reward is
enjoyed. Gates motivate when they mark mastery; they coerce when they price in grind.

**Gamification meta-analyses** — Hamari, Koivisto & Sarsa (2014): positive "mostly", high
heterogeneity, some problematic outcomes. Sailer & Homner (2020): small-to-moderate effects
on cognitive/motivational/behavioural outcomes, large variance, literature dominated by
points-badges-leaderboards ("pointsification") with the weakest effects on intrinsic
motivation. *High for the caution, medium for magnitude.* Add a mechanic only if it gives
the player a *decision* they care about.

**Cozy lessons** (comparative analysis, not experiment). Stardew: a bounded day; bundles
render a long goal as **one legible list of small deliveries**; rewards are *visible in the
world*. Animal Crossing: real-time calendar = appointment, **no failure state, no
punishment for absence**. Cozy Grove: a deliberate **daily allowance** that caps bingeing.
A Short Hike: no fail state; a climb is rewarded with the *ability* to climb higher.
Unpacking: the reward is a **legible arrangement**. Common thread: no failure, short
bounded loops, rewards that reappear as *furniture*. *Medium.*

**Dark patterns to refuse:** loss-averse streaks, countdown timers, random paid rewards, any mechanic
justified only by retention. Test: *could the student's teacher read this code?* Clean today — protect it.

## 2. Current implementation audit

### 2.1 Every rule, with numbers (verified)

| Mechanism | Where | Value |
|---|---|---|
| Spendable currency | `questmaster.ts` `credits` (`filequest.questmaster.v1`) | one currency, ✦ |
| Pre-made review quest | `preMadeQuests()` | <3 read → 3 files = **15 ✦**; else 5 files = **20 ✦** |
| Pre-made study / search | `preMadeQuests()` | target `studied+1` = **20 ✦** (even days) / `searches+1` = **10 ✦** (odd) |
| Typed quest | `parsePlayerQuest()` | `10 + 5×target`; clamp 1–10 (review/study), 1–3 (search) → **15–60 ✦** |
| Credits for knowledge pieces | `knowledge.rs`, `FilePreviewPanel.tsx` | **0 ✦** — the core learning act pays nothing |
| Credits for the Trial / daily goals | `trial.ts`, `quests.ts` | **0 ✦** (`claimedAt` recorded and unused) |
| Shop catalog | `shop.ts` `SHOP_ITEMS` | 20, 25, 35 (outfits) + 20, 25, 40 (decor) = **165 ✦**, one-off |
| Equip rule | `toggleEquip()` | one per `kind`; permanent ownership; **no repeat purchase** |
| Village level | `villageLevel()` | +1 per **5** pieces, 6 titles → maxed at **25** pieces |
| District gates | `world.rs` `DISTRICTS` + `districts.ts` | **1 / 3 / 6 / 10** → all four open at **10** pieces |
| Knowledge faucet | `db.rs` SCHEMA_V5 + `mark_file_found` | `entry_id INTEGER PRIMARY KEY` → **one piece per file, ever**, granted on any `get_file_preview` |
| Daily reset / pacing | `quests.ts` `dayKey()`, `questmaster.ts` | local midnight, no streak, no penalty; 30 min check-in, 72 h "recent" window |

### 2.2 Exploits (all reproducible today)

1. **[CRITICAL] Free-credit loop.** `preMadeQuests()` derives targets from the *live
   cumulative* daily counters and `announce()` checks only `isQuestDone(quest, daily)`. Once
   `reviewedFiles.length >= 3` the offer is `qm-read-5` with a **fixed** target of 5 — already
   satisfied. Accept → "Announce completion (+20 ✦)" is enabled at once → claim → the quest
   leaves `active` → re-offered → claim. **≈20 ✦ per three clicks, unbounded.** `accept()`
   blocks only a duplicate *active* id, not a duplicate claim.
2. **[CRITICAL] Typed-quest loop.** Same shape: `id = "qm-player-" + Date.now()` is always new,
   targets read from the same totals, reward up to 60 ✦.
3. **[HIGH] Knowledge faucet is farmable.** Ten empty `.txt` files in a watched folder,
   opened once each, open **every district** and reach village level 2. The gate measures
   *files opened*, not understanding — so "the village grows with your knowledge" (scope
   §3) is currently a claim about file counts.
4. **[MEDIUM] No cap on `active`.** Fifty accepted quests become a wall of claimable rows;
   the Questmaster's "one meaningful next action" curation is not enforced. **[LOW]
   Client-local authority:** credits/ownership/quest state live in `localStorage`, so
   devtools grants unlimited ✦ — low stakes while the shop is cosmetic, but it forbids
   ever attaching real value, and `loadQuestmasterState` never clamps `credits >= 0`.

### 2.3 Incentives misaligned with learning

- **Reward density favours the shallowest verb.** Open a note 15–20 ✦ (one click), finish
  one 20 ✦ (a real decision), search 10 ✦ (one keystroke). Per second of effort opening
  dominates — and *understanding* earns nothing: no credits for retrieval or explaining.
- **The NPC pays for an announcement, not evidence.** `announce()` verifies a counter, so
  the reward moment is "I told Wren I'm done" — the opposite of a competence signal.
- **The gate curve is exhausted before onboarding ends.** 1, +2, +3, +4: the first district
  arrives on the *first file opened*, so the emotional peak is a tutorial click, and the
  arc ends at 10 pieces while `villageLevel` keeps promising titles to 25 with nothing
  behind them. **The sink dies in ~6 days** (165 ✦ at 30–40 ✦/day, then nothing to buy).
- **Two parallel tracks, same triggers, different pay.** Daily goals and pre-made quests
  both key off `reviewedFiles.length`; one pays, one doesn't — the noticeboard reads as
  decoration.

### 2.4 Well designed — keep, and say so in the demo

No streak, no loss aversion, no timers, no loot boxes, no punishment for a missed day;
deterministic offline quests without AI; non-repeating contextual check-ins; a player-typed
quest (autonomy); pure, unit-testable progress math.

## 3. Deep-rooted suggestions (prioritised)

**P0 — close the loops (correctness, not design).** `[H]`
1. **Delta-based progress.** Add `baseline: number` to `QuestmasterQuest`, captured at
   `accept()`; `questProgress = max(0, counter − baseline)`. Offer targets as *deltas*
   ("read 3 more notes"), never totals. Touches `questmaster.ts` (`questProgress`,
   `isQuestDone`, `preMadeQuests`) and `QuestMasterDialogue.tsx` (`accept`, `announce`).
2. **One claim per quest id per day.** `QuestmasterState.claimed?: Record<string, string>`
   (id → `dayKey()`); `announce()` returns early when `claimed[id] === dayKey()`.
3. **Cap `active` at 3**; refuse a 4th with Wren's line. Turns "curation" into a rule.

**P1 — make credits a currency of understanding.**
4. **Second currency, Insight ◈, minted only by knowledge.** `knowledge_pieces.insight INTEGER
   NOT NULL DEFAULT 1` + `filequest.insight.v1`. Weights: 1 plain open, 3 if the file was
   marked `done`, 5 if a later self-test on it was correct. Districts/plot upgrades spend ◈;
   the shop spends ✦. `[N]` *Interim variant,* `[H]`*: keep the schema, gate districts on
   **unique topics** as well as a count — ten empty files cannot make ten topics.*
5. **Reweight to state the design's values.** review 15→5 ✦ (5→8 ✦), search 10→5 ✦,
   study 20→25 ✦, plus a new `recall` kind at **40 ✦** (answer one question about a note
   you opened). The ordering must read *recall > finish > open > search*. `[H]`
6. **Re-tune the district curve**: **3 / 10 / 22 / 40** (or ◈-weighted) in `world.rs`
   `DISTRICTS` + the `districts.ts` mirror, keeping the first plot as a *gift* from the
   Archivist at tutorial end rather than a threshold. **`world.rs` tests hard-code
   `district_signature(1)=="1000"` and `(10)=="1111"` — they move with the table.** `[H]`
7. **A sink that scales with the map.** Add **plot upgrade tiers** to `DistrictDef`: 30 / 60 /
   120 ✦ (or ◈) per district (lanterns → pavilion, bare plot → garden), so the sink grows
   with the world instead of dying at 165 ✦. `[N]`
8. **Pay the daily-goal track once.** All 3 done → **+10 ✦, one claim per `dayKey()`**
   ("the day is sealed"), else the noticeboard is a lie. `[H]` **Diminishing returns on
   repeats within a day** `[N]`: 2nd same-kind quest ×0.6, 3rd ×0.3, floor 5 ✦.

**P2 — alignment and feel.**
10. **Replace "Announce completion" with "Tell me what you learned"** — one free-text line
    stored on the completed quest (`completed[i].note`), shown in the journal. Same clicks,
    +10 seconds of retrieval practice; the reward moment becomes a competence signal. `[H]`
11. **Fixed cost, variable prize**: on claim, a deterministic margin bonus
    (`hash(quest.id, dayKey()) % 2 ? +5 ✦ : 0`) — never a random *item*. `[N]`
12. **Make the reward visible in the world**: reuse the `withVillageDecor` injection to add
    a **wax seal** on Wren's desk / one lantern per sealed quest. A number that changes
    furniture is cozy; a number in a header is a spreadsheet. `[H]` **Reconcile `villageLevel`
    with the district table** — derive titles from the curve or document the divergence.
13. **Topic-linked districts** `[L]`: `DistrictDef.subject: Option<String>`; unlock when
    `pieces >= threshold` **or** `topic_pieces >= k` — the Lakeside Landing *is* your
    chemistry folder. This is what makes scope §3 true.

**P3 — integrity.** 14. Clamp `credits >= 0` on load; never attach real money, never add a
randomised purchasable; put the local-authority caveat in the privacy story (D16). `[H]`

## 4. Grounding comments (paste-ready)

`src/lib/questmaster.ts` — above `questProgress` / `parsePlayerQuest`
```ts
// DELTA, not total: absolute daily counters let a player re-claim a quest they
// already finished (accept -> announce -> accept -> announce). Offers are always
// "N more", never "reach total N".
// The reward ladder states the design's values: recall > finish > open > search.
// If opening pays as well as finishing, players will learn to open.
```
`src/components/QuestMasterDialogue.tsx` — in `announce`
```ts
// One claim per quest per day — this guard, not the counter, closes the economy.
```
`src/lib/shop.ts` — above `SHOP_ITEMS`
```ts
// Credits are a one-off cosmetic budget: 165 in total across the warehouse. Any
// new sink must scale with the world (plot tiers) or the economy dies that week.
```
`src/lib/districts.ts` and `src-tauri/src/world.rs` — above `DISTRICTS`
```ts
// Thresholds are spaced so each unlock is a session-visible event (3/10/22/40)
// and must stay identical to world::DISTRICTS. A gate cleared by opening ten
// empty files is not a gate on knowledge.
```
`src/lib/quests.ts` — above `DAILY_QUESTS`
```ts
// Daily goals are quest content, not a second scoreboard: they feed Wren's offer
// and pay once ("the day is sealed"), not per click.
```

## 5. Checks / metrics

**Playtest (5–8 students, think-aloud, 20 min).** Ask about actions and feelings, not
opinions (Fullerton): (1) "What was the last thing you did, exactly?" — is the loop
*find → read → understand*? (2) "What will you do when you open it tomorrow?" (3) "What is a
credit for?" — silence or "hats" warns; "it means I finished" is the target. (4) "Did you
ever do something just for credits?" (5) "How did the game know you were finished?" —
"it didn't" means §2.2 is visible to players. (6) "If the shop disappeared, would you still
open this?" (intrinsic floor) (7) "What does 20 ✦ mean to you?" (value legibility — today
it has no referent) (8) "What would you change about Wren?" (autonomy check).

**Economy simulation** — `tools/economy_sim.mjs` or a vitest suite importing the real pure
functions. Assertions, not vibes — **T1** `announce()` twice for one quest id in one day →
second yields **0 ✦**; **T2** accept then immediately announce with no new events →
`isQuestDone === false`; **T3** max ✦ from pre-made quests in one day ≤ 45; **T4** from 0 ✦
at 2 pre-made quests/day every item affordable in ≤ 6 days and the time-to-afford ladder is
monotone; **T5 (anti-farm)** 20 opens/day for 5 days with zero study-done yields strictly
*less* unlock progress than 1 open + 1 study-done/day for 5 days; **T6** `districts.ts`
thresholds === `world::DISTRICTS` (and the `district_signature` assertions move with them);
**T7** the last `villageLevel` title lands at the same piece count as the last district, or
the divergence is asserted on purpose; **T8** days-to-exhaust the catalog at honest play
≥ 14 (today: **≈ 6**).

**Local-only counters (opt-in export, never uploaded):** credits per quest kind per day;
credits per knowledge piece; typed-vs-pre-made quest ratio; time between `accept` and
`announce` (2 seconds ⇒ exploit or misunderstanding — both worth knowing); quests
abandoned; entries opened vs pieces found (exactly 1.0 today = faucet with no depth).

## 6. Open questions / risks

- **Is "open a note" already interesting?** Overjustification's boundary condition — if
  notes are *not* interesting, contingent ✦ is harmless. Measure self-reported interest at
  minute 0 of the pilot before deciding how hard to lean on rewards. **Cozy vs. optimal:**
  a retrieval step (§3.10) adds ~10s of *work* to a cozy moment — make it optional and pay
  more for it rather than forcing it.
- **Second-currency cost.** ◈ adds load and needs its own sink — only worth it if districts
  really spend it; otherwise keep one currency and fix the weights (§3.5). **Ceiling:**
  even with plot tiers the world is finite, so credits may end up a *seal count* (a score)
  — rename rather than pretend.
- **Topic gating (§3.14)** depends on taxonomy quality; bad classification turns a reward
  into a lottery (check D05/D07 first). **Local authority** = an honour-system economy:
  fine for cosmetics, not fine if anything real (grades, certificates, sync) attaches.
- **Streak pressure (D02).** None today. When one arrives, hold a hard line: no loss of
  progress for a missed day — a loss-averse streak would contradict §1's cozy precedent.
- **Unknown base rate.** All tuning (3/10/22/40; 165 ✦; 20 ✦) depends on the median note count
  in a student's watched folders. Measure it — 1/3/6/10 looks guessed.
