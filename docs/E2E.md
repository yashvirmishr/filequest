# End-to-end testing (manual, desktop app)

FileQuest is now a desktop-only Tauri app that reads real folders through the
Rust backend. The old browser Playwright specs drove a **mock API** (fake
"School" folder, fake world) and were removed together with the mock — keeping
them would have tested nothing real.

Automated coverage today:

- `cargo test` — the real backend: scanner, worldgen, content extraction/FTS,
  knowledge loop, recall evidence, assistant turns, study list, worldgen
  invariants, interior reachability …
- `npm test` — pure TypeScript logic: learning/mastery, quests, curriculum
  detection, review scheduling, districts, tutor placement, world theme …
- `npx tsc --noEmit`, `cargo fmt --check`, `cargo clippy --all-targets`

## Desktop e2e follow-up (planned)

A real-app harness was spiked but not landed:

1. Build the debug app (`npm run tauri dev` / `cargo build`) with a **fixture
   folder** on disk (e.g. `%TEMP%\filequest-e2e\...`) — the app scans that
   real folder; the fixture is deleted afterwards.
2. Connect an automation driver to the WebView2 instance. Two options:
   - WebView2 remote debugging: pass
     `--remote-debugging-port=9222` via Tauri's per-window
     `additionalBrowserArgs` in a **dev-only config** (the env variable
     `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` was not forwarded by Tauri 2 and
     WebView2 did not open the port), then
     `chromium.connectOverCDP("http://127.0.0.1:9222")`.
   - `tauri-driver` + matching `msedgedriver` (WebDriver protocol).
3. Drive the real flows: pick fixture folder → scan → build village → enter →
   search → preview → quiz/recall → tutor lesson.
4. Re-add `npm run test:e2e` and a CI step once the harness is reliable on
   `windows-latest`.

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
