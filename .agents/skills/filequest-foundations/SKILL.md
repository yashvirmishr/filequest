---
name: filequest-foundations
description: Core product truths, theory of change and non-negotiable design invariants for FileQuest. Use when making any product, feature, mechanic, copy or architecture decision in this repo, or before proposing a new feature.
---

# FileQuest foundations

FileQuest turns a student's local course folders into a cozy pixel-art village
that **grows with their knowledge**. It is a real, read-only file explorer and
an optional study companion. Stack: Tauri 2 + Rust + SQLite; React 19 + TS +
Phaser 3.90 + Tailwind 4.

## The 5 assumptions the product must keep proving

1. **Visibility** — seeing your own notes as a place makes you engage with them.
2. **Ownership** — a village grown from *your* folders creates relatedness.
3. **Structure over willpower** — one concrete, doable next action beats "I should revise".
4. **Durable learning** — opening a note is not learning; recall, spacing, interleaving and feedback are.
5. **Intrinsic motivation survives the game** — credits must not crowd out curiosity.

If a feature breaks one of these, don't ship it.

## The mastery ladder (the honesty rule)

```
Seen -> Recognised -> Recalled -> Retained -> Used
```

- "Opened" is **coverage**, not mastery. Never label a topic "mastered" from a
  coverage ratio (a 1-file topic would be instantly "mastered").
- **Two clocks:** coverage (instant feedback, what you opened) and retention
  (recalled, spaced, gates progress). Both are shown in the journal.
- Everything that gates progress (districts, village level, credits) should key
  on evidence of recall once practice attempts are stored.

## Non-negotiables

- Files are **read-only**: never move, rename, delete or modify. Path confinement in Rust.
- **Local-first**: no network unless the student explicitly enables an AI provider.
- **Honest copy**: never claim "only reads folder and file names" — the app
  extracts and OCRs text. Say what is really read, sent and stored.
- **No dark patterns**: no streaks (there are none — keep it that way), no
  leaderboards, no scarcity, no purchasable credits, no guilt, no loss states.
- The learner profile is a **suggestion, never a verdict**; signals are shown and contestable.
- Offline without AI is a first-class path. Every AI feature needs a deterministic fallback.
- Accessibility is not a nice-to-have: keyboard path, contrast, text resize, reduced motion.

## Where the truth lives

| Question | File |
|---|---|
| What is in scope now | `docs/V0.5.0_SCOPE.md` |
| Session state, branches, verification | `docs/HANDOFF.md` |
| Research + evidence briefs | `docs/research/D01…D15*.md` |
| Ranked defects and fixes | `docs/research/00-SYNTHESIS.md` |
| Belief → source → code → falsification | `docs/research/CLAIMS_LEDGER.md` |
| Detailed domain map | `docs/RESEARCH_MAP.md` |

## Before adding a feature, answer

1. Which of the 5 assumptions does it serve? Which claim in `CLAIMS_LEDGER.md`?
2. Is it honest about what it measures (coverage vs recall)?
3. Does it work offline and without AI?
4. Does it break read-only, local-first, no-dark-patterns, or accessibility?
5. What is the failing test/check that would tell us it isn't working?

## Known root defects (read `00-SYNTHESIS.md` before touching these areas)

Quest progress is absolute → multiple quests complete from the same actions and
pay repeatedly. "Knowledge piece" = first file open. District thresholds count
opens. `clear_all_conn` deletes `app_state`. Legacy `ask_assistant` attaches
uncited sources. Search RRF keys new namespaces. Pause-menu privacy copy is
false. These are documented with fixes — don't build on top of them silently.
