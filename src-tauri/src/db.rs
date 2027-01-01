//! SQLite persistence layer (rusqlite, bundled) for FileQuest.
//!
//! The database lives at `app_data_dir()/filequest.db` unless the
//! `FILEQUEST_DB_PATH` environment variable overrides it. `Db::open(path)` is
//! completely independent of Tauri so tests can use temporary files.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::models::{FsEntry, StudyItem, WorldMapData, WorldObject, WorldRegion};

const SCHEMA_V1: &str = r#"
CREATE TABLE IF NOT EXISTS filesystem_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  absolute_path TEXT NOT NULL,
  extension TEXT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('file','folder')),
  file_size INTEGER,
  modified_at INTEGER,
  last_scanned_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fs_parent ON filesystem_entries(parent_id);
CREATE INDEX IF NOT EXISTS idx_fs_name ON filesystem_entries(name);
CREATE INDEX IF NOT EXISTS idx_fs_relative ON filesystem_entries(relative_path);

CREATE TABLE IF NOT EXISTS world_regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  source_entry_id INTEGER REFERENCES filesystem_entries(id) ON DELETE SET NULL,
  theme TEXT NOT NULL,
  description TEXT NOT NULL,
  map_id INTEGER NOT NULL,
  is_overworld INTEGER NOT NULL DEFAULT 0,
  accent_hue INTEGER NOT NULL DEFAULT 30
);
CREATE TABLE IF NOT EXISTS world_maps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  region_id INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  tile_data TEXT NOT NULL,
  seed INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS world_objects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  region_id INTEGER NOT NULL REFERENCES world_regions(id) ON DELETE CASCADE,
  linked_entry_id INTEGER REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  target_region_id INTEGER,
  object_type TEXT NOT NULL,
  name TEXT NOT NULL,
  position_x INTEGER NOT NULL,
  position_y INTEGER NOT NULL,
  interaction_type TEXT NOT NULL,
  subtitle TEXT,
  variant TEXT
);
CREATE INDEX IF NOT EXISTS idx_obj_region ON world_objects(region_id);
CREATE INDEX IF NOT EXISTS idx_obj_entry ON world_objects(linked_entry_id);

CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"#;

/// The `ALTER TABLE ... ADD COLUMN collection_id` that used to open this batch
/// is applied separately (guarded by `has_column`) so the migration is
/// idempotent. Research: docs/research/D14.
const SCHEMA_V2: &str = r#"
CREATE TABLE IF NOT EXISTS document_content (
  entry_id INTEGER PRIMARY KEY REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  content_hash TEXT,
  mime TEXT,
  text TEXT,
  char_count INTEGER,
  file_size INTEGER,
  modified_at INTEGER,
  extracted_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'ok'
);

CREATE TABLE IF NOT EXISTS document_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chunks_entry ON document_chunks(entry_id);

CREATE VIRTUAL TABLE IF NOT EXISTS document_chunks_fts USING fts5(
  text,
  content='document_chunks',
  content_rowid='id',
  tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS document_chunks_ai AFTER INSERT ON document_chunks BEGIN
  INSERT INTO document_chunks_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS document_chunks_ad AFTER DELETE ON document_chunks BEGIN
  INSERT INTO document_chunks_fts(document_chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER IF NOT EXISTS document_chunks_au AFTER UPDATE ON document_chunks BEGIN
  INSERT INTO document_chunks_fts(document_chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO document_chunks_fts(rowid, text) VALUES (new.id, new.text);
END;

CREATE TABLE IF NOT EXISTS document_classifications (
  entry_id INTEGER PRIMARY KEY REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  doc_type TEXT,
  subject TEXT,
  topics_json TEXT,
  summary TEXT,
  key_points_json TEXT,
  provider TEXT,
  generated_at INTEGER
);

CREATE TABLE IF NOT EXISTS virtual_collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS virtual_collection_items (
  collection_id INTEGER NOT NULL REFERENCES virtual_collections(id) ON DELETE CASCADE,
  entry_id INTEGER NOT NULL REFERENCES filesystem_entries(id) ON DELETE CASCADE,
  PRIMARY KEY (collection_id, entry_id)
);
"#;

/// A new filesystem entry to be inserted by the scanner.
#[derive(Debug, Clone)]
pub struct NewEntry {
    pub parent_id: Option<i64>,
    pub name: String,
    pub relative_path: String,
    pub absolute_path: String,
    pub extension: Option<String>,
    pub entry_type: String,
    pub file_size: Option<i64>,
    pub modified_at: Option<i64>,
    pub last_scanned_at: i64,
}

/// Thin wrapper around a SQLite connection.
pub struct Db {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl Db {
    /// Open (and migrate) the database at `path`. Directories are created as needed.
    pub fn open(path: impl AsRef<Path>) -> Result<Db, String> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Could not create database directory: {}", e))?;
            }
        }
        let conn = match open_and_check(&path) {
            Ok(conn) => conn,
            // Only a genuinely corrupt database is moved aside. A transient
            // failure (file locked by another process, permission denied, a
            // full disk) must surface as an error instead of quarantining a
            // perfectly healthy index.
            Err(e) if path.exists() && is_corruption_error(&e) => {
                let stamp = unix_ms();
                let corrupt =
                    PathBuf::from(format!("{}.corrupt-{}", path.to_string_lossy(), stamp));
                let _ = fs::rename(&path, &corrupt);
                let _ = fs::remove_file(format!("{}-wal", path.to_string_lossy()));
                let _ = fs::remove_file(format!("{}-shm", path.to_string_lossy()));
                open_and_check(&path)?
            }
            Err(e) => return Err(e),
        };
        Ok(Db {
            conn: Mutex::new(conn),
            path,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Run `f` with exclusive access to the underlying connection.
    pub fn with_connection_mut<T>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut conn = self.lock()?;
        f(&mut conn)
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn
            .lock()
            .map_err(|_| "Database connection is unavailable.".to_string())
    }

    /// Delete every indexed entry plus the derived app_state keys. Player
    /// progress and AI settings are preserved (see `clear_all_conn`).
    pub fn clear_all(&self) -> Result<(), String> {
        let mut conn = self.lock()?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Could not start transaction: {}", e))?;
        clear_all_conn(&tx)?;
        tx.commit()
            .map_err(|e| format!("Could not commit index clear: {}", e))?;
        Ok(())
    }

    pub fn insert_entry(&self, entry: &NewEntry) -> Result<i64, String> {
        let conn = self.lock()?;
        insert_entry_conn(&conn, entry).map_err(|e| format!("Could not insert entry: {}", e))
    }

    pub fn get_entry(&self, id: i64) -> Result<Option<FsEntry>, String> {
        let conn = self.lock()?;
        get_entry_conn(&conn, id)
    }

    /// Direct children of `parent_id` (folders first, then files, alphabetical case-insensitive).
    pub fn get_children(&self, parent_id: i64) -> Result<Vec<FsEntry>, String> {
        let conn = self.lock()?;
        get_children_conn(&conn, parent_id)
    }

    /// Direct child folders of `parent_id`.
    pub fn get_child_folders(&self, parent_id: i64) -> Result<Vec<FsEntry>, String> {
        let conn = self.lock()?;
        get_child_folders_conn(&conn, parent_id)
    }

    /// Direct files of `parent_id`.
    pub fn get_child_files(&self, parent_id: i64) -> Result<Vec<FsEntry>, String> {
        let conn = self.lock()?;
        get_child_files_conn(&conn, parent_id)
    }

    /// All files under `folder_id` (recursive), ordered by relative path, capped at `limit`.
    pub fn get_files_under(&self, folder_id: i64, limit: u32) -> Result<Vec<FsEntry>, String> {
        let conn = self.lock()?;
        get_files_under_conn(&conn, folder_id, limit)
    }

    /// First `limit` files belonging to the first `max_subfolders` subfolders of `folder_id`
    /// (direct files first, then subfolder files). Used to place books in a region.
    pub fn get_region_book_files(
        &self,
        folder_id: i64,
        max_subfolders: usize,
        limit: u32,
    ) -> Result<Vec<FsEntry>, String> {
        let conn = self.lock()?;
        get_region_book_files_conn(&conn, folder_id, max_subfolders, limit)
    }

    /// Case-insensitive substring search on entry name. Files first, then folders.
    /// A limit of 0 returns an empty list.
    pub fn search(&self, query: &str, limit: u32) -> Result<Vec<FsEntry>, String> {
        let conn = self.lock()?;
        search_conn(&conn, query, limit)
    }

    // ---------------------------------------------------------------- app_state

    pub fn get_state(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.lock()?;
        get_state_conn(&conn, key)
    }

    pub fn set_state(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.lock()?;
        set_state_conn(&conn, key, value)
    }

    pub fn root_entry_id(&self) -> Result<Option<i64>, String> {
        Ok(self
            .get_state("root_entry_id")?
            .and_then(|v| v.parse::<i64>().ok()))
    }

    // ---------------------------------------------------------------- world

    #[allow(clippy::too_many_arguments)]
    pub fn insert_region(
        &self,
        name: &str,
        source_entry_id: Option<i64>,
        theme: &str,
        description: &str,
        is_overworld: bool,
        accent_hue: i64,
    ) -> Result<i64, String> {
        let conn = self.lock()?;
        insert_region_conn(
            &conn,
            name,
            source_entry_id,
            theme,
            description,
            is_overworld,
            accent_hue,
        )
    }

    pub fn insert_map(
        &self,
        region_id: i64,
        width: i32,
        height: i32,
        tile_data: &[u8],
        seed: i64,
    ) -> Result<i64, String> {
        let conn = self.lock()?;
        insert_map_conn(&conn, region_id, width, height, tile_data, seed)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_object(
        &self,
        region_id: i64,
        linked_entry_id: Option<i64>,
        target_region_id: Option<i64>,
        object_type: &str,
        name: &str,
        position_x: i32,
        position_y: i32,
        interaction_type: &str,
        subtitle: Option<&str>,
        variant: Option<&str>,
    ) -> Result<i64, String> {
        let conn = self.lock()?;
        insert_object_conn(
            &conn,
            region_id,
            linked_entry_id,
            target_region_id,
            object_type,
            name,
            position_x,
            position_y,
            interaction_type,
            subtitle,
            variant,
        )
    }

    pub fn get_region(&self, region_id: i64) -> Result<Option<WorldRegion>, String> {
        let conn = self.lock()?;
        conn.query_row(
            "SELECT id, name, theme, description, source_entry_id, map_id,
                    is_overworld, accent_hue
             FROM world_regions WHERE id = ?1",
            params![region_id],
            map_region,
        )
        .optional()
        .map_err(|e| format!("Could not load region: {}", e))
    }

    pub fn get_overworld_region(&self) -> Result<Option<WorldRegion>, String> {
        let conn = self.lock()?;
        conn.query_row(
            "SELECT id, name, theme, description, source_entry_id, map_id,
                    is_overworld, accent_hue
             FROM world_regions WHERE is_overworld = 1 ORDER BY id ASC LIMIT 1",
            [],
            map_region,
        )
        .optional()
        .map_err(|e| format!("Could not load overworld: {}", e))
    }

    pub fn list_regions(&self) -> Result<Vec<WorldRegion>, String> {
        let conn = self.lock()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, theme, description, source_entry_id, map_id,
                        is_overworld, accent_hue
                 FROM world_regions WHERE is_overworld = 0 ORDER BY id ASC",
            )
            .map_err(|e| format!("Could not prepare region query: {}", e))?;
        let rows = stmt
            .query_map([], map_region)
            .map_err(|e| format!("Could not read regions: {}", e))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Could not read region row: {}", e))?);
        }
        Ok(out)
    }

    pub fn get_map(&self, map_id: i64) -> Result<Option<WorldMapData>, String> {
        let conn = self.lock()?;
        get_map_conn(&conn, map_id)
    }

    pub fn get_objects(&self, region_id: i64) -> Result<Vec<WorldObject>, String> {
        let conn = self.lock()?;
        get_objects_conn(&conn, region_id)
    }
}

/// True only for SQLite corruption / wrong-format errors. Lock timeouts, IO
/// errors and permission problems are *not* corruption and must never rename
/// the user's database.
fn is_corruption_error(message: &str) -> bool {
    let m = message.to_ascii_lowercase();
    m.contains("not a database")
        || m.contains("malformed")
        || m.contains("corrupt")
        || m.contains("integrity check failed")
}

fn open_and_check(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path)
        .map_err(|e| format!("Could not open database at {}: {}", path.display(), e))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| format!("Could not set busy timeout: {}", e))?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| format!("Could not enable WAL mode: {}", e))?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| format!("Could not enable foreign keys: {}", e))?;
    // Sanity-check an existing database before using it.
    let check: String = conn
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|e| format!("Database integrity check failed: {}", e))?;
    if !check.eq_ignore_ascii_case("ok") {
        return Err(format!("Database integrity check failed: {}", check));
    }
    migrate(&conn)?;
    Ok(conn)
}

/// v0.2.0 intelligence completion: embeddings + assistant conversation history.
const SCHEMA_V3: &str = r#"
CREATE TABLE IF NOT EXISTS document_embeddings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id INTEGER NOT NULL,
    chunk_id INTEGER,
    model TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vector BLOB NOT NULL,
    content_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_doc_embeddings_entry ON document_embeddings(entry_id);
CREATE INDEX IF NOT EXISTS idx_doc_embeddings_model ON document_embeddings(model);

CREATE TABLE IF NOT EXISTS assistant_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation TEXT NOT NULL DEFAULT 'default',
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    sources_json TEXT NOT NULL DEFAULT '[]',
    used_ai INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_conv ON assistant_messages(conversation, id);
"#;

/// v0.3.0 study workflow: a per-file study list (todo / doing / done + a note).
const SCHEMA_V4: &str = r#"
CREATE TABLE IF NOT EXISTS study_items (
    entry_id INTEGER PRIMARY KEY REFERENCES filesystem_entries(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_study_items_status ON study_items(status);
"#;

/// v0.4.0 knowledge loop: one found knowledge piece per opened note.
const SCHEMA_V5: &str = r#"
CREATE TABLE IF NOT EXISTS knowledge_pieces (
    entry_id INTEGER PRIMARY KEY REFERENCES filesystem_entries(id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    text TEXT NOT NULL,
    kind TEXT NOT NULL,
    found_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_knowledge_pieces_topic ON knowledge_pieces(topic);
"#;

/// v0.6.0 recall evidence: opening a note is only "seen"; correct practice
/// answers are stored here so the mastery ladder and district progress count
/// recalled knowledge, not clicks (research: docs/research/D01, D06).
const SCHEMA_V6: &str = r#"
CREATE TABLE IF NOT EXISTS recall_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id INTEGER NOT NULL REFERENCES filesystem_entries(id) ON DELETE CASCADE,
    correct INTEGER NOT NULL,
    at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recall_events_entry ON recall_events(entry_id);
"#;

/// Public wrapper so background jobs can migrate a connection they opened themselves.
pub fn ensure_schema(conn: &Connection) -> Result<(), String> {
    migrate(conn)
}

/// True when `table` already has `column`. Used to keep the (otherwise
/// non-idempotent) `ALTER TABLE ... ADD COLUMN` in v2 safe to retry.
fn has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({})", table))
        .map_err(|e| format!("Could not inspect table {}: {}", table, e))?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| format!("Could not inspect table {}: {}", table, e))?;
    for row in rows {
        let name = row.map_err(|e| format!("Could not read column info: {}", e))?;
        if name.eq_ignore_ascii_case(column) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Run one migration batch in its own transaction and record the schema
/// version. A crash mid-step rolls back both the DDL and the version, so the
/// next open retries cleanly instead of hitting `duplicate column name`
/// (research: docs/research/D14).
fn apply_migration(conn: &Connection, version: i64, sql: &str) -> Result<(), String> {
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("Could not start schema migration {}: {}", version, e))?;
    tx.execute_batch(sql)
        .map_err(|e| format!("Could not create v{} schema: {}", version, e))?;
    tx.pragma_update(None, "user_version", version)
        .map_err(|e| format!("Could not record schema version {}: {}", version, e))?;
    tx.commit()
        .map_err(|e| format!("Could not commit schema migration {}: {}", version, e))?;
    Ok(())
}

fn migrate(conn: &Connection) -> Result<(), String> {
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| format!("Could not read schema version: {}", e))?;
    if version < 1 {
        apply_migration(conn, 1, SCHEMA_V1)?;
    }
    if version < 2 {
        // The v2 ALTER is guarded so a database left half-migrated by an older
        // build (column present, user_version still 1) can still open.
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| format!("Could not start schema migration 2: {}", e))?;
        if !has_column(&tx, "world_objects", "collection_id")? {
            tx.execute_batch("ALTER TABLE world_objects ADD COLUMN collection_id INTEGER;")
                .map_err(|e| format!("Could not add world_objects.collection_id: {}", e))?;
        }
        tx.execute_batch(SCHEMA_V2)
            .map_err(|e| format!("Could not create v2 schema: {}", e))?;
        tx.pragma_update(None, "user_version", 2)
            .map_err(|e| format!("Could not record schema version 2: {}", e))?;
        tx.commit()
            .map_err(|e| format!("Could not commit schema migration 2: {}", e))?;
    }
    if version < 3 {
        apply_migration(conn, 3, SCHEMA_V3)?;
    }
    if version < 4 {
        apply_migration(conn, 4, SCHEMA_V4)?;
    }
    if version < 5 {
        apply_migration(conn, 5, SCHEMA_V5)?;
    }
    if version < 6 {
        apply_migration(conn, 6, SCHEMA_V6)?;
    }
    Ok(())
}

/// Resolve the database location: `FILEQUEST_DB_PATH` env override, otherwise
/// `app_data_dir()/filequest.db`, falling back to the temp directory.
pub fn resolve_db_path(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(custom) = std::env::var("FILEQUEST_DB_PATH") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    use tauri::Manager;
    if let Ok(dir) = app.path().app_data_dir() {
        return dir.join("filequest.db");
    }
    std::env::temp_dir().join("filequest.db")
}

// ------------------------------------------------------------------ conn helpers

/// app_state keys that belong to the index / world generation (derived data).
/// Clearing the index removes only these. Player progress, derelict history
/// and AI settings are deliberately left alone (research: docs/research/D14).
const DERIVED_APP_STATE_KEYS: &[&str] = &[
    "root_path",
    "root_entry_id",
    "world_seed",
    "world_layout_version",
    "world_district_signature",
    "content_index_version",
    "content_index_truncated",
    "scanner_cleanup_version",
];

/// Delete every indexed row and the derived app_state keys using an existing
/// connection/transaction. Player progress (`player_*`, `discovered_regions`,
/// `retired_buildings.v1`) and AI settings survive: the old blanket
/// `DELETE FROM app_state` destroyed a student's village.
pub fn clear_all_conn(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "DELETE FROM study_items;
         DELETE FROM knowledge_pieces;
         DELETE FROM recall_events;
         DELETE FROM world_objects;
         DELETE FROM world_maps;
         DELETE FROM world_regions;
         DELETE FROM document_classifications;
         DELETE FROM virtual_collections;
         DELETE FROM filesystem_entries;",
    )
    .map_err(|e| format!("Could not clear index: {}", e))?;
    for key in DERIVED_APP_STATE_KEYS {
        conn.execute("DELETE FROM app_state WHERE key = ?1", params![*key])
            .map_err(|e| format!("Could not clear derived state {}: {}", key, e))?;
    }
    Ok(())
}

/// Insert an entry using an existing connection / transaction.
pub fn insert_entry_conn(conn: &Connection, entry: &NewEntry) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO filesystem_entries
            (parent_id, name, relative_path, absolute_path, extension, entry_type,
             file_size, modified_at, last_scanned_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            entry.parent_id,
            entry.name,
            entry.relative_path,
            entry.absolute_path,
            entry.extension,
            entry.entry_type,
            entry.file_size,
            entry.modified_at,
            entry.last_scanned_at
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Update an existing entry in place (keeps its id, so links stay valid).
#[allow(clippy::too_many_arguments)]
pub fn update_entry_conn(
    conn: &Connection,
    id: i64,
    name: &str,
    absolute_path: &str,
    extension: Option<&str>,
    file_size: Option<i64>,
    modified_at: Option<i64>,
    last_scanned_at: i64,
) -> Result<(), String> {
    conn.execute(
        "UPDATE filesystem_entries
         SET name = ?2, absolute_path = ?3, extension = ?4, file_size = ?5,
             modified_at = ?6, last_scanned_at = ?7
         WHERE id = ?1",
        params![
            id,
            name,
            absolute_path,
            extension,
            file_size,
            modified_at,
            last_scanned_at
        ],
    )
    .map_err(|e| format!("Could not update entry: {}", e))?;
    Ok(())
}

/// Drop all content-derived rows for one entry (used when the file changed or
/// was replaced). The content job re-extracts it on the next run.
pub fn invalidate_entry_derived_conn(conn: &Connection, entry_id: i64) -> Result<(), String> {
    conn.execute(
        "DELETE FROM document_embeddings WHERE entry_id = ?1",
        params![entry_id],
    )
    .map_err(|e| format!("Could not clear entry embeddings: {}", e))?;
    // Deleting chunks fires the FTS cleanup trigger.
    conn.execute(
        "DELETE FROM document_chunks WHERE entry_id = ?1",
        params![entry_id],
    )
    .map_err(|e| format!("Could not clear entry chunks: {}", e))?;
    conn.execute(
        "DELETE FROM document_content WHERE entry_id = ?1",
        params![entry_id],
    )
    .map_err(|e| format!("Could not clear entry content: {}", e))?;
    conn.execute(
        "DELETE FROM document_classifications WHERE entry_id = ?1",
        params![entry_id],
    )
    .map_err(|e| format!("Could not clear entry classification: {}", e))?;
    conn.execute(
        "DELETE FROM virtual_collection_items WHERE entry_id = ?1",
        params![entry_id],
    )
    .map_err(|e| format!("Could not clear entry collection links: {}", e))?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn insert_region_with_id_conn(
    conn: &Connection,
    id: i64,
    name: &str,
    source_entry_id: Option<i64>,
    theme: &str,
    description: &str,
    is_overworld: bool,
    accent_hue: i64,
) -> Result<i64, String> {
    conn.execute(
        "INSERT INTO world_regions
            (id, name, source_entry_id, theme, description, map_id, is_overworld, accent_hue)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)",
        params![
            id,
            name,
            source_entry_id,
            theme,
            description,
            if is_overworld { 1 } else { 0 },
            accent_hue
        ],
    )
    .map_err(|e| format!("Could not insert region: {}", e))?;
    Ok(id)
}

/// Update an existing region row in place (used by incremental world refresh).
#[allow(clippy::too_many_arguments)]
pub fn update_region_conn(
    conn: &Connection,
    id: i64,
    name: &str,
    source_entry_id: Option<i64>,
    theme: &str,
    description: &str,
    is_overworld: bool,
    accent_hue: i64,
) -> Result<(), String> {
    conn.execute(
        "UPDATE world_regions
         SET name = ?2, source_entry_id = ?3, theme = ?4, description = ?5,
             map_id = 0, is_overworld = ?6, accent_hue = ?7
         WHERE id = ?1",
        params![
            id,
            name,
            source_entry_id,
            theme,
            description,
            if is_overworld { 1 } else { 0 },
            accent_hue
        ],
    )
    .map_err(|e| format!("Could not update region: {}", e))?;
    Ok(())
}

pub fn get_entry_conn(conn: &Connection, id: i64) -> Result<Option<FsEntry>, String> {
    conn.query_row(
        "SELECT id, parent_id, name, relative_path, absolute_path, extension,
                entry_type, file_size, modified_at
         FROM filesystem_entries WHERE id = ?1",
        params![id],
        map_fs_entry,
    )
    .optional()
    .map_err(|e| format!("Could not load entry: {}", e))
}

pub fn get_children_conn(conn: &Connection, parent_id: i64) -> Result<Vec<FsEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, name, relative_path, absolute_path, extension,
                    entry_type, file_size, modified_at
             FROM filesystem_entries
             WHERE parent_id = ?1
             ORDER BY CASE WHEN entry_type = 'folder' THEN 0 ELSE 1 END,
                      name COLLATE NOCASE ASC, id ASC",
        )
        .map_err(|e| format!("Could not prepare directory query: {}", e))?;
    let rows = stmt
        .query_map(params![parent_id], map_fs_entry)
        .map_err(|e| format!("Could not read directory: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read directory row: {}", e))?);
    }
    Ok(out)
}

pub fn get_child_folders_conn(conn: &Connection, parent_id: i64) -> Result<Vec<FsEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, name, relative_path, absolute_path, extension,
                    entry_type, file_size, modified_at
             FROM filesystem_entries
             WHERE parent_id = ?1 AND entry_type = 'folder'
             ORDER BY name COLLATE NOCASE ASC, id ASC",
        )
        .map_err(|e| format!("Could not prepare folder query: {}", e))?;
    let rows = stmt
        .query_map(params![parent_id], map_fs_entry)
        .map_err(|e| format!("Could not read folders: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read folder row: {}", e))?);
    }
    Ok(out)
}

pub fn get_child_files_conn(conn: &Connection, parent_id: i64) -> Result<Vec<FsEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, name, relative_path, absolute_path, extension,
                    entry_type, file_size, modified_at
             FROM filesystem_entries
             WHERE parent_id = ?1 AND entry_type = 'file'
             ORDER BY name COLLATE NOCASE ASC, id ASC",
        )
        .map_err(|e| format!("Could not prepare file query: {}", e))?;
    let rows = stmt
        .query_map(params![parent_id], map_fs_entry)
        .map_err(|e| format!("Could not read files: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read file row: {}", e))?);
    }
    Ok(out)
}

pub fn get_files_under_conn(
    conn: &Connection,
    folder_id: i64,
    limit: u32,
) -> Result<Vec<FsEntry>, String> {
    let mut stmt = conn
        .prepare(
            "WITH RECURSIVE sub(id) AS (
                SELECT id FROM filesystem_entries WHERE id = ?1
                UNION ALL
                SELECT f.id FROM filesystem_entries f JOIN sub ON f.parent_id = sub.id
             )
             SELECT id, parent_id, name, relative_path, absolute_path, extension,
                    entry_type, file_size, modified_at
             FROM filesystem_entries
             WHERE id IN (SELECT id FROM sub) AND entry_type = 'file'
             ORDER BY relative_path COLLATE NOCASE ASC, id ASC
             LIMIT ?2",
        )
        .map_err(|e| format!("Could not prepare recursive file query: {}", e))?;
    let rows = stmt
        .query_map(params![folder_id, limit as i64], map_fs_entry)
        .map_err(|e| format!("Could not read files: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read file row: {}", e))?);
    }
    Ok(out)
}

pub fn get_region_book_files_conn(
    conn: &Connection,
    folder_id: i64,
    max_subfolders: usize,
    limit: u32,
) -> Result<Vec<FsEntry>, String> {
    let mut files = get_child_files_conn(conn, folder_id)?;
    if files.len() >= limit as usize {
        files.truncate(limit as usize);
        return Ok(files);
    }
    let subfolders = get_child_folders_conn(conn, folder_id)?;
    for sub in subfolders.into_iter().take(max_subfolders) {
        let sub_files = get_files_under_conn(conn, sub.id, limit)?;
        for f in sub_files {
            if files.len() >= limit as usize {
                return Ok(files);
            }
            files.push(f);
        }
    }
    files.truncate(limit as usize);
    Ok(files)
}

pub fn search_conn(conn: &Connection, query: &str, limit: u32) -> Result<Vec<FsEntry>, String> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let limit = limit.clamp(1, 200);
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let escaped = escape_like(trimmed);
    let pattern = format!("%{}%", escaped);
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, name, relative_path, absolute_path, extension,
                    entry_type, file_size, modified_at
             FROM filesystem_entries
             WHERE name LIKE ?1 ESCAPE '\\' COLLATE NOCASE
             ORDER BY CASE WHEN entry_type = 'file' THEN 0 ELSE 1 END,
                      name COLLATE NOCASE ASC, id ASC
             LIMIT ?2",
        )
        .map_err(|e| format!("Could not prepare search query: {}", e))?;
    let rows = stmt
        .query_map(params![pattern, limit as i64], map_fs_entry)
        .map_err(|e| format!("Could not run search: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read search row: {}", e))?);
    }
    Ok(out)
}

pub fn get_state_conn(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT value FROM app_state WHERE key = ?1",
        params![key],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .map_err(|e| format!("Could not read app state: {}", e))
}

pub fn set_state_conn(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO app_state (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| format!("Could not write app state: {}", e))?;
    Ok(())
}

pub fn insert_region_conn(
    conn: &Connection,
    name: &str,
    source_entry_id: Option<i64>,
    theme: &str,
    description: &str,
    is_overworld: bool,
    accent_hue: i64,
) -> Result<i64, String> {
    conn.execute(
        "INSERT INTO world_regions
            (name, source_entry_id, theme, description, map_id, is_overworld, accent_hue)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6)",
        params![
            name,
            source_entry_id,
            theme,
            description,
            if is_overworld { 1 } else { 0 },
            accent_hue
        ],
    )
    .map_err(|e| format!("Could not insert region: {}", e))?;
    Ok(conn.last_insert_rowid())
}

pub fn insert_map_conn(
    conn: &Connection,
    region_id: i64,
    width: i32,
    height: i32,
    tile_data: &[u8],
    seed: i64,
) -> Result<i64, String> {
    let json = serde_json::to_string(tile_data)
        .map_err(|e| format!("Could not serialize map tiles: {}", e))?;
    let now = unix_ms();
    conn.execute(
        "INSERT INTO world_maps (region_id, width, height, tile_data, seed, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![region_id, width, height, json, seed, now],
    )
    .map_err(|e| format!("Could not insert map: {}", e))?;
    let map_id = conn.last_insert_rowid();
    conn.execute(
        "UPDATE world_regions SET map_id = ?1 WHERE id = ?2",
        params![map_id, region_id],
    )
    .map_err(|e| format!("Could not link map to region: {}", e))?;
    Ok(map_id)
}

#[allow(clippy::too_many_arguments)]
pub fn insert_object_conn(
    conn: &Connection,
    region_id: i64,
    linked_entry_id: Option<i64>,
    target_region_id: Option<i64>,
    object_type: &str,
    name: &str,
    position_x: i32,
    position_y: i32,
    interaction_type: &str,
    subtitle: Option<&str>,
    variant: Option<&str>,
) -> Result<i64, String> {
    insert_object_full_conn(
        conn,
        region_id,
        linked_entry_id,
        target_region_id,
        object_type,
        name,
        position_x,
        position_y,
        interaction_type,
        subtitle,
        variant,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn insert_object_full_conn(
    conn: &Connection,
    region_id: i64,
    linked_entry_id: Option<i64>,
    target_region_id: Option<i64>,
    object_type: &str,
    name: &str,
    position_x: i32,
    position_y: i32,
    interaction_type: &str,
    subtitle: Option<&str>,
    variant: Option<&str>,
    collection_id: Option<i64>,
) -> Result<i64, String> {
    conn.execute(
        "INSERT INTO world_objects
            (region_id, linked_entry_id, target_region_id, object_type, name,
             position_x, position_y, interaction_type, subtitle, variant, collection_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            region_id,
            linked_entry_id,
            target_region_id,
            object_type,
            name,
            position_x,
            position_y,
            interaction_type,
            subtitle,
            variant,
            collection_id
        ],
    )
    .map_err(|e| format!("Could not insert world object: {}", e))?;
    Ok(conn.last_insert_rowid())
}

pub fn get_map_conn(conn: &Connection, map_id: i64) -> Result<Option<WorldMapData>, String> {
    let row = conn
        .query_row(
            "SELECT id, region_id, width, height, tile_data, seed
             FROM world_maps WHERE id = ?1",
            params![map_id],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i32>(2)?,
                    row.get::<_, i32>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                ))
            },
        )
        .optional()
        .map_err(|e| format!("Could not load map: {}", e))?;
    match row {
        None => Ok(None),
        Some((id, region_id, width, height, tile_json, seed)) => {
            let tile_data: Vec<u8> = serde_json::from_str(&tile_json)
                .map_err(|e| format!("Map {} has corrupted tile data: {}", id, e))?;
            Ok(Some(WorldMapData {
                id,
                region_id,
                width,
                height,
                tile_data,
                seed,
            }))
        }
    }
}

pub fn get_objects_conn(conn: &Connection, region_id: i64) -> Result<Vec<WorldObject>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, region_id, linked_entry_id, target_region_id, object_type,
                    name, position_x, position_y, interaction_type, subtitle, variant, collection_id
             FROM world_objects WHERE region_id = ?1 ORDER BY id ASC",
        )
        .map_err(|e| format!("Could not prepare object query: {}", e))?;
    let rows = stmt
        .query_map(params![region_id], |row| {
            Ok(WorldObject {
                id: row.get(0)?,
                region_id: row.get(1)?,
                linked_entry_id: row.get(2)?,
                target_region_id: row.get(3)?,
                object_type: row.get(4)?,
                name: row.get(5)?,
                position_x: row.get(6)?,
                position_y: row.get(7)?,
                interaction_type: row.get(8)?,
                subtitle: row.get(9)?,
                variant: row.get(10)?,
                collection_id: row.get(11)?,
            })
        })
        .map_err(|e| format!("Could not read objects: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read object row: {}", e))?);
    }
    Ok(out)
}

/// Read the persisted player state from app_state.
pub fn get_player_state_db(db: &Db) -> Result<crate::models::PlayerState, String> {
    let region_id = db
        .get_state("player_region")?
        .and_then(|v| v.parse::<i64>().ok());
    let tile_x = db
        .get_state("player_x")?
        .and_then(|v| v.parse::<i32>().ok());
    let tile_y = db
        .get_state("player_y")?
        .and_then(|v| v.parse::<i32>().ok());
    let discovered_region_ids: Vec<i64> = db
        .get_state("discovered_regions")?
        .and_then(|v| serde_json::from_str(&v).ok())
        .unwrap_or_default();
    Ok(crate::models::PlayerState {
        region_id,
        tile_x,
        tile_y,
        discovered_region_ids,
    })
}

/// Persist the player state into app_state.
pub fn save_player_state_db(db: &Db, player: &crate::models::PlayerState) -> Result<(), String> {
    db.set_state(
        "player_region",
        &player.region_id.map(|v| v.to_string()).unwrap_or_default(),
    )?;
    db.set_state(
        "player_x",
        &player.tile_x.map(|v| v.to_string()).unwrap_or_default(),
    )?;
    db.set_state(
        "player_y",
        &player.tile_y.map(|v| v.to_string()).unwrap_or_default(),
    )?;
    let discovered = serde_json::to_string(&player.discovered_region_ids)
        .map_err(|e| format!("Could not serialize discovered regions: {}", e))?;
    db.set_state("discovered_regions", &discovered)?;
    Ok(())
}

/// Study list rows joined with their filesystem entry, ordered so active work
/// (doing, then todo) is on top and completed items sink to the bottom.
const STUDY_ITEM_SELECT: &str =
    "SELECT e.id, e.parent_id, e.name, e.relative_path, e.absolute_path,
        e.extension, e.entry_type, e.file_size, e.modified_at,
        s.status, s.note, s.created_at, s.updated_at
   FROM study_items s
   JOIN filesystem_entries e ON e.id = s.entry_id";

fn map_study_item(row: &Row<'_>) -> rusqlite::Result<StudyItem> {
    let entry = FsEntry {
        id: row.get(0)?,
        parent_id: row.get(1)?,
        name: row.get(2)?,
        relative_path: row.get(3)?,
        absolute_path: row.get(4)?,
        extension: row.get(5)?,
        entry_type: row.get(6)?,
        file_size: row.get(7)?,
        modified_at: row.get(8)?,
    };
    Ok(StudyItem {
        entry_id: entry.id,
        entry,
        status: row.get(9)?,
        note: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

pub fn list_study_items_db(db: &Db) -> Result<Vec<StudyItem>, String> {
    let conn = db.lock()?;
    let sql = format!(
        "{} ORDER BY CASE s.status WHEN 'doing' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END,
                s.updated_at DESC, e.name COLLATE NOCASE ASC",
        STUDY_ITEM_SELECT
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Could not prepare study list lookup: {}", e))?;
    let rows = stmt
        .query_map([], map_study_item)
        .map_err(|e| format!("Could not read the study list: {}", e))?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row.map_err(|e| format!("Could not read a study item: {}", e))?);
    }
    Ok(items)
}

/// Add or update a study item. `note` of `None` keeps the existing note.
/// Returns the stored item joined with its entry.
pub fn set_study_item_db(
    db: &Db,
    entry_id: i64,
    status: &str,
    note: Option<&str>,
) -> Result<StudyItem, String> {
    let status = status.trim().to_lowercase();
    if !matches!(status.as_str(), "todo" | "doing" | "done") {
        return Err("Study status must be one of: todo, doing, done.".to_string());
    }
    let conn = db.lock()?;
    let entry_type: Option<String> = conn
        .query_row(
            "SELECT entry_type FROM filesystem_entries WHERE id = ?1",
            params![entry_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Could not look up the entry: {}", e))?;
    match entry_type.as_deref() {
        None => return Err("The selected file was not found in the index.".to_string()),
        Some("file") => {}
        Some(_) => return Err("Only files can be added to the study list.".to_string()),
    }
    let now = unix_ms();
    conn.execute(
        "INSERT INTO study_items (entry_id, status, note, created_at, updated_at)
         VALUES (?1, ?2, COALESCE(?3, ''), ?4, ?4)
         ON CONFLICT(entry_id) DO UPDATE SET
            status = excluded.status,
            note = COALESCE(?3, study_items.note),
            updated_at = excluded.updated_at",
        params![entry_id, status, note, now],
    )
    .map_err(|e| format!("Could not save the study item: {}", e))?;
    let sql = format!("{} WHERE s.entry_id = ?1", STUDY_ITEM_SELECT);
    conn.query_row(&sql, params![entry_id], map_study_item)
        .map_err(|e| format!("Could not read back the study item: {}", e))
}

pub fn remove_study_item_db(db: &Db, entry_id: i64) -> Result<(), String> {
    let conn = db.lock()?;
    conn.execute(
        "DELETE FROM study_items WHERE entry_id = ?1",
        params![entry_id],
    )
    .map_err(|e| format!("Could not remove the study item: {}", e))?;
    Ok(())
}

pub fn unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn map_fs_entry(row: &Row<'_>) -> rusqlite::Result<FsEntry> {
    Ok(FsEntry {
        id: row.get(0)?,
        parent_id: row.get(1)?,
        name: row.get(2)?,
        relative_path: row.get(3)?,
        absolute_path: row.get(4)?,
        extension: row.get(5)?,
        entry_type: row.get(6)?,
        file_size: row.get(7)?,
        modified_at: row.get(8)?,
    })
}

fn map_region(row: &Row<'_>) -> rusqlite::Result<WorldRegion> {
    let is_overworld: i64 = row.get(6)?;
    Ok(WorldRegion {
        id: row.get(0)?,
        name: row.get(1)?,
        theme: row.get(2)?,
        description: row.get(3)?,
        source_entry_id: row.get(4)?,
        map_id: row.get(5)?,
        is_overworld: is_overworld != 0,
        accent_hue: row.get(7)?,
    })
}

/// Escape `%`, `_` and `\` for use in a SQL LIKE pattern with `ESCAPE '\'`.
pub fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "filequest_db_{}_{}_{}",
            label,
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir.join("filequest.db")
    }

    fn schema_version(conn: &Connection) -> i64 {
        conn.query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("read schema version")
    }

    fn table_exists(conn: &Connection, table: &str) -> bool {
        conn.query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            params![table],
            |_| Ok(()),
        )
        .optional()
        .map(|value| value.is_some())
        .unwrap_or(false)
    }

    #[test]
    fn migrates_from_v1_to_current_and_reopens_cleanly() {
        let path = temp_db_path("v1");
        {
            let conn = Connection::open(&path).expect("open v1 db");
            conn.execute_batch(SCHEMA_V1).expect("v1 schema");
            conn.pragma_update(None, "user_version", 1)
                .expect("v1 version");
        }
        let db = Db::open(path.clone()).expect("v1 migrates to current");
        db.with_connection_mut(|conn| {
            assert_eq!(schema_version(conn), 6);
            for table in [
                "world_objects",
                "document_content",
                "knowledge_pieces",
                "recall_events",
            ] {
                assert!(table_exists(conn, table), "missing table {}", table);
            }
            Ok(())
        })
        .expect("inspect migrated db");
        drop(db);
        // Re-opening an already-migrated database must be a no-op.
        let db = Db::open(path).expect("reopen migrated db");
        db.with_connection_mut(|conn| {
            assert_eq!(schema_version(conn), 6);
            Ok(())
        })
        .expect("inspect reopened db");
    }

    #[test]
    fn migrations_survive_a_half_applied_v2_alter() {
        let path = temp_db_path("v2half");
        {
            let conn = Connection::open(&path).expect("open db");
            conn.execute_batch(SCHEMA_V1).expect("v1 schema");
            conn.execute_batch("ALTER TABLE world_objects ADD COLUMN collection_id INTEGER;")
                .expect("simulate half-applied v2");
            conn.pragma_update(None, "user_version", 1)
                .expect("stale version");
        }
        // Previously this failed forever with "duplicate column name".
        let db = Db::open(path).expect("half-applied v2 must still open");
        db.with_connection_mut(|conn| {
            assert_eq!(schema_version(conn), 6);
            assert!(has_column(conn, "world_objects", "collection_id")?);
            Ok(())
        })
        .expect("inspect db");
    }

    #[test]
    fn clear_all_keeps_player_progress_and_ai_settings() {
        let path = temp_db_path("clear");
        let db = Db::open(path).expect("open db");
        for (key, value) in [
            ("player_region", "3"),
            ("discovered_regions", "[1,2]"),
            ("retired_buildings.v1", "[{\"slot\":2}]"),
            ("ai_provider", "local"),
            ("ai_enabled", "1"),
            ("root_path", "C:/School"),
            ("world_seed", "42"),
            ("world_layout_version", "7"),
        ] {
            db.set_state(key, value).expect("seed state");
        }

        db.clear_all().expect("clear index");

        for (key, value) in [
            ("player_region", "3"),
            ("discovered_regions", "[1,2]"),
            ("retired_buildings.v1", "[{\"slot\":2}]"),
            ("ai_provider", "local"),
            ("ai_enabled", "1"),
        ] {
            assert_eq!(
                db.get_state(key).expect("read state").as_deref(),
                Some(value),
                "{} must survive clear_all",
                key
            );
        }
        for key in ["root_path", "world_seed", "world_layout_version"] {
            assert_eq!(
                db.get_state(key).expect("read state"),
                None,
                "{} must be cleared with the index",
                key
            );
        }
    }
}
