---
name: filequest-npc-writing
description: Write or edit FileQuest NPC dialogue, tutorial copy, quest text and onboarding hints for the Archivist, Questmaster, Janitor and Clerk. Use when changing any (Dialogue).tsx component, typewriter timing, or first-run tutorial copy.
---

# NPC writing & onboarding

Evidence/craft: `docs/research/D10-narrative-characters.md`. Scope: `V0.5.0_SCOPE.md` §8.

## Voice sheet

- **Archivist Wren / Questmaster Wren** — same person (one character, two
  functions). Calm, curious, a mentor; never a lecturer. Tutorial and quests.
  (Current bug: the tutorial introduces "the Questmaster" as a third party —
  fix the identity rather than writing around it.)
- **Janitor Juniper** — plain, warm, dry. Speaks in tasks and results.
- **Clerk Quill** — precise, tidy, slightly formal. Speaks in lists and ledgers.
- **Narrator (zone title, signs)** — short noun phrases, no jokes.

## Tone rules

- Warm, brief, **never patronising**. Current FK reading level is ~3.3 (grade 3)
  — aim for ~grade 5–6, not lower.
- Max ~20 words per line (hard cap 28). One idea per beat.
- No exclamation-mark spam, no ironic meta-humour, no "as an AI".
- Never guilt, never pressure, never mention streaks or missed days as failure.
- Questions > orders: "Want me to..." is better than "You must...".
- A quest is **one verifiable 5-minute action**: "Show me one thing you learned
  from Chapter 4" not "revise Chapter 4".

## Structural rules

- Undertale-style dialogue box with **typewriter + skip on any input**.
  `useTypewriter.ts` currently runs 14 ms/char (~71 cps) and only 2 components
  use it — reuse it, don't re-implement.
- One instruction surface at a time on first run (currently ~9 surfaces).
- Trial order should follow prerequisites: region → note → villager
  (`src/lib/trial.ts` currently asks note before region).
- Keep the last trial step unscored so it never feels like a test.
- Use the strongest existing copy: `src/lib/regionTutors.ts` is well-written
  and never shown in a dialogue box — wire it in.

## Files

| Content | File |
|---|---|
| Tutorial | `src/components/ArchivistTutorial.tsx` |
| Questmaster | `src/components/QuestMasterDialogue.tsx`, `src/lib/questmaster.ts` |
| Janitor / Clerk | `src/components/{Janitor,Clerk}Dialogue.tsx`, `src/lib/{janitor,clerk}.ts` |
| First-run trial | `src/lib/trial.ts` |
| Typewriter | `src/components/useTypewriter.ts` |
| Dialogue CSS | `.qm-*` block in `src/styles.css` |

## Checks before shipping copy

1. Read it aloud — does it sound like a person?
2. Word count / sentence length / Flesch-Kincaid (target ~5–6, not 3).
3. Can a first-time player say what to do next after reading it once?
4. Does the NPC keep their own voice (swap their names and it should break)?
5. Does the copy stay true (no claims about privacy, mastery, or AI that the
   code doesn't honour)?
