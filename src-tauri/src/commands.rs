//! Tauri command handlers. Every command is a thin wrapper over the DB /
//! scanner / world modules; absolute paths from the frontend are only accepted
//! for the initial `scan_directory(root_path)` call.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use rusqlite::Connection;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::ai;
use crate::content;
use crate::db::Db;
use crate::models::{
    AiConfig, AiStatus, AssistantMessage, AssistantReply, ContentHit, ContentStatus,
    DocumentInsight, DuplicateGroup, EmbeddingStatus, FileMetadata, FilePreview, FsEntry,
    KnowledgeDisplay, KnowledgeJournal, MarkFileFoundResult, PlayerState, RecallResult,
    RegionDetail, RelatedFile, ScanStatus, ScanSummary, StudyItem, TopicProgress,
    VirtualCollection, WorldState,
};
use crate::scanner;
use crate::world;
use crate::AppState;

/// Check that `candidate` resolves to a path inside `root` (both canonicalized).
pub fn is_path_inside_root(root: &Path, candidate: &Path) -> bool {
    match (fs::canonicalize(root), fs::canonicalize(candidate)) {
        (Ok(canon_root), Ok(canon_candidate)) => canon_candidate.starts_with(&canon_root),
        _ => false,
    }
}

pub fn classify_kind(entry_type: &str, extension: Option<&str>) -> &'static str {
    if entry_type == "folder" {
        return "folder";
    }
    let ext = extension.unwrap_or("").to_lowercase();
    match ext.as_str() {
        "pdf" | "doc" | "docx" | "txt" | "md" | "rtf" | "odt" | "ppt" | "pptx" | "xls" | "xlsx"
        | "csv" | "epub" => "document",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "ico" | "tif" | "tiff" => "image",
        "mp3" | "wav" | "ogg" | "flac" | "m4a" | "aac" | "wma" => "audio",
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "wmv" | "m4v" => "video",
        "zip" | "tar" | "gz" | "tgz" | "7z" | "rar" | "bz2" | "xz" => "archive",
        "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "py" | "c" | "cpp" | "cc" | "h"
        | "hpp" | "java" | "kt" | "go" | "rb" | "swift" | "php" | "sh" | "bat" | "ps1" | "html"
        | "css" | "scss" | "json" | "xml" | "yml" | "yaml" | "toml" | "sql" | "lua" | "dart" => {
            "code"
        }
        _ => "other",
    }
}

/// Resolve an entry id through SQLite and verify (using canonicalized paths)
/// that it is inside the stored root. The returned path is the *stored*
/// absolute path (clean, without any `\\?\` prefix) so OS openers and external
/// applications receive a normal path.
fn resolve_validated_entry(
    db: &Db,
    entry_id: i64,
    require_file: bool,
) -> Result<(FsEntry, PathBuf), String> {
    let entry = db
        .get_entry(entry_id)?
        .ok_or_else(|| "The selected entry was not found.".to_string())?;
    if require_file && entry.entry_type != "file" {
        return Err("Only files can be opened.".to_string());
    }
    let root_path = db
        .get_state("root_path")?
        .filter(|p| !p.is_empty())
        .ok_or_else(|| "No folder has been selected yet.".to_string())?;
    let root = PathBuf::from(&root_path);
    let stored = PathBuf::from(&entry.absolute_path);

    let canon_root = fs::canonicalize(&root)
        .map_err(|e| format!("The selected root folder is no longer accessible: {}", e))?;
    let canon_candidate = fs::canonicalize(&stored)
        .map_err(|_| format!("'{}' no longer exists on disk.", entry.name))?;
    if !canon_candidate.starts_with(&canon_root) {
        return Err("Access denied: that path is outside the selected root folder.".to_string());
    }
    Ok((entry, stored))
}

fn spawn_opener(mut cmd: Command) -> Result<(), String> {
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not launch the system application: {}", e))
}

/// Open a file with the OS default handler. Shell-free: uses the `open` crate
/// so filenames containing `&`, `|`, `^`, `%` etc. are never interpreted by a
/// command shell.
fn open_path(path: &Path) -> Result<(), String> {
    open::that(path)
        .map(|_| ())
        .map_err(|e| format!("Could not open '{}': {}", path.display(), e))
}

/// Reveal a file/folder in the OS file manager. On Windows only
/// `explorer.exe` is used (never `cmd.exe`).
fn reveal_path(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("explorer");
        cmd.arg(format!("/select,\"{}\"", path.to_string_lossy()));
        return spawn_opener(cmd);
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        cmd.arg("-R").arg(path);
        return spawn_opener(cmd);
    }
    #[cfg(target_os = "linux")]
    {
        let dir = if path.is_dir() {
            path.to_path_buf()
        } else {
            path.parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| PathBuf::from("."))
        };
        let mut cmd = Command::new("xdg-open");
        cmd.arg(dir);
        return spawn_opener(cmd);
    }
    #[allow(unreachable_code)]
    Err("Revealing files is not supported on this platform.".to_string())
}

/// Resets the "scan running" flag when dropped, including on early returns.
struct ScanRunningGuard {
    flag: Arc<AtomicBool>,
}

impl Drop for ScanRunningGuard {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn select_root_directory(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel::<Option<String>>();
    app.dialog().file().pick_folder(move |folder| {
        let value = folder.map(|f| f.to_string());
        let _ = tx.send(value);
    });
    match tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await {
        Ok(value) => Ok(value),
        Err(e) => Err(format!("The folder dialog failed: {}", e)),
    }
}

#[tauri::command]
pub async fn scan_directory(
    state: State<'_, AppState>,
    root_path: String,
) -> Result<ScanSummary, String> {
    // Reject concurrent scans before doing any work.
    if state.scan_running.swap(true, Ordering::SeqCst) {
        return Err("A scan is already running".to_string());
    }
    let guard = ScanRunningGuard {
        flag: state.scan_running.clone(),
    };

    let db = state.db.clone();
    let status = state.scan_status.clone();
    let cancel = state.cancel_flag.clone();
    cancel.store(false, Ordering::SeqCst);

    let handle = tauri::async_runtime::spawn_blocking(move || -> Result<ScanSummary, String> {
        let _guard = guard;
        scanner::perform_scan(&db, &root_path, &status, &cancel)
    });

    match handle.await {
        Ok(Ok(summary)) => {
            // Kick off content indexing in the background (never blocks the scan).
            let _ = spawn_content_index(&state);
            Ok(summary)
        }
        Ok(Err(e)) => Err(e),
        Err(e) => Err(format!("The scan task failed: {}", e)),
    }
}

/// Incremental rescan of the current root: picks up added, changed and removed
/// files without clearing the index. Returns the counts in the summary.
#[tauri::command]
pub async fn rescan_directory(state: State<'_, AppState>) -> Result<ScanSummary, String> {
    if state.scan_running.swap(true, Ordering::SeqCst) {
        return Err("A scan is already running".to_string());
    }
    let guard = ScanRunningGuard {
        flag: state.scan_running.clone(),
    };

    let db = state.db.clone();
    let status = state.scan_status.clone();
    let cancel = state.cancel_flag.clone();
    cancel.store(false, Ordering::SeqCst);

    let handle = tauri::async_runtime::spawn_blocking(move || -> Result<ScanSummary, String> {
        let _guard = guard;
        scanner::perform_incremental_scan(&db, &status, &cancel)
    });

    match handle.await {
        Ok(Ok(summary)) => {
            // Re-extract only new/changed files in the background; unchanged
            // files are skipped by the content job.
            let _ = spawn_content_index(&state);
            Ok(summary)
        }
        Ok(Err(e)) => Err(e),
        Err(e) => Err(format!("The rescan task failed: {}", e)),
    }
}

/// Start the background content indexing job if none is running.
pub(crate) fn spawn_content_index(state: &AppState) -> bool {
    if state.content_running.swap(true, Ordering::SeqCst) {
        return false;
    }
    state.content_cancel.store(false, Ordering::SeqCst);
    let db_path = state.db.path().to_path_buf();
    let status = state.content_status.clone();
    let cancel = state.content_cancel.clone();
    let running = state.content_running.clone();
    std::thread::spawn(move || {
        content::run_content_index(db_path, status, cancel);
        running.store(false, Ordering::SeqCst);
    });
    true
}

#[tauri::command]
pub fn get_scan_status(state: State<'_, AppState>) -> Result<ScanStatus, String> {
    state
        .scan_status
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Scan status is unavailable.".to_string())
}

#[tauri::command]
pub fn cancel_scan(state: State<'_, AppState>) -> Result<(), String> {
    state.cancel_flag.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn get_directory_tree(
    state: State<'_, AppState>,
    parent_id: Option<i64>,
) -> Result<Vec<FsEntry>, String> {
    let root_id = match state.db.root_entry_id()? {
        Some(id) => id,
        None => return Ok(Vec::new()),
    };
    let target = parent_id.unwrap_or(root_id);
    state.db.get_children(target)
}

#[tauri::command]
pub fn get_file_metadata(
    state: State<'_, AppState>,
    entry_id: i64,
) -> Result<FileMetadata, String> {
    let entry = state
        .db
        .get_entry(entry_id)?
        .ok_or_else(|| "The selected entry was not found.".to_string())?;
    let path = PathBuf::from(&entry.absolute_path);
    let exists = path.exists();
    let kind = classify_kind(&entry.entry_type, entry.extension.as_deref()).to_string();
    let readable = if !exists {
        false
    } else if entry.entry_type == "folder" {
        fs::read_dir(&path).is_ok()
    } else {
        fs::File::open(&path).is_ok()
    };
    Ok(FileMetadata {
        entry,
        exists,
        kind,
        readable,
    })
}

#[tauri::command]
pub fn open_file(state: State<'_, AppState>, entry_id: i64) -> Result<(), String> {
    let (_entry, path) = resolve_validated_entry(&state.db, entry_id, true)?;
    open_path(&path)
}

#[tauri::command]
pub fn reveal_file(state: State<'_, AppState>, entry_id: i64) -> Result<(), String> {
    let (_entry, path) = resolve_validated_entry(&state.db, entry_id, false)?;
    reveal_path(&path)
}

#[tauri::command]
pub fn search_files(
    state: State<'_, AppState>,
    query: String,
    limit: u32,
) -> Result<Vec<FsEntry>, String> {
    state.db.search(&query, limit)
}

#[tauri::command]
pub fn get_world_state(state: State<'_, AppState>) -> Result<Option<WorldState>, String> {
    world::load_world_state(&state.db)
}

#[tauri::command]
pub fn get_region(state: State<'_, AppState>, region_id: i64) -> Result<RegionDetail, String> {
    world::load_region(&state.db, region_id)
}

#[tauri::command]
pub fn clear_index(state: State<'_, AppState>) -> Result<(), String> {
    state.db.clear_all()?;
    state.cancel_flag.store(false, Ordering::SeqCst);
    if let Ok(mut status) = state.scan_status.lock() {
        *status = ScanStatus::default();
    }
    Ok(())
}

#[tauri::command]
pub fn get_last_root(state: State<'_, AppState>) -> Result<Option<String>, String> {
    Ok(state
        .db
        .get_state("root_path")?
        .filter(|p| !p.is_empty())
        .map(|p| {
            scanner::strip_verbatim_prefix(PathBuf::from(p))
                .to_string_lossy()
                .to_string()
        }))
}

// ------------------------------------------------------------------ v0.2.0 commands

#[tauri::command]
pub fn get_file_preview(state: State<'_, AppState>, entry_id: i64) -> Result<FilePreview, String> {
    let entry = state
        .db
        .get_entry(entry_id)?
        .ok_or_else(|| "The selected entry was not found.".to_string())?;
    Ok(content::build_preview(&entry))
}

#[tauri::command]
pub fn search_content(
    state: State<'_, AppState>,
    query: String,
    limit: u32,
) -> Result<Vec<ContentHit>, String> {
    state
        .db
        .with_connection_mut(|conn| content::search_content_conn(conn, &query, limit))
}

#[tauri::command]
pub fn start_content_index(state: State<'_, AppState>) -> Result<(), String> {
    let _ = spawn_content_index(&state);
    Ok(())
}

#[tauri::command]
pub fn cancel_content_index(state: State<'_, AppState>) -> Result<(), String> {
    state.content_cancel.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn get_content_status(state: State<'_, AppState>) -> Result<ContentStatus, String> {
    state
        .content_status
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Content status is unavailable.".to_string())
}

#[tauri::command]
pub fn get_ai_status(state: State<'_, AppState>) -> Result<AiStatus, String> {
    ai::get_ai_status(&state.db)
}

#[tauri::command]
pub fn set_ai_config(state: State<'_, AppState>, config: AiConfig) -> Result<AiStatus, String> {
    ai::set_ai_config(&state.db, &config)
}

#[tauri::command]
pub fn test_ai_connection(state: State<'_, AppState>) -> Result<AiStatus, String> {
    ai::test_ai_connection(&state.db)
}

#[tauri::command]
pub fn delete_ai_data(state: State<'_, AppState>) -> Result<(), String> {
    ai::delete_ai_data(&state.db)
}

#[tauri::command]
pub fn get_document_insight(
    state: State<'_, AppState>,
    entry_id: i64,
) -> Result<Option<DocumentInsight>, String> {
    ai::get_document_insight(&state.db, entry_id)
}

#[tauri::command]
pub fn summarize_file(
    state: State<'_, AppState>,
    entry_id: i64,
) -> Result<DocumentInsight, String> {
    ai::summarize_file(&state.db, entry_id)
}

#[tauri::command]
pub fn get_related_files(
    state: State<'_, AppState>,
    entry_id: i64,
    limit: u32,
) -> Result<Vec<RelatedFile>, String> {
    ai::get_related_files(&state.db, entry_id, limit)
}

#[tauri::command]
pub fn semantic_search(
    state: State<'_, AppState>,
    query: String,
    limit: u32,
) -> Result<Vec<ContentHit>, String> {
    ai::semantic_search(&state.db, &query, limit)
}

#[tauri::command]
pub fn get_virtual_collections(
    state: State<'_, AppState>,
) -> Result<Vec<VirtualCollection>, String> {
    content::get_virtual_collections(&state.db)
}

/// Files whose indexed text is identical. Only extracted documents appear here;
/// images and archives are not compared yet.
///
/// `document_content.content_hash` is built from the first 4096 characters only,
/// so it is a cheap candidate key, not proof of a copy. Each candidate group is
/// split by comparing the full extracted text before it is reported.
pub fn find_duplicates_conn(conn: &mut Connection) -> Result<Vec<DuplicateGroup>, String> {
    // One query: pick up to 100 candidate hash buckets, read the full text of
    // every entry in them, and split each bucket on that text in Rust.
    let rows: Vec<(String, i64, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT dc.content_hash, dc.entry_id, dc.text
                 FROM (
                     SELECT dc.content_hash, COUNT(*) AS n
                     FROM document_content dc
                     JOIN filesystem_entries e ON e.id = dc.entry_id AND e.entry_type = 'file'
                     WHERE dc.content_hash IS NOT NULL AND dc.content_hash <> ''
                       AND dc.state = 'ok' AND dc.text IS NOT NULL
                     GROUP BY dc.content_hash
                     HAVING COUNT(*) > 1
                     ORDER BY COUNT(*) DESC, dc.content_hash ASC
                     LIMIT 100
                 ) dups
                 JOIN document_content dc ON dc.content_hash = dups.content_hash
                 JOIN filesystem_entries e ON e.id = dc.entry_id AND e.entry_type = 'file'
                 WHERE dc.state = 'ok' AND dc.text IS NOT NULL
                 ORDER BY dups.n DESC, dc.content_hash ASC, dc.entry_id ASC",
            )
            .map_err(|e| format!("Could not prepare duplicate lookup: {}", e))?;
        let mapped = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|e| format!("Could not find duplicates: {}", e))?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Could not read duplicate row: {}", e))?
    };

    let mut groups = Vec::new();
    let mut start = 0;
    while start < rows.len() {
        let hash = rows[start].0.clone();
        let mut end = start;
        // Rows arrive ordered by hash then entry id. Group each bucket by full text
        // in first-seen order; a shared 4096-character prefix alone is not a copy.
        let mut order: Vec<&str> = Vec::new();
        let mut by_text: std::collections::HashMap<&str, Vec<i64>> =
            std::collections::HashMap::new();
        while end < rows.len() && rows[end].0 == hash {
            let (_, id, text) = &rows[end];
            let text = text.as_str();
            if !by_text.contains_key(text) {
                order.push(text);
            }
            by_text.entry(text).or_default().push(*id);
            end += 1;
        }
        for text in order {
            let ids = by_text.remove(text).unwrap_or_default();
            if ids.len() < 2 {
                continue;
            }
            let mut entries = Vec::new();
            for id in ids {
                if let Some(entry) = crate::db::get_entry_conn(conn, id)? {
                    entries.push(entry);
                }
            }
            if entries.len() < 2 {
                continue;
            }
            let total_bytes = entries.iter().filter_map(|e| e.file_size).sum();
            groups.push(DuplicateGroup {
                content_hash: hash.clone(),
                entries,
                total_bytes,
            });
        }
        start = end;
    }
    Ok(groups)
}

#[tauri::command]
pub fn find_duplicates(state: State<'_, AppState>) -> Result<Vec<DuplicateGroup>, String> {
    state.db.with_connection_mut(find_duplicates_conn)
}

#[tauri::command]
pub fn get_player_state(state: State<'_, AppState>) -> Result<PlayerState, String> {
    crate::db::get_player_state_db(&state.db)
}

#[tauri::command]
pub fn save_player_state(app_state: State<'_, AppState>, state: PlayerState) -> Result<(), String> {
    crate::db::save_player_state_db(&app_state.db, &state)
}

#[tauri::command]
pub fn ask_assistant_turn(
    state: State<'_, AppState>,
    question: String,
) -> Result<AssistantReply, String> {
    ai::ask_assistant_turn(&state.db, &question)
}

#[tauri::command]
pub fn get_assistant_history(state: State<'_, AppState>) -> Result<Vec<AssistantMessage>, String> {
    ai::assistant_history(&state.db)
}

#[tauri::command]
pub fn clear_assistant_history(state: State<'_, AppState>) -> Result<(), String> {
    ai::clear_assistant_history(&state.db)
}

#[tauri::command]
pub fn get_embedding_status(state: State<'_, AppState>) -> Result<EmbeddingStatus, String> {
    let mut st = ai::get_embedding_status(&state.db)?;
    // Merge the live background-job state (indexing progress, errors, cancel)
    // over the counts computed from the database.
    if let Ok(live) = state.embedding_status.lock() {
        if !matches!(live.state, crate::models::EmbeddingState::Idle) {
            st.state = live.state;
            st.embedded_chunks = live.embedded_chunks;
            st.total_chunks = live.total_chunks;
            st.message = live.message.clone().or(st.message);
            if live.provider.is_some() {
                st.provider = live.provider.clone();
            }
            if live.model.is_some() {
                st.model = live.model.clone();
            }
        }
    }
    Ok(st)
}

/// Start the background embedding index (no-op if already running).
fn spawn_embedding_index(state: &AppState) -> bool {
    if state.embedding_running.swap(true, Ordering::SeqCst) {
        return false;
    }
    state.embedding_cancel.store(false, Ordering::SeqCst);
    let db = state.db.clone();
    let status = state.embedding_status.clone();
    let cancel = state.embedding_cancel.clone();
    let running = state.embedding_running.clone();
    std::thread::spawn(move || {
        ai::run_embedding_job(&db, status, cancel);
        running.store(false, Ordering::SeqCst);
    });
    true
}

#[tauri::command]
pub fn start_embedding_index(state: State<'_, AppState>) -> Result<(), String> {
    let _ = spawn_embedding_index(&state);
    Ok(())
}

#[tauri::command]
pub fn cancel_embedding_index(state: State<'_, AppState>) -> Result<(), String> {
    state.embedding_cancel.store(true, Ordering::SeqCst);
    Ok(())
}

// --- v0.3.0 study list (work done on real files) ---

#[tauri::command]
pub fn list_study_items(state: State<'_, AppState>) -> Result<Vec<StudyItem>, String> {
    crate::db::list_study_items_db(&state.db)
}

#[tauri::command]
pub fn set_study_item(
    state: State<'_, AppState>,
    entry_id: i64,
    status: String,
    note: Option<String>,
) -> Result<StudyItem, String> {
    crate::db::set_study_item_db(&state.db, entry_id, &status, note.as_deref())
}

#[tauri::command]
pub fn remove_study_item(state: State<'_, AppState>, entry_id: i64) -> Result<(), String> {
    crate::db::remove_study_item_db(&state.db, entry_id)
}

// --- v0.4.0 knowledge loop (one found piece per opened note) ---

#[tauri::command]
pub fn mark_file_found(
    state: State<'_, AppState>,
    entry_id: i64,
) -> Result<MarkFileFoundResult, String> {
    let result = crate::knowledge::mark_file_found(&state.db, entry_id)?;
    // New knowledge can unlock a district plot; keep the overworld in sync.
    let _ = crate::world::sync_district_plots_db(&state.db);
    Ok(result)
}

#[tauri::command]
pub fn get_knowledge_journal(state: State<'_, AppState>) -> Result<KnowledgeJournal, String> {
    crate::knowledge::get_knowledge_journal(&state.db)
}

/// Record one practice attempt on a note. Correct answers are recall evidence;
/// districts unlock from recalled notes, not from opened files.
#[tauri::command]
pub fn record_recall(
    state: State<'_, AppState>,
    entry_id: i64,
    correct: bool,
) -> Result<RecallResult, String> {
    let result = crate::knowledge::record_recall(&state.db, entry_id, correct)?;
    // A first correct recall can unlock a district plot; keep the overworld in sync.
    if result.correct {
        let _ = crate::world::sync_district_plots_db(&state.db);
    }
    Ok(result)
}

#[tauri::command]
pub fn get_topic_progress(state: State<'_, AppState>) -> Result<Vec<TopicProgress>, String> {
    crate::knowledge::get_topic_progress(&state.db)
}

#[tauri::command]
pub fn get_knowledge_display(
    state: State<'_, AppState>,
    region_id: i64,
) -> Result<KnowledgeDisplay, String> {
    crate::knowledge::get_knowledge_display(&state.db, region_id)
}

// --- v0.6.0 note capture: write a new note into the Inbox ---

/// A safe single folder name (no separators, no traversal).
fn safe_folder_name(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .collect();
    let cleaned = cleaned
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string();
    if cleaned.is_empty() {
        "Inbox".to_string()
    } else {
        cleaned.chars().take(40).collect()
    }
}

/// A safe file stem built from a note title.
fn safe_file_stem(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    let mut out = String::new();
    let mut last_dash = false;
    for c in lower.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "note".to_string()
    } else {
        out.chars().take(60).collect()
    }
}

/// Save a markdown note inside `<root>/<folder_name>` (default Inbox) and
/// return the written path. The file is never overwritten: a numbered suffix
/// is added instead. The caller rescans so the note appears in the world.
#[tauri::command]
pub fn create_note(
    state: State<'_, AppState>,
    title: String,
    content: String,
    folder_name: Option<String>,
) -> Result<String, String> {
    let root = state
        .db
        .get_state("root_path")?
        .filter(|p| !p.is_empty())
        .ok_or_else(|| "Choose and scan a school folder first.".to_string())?;
    let root_path = scanner::strip_verbatim_prefix(PathBuf::from(&root));
    if !root_path.is_dir() {
        return Err("The school folder is not available any more.".to_string());
    }
    write_note_file(&root_path, folder_name.as_deref(), &title, &content)
}

/// Core of `create_note`: write one markdown note under `<root>/<folder>`.
fn write_note_file(
    root_path: &Path,
    folder_name: Option<&str>,
    title: &str,
    content: &str,
) -> Result<String, String> {
    let folder = safe_folder_name(folder_name.unwrap_or("Inbox"));
    let dir = root_path.join(&folder);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Could not create the {} folder: {}", folder, e))?;
    let clean_title = {
        let t = title.trim();
        if t.is_empty() {
            "Untitled note".to_string()
        } else {
            t.chars().take(120).collect()
        }
    };
    let clipped: String = content.chars().take(200_000).collect();
    let body = if clipped.trim_start().starts_with('#') {
        clipped
    } else {
        format!("# {}\n\n{}", clean_title, clipped)
    };
    let stem = safe_file_stem(&clean_title);
    let mut path = dir.join(format!("{}.md", stem));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{}-{}.md", stem, n));
        n += 1;
    }
    fs::write(&path, body).map_err(|e| format!("Could not write the note: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod note_tests {
    use super::*;

    fn temp_root(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "filequest_note_{}_{}_{}",
            tag,
            std::process::id(),
            nanos
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_markdown_into_inbox_and_never_overwrites() {
        let root = temp_root("inbox");
        let first = write_note_file(&root, None, "Cell Division!", "Mitosis notes").unwrap();
        assert_eq!(
            PathBuf::from(&first),
            root.join("Inbox").join("cell-division.md")
        );
        assert_eq!(
            fs::read_to_string(&first).unwrap(),
            "# Cell Division!\n\nMitosis notes"
        );

        // Same title again: gets a numbered suffix, original stays untouched.
        let second = write_note_file(&root, None, "Cell Division!", "Second copy").unwrap();
        assert_eq!(
            PathBuf::from(&second),
            root.join("Inbox").join("cell-division-2.md")
        );
        assert_eq!(
            fs::read_to_string(&second).unwrap(),
            "# Cell Division!\n\nSecond copy"
        );
        assert_eq!(
            fs::read_to_string(&first).unwrap(),
            "# Cell Division!\n\nMitosis notes"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn keeps_heading_and_sanitizes_folder_and_empty_title() {
        let root = temp_root("folder");
        let p = write_note_file(
            &root,
            Some("../../Exports"),
            "Maths",
            "# Already titled\nbody",
        )
        .unwrap();
        // Path traversal is stripped: stays one folder inside the school root.
        assert_eq!(PathBuf::from(&p), root.join("Exports").join("maths.md"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "# Already titled\nbody");

        let fallback = write_note_file(&root, None, "   ", "plain").unwrap();
        assert_eq!(
            PathBuf::from(&fallback),
            root.join("Inbox").join("untitled-note.md")
        );
        assert_eq!(
            fs::read_to_string(&fallback).unwrap(),
            "# Untitled note\n\nplain"
        );
        let _ = fs::remove_dir_all(&root);
    }
}
