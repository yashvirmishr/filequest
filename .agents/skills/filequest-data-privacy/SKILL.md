---
name: filequest-data-privacy
description: Touch storage, SQLite migrations, deletion, AI provider data, permissions or privacy copy in FileQuest safely. Use when editing db.rs, storage.ts, clear/delete flows, AI settings UI, consent text, or adding any new stored data or network call.
---

# Data, privacy & trust rules

Evidence: `docs/research/D15-ethics-measurement.md`, `D14-engineering.md`,
`D04-diversity-safeguarding.md`. Claims: rows 17–18 in `CLAIMS_LEDGER.md`.

## Non-negotiables

- **Read-only files.** Never move/rename/delete user files; validate paths in Rust
  and confine to the chosen root.
- **No network unless AI is explicitly enabled.** If a request can happen with
  AI off, it's a bug. Grep for the request site and verify.
- **Say what is really read and sent.** FileQuest extracts/OCRs note text and
  sends excerpts plus file **names and relative paths** to cloud providers.
  The Pause-menu line "only reads folder and file names" is false — fix it
  rather than repeat it.
- **Consent is explicit and specific**: what leaves, where it goes, how to stop.
  Add a one-line under-18 consent note before cloud AI (no birthdate collection).
- **"Delete all AI data" must be complete** — today `delete_ai_data` leaves
  `document_content`, `document_chunks` (+FTS), `knowledge_pieces`, `study_items`
  and 12 localStorage keys (including the profile's `signals[].source`). Either
  delete them or rename the button honestly. One "Your data" screen should
  show: what's stored, export, delete-all.
- **No telemetry.** There is none — keep it an explicit rule, not an accident.
- **Suggestions, not verdicts.** The learner profile records its signals; any
  signal can be changed or reset without wiping the world.
- **Transactional migrations.** `db.rs::migrate` is not transaction-wrapped and
  has a non-idempotent `ALTER TABLE … ADD COLUMN`. A crash there bricks startup.
- **`clear_all_conn` must not delete `app_state`** (it wipes player position,
  discovered regions, retired buildings, AI config).

## Where data lives

| Data | Location |
|---|---|
| Scanning, content, chunks, FTS | SQLite (`filesystem_entries`, `document_content`, `document_chunks`) |
| Knowledge, study list, world, AI tables | SQLite via `db.rs` / `knowledge.rs` |
| UI prefs, profile, trial, quests, shop, NPC tasks | `localStorage` keys `filequest.*` (`src/lib/storage.ts`) |
| API keys | OS credential store (never SQLite / frontend) |

## Checklist before shipping any data change

- [ ] Which data is collected? Why? Could it be dropped (data minimisation)?
- [ ] Does anything leave the device? Is it in the consent copy?
- [ ] Can the student export and delete it? Does delete reach every table/key?
- [ ] Does a failed migration still let the app start?
- [ ] Do the copy strings match the code (no false privacy claims)?
- [ ] Did you run a delete-all-then-inspect-DB walkthrough?
