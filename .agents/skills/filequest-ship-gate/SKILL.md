---
name: filequest-ship-gate
description: Verify and ship a FileQuest change — the gate list, branch flow, commit convention and docs to update. Use at the end of any coding task in this repo, before committing or saying a change is done.
---

# Ship gate

## Branches (from `docs/HANDOFF.md`)

- `experimental` — risky/spike work (e.g. Drive/Classroom). Branch off `dev`.
- `dev` — current 0.5.0-dev; day-to-day commits go here first.
- `main` — only released, working builds.
- Flow: experimental → dev → main. CI runs on all three.

## Gates — run all, in this order

```bash
npx tsc --noEmit                 # types
npm test                         # vitest (expect all suites green)
cd src-tauri && cargo test       # Rust unit + integration
cargo fmt --check                # formatting
cargo clippy --all-targets       # warnings (fix any in code you touched)
npm run test:e2e                 # Playwright smoke
```

CI is also supposed to run clippy + fmt — if it does not yet, run them locally.
`npm run build:vite` for a production web build check when the change touches
bundling.

## Before calling it done

- Run the *specific* thing you changed (a unit test, a cargo test, the UI) —
  and say what you ran and what you did not.
- Never claim "works" if it was not run. Name the level reached: written,
  parses, runs, or tested.
- If you couldn't break a loop by testing it, add the test first.

## Committing

- Small logical commits, conventional style:
  `feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`, `chore: ...`.
- Check `git status` first — other agents may be editing the same files.
  Never revert someone else's uncommitted work.
- Do not commit `.env`, keys, or user data. Keys live in the OS credential store.

## Docs to keep in sync

| Change | Update |
|---|---|
| Session state / what shipped | `docs/HANDOFF.md` |
| New user-visible feature | `docs/wiki/Changelog.md` + the matching wiki page |
| Art/assets added | `docs/ART_CREDITS.md` |
| New claim / evidence | `docs/research/CLAIMS_LEDGER.md` |
| Fixed a P0 | `docs/research/00-SYNTHESIS.md` |
