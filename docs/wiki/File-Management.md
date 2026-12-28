# File Management

FileQuest is a real file explorer first — the pixel world is a layer on top of a conventional, read-only browser.

## The first-run flow

```
Welcome → Select folder → Scanning → Generating world → World
```

1. **Welcome** introduces the app.
2. **Select folder** uses the native directory picker. That one absolute path is the only path the frontend ever sends; everything afterwards goes through validated entry ids.
3. **Scanning** walks the folder tree and stores the index in SQLite with live progress (cancellable).
4. **Generating** builds the deterministic world (see [World Generation](World-Generation)).
5. **World** — explore in-game, or reach any file from the search palette (`Tab`).

## Browsing & previews

- The **folder browser** panel opens from in-world books/shelves and from search results. It offers sorting, kind filters, breadcrumbs and **copy path**.
- **Preview** shows text, code and images, alongside metadata and the deterministic insight card (doc type, subject, topics, key points, related documents).
- **Open in OS** (`open_file`) and **Reveal in file manager** (`reveal_file`) are the only ways files leave the app — the app itself never modifies them.
- **Recents & favourites** persist locally.
- Search palette (`Tab`) has **Names / Contents / AI** modes.

## Incremental rescan — "Sync changes"

**Pause (Esc) → Sync changes** updates the index without clearing it:

- Files and folders **added, changed or removed** since the last scan are detected.
- **Unchanged entries keep their ids**, so bookmarks, favourites, collections and the world stay valid.
- Derived content (text, chunks, FTS, classifications) for changed or removed files is invalidated.
- The world refreshes in place: regions keep their coordinates and your position is preserved.
- The app also checks quietly when the window regains focus and every two minutes; it only refreshes when something actually changed.

## Duplicate finder

The **Noticeboard** lists files whose extracted text is identical, with file size and copy count, so you can review duplicates before cleaning them up yourself.

## Noticeboard & collections

The overworld noticeboard opens a panel listing:

- **Duplicate documents**
- **Virtual collections** (topic clusters derived from your files)

## Safety guarantees

- **Read-only by design** — FileQuest never moves, renames or deletes files.
- Every entry id is resolved through SQLite; stored paths are re-validated (canonicalized and confirmed inside the root) before opening or revealing.
- No network requests unless an AI provider is explicitly enabled.
- **Change folder** (Pause menu) wipes the local index and returns to the folder picker; nothing on disk is touched.
- A corrupt database is renamed to `filequest.db.corrupt-<ts>` and recreated automatically.

## Where the index lives

`%APPDATA%\com.filequest.app\filequest.db` — override with the `FILEQUEST_DB_PATH` environment variable.
