# D06 — Assessment, psychometrics & student modelling

Scope: what FileQuest may call "knowledge" and "mastery", how practice items should be generated and filtered, and how progress should be scheduled and reported without false precision.
Tags: **[H]** do now, **[N]** next, **[L]** later. No code changes here; §4 gives exact comment text to paste.

## 1. What the evidence says

Confidence in **(high)/(medium)/(low)**. Caveats matter as much as findings: here the literature is strong and the app's claims are furthest ahead of it.

### 1.1 Mastery learning

- **Bloom (1984), "the 2-sigma problem"**: one-to-one tutoring ≈ *2 SD* over class teaching; mastery learning (fixed criterion + corrective loop + time) ≈ *1 SD*. **(high** that he claimed this; **low-medium** that it replicates**)** — later syntheses put tutoring at ~0.6–0.7 SD (Steenbergen-Hu & Cooper 2013; Kulik & Fletcher 2016). Treat 2σ as a slogan. **Slavin (1987)** is the corrective: effects are modest, strongest for lower-attaining students, and "no extra time" is false; **Guskey (2007)** concurs.
- What survives is the *structure*, not the effect size: a stated criterion, a check that it is met, a corrective loop with *different* practice, more time after a failed check. **(high)** FileQuest can do all four with no measurement theory at all.
- **Minimum defensible evidence ladder** (our synthesis, from Bloom + retrieval research): *Seen* (opened) → *Recognised* (correct MCQ, same session) → *Recalled* (correct, unaided, ≥1 day later, item unseen in between) → *Retained* (correct on ≥2 distinct items across ≥2 sessions spaced ≥3 days) → *Used* (produced an answer, not picked one). **Key rule: mastery is a claim about performance at a delay, so no same-session evidence can establish it. (high)**

### 1.2 Knowledge tracing

- **Corbett & Anderson (1995) BKT**: per-skill *p(L₀), p(T), p(G), p(S)*, Bayesian update per response; the classic cognitive-tutor mastery rule is "N (usually 3) successive correct". Interpretable, cheap, fits small data better than expected. **(high)**
- **Piech et al. (2015) DKT** (RNN over response sequences) is not the last word: **Xiong et al. (2016)** found properly-fitted BKT with an HMM *competitive*, and **Wilson et al. (2016)** argued DKT partly wins by modelling item difficulty/topic patterns, not per-skill mastery.
- **Verdict: no DKT.** We have no data and an unexplainable claim is worse than a crude one. Steal BKT's *shape*: separate "knows it" from "slipped" and "guessed", and never let one wrong answer wipe evidence. **(high)**
- **Identifiability caveat** (Beck & Chang 2007; van de Sande 2013): guess and slip trade off, so with a handful of items the posterior is dominated by the prior. Under ~5 attempts an item's "mastery probability" restates your prior. **(medium-high)**
- **VanLehn (2011)**: tutoring works via *granularity* — fine steps, immediate feedback. **Koedinger & Aleven (2007)**: the *assistance dilemma* — help now costs learning later, so hint use must be logged or "correct with hints" masquerades as mastery.

### 1.3 Forgetting and spacing

- **Ebbinghaus (1885)**: steep initial drop, flattening tail. **(high** shape; **low** exact numbers — n = 1, nonsense syllables, and he himself noted it *underestimates* retention of meaningful material.**)**
- **Cepeda et al. (2006)**: 254 studies / 839 comparisons — spaced > massed, robustly; the **optimal gap grows with the retention interval**, ≈ **10–20%** of it (Cepeda et al. 2008, 8th-graders: ~1-day gap for a 1-week test, ~21 days for a 35-day test). **(high)** For a term-long course the useful gaps are days-to-weeks. **Bahrick et al. (1993)**: a spacing advantage still detectable 50 years later. **(medium-high)**
- Conclusion: spaced *successes* are the evidence of mastery. Spacing is not a reminder feature bolted onto a mastery feature — it *is* the mastery feature. **(high)**

### 1.4 SRS algorithms — what is actually implementable

- **Leitner (1972) boxes** — needs only a box int 0–4 and pass/fail. **Use now**: trivial, testable, honest. **(high)**
- **SM-2 (Woźniak 1987)** — per-item ease factor, 0–5 grades; the EF needs many reviews to stabilise. Later. **(medium)**
- **FSRS (2022–)** — DSR model, ~17 params, thousands of review logs. **Not now**: we have no logs, and community "30% fewer reviews" claims are not independently validated. **(low)**
- Applies to all: a scheduler is only as good as its grading input, and self-graded "easy/good" buttons are optimistic (§1.7). FileQuest has *objective* MCQ scoring — use that instead of asking students to grade themselves.

### 1.5 Item generation and quality

- **Automatic item generation** (Gierl & Lai 2013) works when an *item model* (stem, slots, a rule per slot) constrains output. Blanking the "most interesting word" of an arbitrary sentence is not an item model — it is a lottery. **Generated cloze needs a quality filter or it is noise. (medium-high)**
- **Cloze failure modes, most common first**: (1) the blank is a function word or implied by the sentence; (2) two plausible fillers; (3) the answer appears elsewhere in the sentence; (4) the "sentence" is a heading, table row or equation fragment; (5) the answer is a page number or citation. **(medium-high)**
- **Distractors** (Haladyna & Downing 1989): plausible-but-wrong beats obviously-wrong, and **two correct options is the worst defect**. Filters: reject a distractor that is a substring of, or shares ≥2 content words with, the answer's source sentence; prefer same kind, same length, same syntactic form. **(high)**
- **The gold standard is discrimination** (do strong and weak students differ?), which needs n. Until then the best available evidence is a **human audit of a sample of generated items** (§5.3). **(high)**

### 1.6 Feedback, calibration, interleaving

- **Hattie & Timperley (2007)**: feedback averages ≈ 0.70 ES, via three questions (*where am I going / how am I going / where to next*) at task, process or self-regulation level; praise and person-level feedback ≈ 0. **(high)** **Van der Kleij et al. (2015)**: in computer testing bare correct/incorrect is weak and long explanations get skipped — immediate, content-specific, non-punitive is the sweet spot. **(medium)**
- **Our defect**: `"That line is from Bio.md (Science/Bio.md)."` is a *provenance* fact, not a *learning* fact. An explanation must say **why**, or the item teaches nothing. **(high)**
- Students judge learning by *fluency*: rereading feels effective and isn't (Karpicke, Butler & Roediger 2009; Bjork 2011), and judgments of learning are systematically overconfident, more so for familiar material (Rhodes & Tauber 2011). **So a "do you know it?" button is a distortion field.** Ask confidence *once, before the reveal*, and show the *gap* against the outcome: the gap, not the score, is the metacognitive payload. **(high)** **Wiliam (2011)**: assessment only counts if it changes the next action.
- **Rohrer & Taylor (2007)**: interleaved maths → 63% vs 20% on a delayed test. **Brunmair & Richter (2019)** meta g ≈ 0.42 but moderated — interleaving helps when categories are *confusable* and can hurt when not. **Verdict: interleave review across topics, drill within a topic. (medium-high)**

### 1.7 IRT basics, and why not here

- IRT (Rasch 1PL; 2PL adds discrimination *a*; 3PL adds guessing *c*) puts items and people on a *population* scale (θ, b), presupposing a calibrating sample: ~100–250 respondents (Hulin, Lissak & Drasgow 1982), 250–500 for stable 2PL parameters (De Ayala 2009). **(medium-high)**
- **FileQuest has one student and private items**, so an IRT ability estimate is meaningless here. The honest substitute is an **attempt-rate proxy** (§3.9) explicitly labelled a proxy, plus an *ordinal* mastery label whose derivation (item ids + dates) the student can inspect — inspectable evidence beats an unexplained number. **(high)**

## 2. Current implementation audit

**A "knowledge piece" is an opening event** (`src-tauri/src/knowledge.rs`)
- `knowledge_pieces` holds one row per file (`entry_id` PRIMARY KEY, `db.rs:487`), written on first open by `mark_file_found_conn` with `INSERT OR IGNORE` → **first write wins, never revised**.
- Text comes from `choose_piece`: `key_points[0]` → first topic → `subject` → **`"Opened a note"` / `"Opened a {doc_type}"`**. A scan with no OCR, an equation sheet, an unreadable file all yield `"Opened a note"` and still count. `kind` records which branch fired and is never used to weight anything.
- `found_at` is stored but used **only** for the journal's display date. No `reviewed_at`, no attempt counter, no due date — grep confirms nothing in the repo implements spacing, ease, boxes or intervals.

**What is called "mastered"** (`src/lib/learnerProfile.ts:316`)
- `masteryState(found, total)` is a **coverage ratio**: ≥1.0 `"mastered"`, ≥0.66 `"solid"`, ≥0.34 `"growing"`, else `"starting"`; `MASTERY_LABEL` renders `"Mastered"` in `ProfilePanel.tsx:283`.
- So **opening the only file in a topic instantly renders "Mastered"**; the 0.34/0.66 thresholds are arbitrary and unvalidated; a `total === 0` topic is `unstarted` but still gets a `percent`; and `build_journal_conn` coerces `total < found` upward, so duplicated classification can push a topic past 100% coverage. **The label is false precision.** `focusTopics` (unopened-first) is otherwise correct.

**What counts as quest completion** (`src/lib/quests.ts`, `src/lib/questmaster.ts`)
- `QuestEvent` has three kinds: `review_file` (preview opened), `study_done` (status toggled to `done` — `StudyDeskOverlay.tsx:67`, `FilePreviewPanel.tsx:148`), `search`. `questProgress` returns **array lengths**; `isQuestDone` is `count >= target`; state resets at local midnight (`dayKey`).
- Credits are granted on the player's **self-announced** completion (`QuestMasterDialogue.tsx:113`: `credits + quest.reward`) — nothing verifies it. `parsePlayerQuest` prices quests at `10 + 5 × target`, so **credits scale with clicks**. `study_done` is a toggle: one click is a quest unit (the per-day dedupe limits the damage, not the incentive). Districts unlock at `totalFound` 1/3/6/10 (`src/lib/districts.ts`) → **the village permanently grows from ten file-opens.**

**How practice items are generated** (`src/lib/studyPractice.ts`, `src/lib/lesson.ts`)
- `extractSentences`: keeps 24–320-char segments, dedupes case-insensitively, drops `#` headings and `path:` lines, splits on `/(?<=[.!?])\s+/`. **Limits**: splits after `e.g.`, `Fig.`, `Dr.`, decimals → fragments that pass the filter; does not strip list numbers, table rows, ALL-CAPS headers or PDF hyphenation; a no-punctuation document silently yields zero items. `tests/studyPractice.test.ts` asserts the happy path and determinism — **never item quality**.
- `buildFlashcards`: `overview` ("What is “Bio.md” about?"), `topics`, `note`, plus a `location` fallback. Every prompt **names the file**, so the cue is a filename, not a concept — it tests *where is the note about*, cued by surface identity.
- `buildQuiz` **requires ≥2 sources** and only asks "Which file contains this line?" / "Which file is about X?" / "Which topic fits X?" — **every answer is a filename or collection title, so no domain knowledge is assessed.** Ambiguity hole: a sentence copied into two notes (routine in student folders) yields **two correct options**, and the dedupe key `prompt|options` misses it. `arrangeQuestion` emits 2-option items when only one distractor exists (50% guessing) and `answerIndex = seed % (options+1)` with `seed` = source index, so correct answers land in a **file-order-correlated position**. Capped at 8 questions; `StudyPractice.tsx` caps sources at `MAX_PRACTICE_ITEMS = 12`, so later study-list files are never practised.
- `buildLesson` is the best asset in the codebase: cloze / numeric / `define` blanks from real sentences, distractors same-kind and length-matched within 6 chars, seeded and deterministic. Remaining defects: distractor pools mix unrelated topics; `define` answers are long predicates distinguishable only by syntactic form; `blankOut` uses `/i` and the first match, so a duplicated token makes the item ambiguous; nothing checks the answer isn't still derivable from the surrounding words.
- **No answer is persisted**: `correctCount` in `StudyPractice.tsx` / `TutorDialogue.tsx` is component state, discarded on unmount. No attempt log ⇒ no spacing, no mastery evidence, no calibration, no item statistics. `hintFor` shows word count and first letter (good scaffolding) but is untracked, so the assistance dilemma is invisible.

**Missing, ranked by damage**: (1) the word "Mastered" on a coverage ratio; (2) **no attempt record**; (3) **no spacing** — "review" means "reopen"; (4) the quiz assesses provenance, not knowledge, and needs 2+ files so most single-note sessions get none; (5) no item quality gate; (6) no calibration; (7) credits price clicks; (8) one vocabulary conflates *opened* with *learned*.

## 3. Deep-rooted suggestions

Small and ordered; none needs an LLM.

### [H] 3.1 Rename "mastery" to what it is
`src/lib/learnerProfile.ts`: `MASTERY_LABEL` → coverage wording (`Not opened` / `Opened a few` / `Halfway` / `Covered`), removing `"mastered"` from this function; rename `masteryState` → `coverageState`; reserve the mastery label for the evidence ladder in §3.3. `ProfilePanel.tsx:283` heading → "Topic coverage". **Guard: if `total <= 2`, show a count, never a percentage** — a one-file topic showing 100% is a lie with extra steps.

### [H] 3.2 An attempt ledger — the one missing piece
New `src/lib/practiceLog.ts` mirroring the `quests.ts` shape (`safeGet/safeSet`, `record*` + window event, a `normalize*` tolerant of old or corrupt data): `{ itemId, entryId, kind, correct, hinted, confidence, latencyMs, at }`. One record per answer, written once. Everything else in this brief is blocked on it. `[H]` in TS; `[N]` as a `practice_attempts` table if evidence must survive storage clears.

### [H] 3.3 A defensible mastery ladder
Per item and per topic, derived from the ledger: *Seen* (file opened → coverage only) → *Recognised* (≥1 correct MCQ within 24 h; **not** mastery) → *Recalled* (correct after ≥24 h, item unseen in between, **no hint** — the first state allowed near the word "know") → *Retained* (correct on ≥2 items of the topic across ≥2 sessions ≥3 days apart) → *Used* (typed or self-marked; `[L]`, always labelled "self-marked"). A topic is **mastered** only when ≥60% of its item-producing files reach *Retained* and no item is overdue. Implement as a pure `evidenceState(attempts, now)` so it is testable with a fake clock.

### [H] 3.4 Item filtering in `studyPractice.ts`
- `extractSentences`: reject sentences with < 6 tokens, no verb-ish token, a leading lowercase letter, a leading `digit.` marker, or internal `_____`.
- New `isAmbiguousItem(item, sources)`: reject when the answer is a substring of a distractor, when >1 option occurs in the prompt's own sentence, or when two sources contain the prompt sentence.
- `buildQuiz`: drop a `line` question when the same clipped sentence occurs in ≥2 sources (fixes the two-correct-answers bug); require ≥3 distractors (ends the 2-option items); order the result by a quality score rather than source order; stop using the source index as the answer-position seed. **Ambiguity is a hard filter, not a score** — a 2-of-4 guessed item teaches that guessing works.

### [H] 3.5 Put real knowledge items in the quiz
Reuse `lesson.ts::buildRawBlanks` inside `buildQuiz` so a quiz works with **one** file and asks about content. Keep filename questions as a small minority labelled "Find it": they measure file-finding, a genuinely useful skill here, but must not sit inside a knowledge score. Biggest single quality jump available today.

### [N] 3.6 Review scheduling (Leitner now, FSRS later behind one interface)
New `src/lib/review.ts`: `box 0..4`, `INTERVALS_DAYS = [0, 1, 3, 7, 16]` (Cepeda's 10–20% ratio at a one-week horizon), pass → `box+1`, **fail → box 0 and due now**; `dueAt = lastSeen + interval`; `pickDue()` interleaves across topics (§1.6). Surface it through the two deterministic channels that already exist: a `kind: "review"` candidate in `questmaster.checkInCandidates` ("3 notes are due — shall we clear them?") and `clerk.ts`. Define `grade(attempt): 0|1` now so FSRS can replace the table later without touching the UI.

### [N] 3.7 Quests that pay for learning events
`quests.ts`: extend `QuestEvent` with `{ type: "practice_answered"; itemId: number; correct: boolean }` and a `recall` `QuestId`; `questProgress("recall")` counts **distinct items answered correctly** (review quests count items that were *due*). `preMadeQuests` gains "Get 5 right on notes you've seen before". Keep the count quests for the first session (legitimate activation) but worth fewer credits. **Anti-farm: farming now costs a wrong answer.**

### [N] 3.8 One-tap calibration
Two buttons before the reveal — "Sure" / "Guessing" — logged. The journal shows the *gap*: "Sure and wrong: 3 of 8." One tap only; a second question halves completion (§1.6).

### [N] 3.9 Attempt-rate difficulty proxy
`difficulty = (wrongs + 1) / (attempts + 2)` (Laplace), used to order the queue and **labelled a proxy in the UI** — never "difficulty", never "IRT". Revisit at ≥30 attempts per item.

### [L] 3.10 Retention probe, reported as two numbers
Weekly probe: 5 due items from 5 topics, scored, written into the journal as *retention %, per topic, with a date*. Always report **coverage** (fast, from the village) and **retention** (slow, from the ledger) together — this is how the 3-minute demo and "mastery takes days" coexist honestly. `[L]` as a measurement, `[N]` to advertise.

### [L] 3.11 Misconception and threshold-concept items
A small curated table per subject (see D05 §1.3) supplying canonical wrong answers as distractors — the only route to items that discriminate understanding from memory.

## 4. Grounding comments (paste-ready)

`src/lib/learnerProfile.ts`, above `masteryState`:
```ts
/**
 * Coverage, not mastery: the ratio of notes *opened* to notes in a topic.
 * A "knowledge piece" is written the first time a note is opened (knowledge.rs),
 * so this cannot tell reading from knowing. Do not label it "Mastered" —
 * see docs/research/D06-assessment.md §2 and §3.3.
 */
```

`src/lib/studyPractice.ts`, above `buildQuiz`:
```ts
/**
 * Every answer here is a filename or a collection title: this tests *where* a
 * note is, not what it says. Needs >= 2 files, and a sentence copied into two
 * notes yields two correct options. Prefer buildLesson() cloze for knowledge;
 * label these as file-finding (D06 §2, §3.5).
 */
```

`src/lib/studyPractice.ts`, above `extractSentences`:
```ts
/**
 * Heuristic sentence split. Breaks after "e.g." / "Fig." / decimals and keeps
 * list markers and table fragments, so some results are not sentences. Callers
 * must filter for item quality (D06 §3.4).
 */
```

`src-tauri/src/knowledge.rs`, above `choose_piece`:
```rust
/// One piece per note, from whatever the classifier extracted. A note with no
/// key points, topic or subject yields "Opened a note" — the piece records an
/// opening event, not comprehension (D06 §2).
```

`src/lib/questmaster.ts`, above `questProgress`:
```ts
/**
 * Progress is a count of actions (files opened, statuses toggled, searches).
 * Completion is self-announced and unverified, so credits price clicks.
 * Recall-level quests need practice_answered evidence (D06 §3.7).
 */
```

`src/lib/lesson.ts`, above `buildRawBlanks`:
```ts
/**
 * Cloze/numeric/define blanks from real sentences. The blank word is chosen
 * mechanically, so some items are ambiguous or guessable from sentence shape;
 * distractors are same-kind and length-matched where the pool allows (D06 §1.5).
 */
```

## 5. Checks and metrics

**Item quality (buildable this sprint)**
1. Ambiguity tests in `tests/studyPractice.test.ts` / `tests/lesson.test.ts`: the answer appears in exactly one option; no distractor is a substring of the answer or present in the prompt's source sentence; `options.length >= 3`; across 20 items the `answerIndex` distribution is not correlated with source order.
2. Duplicate-note fixture: two files sharing a sentence must produce **zero** `line` questions.
3. **Human item audit** (the only test of whether items are any good): sample 30 items from 5 real student notes, score 4 binary criteria — answer unique, blank informative, non-knower cannot guess from form, source is a real sentence. **Publish the usable rate.** Threshold ≥80%; below that, cut the generator and keep `note`/`define` items only.
4. Empty-corpus test: a note with no punctuation yields 0 items and the UI says so.

**Honesty suite for mastery (write these before any label ships)**
5. No-same-session-mastery: 5 correct answers at t = 0 never produce `Retained` (fake clock).
6. Spaced-success requirement: mastered needs ≥2 sessions and ≥1 correct ≥24 h after exposure.
7. Singleton topic: `total === 1` renders a count, never a percent, never "Mastered".
8. Starved prior: < 5 attempts in a topic ⇒ `practising`, not a probability.
9. Ledger integrity: one row per answer (idempotent on `itemId + sessionId`); corrupt storage is normalised, not crashed — a `normalizePracticeLog` test modelled on the `quests.test.ts` pair.

**Scheduling and behaviour**
10. Ladder tests: pass → next box; fail → box 0 and due now; a due review is never scheduled for an item that has never been answered.
11. **Recall rate** (weekly, per topic) = correct ÷ attempted, reported **separately from coverage**. If the two numbers move together, the ledger measures nothing and the label must come down.
12. **Delayed probe**: 5 items re-tested 7 days later; target ≥70% retained — the only number a student would recognise as "did it work".
13. **Calibration gap**: P(correct | "Sure") − P(correct | "Guessing"). Near zero ⇒ confidence is uninformative and the UI should stop asking.
14. Anti-farm probe: credits per correct recall vs per file-open. If the second is higher, the economy still pays for clicking.

## 6. Open questions and risks

- **Can deterministic cloze from real notes ever be good enough?** Unknown; §5.3's published rate decides it. If it lands near 60%, the honest offline fallback is *student-written* cards, not generated ones.
- **The demo wants growth in 3 minutes; mastery needs days.** Do not resolve this by softening the mastery claim — resolve it with two clocks (§3.10) and say the coverage/evidence distinction out loud. It is the strongest honesty story here.
- **A quiz whose answers are filenames is defensible product, indefensible science.** Keep it, rename it. Risk: students read "8/8" as "I know this topic".
- **Self-marked "Used" is gameable by construction.** Cap it, label it, never let it alone reach mastery.
- **Latency is noisy** with a mouse and penalises slow-but-correct reasoning; use as a soft tiebreak only.
- **Cold start**: the first attempt at every item has no data, so the earliest labels will be wrong in the encouraging direction. Consider a 7-day "calibrating" period, or no mastery labels in week one.
- **Storage and the Janitor**: `knowledge_pieces` is per *file*, the ledger is per *item*. Deleting or moving a file must orphan attempts without losing evidence — needs an index on `entry_id` and a delete strategy.
- **Privacy**: a timestamped, confidence-tagged response log is the most sensitive artefact in the app after the file index. Local only, never sent to an AI provider, deletable in one action (see D16).
- **Accessibility**: confidence buttons and timed review punish anxious users (see D04). Always allow "skip"; never show a countdown.
- **Small-n retention**: require ≥20 attempts before drawing any curve, and label small n rather than plotting it.
- **Is coverage itself honest?** "You have opened 6 of 10 notes on Photosynthesis" is true, useful, and the product's real job (organising files). The failure is only in vocabulary that borrows assessment's prestige. Rename first; everything else can then be built under a true label.
