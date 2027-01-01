# D01 — Learning Science & Cognitive Psychology

> Evidence brief for RESEARCH_MAP §D1 (assumption 4, "durable learning"). Audience:
> whoever touches `knowledge.rs`, `studyPractice.ts`, `lesson.ts`, `learnerProfile.ts`,
> `quests.ts`, `questmaster.ts`, `FileReader.tsx`.

**The one sentence that matters:** FileQuest defines "knowing a note" as *"the file was
opened once"* — the behaviour Dunlosky et al. (2013) rate low-utility and that inflates
judgements of learning (Koriat & Bjork, 1995). Everything below replaces that.

## 1. What the evidence says

**F1. Retrieval practice is the highest-utility technique.** Roediger & Karpicke (2006);
Karpicke & Blunt (2011, retrieval > concept mapping); Rowland (2014) meta *g* ≈ 0.50;
Adesope et al. (2017); Dunlosky et al. (2013) *high utility*. *Confidence: High.*
Caveats: (a) retrieval must be effortful and then verified; (b) recognition-only MCQ on
over-familiar material degrades into familiarity detection; (c) benefit accrues to the
*retrieved* item — 8 questions about 12 files teaches 8 things, not 12.

**F2. Distributed practice beats massed practice, reliably but modestly.** Cepeda et al.
(2006, 254 studies, *d* ≈ 0.4–0.5); Cepeda et al. (2008) optimal gap ≈ 10–20% of the
retention interval; Dunlosky et al. (2013) *high utility*. *Confidence: High* for
direction, *Medium* for "optimal interval". Caveat: the ideal gap depends on a target
retention date we don't know; grow-sooner-on-success beats pretending to an optimum, and
effects are weaker for inductive learning (Verkoeijen & Bouwmeester, 2014).

**F3. Interleaving helps discrimination and hurts the feeling of learning.** Rohrer &
Taylor (2007); Brunmair & Richter (2019) meta (*g* ≈ 0.42, heterogeneous); Kornell &
Bjork (2008). *Confidence: Medium–High, moderated.* Caveat: interleaving is worse than
blocking while first learning similar rules, and it depresses in-session performance —
a desirable difficulty (F4). Interleave only *confusable* categories.

**F4. Desirable difficulties: storage strength ≠ retrieval strength.** Bjork & Bjork
(2011); Soderstrom & Bjork (2015); Bjork, Dunlosky & Kornell (2013). *Confidence: High*
as a framework, *Medium* per manipulation. Caveat: difficulty must be *resolvable* —
otherwise it is just a barrier; keep items inside the ZPD (Vygotsky; VanLehn, 2011:
step-level tutoring works).

**F5. Cognitive load theory constrains what an interface may ask.** Sweller (1988);
Sweller, van Merriënboer & Paas (2019); worked-example effect (Sweller & Cooper, 1985);
expertise reversal (Kalyuga et al., 2003). *Confidence: High* for worked examples and
expertise reversal; *Low–Medium* for "load" as measurable (de Jong, 2010). Caveat:
novices need more guidance, experts less — `learnerProfile.ts` already carries
grade/curriculum but never varies practice difficulty.

**F6. Self-explanation / generative activity is where understanding forms.** Chi et al.
(1994); Fiorella & Mayer (2016); Bisra et al. (2018) meta of self-explanation prompts
(*g* ≈ 0.4); Chi & Wylie (2014) ICAP: Interactive > Constructive > Active > Passive.
*Confidence: High* for the ordering, *Medium–High* for effect size. Caveat:
unscaffolded "explain this" yields paraphrase; retrieval and explanation are
complementary — retrieval verifies, explanation builds.

**F7. Feedback helps only if it is specific, task-level and actionable.** Hattie &
Timperley (2007); Shute (2008); Wisniewski et al. (2020) *g* ≈ 0.48 but enormously
heterogeneous; Kluger & DeNisi (1996) — ~⅓ of feedback interventions *reduced*
performance. *Confidence: High.* Caveat: praise and comparison can damage it; a miss
needs the right answer, *why the chosen distractor is wrong*, and an immediate retry.

**F8. The illusion of fluency is FileQuest's live hazard.** Koriat & Bjork (1995, 1996);
Bjork et al. (2013); Karpicke, Butler & Roediger (2009) — students *choose* rereading
because it feels productive; Dunlosky et al. (2013) — rereading, highlighting and
keyword mnemonics are *low utility*. *Confidence: High.* Caveat: telling students to
"study properly" doesn't work; a short test that *surprises* them does (Roediger &
Karpicke's Exp. 3: tested students predicted worse, remembered more).

## 2. Current implementation audit

| Behaviour | Where | Reading |
|---|---|---|
| First open stores **one piece**, `INSERT OR IGNORE`, PK `entry_id`, never revisited | `src-tauri/src/knowledge.rs::mark_file_found_conn`; table in `db.rs` (~L487) | Coverage, not mastery. No `attempts`/`last_recalled_at`/`next_due_at`/`strength` columns exist |
| Piece = key_point → topic → subject → `"Opened a note"` | `knowledge.rs::choose_piece` (`kind = "opened"`) | The fallback is zero-information yet counts toward growth |
| "Mastery" = found/total: ≥1.0 `mastered`, ≥0.66 `solid`; journal copy says *"so you can see what you know and what is still unopened"* | `learnerProfile.ts::masteryState`, `masteryBreakdown`, `MASTERY_LABEL`; `ProfilePanel.tsx`; `KnowledgeJournalPanel.tsx` | **Direct fluency→mastery conflation**: `mastered` = "all files opened once". The copy states the fallacy |
| District unlocks at 1/3/6/10 pieces; next topics = most remaining | `districts.ts::DISTRICTS`, `districtProgress` (mirrors `world::DISTRICTS`); `learnerProfile.ts::focusTopics` | The village grows from *opening*; no due-date/decay in the ranking |
| Daily quests: open 3 / finish 2 / 1 search; reset at midnight | `quests.ts::DAILY_QUESTS`, `dayKey`, `applyQuestEvent`, `normalizeQuestState` | No cross-day memory ⇒ **spacing is unrepresentable**; yesterday is erased |
| Check-ins | `questmaster.ts::checkInCandidates` (6 kinds) | Counter-based encouragement; never names an aged note |
| Flashcards | `studyPractice.ts::buildFlashcards` via `StudyPractice.tsx` (`MAX_PRACTICE_ITEMS = 12`) | Prompts are *metadata* ("What is X about?", "Which topics?", "Where in your folder?") — document identity, not content recall |
| Quiz | `studyPractice.ts::buildQuiz`, `arrangeQuestion` | "Which file contains this line?" / "Which file is about X?" ⇒ **source attribution**, recognition-only, capped at 8, results discarded |
| Lesson (best material in repo) | `lesson.ts::buildLesson` (cloze/numeric/define), `hintFor`; `TutorDialogue.tsx` | Real content retrieval with same-source distractors; but only a `correct` counter, "Run it again" replays the same lesson, hints never fade |
| Reader | `FileReader.tsx::ReadableText` (max-w 640, 1.7 line-height, static text) | Mayer-clean but fully **Passive** on ICAP |
| Personal note & capture | `StudyItem.note` (`FilePreviewPanel.tsx` ~L145/177), surfaced as one card; `NoteCapturePanel.tsx` (title + body → Inbox) | The only constructive channel, but unstructured: no "in your own words", no "without looking", no saved self-question |
| Trial of the First Note | `trial.ts::TRIAL_STEPS` = open note / visit building / talk to villager | Onboarding teaches *navigation*; never models recall |
| Sentence extraction | `studyPractice.ts::extractSentences` (24–320 chars, skips `#`, dedupes) | Drops short bullets and formula lines — disproportionately the STEM content students need |

**Strengths to keep:** flip-then-check wording in `StudyPractice.tsx` ("Try to recall it
before you flip the card"); `buildLesson`'s content items and `hintFor` (already a hint
hierarchy); immediate explanation-bearing feedback; `FileReader` typography as load
reduction; the fully deterministic offline path.

**Gaps, by damage to assumption 4:** (1) no memory state exists anywhere; (2) "Mastered"
is false by construction; (3) spacing cannot be represented; (4) retrieval items test the
index, not the knowledge; (5) nothing is ever missed twice (no re-queue, no fading
hint); (6) blocked ordering (`buildQuiz`'s `forEach`); (7) reading is Passive;
(8) feedback stops at "Not quite."; (9) growth is rewarded by opening.

## 3. Deep-rooted suggestions (prioritised)

**P0 — fix the definition of mastery (unblocks everything).**
- **[H]** Add memory columns in `db.rs` (`attempts`, `recalled`, `last_recalled_at`,
  `next_due_at`, `strength`) through the existing `migrate()`/`user_version` ladder, plus
  a pure `src/lib/review.ts`: `scheduleReview(prev, outcome, now)` (Leitner rungs
  1d→3d→7d→16d→35d, demote one rung on a miss). *F1+F2.*
- **[H]** Semantics: `mark_file_found_conn` records an **encounter**; only a new
  `record_recall(entryId, itemId, correct)` may raise `strength`. Then
  `learnerProfile.ts::masteryState` takes `(recalled, total)` and gains a `"seen"` state
  below `"starting"`, so "opened every file" can never render `Mastered`. *F8.*
- **[H]** `districts.ts::DISTRICTS` thresholds count **recalled** pieces (or
  `sum(strength)`), mirrored in `world.rs`. Three lines, and the village stops rewarding
  file-opening. *F1.*

**P1 — make the existing practice actually retrieval-based.**
- **[H]** In `buildQuiz`, run a content pass (reuse `lesson.ts::buildRawBlanks`) so
  cloze/define items come first; demote attribution items to a text-poor fallback. *F1b.*
- **[H]** Replace blocked ordering with a seeded round-robin across `entryId`s
  (`interleave(sources, seed)`), keeping blocked order for a topic's first pass. *F3.*
- **[H]** Self-grade buttons in `StudyPractice.tsx` after "Show answer": `Got it` /
  `Missed it`, feeding `scheduleReview`; re-queue misses at session end. That is the
  whole UI cost of turning flashcards into a scheduler. *F1+F2+F7.*
- **[H]** Extend `hintFor` into a fading ladder (nudge → word count → first letter →
  shape) driven by a `hintLevel`; make "Run it again" re-queue **only** wrong answers.
  *F7, VanLehn.*
- **[H]** Lower `extractSentences`' 24-char floor to ~8 and accept formula/bullet lines,
  otherwise STEM notes generate no items at all.

**P2 — close the loop between reading and recall.**
- **[H]** Add exactly one affordance to `FileReader.tsx`: a collapsible "Before you read —
  what do you expect this to say?" box (`predict-then-check`, F6), plus a "Close it and
  say it in one sentence" prompt that writes to `StudyItem.note`. Moves reading from
  Active to Constructive without building a new reader.
- **[N]** Scaffold `StudyItem.note` in `FilePreviewPanel.tsx` ("Explain this in your own
  words, without looking"); its flashcard becomes "finish your own explanation". *F6.*
- **[N]** Add a `recall` step to `trial.ts::TRIAL_STEPS` so onboarding teaches the study
  verb, not just the walking verbs. *F1.*
- **[N]** `quests.ts`: prune `normalizeQuestState` by timestamp instead of
  `raw.day !== dayKey(now)`, and add a 4th quest kind `"recall"` (target 5 recalled
  items). Yesterday's recalls should become *due*, not *deleted*. *F2.*

**P3 — make spacing visible in the world.**
- **[N]** `questmaster.ts::checkInCandidates`: new kind `"due"` — name the oldest
  `next_due_at <= now` piece: *"You found '<piece>' five days ago. Can you still say it
  without looking?"* Highest-leverage narrative hook for spacing, and pure/testable.
- **[N]** `KnowledgeJournalPanel.tsx::TopicSection`: add a thinner second bar for
  `recalled/total`, and rename the existing label from "found" to "opened". *F8.*
- **[L]** Mastery labels from recall history only, phrased forgetting-aware ("solid as of
  3 days ago") — no single percentage, no false precision (D6 owns psychometrics).

**P4 — coach the illusion.** **[N]** After a quiz, one skippable calibration line:
students who reread feel ready and score lower than students who self-test (F8), once
per session. **[L]** Difficulty adaptation gated on `learnerProfile.ts`
grade/curriculum (expertise reversal, F5): novices get cloze with 2 options plus a
worked example, advanced get explain-prompts with 4.

## 4. Grounding comments to paste

`src-tauri/src/knowledge.rs` — above `mark_file_found_conn`:
```rust
// A first open is an ENCOUNTER, not evidence of learning (Dunlosky et al. 2013:
// opening/rereading is low-utility; retrieval is high-utility). This only shows
// coverage — nothing here may raise a mastery label. Only `record_recall` counts.
```
`src-tauri/src/knowledge.rs` — above `choose_piece`:
```rust
// The "Opened a note" fallback carries no knowledge: keep the offline loop alive,
// but never count it toward mastery or districts.
```
`src/lib/learnerProfile.ts` — above `masteryState`:
```ts
// Mastery is a claim about memory, not file coverage. `found` means "opened once"
// (Koriat & Bjork 1995: familiarity inflates judgements of learning), so nothing
// may be labelled "mastered" without retrieval evidence.
```
`src/lib/studyPractice.ts` — above `buildQuiz`:
```ts
// Items about *which file* a line came from test source attribution, not knowledge.
// Content items (cloze/define — see lesson.ts) come first; this is a fallback.
```
`src/lib/studyPractice.ts` — above `extractSentences`:
```ts
// Short lines are kept on purpose: formulas and bullet fragments hold STEM knowledge.
// Filtering to "sentence-like" text silently drops them.
```
`src/lib/lesson.ts` — above `buildLesson`:
```ts
// Cloze/numeric/define items are FileQuest's retrieval-practice core (Roediger &
// Karpicke 2006). Distractors come from the SAME notes, so a wrong answer is
// diagnostic, not decorative.
```
`src/lib/quests.ts` — above `dayKey`:
```ts
// A display boundary, not a memory boundary: spaced review needs encounters to survive
// midnight (Cepeda et al. 2006). Never delete history here.
```
`src/components/FileReader.tsx` — above `ReadableText`:
```tsx
// Reading is Passive on Chi & Wylie's ICAP ladder; only doing something with the text
// (predict, explain, blank-fill) makes it Constructive. Keep the surface quiet (Mayer
// coherence) and spend the attention budget on one prompt.
```
`src/lib/trial.ts` — above `TRIAL_STEPS`:
```ts
// Onboarding should teach the study verb, not just the walking verbs: one step that
// asks the player to recall something sets that expectation for free.
```

## 5. Checks / metrics

**Unit-level (fits the existing `tests/` style, no new infra):**
1. `review.ts`: `scheduleReview` never pulls `nextDueAt` earlier on a correct answer; a
   miss demotes exactly one rung; a never-seen item is due now.
2. `tests/studyPractice.test.ts`: no two consecutive quiz items share an `entryId`
   (interleave invariant); ≥60% content items when preview text exists; `answerIndex`
   stable across runs.
3. `learnerProfile`: `found === total` with `recalled === 0` must **not** return
   `"mastered"` — regression test for the fluency bug.
4. `questmaster.checkInCandidates`: an item 5 days due produces a `"due"` candidate.
5. Rust: `mark_file_found_conn` twice ⇒ `is_new == false`, no strength change; and
   `record_recall` on an unseen file is rejected.

**Product-level (local-only; coordinate with D15):**
6. **Recall rate over time** — % of due items correct on first attempt, weekly. Flat
   means items are too hard or hints too loud.
7. **Spacing actually happens** — median days from first encounter to first successful
   recall (target ≥ 1, ideally 3+). Undefined today.
8. **Missed-then-recalled** within one session (the re-queue working).
9. **Calibration gap** — confidence after reading vs actual quiz score (F8); a shrinking
   gap is the illusion breaking.
10. **Honesty check** — % of district unlocks earned by recall vs opening → 100% recall.
11. **Pitch number** — "notes you can still recall after a week", not "notes opened".

## 6. Open questions / risks

- **Exam dates.** Students revise toward a date we don't know. Should `learnerProfile`
  carry an optional exam date so intervals compress (Cepeda et al. 2008)? Useful, but
  another onboarding field. **[N]**
- **Recognition vs production.** MCQ is all we can grade offline instantly. Is a typed
  cloze with normalised comparison (the answer string exists in `lesson.ts`) viable at
  10pm on a phone keyboard? **[N]**
- **Item quality is unvalidated.** Auto-generated cloze/define items can be ambiguous,
  have two valid answers, blank a proper noun, or inherit OCR noise. Bad items teach
  wrong things and burn trust faster than no items. Minimum mitigation: a "this question
  is broken" report that drops the item locally. **[H]**
- **Difficulty vs anxiety** (D3, Pekrun). Every F3/F4 design asks the student to feel
  worse in the moment; if FileQuest feels like an exam they close it. The Questmaster
  framing needs a real-student test ("would you do this again tomorrow?"). **[N]**
- **`mastered` is already on screen** — the semantic change needs a "what counts as
  knowing" line in `KnowledgeJournalPanel`'s "How this works" block. **[H]**
- **Over-testing.** A question after every open makes opening aversive. Design rule:
  **one question, always skippable, never on a first open. [H]**
- **Replication hygiene** — no learning-styles or growth-mindset mechanics (Pashler et
  al. 2008); don't quote Ebbinghaus numbers as measured on our students; and any
  "spaced repetition fixes retention" claim carries the F2 caveat.
