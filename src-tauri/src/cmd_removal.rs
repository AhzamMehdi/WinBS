//! Commands for safe removal: the only commands that change the user's files. They take
//! entry ids from a saved scan; `removal` re-plans and re-checks everything itself.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{State, WebviewWindow};

use crate::commands::{AppState, blocking};
use crate::db;
use crate::error::{AppError, AppResult};
use crate::removal::{self, LogEntry, RemovalMode, RemovalPlan, RemovalReport};
use crate::safety;

fn ensure_idle(state: &AppState) -> AppResult<()> {
    if state.scan_running() {
        return Err(AppError::ScanInProgress);
    }
    if state.removal_busy.load(Ordering::SeqCst) {
        return Err(AppError::InvalidInput("Another removal is still running.".into()));
    }
    Ok(())
}

/// What removing these entries would do, item by item. Changes nothing.
#[tauri::command]
pub async fn plan_removal(state: State<'_, AppState>, entry_ids: Vec<i64>) -> AppResult<RemovalPlan> {
    ensure_idle(&state)?;
    let db_path = state.db_path.clone();
    blocking(move || removal::plan(&db::open(&db_path)?, &entry_ids, &safety::classify)).await
}

/// Check the entries again and remove those that pass: to the Recycle Bin, or permanently.
#[tauri::command]
pub async fn remove_entries(
    state: State<'_, AppState>,
    window: WebviewWindow,
    entry_ids: Vec<i64>,
    mode: RemovalMode,
    acknowledge_review: bool,
) -> AppResult<RemovalReport> {
    if state.scan_running() {
        return Err(AppError::ScanInProgress);
    }
    if state.removal_busy.swap(true, Ordering::SeqCst) {
        return Err(AppError::InvalidInput("Another removal is still running.".into()));
    }
    // Cleared on every exit, including if this command's future is dropped.
    let _busy = BusyGuard(state.removal_busy.clone());
    let db_path = state.db_path.clone();
    #[cfg(windows)]
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let _ = &window;

    blocking(move || {
        let run = move || -> AppResult<RemovalReport> {
            let mut conn = db::open(&db_path)?;
            #[cfg(windows)]
            let recycle = removal::RecycleBin { owner };
            let remover: &dyn removal::Remover = match mode {
                RemovalMode::Permanent => &removal::Permanent,
                #[cfg(windows)]
                RemovalMode::Recycle => &recycle,
                #[cfg(not(windows))]
                RemovalMode::Recycle => return Err(AppError::InvalidInput("The Recycle Bin is only available on Windows.".into())),
            };
            let report = removal::execute(&mut conn, &entry_ids, acknowledge_review, &safety::classify, remover)?;
            tracing::info!(
                mode = ?report.mode,
                items = report.results.len(),
                bytes_freed = report.bytes_freed,
                "removal finished"
            );
            Ok(report)
        };
        #[cfg(windows)]
        return removal::with_sta(run)?;
        #[cfg(not(windows))]
        run()
    })
    .await
}

struct BusyGuard(Arc<AtomicBool>);

impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Recent removals, newest first.
#[tauri::command]
pub async fn get_removal_log(state: State<'_, AppState>, limit: u64) -> AppResult<Vec<LogEntry>> {
    let db_path = state.db_path.clone();
    let limit = limit.clamp(1, 5_000);
    blocking(move || removal::recent_log(&db::open(&db_path)?, limit)).await
}
