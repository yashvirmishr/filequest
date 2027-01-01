---
name: filequest-learning-design
description: Design any FileQuest feature that claims to help a student learn — knowledge pieces, practice items, quizzes, flashcards, review scheduling, journal, study list, teaching quests. Use whenever learning mechanics, mastery labels, or study workflow change.
---

# Learning design for FileQuest

Evidence base: `docs/research/D01-learning-science.md` and `D06-assessment.md`.
Claims: rows 1–5 and 10–12 in `docs/research/CLAIMS_LEDGER.md`.

## Principles (highest confidence first)

- **Retrieval practice beats rereading.** The learner must *produce* or *recall*
  the answer. Asking "which file is this from?" tests filename recognition — not recall.
- **Spacing beats massing.** Review items need a schedule (Leitner/FSRS-style
  intervals), not on-demand restudy.
- **Interleaving** mixed topics helps discrimination; don't do whole-topic blocks by default.
- **Specific, timely feedback.** Explain *why* an answer is wrong right after it.
- **Calibration.** Confidence/judgement of learning is poorly calibrated — ask for
  a self-grade ("Got it / Missed it"), don't trust "feels familiar".
- **ICAP:** Interactive > Constructive > Active > Passive. A passive open earns
  nothing beyond coverage; asking a question earns recall evidence.
- **Cognitive load:** one instruction surface at a time; just-in-time help; don't
  explain a feature before the moment it's needed.
- **Desirable difficulty:** don't make it easy for the feel of it — but don't
  add difficulty that isn't the learning target.

## Rules for this codebase

1. **Never** label "mastered" from a coverage ratio (`learnerProfile.ts::masteryState`
   is coverage — relabel the UI to "Opened x/y" until recall exists).
2. New evidence of learning needs **stored attempts** (`practiceLog` / recall
   columns on `knowledge_pieces`), not component state that is discarded.
3. Practice items generated deterministically (`studyPractice.ts`, `lesson.ts`)
   are **candidates**. Filter `isAmbiguousItem`: two plausible answers, pronouns
   ("this figure"), a sentence copied across two notes, predictable answer position.
4. Prefer content-first cloze items (`lesson.ts::buildRawBlanks`) over filename
   multiple-choice.
5. No same-session path to "mastered": evidence accumulates over days.
6. A quest that teaches must end in a **verifiable 5-minute action** (recall a
   note, explain it, pass a 3-item check), not "read for 20 minutes".
7. Report the **two clocks**: coverage now, retention later. Never conflate them.

## Where to change

| Concern | File |
|---|---|
| Quiz/flashcard generation | `src/lib/studyPractice.ts` |
| Cloze from real text | `src/lib/lesson.ts` |
| Knowledge pieces and journal | `src-tauri/src/knowledge.rs`, `KnowledgeJournalPanel.tsx` |
| Mastery labels | `src/lib/learnerProfile.ts`, `ProfilePanel.tsx` |
| Spacing scheduler | new `src/lib/review.ts` (see D01/D06 §3) |
| Study list / Study Desk | world desk, `study_items` in SQLite |
| Quest targets / completion | `src/lib/questmaster.ts`, `quests.ts` |

## Checks to add with a learning change

- Unit: evidence ladder is monotone and no same-session mastery shortcut.
- Unit: quiz items never contain two correct options or the answer seeded by source order.
- Behaviour: opening a file alone never raises a mastery label above coverage.
- Human: item audit — take 10 generated items, mark usable/unusable (aim ≥ 80%).

## Pitfalls

- Over-testing: not every action should be a quiz. Keep it "like a villager
  asking", not an exam.
- Generated quiz quality is unvalidated — don't present it as validated.
- Streaks and pressure: students are already anxious; retention mechanics must
  never punish a missed day.
