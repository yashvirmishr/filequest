---
name: filequest-research-method
description: Ground a new FileQuest feature or mechanic in evidence before building it — how to write a brief, add a claims-ledger row, choose the safest design and define its falsification. Use when planning a feature, challenging a proposed mechanic, or answering "why does FileQuest do it this way?".
---

# Research method for FileQuest

## The loop

```
Claim (source + confidence) -> Design principle -> Product decision -> Metric -> Falsification
```

1. Read `docs/RESEARCH_MAP.md` → the domain section.
2. Read the matching brief in `docs/research/D0x-*.md` (and those it cross-refs).
3. State the claim with its **evidence tier**:
   RCT/meta-analysis › quasi-experiment › correlational › theory › expert consensus › anecdote.
4. Add a row to `docs/research/CLAIMS_LEDGER.md`:
   claim · source · principle · code touchpoint · what would falsify it.
5. Pick the smallest design that honours the principle; when confidence is
   "contested", prefer the safer option and say so.
6. Add a **grounding comment** at the code site: 2–5 lines, why + brief ref.
7. Write the check — a unit test, a playtest question, or a local metric.

## Brief format (`docs/research/Dxx-*.md`, 120–250 lines)

1. What the evidence says — findings with sources, confidence, caveats.
2. Implementation audit — what FileQuest does now, with file/function names.
3. Deep-rooted suggestions — prioritised, tied to files, tagged `[H]/[N]/[L]`.
4. Grounding comments — exact text for named files.
5. Checks/metrics.
6. Open questions / risks.

## Evidence hygiene

- Do not cite "learning styles", "21-day habits", strong growth-mindset
  effects, or gamification as a settled win. Flag contested claims.
- Small effect sizes matter: say the size, not just "significant".
- A single study is not a design principle; prefer reviews/meta-analyses.
- When the evidence is weak, say "craft" or "playtest" rather than dressing
  opinion as science.

## Priority tags

- **[H]** hackathon-critical (demo + core loop)
- **[N]** next — pilot with students
- **[L]** long-horizon

## Where to write

- Domain map → `docs/RESEARCH_MAP.md`
- Briefs → `docs/research/Dxx-<topic>.md`
- Synthesis / P0 list → `docs/research/00-SYNTHESIS.md`
- Ledger → `docs/research/CLAIMS_LEDGER.md`
- Code rationale → short comment at the function, prefixed `RESEARCH NOTE (docs/research/Dxx)`.

## Answering "why is it like this?" in a review

Point at: claim row → brief section → code comment → test. If one of those is
missing, the design is a guess — say so plainly.
