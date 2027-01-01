# Google Drive + Classroom link — spike

**Status:** experimental (branch `experiment/google-link`). Out of scope for the
v0.5.0 milestone (see `docs/V0.5.0_SCOPE.md` §11). The watched Inbox folder is
still the shipping stand-in.

## The question this answers

Can a student connect *their own* Google account, on their own machine, with no
server of ours in the middle — and pull Classroom course material into the
village's Inbox folder so it shows up as notes?

## What the spike does

- **Connect**: OAuth 2.0 authorization-code flow with **PKCE (S256)** and the
  **loopback** redirect (`http://127.0.0.1:<random port>`), using a *Desktop app*
  OAuth client the student creates in their own Google Cloud project. The
  browser opens, the redirect is caught by a throw-away listener, the code is
  exchanged for tokens, and Google's userinfo endpoint gives the account email.
- **Tokens**: the access + refresh token live in the **Windows Credential
  Manager** (`filequest` / `google_oauth`), never in SQLite and never in the
  frontend. The client id is ordinary config in `app_state`.
- **List**: Classroom courses (`studentId=me`), one course's coursework and
  course materials (with their Drive attachments), and recent Drive files.
- **Import**: one Drive file is copied into `<root>/<Inbox>` — Google Docs are
  exported as Markdown, other files are downloaded as-is. Never overwrites: a
  numbered suffix is added. The world then rescans, so the note appears.

Nothing talks to Google until the student presses **Connect**.

## Where it lives

| Piece | File |
|---|---|
| OAuth, PKCE, SHA-256, loopback, API calls, commands | `src-tauri/src/google/mod.rs` |
| Unit tests (pure parts, no network) | `src-tauri/src/google/tests.rs` |
| Types | `src/contracts/google.ts` |
| Invoke wrappers | `src/lib/google.ts` |
| Panel | `src/components/GoogleLinkPanel.tsx` (Menu → Google (experiment)) |

No new crate or npm dependencies: SHA-256 and base64url for PKCE are implemented
locally and pinned by the RFC 7636 test vector.

## Setup (one time, in the student's own Google Cloud project)

1. Go to <https://console.cloud.google.com/> → create a project (or pick one).
2. **APIs & Services → Library** → enable **Google Drive API** and
   **Google Classroom API**.
3. **APIs & Services → OAuth consent screen**:
   - User type **External**, publishing status **Testing**.
   - Add **your own Google account** as a test user.
   - Scopes: `drive.readonly`, `classroom.courses.readonly`,
     `classroom.coursework.me.readonly`, `classroom.courseworkmaterials.readonly`.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**.
5. Copy the client id (`....apps.googleusercontent.com`) into FileQuest:
   **Menu → Google (experiment)** → paste → **Connect Google account**.

A *Desktop app* client has no client secret — the PKCE verifier is what proves
the exchange. The consent screen will warn that the app is unverified and that
`drive.readonly` is a restricted scope; that is expected while the project is in
Testing.

## Verify

- `cargo test --manifest-path src-tauri/Cargo.toml google::` — 14 tests over
  SHA-256 vectors, the RFC 7636 PKCE example, the auth URL, redirect query
  parsing, Classroom/Drive response parsing, error-body trimming, file-name
  safety and the never-overwrite rule.
- `npx tsc --noEmit` — clean.
- Live round-trip (manual, needs a Google account): connect → courses → open a
  course → **Add to Inbox** → the world refresh shows the note in the village.

## Known gaps / next if this is worth keeping

- Coursework is listed, not grouped by due date; no assignment state.
- Google Docs export uses `text/markdown`; Sheets/Slides and Drive folders are
  reported as "cannot be downloaded" rather than converted.
- `drive.readonly` is a restricted scope: a public release would need Google's
  app verification (or the narrower `drive.file`, which only sees files the app
  created/opened — that rules out pulling existing notes).
- No revoke call on disconnect (`oauth2/revoke`); the local token is deleted.
- Classroom for Education workspaces may block students from granting these
  scopes at the admin level — the request simply fails with a 403.
