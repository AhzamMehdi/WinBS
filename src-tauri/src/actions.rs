//! Starting an installed app's own uninstaller. Moving to the Recycle Bin and deleting
//! live in `removal.rs`, startup toggles in `startup.rs` and junk cleaning in `clean.rs`.

use crate::apps;
use crate::error::{AppError, AppResult};
use crate::safety::SafetyLevel;

/// Start an installed app's own uninstaller. The app is looked up again by id, so the UI
/// can't make this run anything else. Windows asks for permission if the uninstaller needs it.
pub fn uninstall(id: &str) -> AppResult<()> {
    let app = apps::list().into_iter().find(|a| a.id == id).ok_or_else(|| AppError::NotFound("That app is no longer installed. Refresh the list.".into()))?;
    if app.safety.level == SafetyLevel::Protected {
        return Err(AppError::InvalidInput(format!("WinBS won't uninstall this. {}", app.safety.reason)));
    }
    let command = app.uninstall_command.clone().filter(|c| !c.trim().is_empty()).ok_or_else(|| AppError::InvalidInput("This app has no uninstaller registered.".into()))?;
    let (exe, args) = split_command(&command);
    tracing::info!(name = %app.name, "starting uninstaller");
    run_elevatable(&exe, &args)
}

/// Split a registry command line into the program and the rest.
fn split_command(command: &str) -> (String, String) {
    let exe = crate::startup::executable_of(command, |p| p.is_file()).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    #[cfg(windows)]
    let full = crate::winreg::expand_env(command.trim());
    #[cfg(not(windows))]
    let full = command.trim().to_string();
    let rest = if let Some(q) = full.strip_prefix('"') {
        q.find('"').map(|i| q[i + 1..].to_string()).unwrap_or_default()
    } else if let Some(i) = full.to_lowercase().find(&exe.to_lowercase()).filter(|_| !exe.is_empty()) {
        full[i + exe.len()..].to_string()
    } else {
        full.split_once(' ').map(|(_, r)| r.to_string()).unwrap_or_default()
    };
    let exe = if exe.is_empty() { full.split_whitespace().next().unwrap_or("").to_string() } else { exe };
    (exe, rest.trim().to_string())
}

#[cfg(windows)]
fn run_elevatable(exe: &str, args: &str) -> AppResult<()> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (verb, file, params) = (w("open"), w(exe), w(args));
    // SAFETY: valid NUL-terminated strings; null optional params.
    let rc = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), params.as_ptr(), std::ptr::null(), SW_SHOWNORMAL) } as isize;
    if rc <= 32 {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() == Some(1223) {
            return Err(AppError::InvalidInput("The uninstaller didn't start because permission was declined.".into()));
        }
        return Err(AppError::InvalidInput(format!("The uninstaller couldn't be started: {err}")));
    }
    Ok(())
}

#[cfg(not(windows))]
fn run_elevatable(_exe: &str, _args: &str) -> AppResult<()> {
    Err(AppError::InvalidInput("Only available on Windows.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_uninstall_commands() {
        assert_eq!(split_command(r#""C:\Program Files\App\unins000.exe" /SILENT"#), (r"C:\Program Files\App\unins000.exe".into(), "/SILENT".into()));
        assert_eq!(split_command("MsiExec.exe /X{1234-ABCD}").1, "/X{1234-ABCD}");
    }
}
