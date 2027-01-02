# Manual test list

Living checklist of things an agent **cannot** verify automatically (visuals,
sound, a live Google/Google Classroom account, an OS file dialog). Tick items as
they are checked on a real desktop build; delete a line once it is covered by an
automated test instead.

Last updated: 2026-01-02 · build `0.5.0-dev`

## How to run

```bash
npm run dev           # tauri dev, real desktop window (Windows)
npm test              # vitest — pure TS logic
npm run test:e2e      # desktop e2e over WebView2 CDP
cargo +stable-x86_64-pc-windows-msvc test --manifest-path src-tauri/Cargo.toml
```

> On this machine use the **msvc** Rust toolchain: the default
> `x86_64-pc-windows-gnu` one has no `dlltool.exe` and fails to build.

---

## 1. Google Drive + Classroom link (spike, PR #8)

Setup steps are in `docs/GOOGLE_LINK_SPIKE.md` (Google Cloud project → enable
Drive + Classroom APIs → External/Testing consent screen with your own account
as a test user → **Desktop app** OAuth client id).

| | Check | Notes |
|---|---|---|
| [ ] | Menu → **Google (experiment)** opens the panel | new button in the pause menu |
| [ ] | Pasting a client id and pressing **Connect** opens the browser at the Google consent screen | "unverified app" warning is expected in Testing |
| [ ] | After approving, the browser tab says "FileQuest is connected" and the panel shows the account email | loopback listener on 127.0.0.1 |
| [ ] | `Disconnect` removes the session (panel returns to the client-id form) | token deleted from the Windows Credential Manager |
| [ ] | **Show courses** lists the active Classroom courses | needs a student account that is in a course |
| [ ] | Clicking a course lists its coursework / materials | |
| [ ] | **Add to Inbox** on a Drive attachment saves it into `<root>/<Inbox>` and the world refresh shows the note | proof the file lands in the village |
| [ ] | Google Doc import exports as Markdown (`.md`) | Docs have no bytes of their own |
| [ ] | Importing the same file twice creates `name-2.md`, never overwrites | |
| [ ] | Cancelling the consent screen / closing the tab shows an error, not a hang | gives up after 5 minutes |
| [ ] | Reconnecting after the token expires still lists courses (refresh token path) | wait for expiry or reconnect |

Not tested by the agent: no Google account or Cloud project was available.

---

## 2. First-run set-up (SCOPE §2.1)

| | Check |
|---|---|
| [ ] | Fresh profile: Welcome → prerequisites → AI setup → **Build Your Village** |
| [ ] | Inbox folder name is stored and reused (filequest.inbox.v1) |
| [ ] | Archivist tutorial plays and can be replayed from the pause menu |
| [ ] | Skipping AI setup leaves the app fully usable offline |

## 3. World & interiors (SCOPE §3–§5)

| | Check |
|---|---|
| [ ] | Interiors read as cozy rooms (not one repeated 28×20 box) — glance check on 3 different folder types |
| [ ] | Notes are grouped meaningfully, opened notes glow, room sign shows `name · N notes` |
| [ ] | Nested folders appear as rooms/doors |
| [ ] | Biomes have distinct ground and visible borders |
| [ ] | Districts unlock at 1 / 3 / 6 / 10 knowledge pieces and repaint in place |
| [ ] | Removing a folder leaves a derelict building (not a deletion) |

## 4. Questmaster & knowledge loop (SCOPE §2.3–§2.4)

| | Check |
|---|---|
| [ ] | Questmaster offers 2 pre-made quests + "I want to do something else" |
| [ ] | Typed request: at most 2 follow-up questions, then a concrete quest |
| [ ] | Quest progress updates; announcing completion pays credits |
| [ ] | Questmaster checks in periodically (no AI provider needed) |
| [ ] | Opened notes become knowledge pieces; journal shows them |
| [ ] | Shop: outfit equips and tints the player sprite; decor appears in the overworld |
| [ ] | Village level advances every 5 knowledge pieces |

## 5. Characters & study tools (SCOPE §8–§9)

| | Check |
|---|---|
| [ ] | Archivist → Questmaster transition reads correctly |
| [ ] | Janitor Juniper and Clerk Quill appear and talk |
| [ ] | Region tutor opens quiz / fill-the-blanks / flashcards, and the study screen (1–4 + Enter) |
| [ ] | Study desk (world + HUD chip) opens the study list |
| [ ] | Review cards panel shows due cards |
| [ ] | "Add a note" writes markdown into the Inbox |

## 6. Reader, HUD, settings (SCOPE §6–§7)

| | Check |
|---|---|
| [ ] | In-app reader: PDF, Markdown, DOC/DOCX, text/code, image all render |
| [ ] | "Open in system app" opens the OS default reader |
| [ ] | HUD shows only title card, quest/study chip, `[E]` prompt |
| [ ] | Search, files, map, journal, AI settings, sound, pause live in the menu |
| [ ] | Sound toggle mutes world cues |

## 7. AI providers (optional, offline-first)

| | Check |
|---|---|
| [ ] | `none` (default): everything above still works |
| [ ] | Local Ollama/LM Studio endpoint connects (Test connection) |
| [ ] | Google Gemini key saved in the Credential Manager, not SQLite |
| [ ] | Your data panel exports and can delete AI-generated data |

## 8. Known environment notes

- **Rust toolchain:** use `cargo +stable-x86_64-pc-windows-msvc …`; the default
  `x86_64-pc-windows-gnu` toolchain fails on this machine (no `dlltool.exe`).
- **Desktop e2e** needs a real window session; it drives the Tauri app over
  WebView2 CDP (`docs/E2E.md`).
