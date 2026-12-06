//! Updates for signed-in VORP users. The update server answers only with a VORP token,
//! so signed-out copies keep working but don't update. Packages are verified against the
//! public key in tauri.conf.json before anything is installed.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::error::{AppError, AppResult};
use crate::vorp::VorpState;

#[derive(Default)]
pub struct UpdateState(Mutex<Option<Update>>);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub notes: String,
}

fn failed(e: impl std::fmt::Display) -> AppError {
    let msg = e.to_string();
    if msg.contains("401") {
        AppError::SignedOut
    } else {
        tracing::warn!(error = %msg, "update check failed");
        AppError::Vorp("Couldn't check for updates. Try again later.".into())
    }
}

/// Ask the update server for a newer version. None = up to date.
#[tauri::command]
pub async fn check_update(app: AppHandle, vorp: State<'_, VorpState>, pending: State<'_, UpdateState>) -> AppResult<Option<UpdateInfo>> {
    let token = vorp.token().ok_or(AppError::SignedOut)?;
    let updater = app.updater_builder().header("Authorization", format!("Bearer {token}")).map_err(failed)?.build().map_err(failed)?;
    let update = updater.check().await.map_err(failed)?;
    let info = update.as_ref().map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone().unwrap_or_default() });
    if let Some(i) = &info {
        tracing::info!(version = %i.version, "update available");
    }
    *pending.0.lock().map_err(|_| AppError::Internal("lock poisoned".into()))? = update;
    Ok(info)
}

/// Download, verify and install the update found by `check_update`, then restart.
#[tauri::command]
pub async fn install_update(app: AppHandle, pending: State<'_, UpdateState>) -> AppResult<()> {
    let update = pending.0.lock().map_err(|_| AppError::Internal("lock poisoned".into()))?.take().ok_or_else(|| AppError::InvalidInput("Check for updates first.".into()))?;
    tracing::info!(version = %update.version, "installing update");
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| AppError::Vorp(format!("The update couldn't be installed: {e}")))?;
    app.restart();
}
