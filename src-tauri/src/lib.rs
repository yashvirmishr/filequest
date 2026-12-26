//! FileQuest backend crate.

pub mod ai;
pub mod chunk;
pub mod commands;
pub mod content;
pub mod db;
pub mod extract;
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
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let db_path = db::resolve_db_path(app.handle());
            let db = Db::open(&db_path)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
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
                let indexed: i64 = conn
                    .query_row("SELECT COUNT(*) FROM document_content", [], |r| r.get(0))
                    .unwrap_or(0);
                let classified: i64 = conn
                    .query_row("SELECT COUNT(*) FROM document_classifications", [], |r| r.get(0))
                    .unwrap_or(0);
                drop(conn);
                if indexed > 0 && classified > 0 {
                    return;
                }
                let state = boot_handle.state::<AppState>();
                commands::spawn_content_index(&state);
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::select_root_directory,
            commands::scan_directory,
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
            commands::ask_assistant,
            commands::get_player_state,
            commands::save_player_state,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FileQuest");
}
