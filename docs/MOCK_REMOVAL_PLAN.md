# FileQuest — mock removal plan

**Status:** done. See the completion notes at the end.
**Goal:** FileQuest ships only with real user data from the Rust backend. No fake
files, fake API fallback, fake previews, fake AI replies or fake test data in the
app.

Decisions taken here:

- The shipped app runs only inside Tauri with the Rust backend. A plain browser
  tab is not a supported way to use the app.
- The browser mock is deleted, not kept behind a flag.
- Tests must use the real Rust backend or pure test inputs. No test may need a
  fake API layer.
- The deterministic offline assistant in Rust stays. It answers from real note
  text and is a product feature, not mock data.

## Current state (inventory)

| Where | What it is | Action |
|---|---|---|
| `src/lib/mockApi.ts` (2162 lines) | Browser fake API: fake "School" folder tree, fake scan, fake world, fake previews and OCR text, fake AI answers, fake embeddings, fake knowledge loop, fake note capture | Delete |
| `src/lib/api.ts` (lines 33, 246–248) | `api = isTauri ? tauriApi : mockApi`; browser fallback | Make `api = tauriApi`; show a clear "desktop app required" screen outside Tauri |
| `src/lib/villageCharacters.ts:5` | Comment says world works with "mock or Rust" | Reword comment |
| `src-tauri/src/knowledge.rs:600` | Comment mentions `mockApi.record_recall` | Reword comment |
| `tests/mockApi.test.ts` (205 lines) | Tests the mock itself (scan, worldgen parity, search, study list) | Delete after moving unique checks to Rust tests |
| `tests/v2.test.ts` (217 lines) | Tests v2 commands through `mockApi` (preview, content search, AI, related files, collections, player state, history, embeddings) | Port gaps to `src-tauri/tests/v2_tests.rs`, then delete |
| `tests/knowledge.test.ts` (136 lines) | Tests knowledge loop and knowledge display through `mockApi` | Keep pure TS checks elsewhere; port loop checks to Rust `backend_tests.rs`, then delete |
| `tests/review.test.ts` (345 lines) | Mostly pure scheduler/draft tests; one mock integration flow that adds a note and records recall | Keep pure tests; move the mock flow to Rust (already covered by `recall_on_unopened_note_creates_piece_and_counts_for_mastery_and_districts`) |
| `e2e/smoke.e2e.ts`, `e2e/tutor.e2e.ts` | Playwright runs `npm run dev:vite` and drives the browser mock | Rewrite against the real desktop app with a temp fixture folder, or retire |
| `playwright.config.ts` | `webServer: npm run dev:vite` | Point at the desktop app harness |
| `package.json` | `dev:vite` described as browser preview helper | Keep Vite for Tauri dev; remove "browser preview" copy |
| `README.md`, `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_REPORT.md`, `docs/V0.5.0_SCOPE.md`, `docs/RESEARCH_MAP.md`, `docs/V0.2.0_*` | Describe browser mock mode and mock parity tests | Update current docs; mark old reports as history |
| `src/components/ProfilePanel.tsx:197` | Placeholder "e.g. Prepare for December mock exams" | Keep — "mock exams" is a real student phrase, not mock data |
| `src-tauri/src/world.rs` "sample" comments | Noise sampling maths | Keep |

The Rust backend itself has no fake provider or fake data. `tauriApi` in
`src/lib/api.ts` is the real shipping path.

## Phase 1 — Cut the mock out of the shipping path

1. `src/lib/api.ts`: remove the `mockApi` import. Set `export const api = tauriApi`
   and keep `isTauri` for the startup check.
2. Add a small browser-only gate at startup (`App.tsx` or `main.tsx`): when
   `!isTauri`, show a card that says FileQuest runs as the desktop app and how to
   start it (`npm run tauri dev`). No boot, no fake world, no fake files.
3. Delete `src/lib/mockApi.ts`.
4. Clean comments in `src/lib/villageCharacters.ts` and
   `src-tauri/src/knowledge.rs`.
5. Update `README.md`, `docs/ARCHITECTURE.md`, and `docs/V0.5.0_SCOPE.md`: remove
   browser preview and mock-parity wording. State that desktop + Rust is the only
   runtime.
6. Remove the `dev:vite` row from the README if it only implies browser preview.
   Keep `vite` available because Tauri dev uses it.

**Check:** `npx tsc --noEmit`; open `http://127.0.0.1:1420` in a plain browser
and see the desktop-only card; start `npm run tauri dev` and confirm the world
uses real folders with no fake "School" tree.

## Phase 2 — Move tests off the mock

Order: port first, delete second, so coverage never drops.

1. Audit `tests/v2.test.ts` against `src-tauri/tests/v2_tests.rs`. Port missing
   cases to Rust: file preview (text and binary), content search and limits, AI
   status on/off, assistant turns and history, related files, virtual
   collections, player state round-trip, embedding status and cancel.
2. Audit `tests/knowledge.test.ts` against `src-tauri/tests/backend_tests.rs`.
   Port missing loop cases (mark found, journal totals, topic progress, folder or
   missing entry errors, clear index, in-world knowledge display).
3. Audit `tests/mockApi.test.ts`: keep only behaviour that is not already covered
   in Rust; port it to `backend_tests.rs` or `v2_tests.rs`. Worldgen parity checks
   already live in `world::tests` and `backend_tests.rs`.
4. `tests/review.test.ts`: keep scheduler, deck building, draft validation, and
   label tests. Remove the mock note/recall flow; keep the Rust backend test for it.
5. Delete `tests/mockApi.test.ts`, `tests/v2.test.ts`, `tests/knowledge.test.ts`.
6. Remove stale "(mock)" wording in other test names/comments
   (`tests/clerk.test.ts`, `tests/learnerProfile.test.ts`, `tests/lesson.test.ts`).

**Check:** `npx tsc --noEmit`, `npm test`, `cd src-tauri && cargo test`. All
suites pass with no `mockApi` import.

## Phase 3 — Replace browser e2e with real app e2e

The current Playwright suite needs the browser mock. It cannot stay as is.

1. Spike a desktop harness on Windows: build the debug app and start it with
   WebView2 remote debugging (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`),
   then connect Playwright with `chromium.connectOverCDP("http://127.0.0.1:9222")`.
   Alternative: `tauri-driver` with msedgedriver. Record whichever works.
2. Make setup deterministic with a temporary fixture folder on disk. The app
   scans that real folder through Rust. The fixture lives only in the test
   harness and is deleted after the run.
3. Rewrite `e2e/smoke.e2e.ts` and `e2e/tutor.e2e.ts` to talk to the desktop app.
   Remove `webServer` from `playwright.config.ts`.
4. If the desktop harness cannot work on the CI runner in time: remove
   `test:e2e` from CI, keep the spec files documented as manual checks, and open
   a follow-up. Do not restore a browser mock for CI.

**Check:** `npm run test:e2e` drives the real app, or is clearly removed from CI
with a recorded reason.

## Phase 4 — Sweep and guard

1. Run `rg -ni "mock|fake|demo" src src-tauri/src tests e2e` and review every
   hit. Allowed leftovers: "mock exams" placeholder, noise "sample" comments,
   historical docs.
2. Delete or reword any remaining mock mention in current docs.
3. Add a tiny check (test or script) that fails if `mockApi` is imported or the
   file returns: for example a vitest that reads `src/lib/api.ts` and asserts it
   has no `mockApi` import.
4. Update `docs/HANDOFF.md` backlog row to done, with the checks that ran.

**Exit criteria:**

- `mockApi.ts` is gone and nothing imports it.
- A plain browser shows the desktop-only card, never fake files.
- `npx tsc --noEmit`, `npm test`, `cargo test`, `cargo fmt --check`, and e2e (or
  documented retirement) pass.
- Built desktop app checked against a fresh real folder.

## Risks

- **Browser dev preview goes away.** Other agents or docs may still rely on
  `npm run dev:vite`. Do Phase 1 after checking `git status` for concurrent work.
- **e2e harness risk.** WebView2 debugging can be finicky. Keep it a separate
  phase so product changes are not blocked by it.
- **Lost parity coverage.** Port each mock test to Rust before deleting it. Do not
  drop coverage silently.


---

## Completion notes (landed)

- **Phase 1** — `src/lib/mockApi.ts` deleted; `api` is always the Tauri API; a plain browser tab shows a "Desktop app required" card (`src/main.tsx`). Comments cleaned.
- **Phase 2** — mock-based suites removed (`tests/mockApi.test.ts`, `tests/v2.test.ts`, `tests/knowledge.test.ts`). Missing backend coverage ported to `src-tauri/tests/v2_tests.rs`: offline assistant turn + sources, history round-trip, related files, embedding status, file preview kinds, content-search limit/blank query. `tests/review.test.ts` keeps pure tests with a stub `RecallApi`.
- **Phase 3** — browser specs removed; a **real desktop e2e harness** landed: `src-tauri/tauri.e2e.conf.json` adds `--remote-debugging-port=9222` (WebView2 `additionalBrowserArgs`, dev config only), `e2e/desktop.e2e.ts` spawns `tauri dev` with a temporary DB + fixture folder, connects over CDP and runs 3 smoke tests. `npm run test:e2e` restored and added to CI as the `desktop-e2e` job. Details in `docs/E2E.md`.
- **Phase 4** — `mock` sweep leaves only benign hits ("mock exams" placeholder, test fixture text); guard test `tests/noMock.test.ts` fails if the mock returns.
