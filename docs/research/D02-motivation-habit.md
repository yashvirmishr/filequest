# D02 — Motivation, Habit & Self-Regulation

> Brief for RESEARCH_MAP §D2 (Motivation & behavioural science) and §D3 (Habit,
> self-regulation & wellbeing). Protects **assumption 5** ("intrinsic motivation
> survives the game") and **assumption 3** ("structure over willpower").
> Scope: the credits / shop / quest / check-in / trial economy as it exists today.
> Evidence tiers follow RESEARCH_MAP §0. No code was changed for this brief.

## 1. What the evidence says

**F1 — Self-determination theory: autonomy, competence, relatedness (high).**
Deci & Ryan (1985, 2000); Ryan & Deci (2000). Games: Rigby & Ryan (PENS 2016),
Przybylski, Rigby & Ryan (2010) — enjoyment tracks need satisfaction, not reward
volume. Cerasoli, Nicklin & Ford (2014) meta: intrinsic motivation predicts
performance *quality*, incentives predict *quantity*. Caveat: broad framework,
hard to falsify at app scale; need weights vary by culture.
→ *FileQuest:* the village already supplies competence + ownership; credits are
the only layer that can *subtract* autonomy.

**F2 — Overjustification / reward crowding (moderate-high; CONTESTED at edges).**
Lepper, Greene & Nisbett (1973); Deci, Koestner & Ryan (1999) meta: tangible,
expected, *engagement-contingent* rewards cut later free-choice intrinsic
motivation for already-interesting tasks (≈ d −0.40); praise does not.
Counter-position: Cameron & Pierce (1994), Eisenberger & Cameron (1996) — narrow
effect. Rule that survives both: **pay for what the student would not otherwise
do; never pay for the thing you want them to love.** Kohn (1993) is the polemic;
Brignull's dark-pattern library is the ethics reference.
→ *FileQuest:* credits are paid for *opening files* — exactly the behaviour that
should become self-sustaining because the files are the student's own notes.

**F3 — Flow (low-moderate; use as a checklist).** Csikszentmihalyi (1990): clear
goal, immediate feedback, challenge ≈ skill. Construct measurement contested.
→ *FileQuest:* goal + feedback exist; the failure mode is challenge mismatch.

**F4 — Self-efficacy: mastery experiences dominate (high).** Bandura (1977,
1997): mastery > vicarious > social persuasion > physiological state. → *FileQuest:*
the only mastery cue today is a file-*matching* quiz plus a found/total journal;
neither is a mastery experience in Bandura's sense.

**F5 — Goal setting + goal gradient (moderate-high).** Locke & Latham (2002):
specific, moderately difficult goals beat "do your best". Kivetz, Urminsky &
Zheng (2006): effort accelerates as a reachable goal nears. Boundary: the gradient
needs commitment *and* perceived attainability; a goal that *resets* produces
disengagement (Wrosch et al. 2003).

**F6 — Implementation intentions (high; cheapest high-leverage lever).**
Gollwitzer (1999); Gollwitzer & Sheeran (2006) meta: d ≈ 0.65 for if-then plans.
Caveat: smaller for goals the person does not already hold.

**F7 — Temporal motivation theory (moderate-high descriptive, weaker for
interventions).** Steel (2007): Motivation ∝ (Expectancy × Value) /
(Impulsiveness × Delay). Procrastination is delay-discounting → shrink the delay
and raise expectancy rather than exhort.

**F8 — Achievement emotions & exam anxiety (moderate).** Pekrun (2006)
control-value: anxiety is maladaptive when value is high and perceived control
low; enjoyment mediates engagement. Hembree (1988), von der Embse et al. (2018)
meta: interventions work by raising *control*, not by reassuring.
→ *FileQuest:* never mention deadlines without a controllable next action.

**F9 — Habit formation is slow and cue-driven (high on shape, numbers vary).**
Lally et al. (2010): median ≈ 66 days to automaticity (range 18–254); a missed day
did not break the curve. Wood & Neal (2007): habits are context-cue → response,
not goal-driven. "21 days" is a myth — FileQuest already avoids it.

**F10 — Metacognitive calibration (high).** Koriat & Bjork (2005) illusions of
competence; Karpicke, Butler & Roediger (2009): students default to rereading.
→ *FileQuest:* "found / total per topic" reads as coverage, not mastery.

**F11 — Belonging (moderate; effect size CONTESTED).** Walton & Cohen (2011);
Yeager et al. (2019) RCT: small, heterogeneous. **Growth mindset is CONTESTED**
(Sisk et al. 2018 meta: very small average effect). **Grit is CONTESTED.** Rule:
this literature is *voice grammar* ("not yet"), never a mechanic or a claim.

**F12 — Gamification is CONTESTED (moderate).** Sailer & Homner (2020), four
meta-analyses: small-to-moderate effects, largest where game elements are
integrated into the task itself; Hamari, Koivisto & Sarsa (2014): mixed, with
*negative* effects when points are the only value on offer; Koivisto & Hamari
(2019): benefits fade with novelty. → The risk is not "gamification bad", it is
**"the reward schedule ends and nothing replaces it"**.

## 2. Current implementation audit

### What exists today (verified: no streak mechanic anywhere)

| Mechanic | File / function | What it does |
|---|---|---|
| Daily counters | `quests.ts` `DAILY_QUESTS`, `applyQuestEvent`, `dayKey` | review 3 files / finish 2 study items / 1 search; unique by entryId; reset at local midnight |
| Daily chip | `useDailyQuests.ts` → `WorldScreen.tsx` L1344 | `n/3` in the pause menu, no reward attached |
| Quests | `questmaster.ts` `preMadeQuests`, `questProgress`, `isQuestDone` | two/day, 10-20 ✦, escalates `qm-read-3`→`qm-read-5`; `qm-study-2` target = `studied + 1` |
| Typed quests | `questmaster.ts` `parsePlayerQuest`; `QuestMasterDialogue.tsx` `submitTyped`, `announce` | offline free-text → kind/target; reward `10 + target*5`; completion self-announced |
| Village level | `shop.ts` `villageLevel` | step 5 pieces, 6 titles → **maxes at 25 pieces** |
| Districts | `districts.ts` `districtProgress`; HUD `district-hint` L1027-1041 | thresholds 1/3/6/10 → **maxes at 10**; always on screen on the overworld |
| Knowledge pieces | `src-tauri/src/knowledge.rs` `mark_file_found_conn` | one piece per file, **on first open ever** (`INSERT OR IGNORE`) |
| Check-ins | `questmaster.ts` `checkInCandidates`/`isCheckInDue`/`selectCheckIn`/`applyCheckIn` | 30-min interval, fires only on dialogue open, deterministic rotation |
| Trial | `trial.ts` `TRIAL_STEPS`, `markTrialStep` | 3 graduated steps, one celebration, then permanent |
| NPC tasks | `npcTasks.ts` `TASK_DEFS`, `startTask`, `viewTasks` | 40-60 s timers, **no credits** — flavour only, but a live HUD countdown |
| Clerk / Janitor | `clerk.ts` `ClerkSuggestion`; `janitor.ts` `TidyPlan` | Clerk = one prioritised next action; Janitor never deletes/moves |

### Well designed (keep, and say so in the demo)

1. **No streaks, no leaderboard, no social comparison, no OS notifications, no tray, no autostart** — every nudge is pull-based and in-world (correct per F9 and the D4 safeguarding canon).
2. **Quests are self-announced** (`announce`) — the student decides when work counts.
3. **Purchases are permanent and cosmetic**, and the copy says so ("stay yours", `ShopPanel.tsx` L110): no consumables → no compulsion economics.
4. **`qm-study-2` sets `target = studied + 1`** — adaptive "one more than you already did today" (F5 done right); the model for *all* quest generation.
5. **`mark_file_found_conn` is idempotent** — no re-farming a note by reopening it.
6. **The Clerk's single prioritised next action** is the strongest existing implementation of assumption 3.
7. **`trial.ts` is one habit at a time** with a world reaction per step.

### Where it risks harm

| # | Risk | Evidence | Where |
|---|---|---|---|
| A | **Overjustification at the centre** — credits + world growth indexed on *opening* files, not understanding | F2, F12 | `quests.ts` events; `shop.ts`; `districts.ts` |
| B | **Shared-counter double counting** — `questProgress` returns the absolute daily count, so N simultaneous quests all complete from one action (3 opens can pay 75 ✦) | design bug | `questmaster.ts` `questProgress`, `isQuestDone` |
| C | **Silent midnight reset** — a quest at 4/5 becomes 0/5 with no message (the F5 reset case) | F5 | `quests.ts` `normalizeQuestState` |
| D | **Reward vacuum** — districts done at 10 pieces, max level at 25, whole shop at 165 ✦ (≈9-14 quests); a 200-note student exhausts the economy in week one, then gets *no positive feedback at all* | F12 | `districts.ts`, `shop.ts` |
| E | **Unachievable goals** — `qm-read-5` issued if today's count ≥ 3, even with only 2 unopened notes left | F3, F4, F5 | `questmaster.ts` `preMadeQuests` |
| F | **Guilt-lite copy** — "still waiting for its first step", "Keep the momentum?", "Today's pages are still blank" | F8 | `questmaster.ts` `checkInCandidates`; `QuestMasterDialogue.tsx` L251 |
| G | **Competence signal misaligned** — journal is found/total (coverage); the quiz asks *"which file contains this line?"* (finding, not recall). 60 pieces, zero knowledge; self-efficacy inflated, not built | F4, F10 | `studyPractice.ts` `buildQuiz`; `knowledge.rs` `build_journal_conn` |
| H | **Always-on progress bar** — the district hint never leaves the overworld: a never-dismissed "you are N short" | F11, Brignull | `WorldScreen.tsx` L1027 |
| I | **Compulsion surface** — NPC countdown chips tick in seconds but gate flavour only | F7 | `npcTasks.ts` `taskDuration`; HUD L1080 |
| J | **No "when"** — a quest is a goal with no cue or time; `parsePlayerQuest` discards the student's own words | F6, F7 | `questmaster.ts` `parsePlayerQuest` |
| K | **Reward ∝ grind** — `10 + target*5` pays most for the largest, lowest-quality task | F2 | `questmaster.ts` `parsePlayerQuest` |

## 3. Deep-rooted suggestions (prioritised)

**S1 [H] Give every quest its own baseline.** Add `baseline?: Partial<Record<QuestKind, number>>` to `QuestmasterQuest`, captured in `accept()` and re-captured on day roll; `questProgress = raw - baseline`. Fixes **B** and **C** in one change. Files: `questmaster.ts`, `QuestMasterDialogue.tsx`.

**S2 [H] Add the "when".** In the `issued` phase of `QuestMasterDialogue.tsx` append one optional line — *"When will you do this? (e.g. after dinner)"* — store `plan?: string` and echo it in `checkInCandidates`. Deterministic, no AI, highest effect size available (F6).

**S3 [H] Presence-contingent → completion-contingent rewards.** Stop paying for `review`/`search` counts; pay for a note *finished on the study list*, plus a 3 ✦ bonus only for a never-opened note. F2's safe rule, and it kills the "open 10 notes" farm. Files: `quests.ts` `QuestEvent`, `questmaster.ts` `questProgress`.

**S4 [H] Give the economy a second act (kills the vacuum, D).** Re-opening something found >7 days ago sets `recalled_at` (no credits); key new districts and village levels on `recalled`, not `found`. Files: `knowledge.rs`, `districts.ts`, `shop.ts`. Turns the *growth metric* into a *mastery metric* (F4, F10).

**S5 [H] Bound the quest generator to reality.** Pass the unopened-entry count into `preMadeQuests`, clamp `target = min(target, unopened)`, never emit `qm-read-5` with < 5 unopened notes. Fixes **E**.

**S6 [H] Ship an explicit rest.** `restUntil?: number` on `QuestmasterState`; a third dialogue choice ("Nothing today — just looking around") suppresses check-ins *and* district/trial HUD hints for the day. An honest exit is what keeps the other two choices non-coercive (F1, F9).

**S7 [H] Rewrite the guilt-lite lines** in `checkInCandidates`: "…still waiting for its first step" → "…is open whenever you want it"; "Keep the momentum?" → "Want to keep going, or leave it here?"; "Today's pages are still blank" → "Nothing logged today. One note is plenty." Option-framed, never a verdict (F8).

**S8 [H] Decelerate the reward.** `reward = 10 + Math.min(target, 3) * 5` plus a `dailyCreditsEarned` cap (~60/day) in `questmaster.ts`. Makes the *first* quest of the day the most valuable one.

**S9 [N] Abandon with no penalty.** "Give this quest back" → `abandoned[]` with a no-shame line; prevents sunk-cost persistence (F5, F8).

**S10 [N] One optional confidence tap per practice item** (`Sure / Not sure`), stored per entry; the Clerk reports a *calibration* reflection, not a score ("You were sure and wrong on 2 things"). Fixes **G** with no new screen. Files: `studyPractice.ts`, `clerk.ts`.

**S11 [N] Exam-date awareness, control-first.** Optional `exams: {label,date}[]` on the learner profile, surfaced **only** in Questmaster dialogue and always paired with a controllable action ("11 days to your chemistry paper. Want a quest for one topic?"). Never a HUD countdown (Pekrun: raise control, not alarm).

**S12 [N] Show the student their own words back.** Store `intent: text` from `parsePlayerQuest` and render it as a "why" line under the target (F1).

**S13 [N] The district hint becomes a next action, not a deficit.** After S1-S4: "Next: Autumn Grove — read a note you haven't opened"; and render **nothing** once all districts are built (fixes **H** and the post-saturation silence in **D**).

**S14 [L] Retire the NPC countdown from the HUD** (`WorldScreen.tsx` L1080-1097); keep the NPC's absence and return as flavour. Removes the only waiting-loop in the product.

**S15 [L] Publish "how this app tries to keep you"** — one plain-language screen (no streaks, no notifications, no rankings) from the pause menu. Dark-pattern disclosure (Brignull) and a judging differentiator.

**S16 [L] Local retention cue instead of a return trigger** — a spaced-review list the Clerk offers on the *next* launch (F9: cue-triggered, not goal-triggered).

## 4. Grounding comments (paste-ready)

`src/lib/questmaster.ts` — above `questProgress`:
```ts
// Progress is measured from the quest's own baseline, not the absolute daily
// counter: that stops two quests being paid for one action, and stops a quest
// silently dropping to 0/5 at midnight (a goal reset is the demotivating case
// of the goal-gradient effect — Kivetz et al. 2006).
```
`src/lib/questmaster.ts` — above `preMadeQuests`:
```ts
// Targets are clamped to what the student can actually do today. An unreachable
// goal damages self-efficacy more than no goal (Bandura 1997); `qm-study-2`'s
// "one more than you already did" is the shape to copy.
```
`src/lib/questmaster.ts` — above `checkInCandidates`:
```ts
// Every check-in is an offer, never a verdict: no "you missed", no streak, no
// loss framing. Lally et al. 2010 — a missed day does not break habit
// formation, so the app must not behave as if it did.
```
`src/lib/questmaster.ts` — above `parsePlayerQuest`:
```ts
// The student's own words are the autonomy: keep them and show them back, and
// aim to capture a "when" (Gollwitzer & Sheeran 2006, d ~= 0.65) — a quest with
// no cue is a goal with no trigger.
```
`src/lib/quests.ts` — above `DAILY_QUESTS`:
```ts
// Daily counters are a compass, not a scoreboard: they reset, they never punish,
// and they are never shown as "missed" (D02 F9 habit, F8 emotions).
// Nothing here may become a streak.
```
`src/lib/shop.ts` — above `buyItem`:
```ts
// Credits buy cosmetics only, never capability, and they never expire.
// Engagement-contingent tangible rewards can crowd out intrinsic motivation
// (Deci, Koestner & Ryan 1999), so pay for *finishing* something — never for
// opening files, which should stay self-motivated.
```
`src/lib/districts.ts` — above `districtProgress`:
```ts
// The HUD line names ONE next action, never a deficit ("2 more pieces").
// D02/S13: once the last district is built, return no chip at all.
```
`src/lib/trial.ts` — appended to the file docblock:
```ts
// One habit at a time with a world reaction per step: graduated onboarding.
// Habit formation is slow and cue-driven (Lally et al. 2010, median ~66 days) —
// this trial builds the first cue; it must never nag for the rest.
```
`src/components/QuestMasterDialogue.tsx` — above `announce`:
```ts
// The player announces completion themselves: self-report keeps the loop
// autonomy-supportive. The app verifies the counter, not the student.
```
`src/components/WorldScreen.tsx` — above the district-hint block (L1027):
```tsx
// Gated on !restToday: a student who asked for a quiet day sees no progress
// pressure anywhere on the overworld (D02/S6).
```

## 5. Checks / metrics (all local, all optional-export)

**Behavioural — mostly already stored, just not surfaced:**
1. `quests accepted → completed → abandoned` per week; completion should rise while abandon stays < 10% once S9 exists.
2. **Double-claim count** = actions that completed > 1 quest at once. Must be **0** after S1 — the regression test for the fix.
3. **Midnight reset count** = quests whose progress decreased on the same quest id. Must be **0** after S1.
4. **Unspent credit balance** and earned:spent ratio — a large idle balance means the reward is worthless (weak value) or too generous (weak salience).
5. **Sessions/week** and **notes opened per session** — the two numbers actually about assumption 5. Success = flat or rising *after* the economy saturates (the test of D).
6. **Rest-day usage** (S6): non-zero is *good* — the app does not hold the student hostage.
7. **Return after a gap**: the target is "a gap does not predict churn here" (Lally).

**Self-report — one item each, 7-point, local JSON, never uploaded:** four IMI one-item probes (interest/enjoyment, perceived competence, **pressure/tension**, value/usefulness); the pressure item is the alarm — if it rises on days the district hint is visible, S13 is not optional. Plus post-purchase "Was that worth the credits?" (tests K, F2) and an optional end-of-session "Did today's action feel like studying?".

**Falsification statements (claims-ledger rows this brief creates):**
- *If* sessions/week does not fall when credits are removed in a build comparison, credits are not the motivator and D can become pure flavour.
- *If* the IMI interest item is flat across `found` vs `recalled` students, the mastery axis (S4) is not the axis we thought.
- *If* the pressure item does not move with S7's copy change, the harm is not in the wording — look again at the always-on HUD chip (H).

## 6. Open questions / risks

1. **Is a reward the right answer for "opening your own notes" at all?** F2 says the safest design pays nothing for the intrinsically interesting behaviour. Counter-case: for an unmotivated, behind or anxious student an external scaffold may be *necessary first* and only harmful later. We do not know which user is in front of us — the central tension of this domain.
2. **How much of village growth should remain a counter?** Districts keyed on `totalFound` are the app's identity statement; moving to a `recalled` axis is harder to demo in 3 minutes ("opened" is instantly legible). Demo vs evidence trade-off, and not ours alone to make.
3. **Does the check-in become wallpaper?** 30-minute cadence + ~7 deterministic candidate strings means the same lines repeat within a week; habituation and the F12 novelty fade are real risks with no AI to vary the copy.
4. **Self-announced completion can be gamed by the student themselves** — harmless today (they only inflate their own credits) but a future "share your village" feature turns it into social comparison. Also `active` quests are uncapped, so the reward is neither scarce nor informative: cap `active` at ~3.
5. **The trial teaches navigation, not studying.** Step 1 ("open any note") is close to the intrinsic behaviour; steps 2-3 ("visit a building", "talk to a villager") are world verbs. If the trial is the only onboarding that ships, the study loop is taught second.
6. **`mark_file_found_conn` *is* the knowledge model** — it proves a file was opened once. Every `recalled`-tier suggestion is blocked on a real recall event (see D6); flag that dependency to the owner of `knowledge.rs` before building S4.
7. **Nothing induces a return trigger** — no notifications, no tray, no autostart. Correct per D4, but retention becomes 100% a habit-and-memory problem: plan for being *forgotten*, not avoided.
