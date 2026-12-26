//! Deterministic, offline content pipeline: extraction, chunking, FTS indexing,
//! deterministic classification, virtual collections, search and previews.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};

use crate::chunk::chunk_text;
use crate::db::{self, unix_ms, Db};
use crate::extract::{self, MAX_EXTRACT_BYTES};
use crate::models::{
    ContentHit, ContentState, ContentStatus, DocumentInsight, FsEntry, VirtualCollection,
};

pub const MAX_INDEX_FILES: usize = 500;
pub const MAX_PREVIEW_CHARS: usize = 8000;
pub const MAX_IMAGE_BYTES: u64 = 1_500_000;
pub const COLLECTION_MODEL: &str = "deterministic";

const STOPWORDS: &[&str] = &[
    "about", "above", "after", "again", "against", "because", "before", "being", "below",
    "between", "could", "doing", "during", "every", "further", "having", "there", "these",
    "their", "those", "through", "under", "until", "where", "which", "while", "would",
    "should", "other", "still", "where", "whose", "might", "shall", "being", "there", "here",
    "from", "that", "this", "with", "have", "will", "your", "what", "when", "them", "then",
    "than", "some", "into", "over", "also", "such", "only", "more", "most", "very", "much",
    "many", "each", "both", "does", "done", "make", "made", "used", "using", "were", "been",
    "itself", "yourself", "ourselves", "themselves", "however", "therefore", "without",
    "within", "along", "across", "among", "around", "since", "though", "although", "cannot",
];

pub fn supported_extension(ext: &str) -> bool {
    matches!(
        ext.to_lowercase().as_str(),
        "txt" | "md" | "markdown" | "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "java" | "c"
            | "cpp" | "h" | "hpp" | "cs" | "go" | "json" | "yaml" | "yml" | "toml" | "xml"
            | "html" | "htm" | "csv" | "log" | "css" | "scss" | "sql" | "sh" | "bat" | "docx"
    )
}

pub fn doc_type_for(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "txt" | "md" | "markdown" | "log" => "notes",
        "csv" => "spreadsheet",
        "json" | "yaml" | "yml" | "toml" | "xml" => "data",
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "java" | "c" | "cpp" | "h" | "hpp"
        | "cs" | "go" | "css" | "scss" | "sql" | "sh" | "bat" | "html" | "htm" => "code",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" => "image",
        "docx" | "pdf" => "document",
        _ => "other",
    }
}

fn tokenize_words(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            cur.push(ch.to_ascii_lowercase());
        } else if !cur.is_empty() {
            if cur.len() >= 5 && !STOPWORDS.contains(&cur.as_str()) {
                out.push(cur.clone());
            }
            cur.clear();
        }
    }
    if cur.len() >= 5 && !STOPWORDS.contains(&cur.as_str()) {
        out.push(cur);
    }
    out
}

/// Top `max` frequent words (length >= 5, stopword-filtered), deterministic.
pub fn top_topics(text: &str, max: usize) -> Vec<String> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for w in tokenize_words(text) {
        *counts.entry(w).or_insert(0) += 1;
    }
    let mut items: Vec<(String, usize)> = counts.into_iter().collect();
    items.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    items.into_iter().take(max).map(|(w, _)| w).collect()
}

fn first_sentence(text: &str, max_chars: usize) -> String {
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.len() <= max_chars {
        return flat;
    }
    let mut end = max_chars;
    while end > 0 && !flat.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &flat[..end])
}

// ------------------------------------------------------------------ status

fn set_status(status: &Arc<Mutex<ContentStatus>>, f: impl FnOnce(&mut ContentStatus)) {
    if let Ok(mut guard) = status.lock() {
        f(&mut guard);
    }
}

// ------------------------------------------------------------------ preview

/// Build a FilePreview for an entry (reads the file from disk).
pub fn build_preview(entry: &FsEntry) -> crate::models::FilePreview {
    use crate::models::FilePreview;
    let path = Path::new(&entry.absolute_path);
    let ext = entry.extension.clone().unwrap_or_default().to_lowercase();
    let base = |kind: &str| FilePreview {
        entry_id: entry.id,
        kind: kind.to_string(),
        text: None,
        truncated: false,
        image_data_url: None,
        message: None,
    };
    if entry.entry_type == "folder" {
        let mut p = base("error");
        p.message = Some("Folders cannot be previewed as files.".to_string());
        return p;
    }
    if !path.exists() {
        let mut p = base("error");
        p.message = Some("The file no longer exists on disk.".to_string());
        return p;
    }
    let size = entry.file_size.unwrap_or(0).max(0) as u64;

    if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif") {
        if size > MAX_IMAGE_BYTES {
            let mut p = base("too_large");
            p.message = Some("Image is too large to preview (over 1.5 MB).".to_string());
            return p;
        }
        let mut buf = Vec::new();
        let read = File::open(path).and_then(|f| f.take(MAX_IMAGE_BYTES + 1).read_to_end(&mut buf));
        match read {
            Ok(_) if buf.len() as u64 <= MAX_IMAGE_BYTES => {
                let mime = match ext.as_str() {
                    "png" => "image/png",
                    "webp" => "image/webp",
                    "gif" => "image/gif",
                    _ => "image/jpeg",
                };
                let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
                let mut p = base("image");
                p.image_data_url = Some(format!("data:{};base64,{}", mime, b64));
                p
            }
            _ => {
                let mut p = base("error");
                p.message = Some("Could not read image file.".to_string());
                p
            }
        }
    } else if ext == "pdf" {
        let mut p = base("pdf");
        p.message = Some(
            "PDF text extraction is not supported in this build. Preview is unavailable."
                .to_string(),
        );
        p
    } else if ext == "docx" || extract::is_text_extension(&ext) {
        let kind = if ext == "docx" { "docx" } else { "text" };
        match extract::extract_text(path, &ext) {
            Ok(ex) => {
                let mut text = ex.text;
                let mut truncated = ex.truncated;
                if text.chars().count() > MAX_PREVIEW_CHARS {
                    text = text.chars().take(MAX_PREVIEW_CHARS).collect();
                    truncated = true;
                }
                let mut p = base(kind);
                p.text = Some(text);
                p.truncated = truncated;
                p
            }
            Err(e) => {
                let mut p = base("error");
                p.message = Some(e);
                p
            }
        }
    } else {
        let mut p = base("binary");
        p.message = Some("No inline preview is available for this file type.".to_string());
        p
    }
}

// ------------------------------------------------------------------ classification

fn subject_for(relative_path: &str, root_name: &str) -> String {
    match relative_path.split_once('/') {
        Some((first, _)) => first.to_string(),
        None => root_name.to_string(),
    }
}

/// Upsert a deterministic classification (used during indexing).
pub fn deterministic_classification(
    entry: &FsEntry,
    text: &str,
    root_name: &str,
) -> DocumentInsight {
    let ext = entry.extension.clone().unwrap_or_default();
    let doc_type = doc_type_for(&ext).to_string();
    let subject = subject_for(&entry.relative_path, root_name);
    let topics = top_topics(text, 5);
    let summary = if text.trim().is_empty() {
        None
    } else {
        Some(first_sentence(text, 180))
    };
    DocumentInsight {
        entry_id: entry.id,
        summary,
        subject: Some(subject),
        doc_type: Some(doc_type),
        topics,
        key_points: Vec::new(),
        provider: Some(COLLECTION_MODEL.to_string()),
        generated_at: Some(unix_ms()),
    }
}

pub fn save_insight_conn(conn: &Connection, insight: &DocumentInsight) -> Result<(), String> {
    let topics = serde_json::to_string(&insight.topics).unwrap_or_else(|_| "[]".to_string());
    let key_points =
        serde_json::to_string(&insight.key_points).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO document_classifications
            (entry_id, doc_type, subject, topics_json, summary, key_points_json, provider, generated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(entry_id) DO UPDATE SET
            doc_type = excluded.doc_type,
            subject = excluded.subject,
            topics_json = excluded.topics_json,
            summary = excluded.summary,
            key_points_json = excluded.key_points_json,
            provider = excluded.provider,
            generated_at = excluded.generated_at",
        params![
            insight.entry_id,
            insight.doc_type,
            insight.subject,
            topics,
            insight.summary,
            key_points,
            insight.provider,
            insight.generated_at
        ],
    )
    .map_err(|e| format!("Could not save classification: {}", e))?;
    Ok(())
}

pub fn get_insight_conn(
    conn: &Connection,
    entry_id: i64,
) -> Result<Option<DocumentInsight>, String> {
    conn.query_row(
        "SELECT entry_id, summary, subject, doc_type, topics_json, key_points_json,
                provider, generated_at
         FROM document_classifications WHERE entry_id = ?1",
        params![entry_id],
        |row| {
            let topics_json: Option<String> = row.get(4)?;
            let key_points_json: Option<String> = row.get(5)?;
            Ok(DocumentInsight {
                entry_id: row.get(0)?,
                summary: row.get(1)?,
                subject: row.get(2)?,
                doc_type: row.get(3)?,
                topics: topics_json
                    .and_then(|j| serde_json::from_str(&j).ok())
                    .unwrap_or_default(),
                key_points: key_points_json
                    .and_then(|j| serde_json::from_str(&j).ok())
                    .unwrap_or_default(),
                provider: row.get(6)?,
                generated_at: row.get(7)?,
            })
        },
    )
    .optional()
    .map_err(|e| format!("Could not load classification: {}", e))
}

// ------------------------------------------------------------------ FTS search

fn sanitize_fts_tokens(query: &str) -> Vec<String> {
    query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .take(12)
        .map(|w| w.to_lowercase())
        .collect()
}

fn fts_query(conn: &Connection, match_expr: &str, limit: u32) -> Result<Vec<ContentHit>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT e.id, e.parent_id, e.name, e.relative_path, e.absolute_path, e.extension,
                    e.entry_type, e.file_size, e.modified_at,
                    snippet(document_chunks_fts, 0, '[', ']', '…', 14) AS snip,
                    bm25(document_chunks_fts) AS rank
             FROM document_chunks_fts
             JOIN document_chunks c ON c.id = document_chunks_fts.rowid
             JOIN filesystem_entries e ON e.id = c.entry_id
             WHERE document_chunks_fts MATCH ?1
             ORDER BY rank ASC
             LIMIT ?2",
        )
        .map_err(|e| format!("Could not prepare content search: {}", e))?;
    let rows = stmt
        .query_map(params![match_expr, (limit as i64) * 3], |row| {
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
            let snippet: String = row.get(9)?;
            let rank: f64 = row.get(10)?;
            Ok(ContentHit {
                entry,
                snippet,
                score: -rank,
                source: "content".to_string(),
            })
        })
        .map_err(|e| format!("Could not run content search: {}", e))?;
    let mut out: Vec<ContentHit> = Vec::new();
    let mut seen: HashSet<i64> = HashSet::new();
    for row in rows {
        let hit = row.map_err(|e| format!("Could not read content hit: {}", e))?;
        if seen.insert(hit.entry.id) {
            out.push(hit);
        }
        if out.len() >= limit as usize {
            break;
        }
    }
    Ok(out)
}

/// FTS search over indexed document chunks. Falls back to name LIKE search.
pub fn search_content_conn(
    conn: &Connection,
    query: &str,
    limit: u32,
) -> Result<Vec<ContentHit>, String> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let limit = limit.clamp(1, 50);
    let parsed = sanitize_fts_tokens(query);
    if parsed.is_empty() {
        return Ok(Vec::new());
    }
    // AND first, then OR for broader recall.
    let and_expr: String = parsed
        .iter()
        .map(|t| format!("\"{}\"", t))
        .collect::<Vec<_>>()
        .join(" ");
    let mut hits = fts_query(conn, &and_expr, limit)?;
    if hits.is_empty() {
        let or_expr: String = parsed
            .iter()
            .map(|t| format!("\"{}\"", t))
            .collect::<Vec<_>>()
            .join(" OR ");
        hits = fts_query(conn, &or_expr, limit)?;
    }
    if !hits.is_empty() {
        return Ok(hits);
    }
    // Fallback: case-insensitive name LIKE.
    let name_hits = db::search_conn(conn, query, limit)?;
    Ok(name_hits
        .into_iter()
        .map(|entry| ContentHit {
            entry,
            snippet: String::new(),
            score: 0.1,
            source: "name".to_string(),
        })
        .collect())
}

// ------------------------------------------------------------------ virtual collections

/// Deterministic topic clustering over `document_classifications.topics_json`.
/// Rebuilds the stored `virtual_collections` + items tables (model 'deterministic').
pub fn rebuild_virtual_collections_conn(
    conn: &Connection,
) -> Result<Vec<VirtualCollection>, String> {
    let mut stmt = conn
        .prepare("SELECT entry_id, topics_json FROM document_classifications")
        .map_err(|e| format!("Could not read classifications: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            let entry_id: i64 = row.get(0)?;
            let topics_json: Option<String> = row.get(1)?;
            Ok((entry_id, topics_json))
        })
        .map_err(|e| format!("Could not read classifications: {}", e))?;

    let mut topic_docs: HashMap<String, Vec<i64>> = HashMap::new();
    for row in rows {
        let (entry_id, topics_json) = row.map_err(|e| format!("Could not read row: {}", e))?;
        let topics: Vec<String> = topics_json
            .and_then(|j| serde_json::from_str(&j).ok())
            .unwrap_or_default();
        for topic in topics {
            let t = topic.trim().to_lowercase();
            if t.len() >= 3 {
                topic_docs.entry(t).or_default().push(entry_id);
            }
        }
    }

    let mut clusters: Vec<(String, Vec<i64>)> = topic_docs
        .into_iter()
        .filter(|(_, docs)| docs.len() >= 3)
        .collect();
    for (_, docs) in clusters.iter_mut() {
        docs.sort_unstable();
        docs.dedup();
    }
    clusters.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then_with(|| a.0.cmp(&b.0)));
    clusters.truncate(6);

    let now = unix_ms();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("Could not start collection transaction: {}", e))?;
    tx.execute(
        "DELETE FROM virtual_collections WHERE model = ?1",
        params![COLLECTION_MODEL],
    )
    .map_err(|e| format!("Could not clear virtual collections: {}", e))?;

    let mut out = Vec::new();
    for (topic, entry_ids) in clusters {
        let title = format!("Topic: {}", topic);
        let description = format!("{} documents about {}", entry_ids.len(), topic);
        tx.execute(
            "INSERT INTO virtual_collections (title, description, model, created_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![title, description, COLLECTION_MODEL, now],
        )
        .map_err(|e| format!("Could not insert collection: {}", e))?;
        let id = tx.last_insert_rowid();
        for entry_id in &entry_ids {
            tx.execute(
                "INSERT OR IGNORE INTO virtual_collection_items (collection_id, entry_id)
                 VALUES (?1, ?2)",
                params![id, entry_id],
            )
            .map_err(|e| format!("Could not insert collection item: {}", e))?;
        }
        out.push(VirtualCollection {
            id,
            title,
            description,
            entry_ids,
            model: COLLECTION_MODEL.to_string(),
            created_at: now,
        });
    }
    tx.commit()
        .map_err(|e| format!("Could not commit virtual collections: {}", e))?;
    Ok(out)
}

pub fn list_virtual_collections_conn(conn: &Connection) -> Result<Vec<VirtualCollection>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, title, description, model, created_at
             FROM virtual_collections ORDER BY id ASC",
        )
        .map_err(|e| format!("Could not read collections: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(VirtualCollection {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                entry_ids: Vec::new(),
                model: row.get(3)?,
                created_at: row.get(4)?,
            })
        })
        .map_err(|e| format!("Could not read collections: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        let mut coll = row.map_err(|e| format!("Could not read collection: {}", e))?;
        let mut item_stmt = conn
            .prepare(
                "SELECT entry_id FROM virtual_collection_items
                 WHERE collection_id = ?1 ORDER BY entry_id ASC",
            )
            .map_err(|e| format!("Could not read collection items: {}", e))?;
        let items = item_stmt
            .query_map(params![coll.id], |row| row.get::<_, i64>(0))
            .map_err(|e| format!("Could not read collection items: {}", e))?;
        for item in items {
            coll.entry_ids
                .push(item.map_err(|e| format!("Could not read collection item: {}", e))?);
        }
        out.push(coll);
    }
    Ok(out)
}

/// Load collections, rebuilding them from classifications if none are stored yet.
pub fn get_virtual_collections(db: &Db) -> Result<Vec<VirtualCollection>, String> {
    let existing = db.with_connection_mut(|conn| list_virtual_collections_conn(conn))?;
    if !existing.is_empty() {
        return Ok(existing);
    }
    db.with_connection_mut(|conn| {
        let has_classifications: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM document_classifications",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        if has_classifications == 0 {
            return Ok(Vec::new());
        }
        let collections = rebuild_virtual_collections_conn(conn)?;
        let _ = crate::world::sync_overlay_conn(conn);
        Ok(collections)
    })
}

// ------------------------------------------------------------------ indexing job

struct IndexFile {
    entry: FsEntry,
}

fn open_worker_conn(db_path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(db_path)
        .map_err(|e| format!("Could not open content DB: {}", e))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| format!("Could not set busy timeout: {}", e))?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| format!("Could not enable WAL: {}", e))?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| format!("Could not enable foreign keys: {}", e))?;
    db::ensure_schema(&conn)?;
    Ok(conn)
}

fn load_root_name(conn: &Connection) -> String {
    conn.query_row(
        "SELECT name FROM filesystem_entries WHERE relative_path = '' AND entry_type = 'folder' LIMIT 1",
        [],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .unwrap_or_else(|| "Root".to_string())
}

fn load_indexable_files(conn: &Connection) -> Result<Vec<IndexFile>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, name, relative_path, absolute_path, extension,
                    entry_type, file_size, modified_at
             FROM filesystem_entries
             WHERE entry_type = 'file'
             ORDER BY relative_path COLLATE NOCASE ASC, id ASC",
        )
        .map_err(|e| format!("Could not list files: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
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
        })
        .map_err(|e| format!("Could not list files: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        let entry = row.map_err(|e| format!("Could not read file row: {}", e))?;
        if let Some(ext) = entry.extension.as_deref() {
            if supported_extension(ext) {
                out.push(IndexFile { entry });
                if out.len() >= MAX_INDEX_FILES {
                    break;
                }
            }
        }
    }
    Ok(out)
}

fn already_indexed(conn: &Connection, entry: &FsEntry) -> Result<bool, String> {
    let row: Option<(Option<i64>, Option<i64>)> = conn
        .query_row(
            "SELECT file_size, modified_at FROM document_content WHERE entry_id = ?1",
            params![entry.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("Could not check content cache: {}", e))?;
    Ok(matches!(row, Some((fs, ma)) if fs == entry.file_size && ma == entry.modified_at))
}

fn index_one(
    conn: &Connection,
    entry: &FsEntry,
    root_name: &str,
) -> Result<(), String> {
    let ext = entry.extension.clone().unwrap_or_default();
    let extracted = extract::extract_text(Path::new(&entry.absolute_path), &ext)?;
    let text = extracted.text;
    let chunks = chunk_text(&text, 1000, 150);
    let insight = deterministic_classification(entry, &text, root_name);
    let content_hash = format!("{:x}", crate::world::fnv1a(&text.chars().take(4096).collect::<String>()));

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("Could not start index transaction: {}", e))?;
    tx.execute(
        "DELETE FROM document_chunks WHERE entry_id = ?1",
        params![entry.id],
    )
    .map_err(|e| format!("Could not clear old chunks: {}", e))?;
    tx.execute(
        "INSERT INTO document_content
            (entry_id, content_hash, mime, text, char_count, file_size, modified_at, extracted_at, state)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'ok')
         ON CONFLICT(entry_id) DO UPDATE SET
            content_hash = excluded.content_hash,
            mime = excluded.mime,
            text = excluded.text,
            char_count = excluded.char_count,
            file_size = excluded.file_size,
            modified_at = excluded.modified_at,
            extracted_at = excluded.extracted_at,
            state = excluded.state",
        params![
            entry.id,
            content_hash,
            extracted.mime,
            text,
            text.chars().count() as i64,
            entry.file_size,
            entry.modified_at,
            unix_ms()
        ],
    )
    .map_err(|e| format!("Could not store extracted content: {}", e))?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO document_chunks (entry_id, chunk_index, text)
                 VALUES (?1, ?2, ?3)",
            )
            .map_err(|e| format!("Could not prepare chunk insert: {}", e))?;
        for (i, chunk) in chunks.iter().enumerate() {
            stmt.execute(params![entry.id, i as i64, chunk])
                .map_err(|e| format!("Could not store chunk: {}", e))?;
        }
    }
    save_insight_conn(&tx, &insight)?;
    tx.commit()
        .map_err(|e| format!("Could not commit document index: {}", e))?;
    Ok(())
}

/// Run the content indexing job on its own SQLite connection.
pub fn run_content_index(
    db_path: PathBuf,
    status: Arc<Mutex<ContentStatus>>,
    cancel: Arc<AtomicBool>,
) {
    let conn = match open_worker_conn(&db_path) {
        Ok(c) => c,
        Err(e) => {
            set_status(&status, |s| {
                s.state = ContentState::Error;
                s.message = Some(e.clone());
                s.errors.push(e);
            });
            return;
        }
    };

    let files = match load_indexable_files(&conn) {
        Ok(f) => f,
        Err(e) => {
            set_status(&status, |s| {
                s.state = ContentState::Error;
                s.message = Some(e.clone());
                s.errors.push(e);
            });
            return;
        }
    };
    let root_name = load_root_name(&conn);
    let total = files.len() as u32;
    set_status(&status, |s| {
        s.state = ContentState::Indexing;
        s.total_files = total;
        s.indexed_files = 0;
        s.skipped_files = 0;
        s.failed_files = 0;
        s.current_path = None;
        s.errors.clear();
        s.message = Some(format!("Indexing {} files...", total));
    });

    let mut indexed = 0u32;
    let mut skipped = 0u32;
    let mut failed = 0u32;
    let started = std::time::Instant::now();

    for item in &files {
        if cancel.load(Ordering::SeqCst) {
            set_status(&status, |s| {
                s.state = ContentState::Cancelled;
                s.current_path = None;
                s.message = Some("Content indexing cancelled.".to_string());
            });
            return;
        }
        if started.elapsed().as_secs() > 300 {
            set_status(&status, |s| {
                s.message = Some("Content indexing stopped after 5 minutes.".to_string());
            });
            break;
        }
        let entry = &item.entry;
        set_status(&status, |s| {
            s.current_path = Some(entry.relative_path.clone());
        });
        match already_indexed(&conn, entry) {
            Ok(true) => {
                skipped += 1;
            }
            Ok(false) => match index_one(&conn, entry, &root_name) {
                Ok(()) => indexed += 1,
                Err(e) => {
                    failed += 1;
                    set_status(&status, |s| {
                        if s.errors.len() < 50 {
                            s.errors.push(format!("{}: {}", entry.relative_path, e));
                        }
                    });
                }
            },
            Err(e) => {
                failed += 1;
                set_status(&status, |s| {
                    if s.errors.len() < 50 {
                        s.errors.push(format!("{}: {}", entry.relative_path, e));
                    }
                });
            }
        }
        set_status(&status, |s| {
            s.indexed_files = indexed;
            s.skipped_files = skipped;
            s.failed_files = failed;
        });
    }

    if cancel.load(Ordering::SeqCst) {
        set_status(&status, |s| {
            s.state = ContentState::Cancelled;
            s.current_path = None;
            s.message = Some("Content indexing cancelled.".to_string());
        });
        return;
    }

    match rebuild_virtual_collections_conn(&conn) {
        Ok(_) => {}
        Err(e) => {
            set_status(&status, |s| {
                s.errors.push(format!("Collections: {}", e));
            });
        }
    }
    if let Err(e) = crate::world::sync_overlay_conn(&conn) {
        set_status(&status, |s| {
            s.errors.push(format!("World overlay: {}", e));
        });
    }

    set_status(&status, |s| {
        s.state = ContentState::Done;
        s.total_files = total;
        s.indexed_files = indexed;
        s.skipped_files = skipped;
        s.failed_files = failed;
        s.current_path = None;
        s.message = Some(format!(
            "Indexed {} files ({} skipped, {} failed).",
            indexed, skipped, failed
        ));
    });
}

/// Ensure max preview image size constant is visible to tests.
pub fn max_extract_bytes() -> u64 {
    MAX_EXTRACT_BYTES
}
