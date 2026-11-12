mod categories;
mod commands;
mod db;
mod error;
mod model;
mod platform;
mod scan;

use std::sync::{Arc, Mutex};

use tauri::Manager;
use tracing_subscriber::EnvFilter;

fn init_logging(log_dir: Option<std::path::PathBuf>) {
    let filter = EnvFilter::try_from_env("WINBS_LOG").unwrap_or_else(|_| EnvFilter::new("info"));
    let builder = tracing_subscriber::fmt().with_env_filter(filter).with_target(false).with_thread_names(true);

    let file = log_dir.and_then(|dir| {
        std::fs::create_dir_all(&dir).ok()?;
        std::fs::OpenOptions::new().create(true).append(true).open(dir.join("winbs.log")).ok()
    });
    let result = match file {
        Some(f) => builder.with_ansi(false).with_writer(Mutex::new(f)).try_init(),
        None => builder.try_init(),
    };
    if let Err(e) = result {
        eprintln!("logging already initialised: {e}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            init_logging(app.path().app_log_dir().ok());
            let data_dir = app.path().app_data_dir()?;
            let db_path = data_dir.join("winbs.sqlite");
            db::init(&db_path)?;
            let elevated = platform::is_elevated();
            tracing::info!(db = %db_path.display(), elevated, version = env!("CARGO_PKG_VERSION"), "WinBS started");
            app.manage(commands::AppState { db_path, elevated, active: Arc::new(Mutex::new(None)) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_system_info,
            commands::list_drives,
            commands::list_scans,
            commands::get_scan,
            commands::start_scan,
            commands::cancel_scan,
            commands::get_active_scan,
            commands::get_tree,
            commands::get_children,
            commands::get_entry_details,
            commands::search_entries,
        ])
        .run(tauri::generate_context!())
        .expect("error while running WinBS");
}
