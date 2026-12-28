# Study Workflow

FileQuest is also a small work desk: you can queue real files, track what you are studying and pick up where you left off. Everything here is offline and needs no AI.

## Study list

Add any file from its preview panel (**Add to study list**). Each item has:

| Field | Meaning |
|---|---|
| Status | **To study** → **Studying** → **Done** |
| Note | A short reminder, e.g. "revise chapter 2" (saved on blur) |

- Change the status any time from the preview panel or the Study Desk.
- **Remove** takes the file off the list. Nothing on disk is ever changed.
- Items are stored in the `study_items` table (SQLite, migration v4), so they survive restarts.
- When an incremental **Sync changes** removes a file, its study item is removed with it. Renamed or changed files keep their id and stay on the list.

## Study Desk

The Study Desk object exists once per region and in the overworld. It opens a focused workspace with:

1. **Study list** — items ordered *Studying / To study / Done* with one-click **Start**, **Done** or **Reopen**, and a click to open the file preview.
2. **What to revise** — topic chips derived from your virtual collections.
3. **Recent documents** — pick up where you left off.
4. **Quick actions** — open search or ask the Archivist.

The HUD chip in the top-left (**Study list: N to go**) opens the same workspace from anywhere.

## Related work features

- **Recents & favourites** (local): opened files and starred files are kept in the browser profile and shown in the browser panel.
- **Document insight** (offline): doc type, subject, topics, key points and related documents appear in every file preview.
- **Archivist Wren**: ask questions grounded in your files and get clickable citations.
- **Hybrid search**: names, contents (FTS5) and AI modes from `Tab`.

## Backend commands

| Command | Purpose |
|---|---|
| `list_study_items` | All study items joined with their entry, ordered for work |
| `set_study_item` | Add a file or update its status / note (`note: null` keeps the current note) |
| `remove_study_item` | Take a file off the list |

Only files from the current index can be added — ids are validated against `filesystem_entries`, and the index cascades deletes back to `study_items`.
