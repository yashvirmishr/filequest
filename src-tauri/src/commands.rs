//! Tauri command handlers. Every command is a thin wrapper over the DB /
//! scanner / world modules; absolute paths from the frontend are only accepted
//! for the initial `scan_directory(root_path)` call.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::db::Db;
use crate::models::{
    FileMetadata, FsEntry, RegionDetail, ScanStatus, ScanSummary, WorldState,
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
        "pdf" | "doc" | "docx" | "txt" | "md" | "rtf" | "odt" | "ppt" | "pptx" | "xls"
        | "xlsx" | "csv" | "epub" => "document",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "ico" | "tif" | "tiff" => {
            "image"
        }
        "mp3" | "wav" | "ogg" | "flac" | "m4a" | "aac" | "wma" => "audio",
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "wmv" | "m4v" => "video",
        "zip" | "tar" | "gz" | "tgz" | "7z" | "rar" | "bz2" | "xz" => "archive",
        "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "py" | "c" | "cpp" | "cc"
        | "h" | "hpp" | "java" | "kt" | "go" | "rb" | "swift" | "php" | "sh" | "bat"
        | "ps1" | "html" | "css" | "scss" | "json" | "xml" | "yml" | "yaml" | "toml"
        | "sql" | "lua" | "dart" => "code",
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
        return Err(
            "Access denied: that path is outside the selected root folder.".to_string(),
        );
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
        Ok(result) => result,
        Err(e) => Err(format!("The scan task failed: {}", e)),
    }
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
