//! FileQuest backend crate.

pub mod ai;
pub mod chunk;
pub mod commands;
pub mod content;
pub mod db;
pub mod extract;
/// Google Drive + Classroom linking — experimental spike.
pub mod google;
pub mod knowledge;
pub mod models;
pub mod scanner;
pub mod world;

use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use tauri::Manager;

use crate::db::Db;
use crate::models::{ContentStatus, ScanStatus};

/// Shared application state managed by Tauri.
pub struct AppState {
    pub db: Arc<Db>,
    pub scan_status: Arc<Mutex<ScanStatus>>,
    pub cancel_flag: Arc<AtomicBool>,
    /// True while a scan is running; guards against concurrent scans.
    pub scan_running: Arc<AtomicBool>,
    /// Content indexing job state (v0.2.0).
    pub content_status: Arc<Mutex<ContentStatus>>,
    pub content_cancel: Arc<AtomicBool>,
    pub content_running: Arc<AtomicBool>,
    /// Vector-embedding index job state (v0.2.0 completion).
    pub embedding_status: Arc<Mutex<crate::models::EmbeddingStatus>>,
    pub embedding_cancel: Arc<AtomicBool>,
    pub embedding_running: Arc<AtomicBool>,
}

impl AppState {
    pub fn new(db: Db) -> Self {
        AppState {
            db: Arc::new(db),
            scan_status: Arc::new(Mutex::new(ScanStatus::default())),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            scan_running: Arc::new(AtomicBool::new(false)),
            content_status: Arc::new(Mutex::new(ContentStatus::default())),
            content_cancel: Arc::new(AtomicBool::new(false)),
            content_running: Arc::new(AtomicBool::new(false)),
            embedding_status: Arc::new(Mutex::new(crate::models::EmbeddingStatus::default())),
            embedding_cancel: Arc::new(AtomicBool::new(false)),
            embedding_running: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let db_path = db::resolve_db_path(app.handle());
            let db = Db::open(&db_path).map_err(std::io::Error::other)?;
            app.manage(AppState::new(db));

            // v0.2.0: for worlds indexed before content intelligence existed, resume the
            // background content index automatically (incremental: unchanged files are skipped).
            let db_path_boot = db_path.clone();
            let boot_handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                let conn = match rusqlite::Connection::open(&db_path_boot) {
                    Ok(c) => c,
                    Err(_) => return,
                };
                let has_root: Option<String> = conn
                    .query_row(
                        "SELECT value FROM app_state WHERE key = 'root_path'",
                        [],
                        |r| r.get(0),
                    )
                    .ok();
                if has_root.is_none() {
                    return;
                }
                let cleanup_done: Option<String> = conn
                    .query_row(
                        "SELECT value FROM app_state WHERE key = 'scanner_cleanup_version'",
                        [],
                        |r| r.get(0),
                    )
                    .ok();
                let indexed: i64 = conn
                    .query_row("SELECT COUNT(*) FROM document_content", [], |r| r.get(0))
                    .unwrap_or(0);
                let classified: i64 = conn
                    .query_row("SELECT COUNT(*) FROM document_classifications", [], |r| {
                        r.get(0)
                    })
                    .unwrap_or(0);
                let content_ver: Option<i64> = conn
                    .query_row(
                        "SELECT value FROM app_state WHERE key = 'content_index_version'",
                        [],
                        |r| r.get::<_, String>(0),
                    )
                    .ok()
                    .and_then(|v| v.parse::<i64>().ok());
                drop(conn);
                let state = boot_handle.state::<AppState>();
                // Idempotent overlay sync (keeps Archivist / cabinets / study desks current and repairs overlaps).
                let _ = crate::world::sync_overlay_db(&state.db);

                // One-time cleanup after the scanner started skipping noise
                // directories (.git, node_modules, ...), so old indexes lose
                // that clutter. It runs incrementally: entry ids, region ids
                // and the saved player state stay intact, and only vanished
                // entries are removed. Runs in the background, never the UI.
                if cleanup_done.as_deref() != Some("1")
                    && !state
                        .scan_running
                        .swap(true, std::sync::atomic::Ordering::SeqCst)
                {
                    let db = state.db.clone();
                    let status = state.scan_status.clone();
                    let cancel = state.cancel_flag.clone();
                    let ok = scanner::perform_incremental_scan(&db, &status, &cancel).is_ok();
                    state
                        .scan_running
                        .store(false, std::sync::atomic::Ordering::SeqCst);
                    if ok {
                        let _ = db.set_state("scanner_cleanup_version", "1");
                    }
                    commands::spawn_content_index(&state);
                    return;
                }

                let stale_algorithm = content_ver != Some(content::CONTENT_INDEX_VERSION);
                if indexed > 0 && classified > 0 && !stale_algorithm {
                    return;
                }
                commands::spawn_content_index(&state);
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::select_root_directory,
            commands::scan_directory,
            commands::rescan_directory,
            commands::get_scan_status,
            commands::cancel_scan,
            commands::get_directory_tree,
            commands::get_file_metadata,
            commands::open_file,
            commands::reveal_file,
            commands::search_files,
            commands::get_world_state,
            commands::get_region,
            commands::clear_index,
            commands::get_last_root,
            commands::get_file_preview,
            commands::search_content,
            commands::start_content_index,
            commands::cancel_content_index,
            commands::get_content_status,
            commands::get_ai_status,
            commands::set_ai_config,
            commands::test_ai_connection,
            commands::delete_ai_data,
            commands::get_document_insight,
            commands::summarize_file,
            commands::get_related_files,
            commands::semantic_search,
            commands::get_virtual_collections,
            commands::get_player_state,
            commands::save_player_state,
            commands::ask_assistant_turn,
            commands::get_assistant_history,
            commands::clear_assistant_history,
            commands::find_duplicates,
            commands::get_embedding_status,
            commands::start_embedding_index,
            commands::cancel_embedding_index,
            commands::list_study_items,
            commands::set_study_item,
            commands::remove_study_item,
            commands::mark_file_found,
            commands::get_knowledge_journal,
            commands::record_recall,
            commands::get_topic_progress,
            commands::get_knowledge_display,
            commands::create_note,
            google::google_link_status,
            google::google_connect,
            google::google_disconnect,
            google::google_classroom_courses,
            google::google_course_materials,
            google::google_drive_files,
            google::google_import_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FileQuest");
}
