# FileQuest — working rules

## Every update is a pull request

**No direct pushes to `dev`, `main` or `experimental` — not by a human, not by an
agent.** Every change reaches a shared branch through a pull request.

1. Branch off `dev`:
   ```bash
   git switch -c feat/<short-name>      # or fix/…, docs/…, chore/…
   ```
2. Commit in small logical commits.
3. Push the branch and open the PR into `dev`:
   ```bash
   git push -u origin feat/<short-name>
   gh pr create --base dev --fill
   ```
4. The PR must be green before it is merged. CI (`.github/workflows/ci.yml`)
   runs all of these on every PR:
   - `npx tsc --noEmit`
   - `npm test` (Vitest)
   - `npm run test:e2e` (Playwright, mock API)
   - `cargo test --manifest-path src-tauri/Cargo.toml`
5. Merge with **Squash and merge**, then delete the branch.
6. Releasing is a PR too: `dev` → `main` (bump the version off `-dev`, tag,
   build installers).

`main` and `dev` are protected on GitHub: a pull request is required, CI must
pass, and force-pushes and deletions are blocked.

**Why:** `dev` is shared — more than one agent works in the same working tree.
A direct commit sweeps whatever else is uncommitted in that tree into an
unrelated change (that is exactly what happened to the tutor and review
slices, which needed a manual split afterwards).

## Staging in a shared working tree

- Run `git status` before staging anything.
- Stage only the files you touched: `git add <path> …` — never `git add -A`.
- If one file holds both your change and someone else's, do not commit it.
  Ask, or split it with `git add -p`.
- Leave other people's uncommitted work exactly as you found it.

## Before saying a task is done

- `npx tsc --noEmit` — clean.
- `npm test` — all green.
- `npm run test:e2e` — smoke (and the feature's own e2e) green.
- `cargo test --manifest-path src-tauri/Cargo.toml` — all green when Rust changed.
- Say what you actually ran and what you did not; name the level reached
  (written / parses / runs / tested).

## Offline first

Every feature must work with **no AI provider**: deterministic fallbacks for
question generation, quest parsing and tutoring.
