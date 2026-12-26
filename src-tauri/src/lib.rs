//! FileQuest backend crate.

pub mod commands;
pub mod db;
pub mod models;
pub mod scanner;
pub mod world;

use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use tauri::Manager;

use crate::db::Db;
use crate::models::ScanStatus;

/// Shared application state managed by Tauri.
pub struct AppState {
    pub db: Arc<Db>,
    pub scan_status: Arc<Mutex<ScanStatus>>,
    pub cancel_flag: Arc<AtomicBool>,
    /// True while a scan is running; guards against concurrent scans.
    pub scan_running: Arc<AtomicBool>,
}

impl AppState {
    pub fn new(db: Db) -> Self {
        AppState {
            db: Arc::new(db),
            scan_status: Arc::new(Mutex::new(ScanStatus::default())),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            scan_running: Arc::new(AtomicBool::new(false)),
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running FileQuest");
}
