//! Filesystem scanner. Walks a root directory without following symlinks,
//! records entries in SQLite, streams progress into a shared `ScanStatus` and
//! supports cooperative cancellation.
//!
//! `perform_scan` runs the clear + scan + world generation inside one SQLite
//! transaction, so a cancelled or failed scan leaves the previous index and
//! world completely intact.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, UNIX_EPOCH};

use rusqlite::Connection;

use crate::db::{self, insert_entry_conn, unix_ms, Db, NewEntry};
use crate::models::{ScanError, ScanState, ScanStatus, ScanSummary};
use crate::world;

pub const MAX_ENTRIES: usize = 20_000;

/// Directory names that are never indexed (exact, case-insensitive match).
/// These are tool/VCS/dependency internals that pollute the index with
/// thousands of irrelevant entries.
pub const NOISE_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".venv",
    "venv",
    ".next",
    ".turbo",
    ".cache",
    "dist",
    "build",
    "target",
    "site-packages",
    ".cloud-attachments",
    ".idea",
    ".vscode",
    "coverage",
    ".mypy_cache",
    ".ruff_cache",
];

/// File names that are never indexed (exact, case-insensitive match).
pub const NOISE_FILES: &[&str] = &[".ds_store", "thumbs.db"];

/// True when `name` is a noise directory that should be skipped entirely.
pub fn is_noise_dir(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    NOISE_DIRS.iter().any(|n| *n == lower)
}

/// True when `name` is a noise file that should be skipped.
pub fn is_noise_file(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    NOISE_FILES.iter().any(|n| *n == lower)
}

/// Result of a scan plus the id of the inserted root entry.
#[derive(Debug, Clone)]
pub struct ScanOutcome {
    pub summary: ScanSummary,
    pub root_entry_id: i64,
}

fn set_status(status: &Arc<Mutex<ScanStatus>>, update: impl FnOnce(&mut ScanStatus)) {
    if let Ok(mut guard) = status.lock() {
        update(&mut guard);
    }
}

fn set_error_status(status: &Arc<Mutex<ScanStatus>>, root_path: &str, message: &str) {
    set_status(status, |s| {
        s.state = ScanState::Error;
        s.root_path = Some(root_path.to_string());
        s.current_path = None;
        s.message = Some(message.to_string());
    });
}

/// Normalise the display name of the root (folder name or drive letter).
pub fn root_display_name(root: &Path) -> String {
    if let Some(name) = root.file_name() {
        let s = name.to_string_lossy().to_string();
        if !s.is_empty() {
            return s;
        }
    }
    let raw = root.to_string_lossy().to_string();
    let trimmed = raw.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        raw
    } else {
        trimmed.to_string()
    }
}

/// Remove the Windows `\\?\` verbatim prefix that `canonicalize` adds, so
/// stored paths are usable by normal Windows applications.
pub fn strip_verbatim_prefix(path: PathBuf) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let s = path.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{}", rest));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

/// Validate that `root_path` is an absolute path to an existing directory and
/// canonicalize it once (with the verbatim prefix stripped).
/// Returns `(clean_root, clean_root_as_string)`.
pub fn prepare_root(root_path: &str) -> Result<(PathBuf, String), String> {
    let raw = Path::new(root_path);
    if root_path.trim().is_empty() || !raw.is_absolute() {
        return Err(format!(
            "'{}' must be an absolute folder path.",
            root_path
        ));
    }
    let meta = fs::metadata(raw)
        .map_err(|e| format!("Cannot access folder '{}': {}", root_path, e))?;
    if !meta.is_dir() {
        return Err(format!("'{}' is not a directory.", root_path));
    }
    let canonical = fs::canonicalize(raw)
        .map_err(|e| format!("Cannot resolve folder '{}': {}", root_path, e))?;
    let clean = strip_verbatim_prefix(canonical);
    let clean_str = clean.to_string_lossy().to_string();
    Ok((clean, clean_str))
}

/// Scan `root` into an existing connection/transaction. Does NOT manage a
/// transaction and does NOT set the final `Done` state (the caller commits and
/// then marks the status done).
pub fn scan_into(
    conn: &Connection,
    root: &Path,
    root_abs: &str,
    status: &Arc<Mutex<ScanStatus>>,
    cancel: &Arc<AtomicBool>,
) -> Result<ScanOutcome, String> {
    let meta = fs::metadata(root)
        .map_err(|e| format!("Cannot access folder '{}': {}", root_abs, e))?;
    if !meta.is_dir() {
        return Err(format!("'{}' is not a directory.", root_abs));
    }

    let root_name = root_display_name(root);
    let mut errors: Vec<ScanError> = Vec::new();
    let mut folders: u32 = 0;
    let mut files: u32 = 0;

    set_status(status, |s| {
        s.state = ScanState::Scanning;
        s.root_path = Some(root_abs.to_string());
        s.folders = 0;
        s.files = 0;
        s.current_path = Some(root_abs.to_string());
        s.errors.clear();
        s.message = Some("Scanning folder...".to_string());
    });

    let now = unix_ms();
    let root_entry = NewEntry {
        parent_id: None,
        name: root_name.clone(),
        relative_path: String::new(),
        absolute_path: root_abs.to_string(),
        extension: None,
        entry_type: "folder".to_string(),
        file_size: None,
        modified_at: meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64),
        last_scanned_at: now,
    };
    let root_entry_id = match insert_entry_conn(conn, &root_entry) {
        Ok(id) => id,
        Err(e) => {
            let msg = format!("Could not insert root folder: {}", e);
            set_error_status(status, root_abs, &msg);
            return Err(msg);
        }
    };
    folders += 1;
    let mut entry_count: usize = 1;

    // (directory path, parent entry id, relative path prefix)
    let mut stack: Vec<(PathBuf, i64, String)> =
        vec![(root.to_path_buf(), root_entry_id, String::new())];
    let mut capped = false;
    let mut cancelled = false;
    let mut since_update: usize = 0;

    'walk: while let Some((dir, parent_id, rel_prefix)) = stack.pop() {
        if cancel.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        let read_dir = match fs::read_dir(&dir) {
            Ok(rd) => rd,
            Err(e) => {
                let msg = e.to_string();
                errors.push(ScanError {
                    path: dir.to_string_lossy().to_string(),
                    message: msg.clone(),
                });
                set_status(status, |s| {
                    s.errors.push(ScanError {
                        path: dir.to_string_lossy().to_string(),
                        message: msg,
                    });
                });
                continue;
            }
        };

        // Collect + sort deterministically (case-insensitive by name).
        let mut children: Vec<(PathBuf, String, fs::Metadata)> = Vec::new();
        for item in read_dir {
            match item {
                Ok(entry) => {
                    let path = entry.path();
                    let name = entry.file_name().to_string_lossy().to_string();
                    match fs::symlink_metadata(&path) {
                        Ok(md) => {
                            if md.file_type().is_symlink() {
                                // Never follow symlinks.
                                continue;
                            }
                            children.push((path, name, md));
                        }
                        Err(e) => {
                            errors.push(ScanError {
                                path: path.to_string_lossy().to_string(),
                                message: e.to_string(),
                            });
                        }
                    }
                }
                Err(e) => {
                    errors.push(ScanError {
                        path: dir.to_string_lossy().to_string(),
                        message: e.to_string(),
                    });
                }
            }
        }
        children.sort_by(|a, b| {
            a.1.to_lowercase()
                .cmp(&b.1.to_lowercase())
                .then_with(|| a.1.cmp(&b.1))
        });

        let mut child_dirs: Vec<(PathBuf, i64, String)> = Vec::new();
        for (path, name, md) in children {
            if cancel.load(Ordering::Relaxed) {
                cancelled = true;
                break 'walk;
            }
            if entry_count >= MAX_ENTRIES {
                capped = true;
                break 'walk;
            }
            let relative = if rel_prefix.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", rel_prefix, name)
            };
            let abs = path.to_string_lossy().to_string();
            let cur_path_string = abs.clone();
            let modified_at = md
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64);
            let is_dir = md.is_dir();

            // Skip tool/VCS/dependency internals so they never pollute the index.
            // The scan root itself is inserted before the walk starts, so it is
            // never affected even when its own name matches a noise entry.
            if is_dir && is_noise_dir(&name) {
                continue;
            }
            if !is_dir && is_noise_file(&name) {
                continue;
            }

            let new_entry = if is_dir {
                NewEntry {
                    parent_id: Some(parent_id),
                    name: name.clone(),
                    relative_path: relative.clone(),
                    absolute_path: abs,
                    extension: None,
                    entry_type: "folder".to_string(),
                    file_size: None,
                    modified_at,
                    last_scanned_at: now,
                }
            } else {
                let extension = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_lowercase());
                NewEntry {
                    parent_id: Some(parent_id),
                    name: name.clone(),
                    relative_path: relative.clone(),
                    absolute_path: abs,
                    extension,
                    entry_type: "file".to_string(),
                    file_size: Some(md.len() as i64),
                    modified_at,
                    last_scanned_at: now,
                }
            };

            let new_id = match insert_entry_conn(conn, &new_entry) {
                Ok(id) => id,
                Err(e) => {
                    let msg = format!("Could not insert '{}': {}", relative, e);
                    set_error_status(status, root_abs, &msg);
                    return Err(msg);
                }
            };
            entry_count += 1;
            if is_dir {
                folders += 1;
                child_dirs.push((path, new_id, relative));
            } else {
                files += 1;
            }

            since_update += 1;
            if since_update >= 50 {
                since_update = 0;
                set_status(status, |s| {
                    s.folders = folders;
                    s.files = files;
                    s.current_path = Some(cur_path_string.clone());
                });
            }
        }
        // Push child dirs in reverse so the first alphabetically is processed next.
        for job in child_dirs.into_iter().rev() {
            stack.push(job);
        }
    }

    if cancelled {
        set_status(status, |s| {
            s.state = ScanState::Cancelled;
            s.current_path = None;
            s.message = Some("Scan cancelled.".to_string());
        });
        return Err("Scan cancelled".to_string());
    }
    if capped {
        let message = format!(
            "Entry limit of {} reached; some files and folders were skipped.",
            MAX_ENTRIES
        );
        errors.push(ScanError {
            path: root_abs.to_string(),
            message: message.clone(),
        });
        set_status(status, |s| {
            s.errors.push(ScanError {
                path: root_abs.to_string(),
                message,
            });
        });
    }

    let summary = ScanSummary {
        root_path: root_abs.to_string(),
        root_name,
        folders,
        files,
        regions: 0, // filled in after world generation
        duration_ms: 0,
        errors,
    };
    Ok(ScanOutcome {
        summary,
        root_entry_id,
    })
}

/// Full scan pipeline: clear old index, scan, generate world — all inside one
/// SQLite transaction. On cancellation or any error the transaction rolls back,
/// preserving the previous index and world. Marks `ScanStatus` `Done` only
/// after the transaction commits successfully.
pub fn perform_scan(
    db: &Db,
    root_path: &str,
    status: &Arc<Mutex<ScanStatus>>,
    cancel: &Arc<AtomicBool>,
) -> Result<ScanSummary, String> {
    let started = Instant::now();
    let (root, root_abs) = match prepare_root(root_path) {
        Ok(v) => v,
        Err(e) => {
            set_error_status(status, root_path, &e);
            return Err(e);
        }
    };

    set_status(status, |s| {
        s.state = ScanState::Scanning;
        s.root_path = Some(root_abs.clone());
        s.folders = 0;
        s.files = 0;
        s.current_path = Some(root_abs.clone());
        s.errors.clear();
        s.message = Some("Scanning folder...".to_string());
    });

    let internal_abs = root.to_string_lossy().to_string();
    let result = db.with_connection_mut(|conn| -> Result<(ScanOutcome, u32), String> {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Could not start scan transaction: {}", e))?;
        db::clear_all_conn(&tx)?;
        let outcome = scan_into(&tx, &root, &internal_abs, status, cancel)?;
        let regions = world::generate_world_into(
            &tx,
            &internal_abs,
            &outcome.summary.root_name,
            outcome.root_entry_id,
        )?;
        tx.commit()
            .map_err(|e| format!("Could not save scan results: {}", e))?;
        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)");
        Ok((outcome, regions))
    });

    match result {
        Ok((mut outcome, regions)) => {
            outcome.summary.regions = regions;
            outcome.summary.duration_ms = started.elapsed().as_millis() as u64;
            let summary = outcome.summary;
            set_status(status, |s| {
                s.state = ScanState::Done;
                s.folders = summary.folders;
                s.files = summary.files;
                s.current_path = None;
                s.message = Some(format!(
                    "Indexed {} folders and {} files.",
                    summary.folders, summary.files
                ));
            });
            Ok(summary)
        }
        Err(e) => {
            let already_cancelled = status
                .lock()
                .map(|s| s.state == ScanState::Cancelled)
                .unwrap_or(false);
            if !already_cancelled {
                set_error_status(status, &root_abs, &e);
            }
            Err(e)
        }
    }
}

/// Scan only (no world generation), in its own transaction. Convenience
/// wrapper used by tests and tools.
pub fn scan_root(
    db: &Db,
    root_path: &str,
    status: &Arc<Mutex<ScanStatus>>,
    cancel: &Arc<AtomicBool>,
) -> Result<ScanOutcome, String> {
    let started = Instant::now();
    let (root, root_abs) = match prepare_root(root_path) {
        Ok(v) => v,
        Err(e) => {
            set_error_status(status, root_path, &e);
            return Err(e);
        }
    };
    let internal_abs = root.to_string_lossy().to_string();
    let result = db.with_connection_mut(|conn| -> Result<ScanOutcome, String> {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Could not start scan transaction: {}", e))?;
        let outcome = scan_into(&tx, &root, &internal_abs, status, cancel)?;
        tx.commit()
            .map_err(|e| format!("Could not save scan results: {}", e))?;
        Ok(outcome)
    });
    match result {
        Ok(mut outcome) => {
            outcome.summary.duration_ms = started.elapsed().as_millis() as u64;
            set_status(status, |s| {
                s.state = ScanState::Done;
                s.folders = outcome.summary.folders;
                s.files = outcome.summary.files;
                s.current_path = None;
                s.message = Some(format!(
                    "Indexed {} folders and {} files.",
                    outcome.summary.folders, outcome.summary.files
                ));
            });
            Ok(outcome)
        }
        Err(e) => {
            let already_cancelled = status
                .lock()
                .map(|s| s.state == ScanState::Cancelled)
                .unwrap_or(false);
            if !already_cancelled {
                set_error_status(status, &root_abs, &e);
            }
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noise_dirs_are_matched_case_insensitively() {
        assert!(is_noise_dir(".git"));
        assert!(is_noise_dir("node_modules"));
        assert!(is_noise_dir("NODE_MODULES"));
        assert!(is_noise_dir("__pycache__"));
        assert!(is_noise_dir("Site-Packages"));
        assert!(is_noise_dir(".cloud-attachments"));
        // Non-noise directories with similar names must be kept.
        assert!(!is_noise_dir("git"));
        assert!(!is_noise_dir("distribute"));
        assert!(!is_noise_dir("building"));
        assert!(!is_noise_dir("Textbooks"));
        assert!(!is_noise_dir(""));
    }

    #[test]
    fn noise_files_are_matched_case_insensitively() {
        assert!(is_noise_file(".DS_Store"));
        assert!(is_noise_file("Thumbs.db"));
        assert!(is_noise_file("thumbs.DB"));
        assert!(!is_noise_file("notes.txt"));
        assert!(!is_noise_file("ds_store"));
    }

    #[test]
    fn scan_skips_noise_dirs_and_noise_files() {
        let nanos = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let root = std::env::temp_dir().join(format!(
            "filequest_noise_{}_{}",
            std::process::id(),
            nanos
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("Notes")).unwrap();
        fs::create_dir_all(root.join(".git").join("objects")).unwrap();
        fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
        fs::create_dir_all(root.join("__pycache__")).unwrap();
        fs::write(root.join("Notes").join("a.md"), "real note").unwrap();
        fs::write(root.join(".git").join("config"), "git config").unwrap();
        fs::write(root.join(".git").join("objects").join("obj"), "obj").unwrap();
        fs::write(
            root.join("node_modules").join("pkg").join("index.js"),
            "js",
        )
        .unwrap();
        fs::write(root.join("__pycache__").join("a.pyc"), "pyc").unwrap();
        fs::write(root.join(".DS_Store"), "junk").unwrap();
        fs::write(root.join("Thumbs.db"), "junk").unwrap();

        let db_path = root.with_extension("db");
        let _ = fs::remove_file(&db_path);
        let db = Db::open(&db_path).unwrap();
        let status = Arc::new(Mutex::new(ScanStatus::default()));
        let cancel = Arc::new(AtomicBool::new(false));
        let outcome = scan_root(&db, &root.to_string_lossy(), &status, &cancel).unwrap();

        // Root + Notes folder = 2 folders, only Notes/a.md = 1 file.
        assert_eq!(outcome.summary.files, 1, "noise files must be skipped");
        assert_eq!(outcome.summary.folders, 2, "noise dirs must be skipped");

        let all = db
            .with_connection_mut(|conn| {
                let mut stmt = conn
                    .prepare("SELECT relative_path FROM filesystem_entries ORDER BY relative_path")
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map([], |row| row.get::<_, String>(0))
                    .map_err(|e| e.to_string())?;
                let mut out = Vec::new();
                for r in rows {
                    out.push(r.map_err(|e| e.to_string())?);
                }
                Ok(out)
            })
            .unwrap();
        assert!(all.iter().any(|p| p == "Notes/a.md"));
        assert!(
            !all.iter()
                .any(|p| p.contains(".git") || p.contains("node_modules") || p.contains("__pycache__")),
            "noise dirs leaked into the index: {:?}",
            all
        );
        assert!(!all.iter().any(|p| p.ends_with(".DS_Store") || p.ends_with("Thumbs.db")));

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_file(&db_path);
        let _ = fs::remove_file(db_path.with_extension("db-wal"));
        let _ = fs::remove_file(db_path.with_extension("db-shm"));
    }

    #[test]
    fn scan_root_named_like_noise_dir_is_still_indexed() {
        let nanos = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let root = std::env::temp_dir().join(format!(
            "filequest_noiseroot_{}_{}",
            std::process::id(),
            nanos
        ));
        let root = root.join("target");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("keep.md"), "keep me").unwrap();

        let db_path = root.with_extension("db");
        let _ = fs::remove_file(&db_path);
        let db = Db::open(&db_path).unwrap();
        let status = Arc::new(Mutex::new(ScanStatus::default()));
        let cancel = Arc::new(AtomicBool::new(false));
        let outcome = scan_root(&db, &root.to_string_lossy(), &status, &cancel).unwrap();
        assert_eq!(outcome.summary.files, 1);
        assert_eq!(outcome.summary.root_name, "target");

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_file(&db_path);
    }
}
