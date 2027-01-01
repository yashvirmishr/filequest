# End-to-end testing

FileQuest is a desktop-only Tauri app that reads real folders through the Rust
backend. The browser mock (fake API) is gone, and so are the old browser
Playwright specs that drove it.

## Automated desktop e2e (`npm run test:e2e`)

`e2e/desktop.e2e.ts` drives the **real app** — Rust backend, a real fixture
folder on disk, real WebView2 — over the Chrome DevTools Protocol:

1. Creates a temporary fixture folder (`School/Biology/plant_notes.txt`,
   `School/Physics/mechanics.md`) and a temporary `FILEQUEST_DB_PATH`.
2. Starts `npm run tauri dev -- --config src-tauri/tauri.e2e.conf.json`.
   That config adds `--remote-debugging-port=9222` to WebView2 (and a separate
   `dataDirectory`), which is what makes CDP possible. The normal config stays
   untouched — no debug port in the shipped app.
3. Waits for `http://127.0.0.1:9222`, connects Playwright with
   `chromium.connectOverCDP`, then calls the app's own `scan_directory` command
   on the fixture (bypassing the native folder picker) and reloads.
4. Tests: the scanned folder becomes a playable village ("Continue"), search
   finds a real note from the scanned folder, and the pause menu hub (Journal)
   opens.
5. `afterAll` closes the browser, kills the dev process tree and deletes the
   fixture + temp database.

No Playwright browser binary is needed (CDP attaches to the app's own
WebView2). The harness is wired into CI as the `desktop-e2e` job.

Requirements: Windows with WebView2 runtime (the GitHub `windows-latest`
runner has it), Rust toolchain, Node 24.

## Other automated coverage

- `cargo test` — the real backend: scanner, worldgen, content extraction/FTS,
  knowledge loop, recall evidence, assistant turns, study list, worldgen
  invariants, interior reachability …
- `npm test` — pure TypeScript logic: learning/mastery, quests, curriculum
  detection, review scheduling, districts, tutor placement, world theme …
- `npx tsc --noEmit`, `cargo fmt --check`, `cargo clippy --all-targets`

## Manual smoke checklist (run before a release)

Setup: `npm run tauri dev`, pick a real school folder.

1. **Scan & village** — scanning shows progress, the village builds and the
   overworld shows one building per top-level folder.
2. **Browse & read** — search (Tab) finds a note by name/content, its preview
   shows text, "Open in app" opens the system viewer, "Read note" opens the
   reader; code files render as code.
3. **Knowledge** — opening a note adds a knowledge piece to the Journal; the
   journal shows topics; a correct quiz answer marks a note "Recalled" and the
   district HUD counts recalled notes.
4. **Quests** — talk to the Questmaster, accept a quest, see baseline-relative
   progress, announce completion once (credits go up once).
5. **Tutor** — enter a building, the corner HUD names the resident tutor; walk
   up and press E (or click the tutor) to open the lesson; "Quiz me" shows a
   question; "Full-screen study" answers with keyboard `1`/`Enter`.
6. **Privacy** — Pause → Your data shows local counts, exports JSON, deletes
   AI-generated data.
7. **Persistence** — close and reopen the app: the same village, region,
   position, quests and study list are restored.
8. **No mock** — a plain browser tab on `http://127.0.0.1:1420` shows the
   "Desktop app required" card, never fake files.
