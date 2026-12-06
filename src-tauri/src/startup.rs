//! Programs that start with Windows (registry Run keys and Startup folders), with the
//! enabled/disabled state Task Manager stores under `StartupApproved`. `set_enabled`
//! flips that state exactly as Task Manager does, so it is fully reversible: the Run
//! entry or shortcut itself is never touched.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::apps::AppSafety;
use crate::safety::SafetyLevel;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    /// File description when available, else the entry name.
    pub name: String,
    pub entry_name: String,
    pub command: String,
    pub target_path: Option<String>,
    pub target_exists: bool,
    pub publisher: Option<String>,
    /// None for RunOnce entries, which have no enabled state.
    pub enabled: Option<bool>,
    pub scope: String,
    pub source: String,
    pub location: String,
    pub safety: AppSafety,
    /// Where the enabled state lives: (all users?, StartupApproved subkey, value name).
    #[serde(skip)]
    pub approval: Option<(bool, &'static str, String)>,
}

/// Find the executable in a command line such as `"C:\a b\x.exe" --flag` or `C:\a b\x.exe -y`.
pub fn executable_of(command: &str, exists: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    #[cfg(windows)]
    let cmd = crate::winreg::expand_env(command.trim());
    #[cfg(not(windows))]
    let cmd = command.trim().to_string();
    if let Some(rest) = cmd.strip_prefix('"') {
        return rest.find('"').map(|end| PathBuf::from(&rest[..end]));
    }
    // Unquoted: try progressively longer prefixes at spaces.
    let mut candidates: Vec<&str> = cmd.match_indices(' ').map(|(i, _)| &cmd[..i]).collect();
    candidates.push(&cmd);
    for c in &candidates {
        let p = Path::new(c);
        if exists(p) {
            return Some(p.to_path_buf());
        }
        let with_exe = PathBuf::from(format!("{c}.exe"));
        if exists(&with_exe) {
            return Some(with_exe);
        }
    }
    candidates.first().map(PathBuf::from).filter(|p| !p.as_os_str().is_empty())
}

/// Target path and arguments from a .lnk file (MS-SHLLINK), without COM.
pub fn parse_lnk(data: &[u8]) -> Option<(String, Option<String>)> {
    let u16_at = |o: usize| data.get(o..o + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize);
    let u32_at = |o: usize| data.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    if u32_at(0)? != 0x4C {
        return None;
    }
    let flags = u32_at(0x14)?;
    let unicode = flags & 0x80 != 0;
    let mut pos = 0x4C;
    if flags & 0x1 != 0 {
        pos += 2 + u16_at(pos)?;
    }
    let mut target = None;
    if flags & 0x2 != 0 {
        let start = pos;
        let size = u32_at(start)?;
        let header_size = u32_at(start + 4)?;
        let info_flags = u32_at(start + 8)?;
        if info_flags & 1 != 0 {
            let cstr = |o: usize| -> Option<String> {
                let bytes = data.get(o..)?;
                let end = bytes.iter().position(|&b| b == 0)?;
                Some(bytes[..end].iter().map(|&b| b as char).collect())
            };
            let wstr = |o: usize| -> Option<String> {
                let units: Vec<u16> = data.get(o..)?.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&c| c != 0).collect();
                Some(String::from_utf16_lossy(&units))
            };
            let base = if header_size >= 0x24 {
                wstr(start + u32_at(start + 0x1C)?)
            } else {
                cstr(start + u32_at(start + 0x10)?)
            };
            let suffix = if header_size >= 0x24 { wstr(start + u32_at(start + 0x20)?) } else { cstr(start + u32_at(start + 0x18)?) };
            target = base.map(|b| format!("{b}{}", suffix.unwrap_or_default()));
        }
        pos = start + size;
    }
    // StringData: name, relative path, working dir, arguments, icon location.
    let mut args = None;
    for (bit, is_args) in [(0x4, false), (0x8, false), (0x10, false), (0x20, true), (0x40, false)] {
        if flags & bit == 0 {
            continue;
        }
        let count = u16_at(pos)?;
        pos += 2;
        let bytes = if unicode { count * 2 } else { count };
        let raw = data.get(pos..pos + bytes)?;
        if is_args {
            let s = if unicode {
                String::from_utf16_lossy(&raw.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>())
            } else {
                raw.iter().map(|&b| b as char).collect()
            };
            args = Some(s).filter(|s| !s.is_empty());
        }
        pos += bytes;
    }
    target.filter(|t| !t.is_empty()).map(|t| (t, args))
}

fn classify(name: &str, publisher: Option<&str>, target: Option<&Path>, exists: bool) -> AppSafety {
    let s = |level, reason: &str| AppSafety { level, reason: reason.to_string() };
    let n = name.to_lowercase();
    let p = publisher.unwrap_or("").to_lowercase();
    let t = target.map(|t| t.to_string_lossy().to_lowercase()).unwrap_or_default();
    let windows = crate::safety::known().windows.clone();
    if !windows.is_empty() && t.starts_with(&format!("{windows}\\")) {
        return s(SafetyLevel::Protected, "A Windows component. It should keep starting with Windows.");
    }
    let security = ["defender", "security", "antivirus", "avast", "avg", "bitdefender", "eset", "kaspersky", "mcafee", "norton", "malwarebytes"];
    if security.iter().any(|w| n.contains(w) || p.contains(w) || t.contains(w)) {
        return s(SafetyLevel::Protected, "Security software. Keep it starting with Windows so protection stays on.");
    }
    let hardware = ["nvidia", "realtek", "intel", "advanced micro devices", "amd", "synaptics", "elan", "logitech", "dolby", "qualcomm"];
    if hardware.iter().any(|w| p.starts_with(w)) {
        return s(SafetyLevel::Review, "A hardware utility. Disabling it can turn off device features such as audio controls or touchpad gestures.");
    }
    if target.is_some() && !exists {
        return s(SafetyLevel::Review, "The program it starts was not found. It may be left over from an app that was uninstalled.");
    }
    s(SafetyLevel::Safe, "Disabling a startup app is reversible. The app still works; it just won't start automatically.")
}

#[cfg(windows)]
fn version_strings(path: &Path) -> (Option<String>, Option<String>) {
    use windows_sys::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};

    use crate::winreg::wide;
    let w = wide(&path.to_string_lossy());
    let mut handle = 0u32;
    // SAFETY: valid path string.
    let size = unsafe { GetFileVersionInfoSizeW(w.as_ptr(), &mut handle) };
    if size == 0 {
        return (None, None);
    }
    let mut buf = vec![0u8; size as usize];
    // SAFETY: buffer of `size` bytes.
    if unsafe { GetFileVersionInfoW(w.as_ptr(), 0, size, buf.as_mut_ptr().cast()) } == 0 {
        return (None, None);
    }
    let query = |sub: &str| -> Option<(*const u8, u32)> {
        let sw = wide(sub);
        let mut ptr: *mut core::ffi::c_void = std::ptr::null_mut();
        let mut len = 0u32;
        // SAFETY: buf holds the version block for the lifetime of this closure.
        let ok = unsafe { VerQueryValueW(buf.as_ptr().cast(), sw.as_ptr(), &mut ptr, &mut len) } != 0;
        (ok && !ptr.is_null() && len > 0).then_some((ptr as *const u8, len))
    };
    let mut langs = vec!["040904b0".to_string(), "040904e4".to_string()];
    if let Some((ptr, len)) = query(r"\VarFileInfo\Translation") {
        // SAFETY: the block contains `len` bytes of (lang, codepage) u16 pairs.
        let slice = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
        for pair in slice.chunks_exact(4) {
            let lang = u16::from_le_bytes([pair[0], pair[1]]);
            let cp = u16::from_le_bytes([pair[2], pair[3]]);
            langs.insert(0, format!("{lang:04x}{cp:04x}"));
        }
    }
    let string = |field: &str| -> Option<String> {
        for l in &langs {
            if let Some((ptr, len)) = query(&format!(r"\StringFileInfo\{l}\{field}")) {
                // SAFETY: `len` UTF-16 units including the terminator.
                let units = unsafe { std::slice::from_raw_parts(ptr as *const u16, len as usize) };
                // Some files report a length past the terminator; stop at the first NUL.
                let end = units.iter().position(|&c| c == 0).unwrap_or(units.len());
                let s = String::from_utf16_lossy(&units[..end]).trim().to_string();
                if !s.is_empty() {
                    return Some(s);
                }
            }
        }
        None
    };
    (string("CompanyName"), string("FileDescription"))
}

#[cfg(windows)]
pub fn list() -> Vec<StartupItem> {
    use crate::winreg::{Hive, Key, Value, View};

    const RUN: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
    const RUN_ONCE: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce";
    const APPROVED: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved";

    let approved = |hive: Hive, sub: &str, name: &str| -> Option<bool> {
        let key = Key::open(hive, &format!(r"{APPROVED}\{sub}"), View::Native)?;
        let data = key.binary(name)?;
        Some(data.first().is_none_or(|b| b & 1 == 0))
    };
    let mut items = Vec::new();
    let mut push = |entry_name: String,
                    command: String,
                    target: Option<PathBuf>,
                    enabled: Option<bool>,
                    scope: &str,
                    source: &str,
                    location: String,
                    approval: Option<(bool, &'static str, String)>| {
        let exists = target.as_ref().is_some_and(|t| t.is_file());
        let (publisher, description) = target.as_ref().filter(|_| exists).map(|t| version_strings(t)).unwrap_or((None, None));
        let safety = classify(&entry_name, publisher.as_deref(), target.as_deref(), exists);
        items.push(StartupItem {
            id: format!("{location}|{entry_name}"),
            name: description.unwrap_or_else(|| entry_name.clone()),
            entry_name,
            command,
            target_path: target.map(|t| t.to_string_lossy().into_owned()),
            target_exists: exists,
            publisher,
            enabled,
            scope: scope.to_string(),
            source: source.to_string(),
            location,
            safety,
            approval,
        });
    };

    let run_sources = [
        (Hive::CurrentUser, RUN, View::Native, Some("Run"), "currentUser", "Registry"),
        (Hive::LocalMachine, RUN, View::Native, Some("Run"), "allUsers", "Registry"),
        (Hive::LocalMachine, RUN, View::Wow64_32, Some("Run32"), "allUsers", "Registry (32-bit)"),
        (Hive::CurrentUser, RUN_ONCE, View::Native, None, "currentUser", "Registry (run once)"),
        (Hive::LocalMachine, RUN_ONCE, View::Native, None, "allUsers", "Registry (run once)"),
    ];
    for (hive, path, view, approved_sub, scope, source) in run_sources {
        let Some(key) = Key::open(hive, path, view) else { continue };
        let location = format!(
            r"{}\{}",
            hive.short_name(),
            if view == View::Wow64_32 { path.replacen("SOFTWARE", r"SOFTWARE\WOW6432Node", 1) } else { path.to_string() }
        );
        for (name, value) in key.values() {
            let Value::Str(command) = value else { continue };
            if name.is_empty() || command.trim().is_empty() {
                continue;
            }
            let target = executable_of(&command, |p| p.is_file());
            let enabled = approved_sub.map(|sub| approved(hive, sub, &name).unwrap_or(true));
            let approval = approved_sub.map(|sub| (hive == Hive::LocalMachine, sub, name.clone()));
            push(name, command, target, enabled, scope, source, location.clone(), approval);
        }
    }

    let folders = [
        (std::env::var("APPDATA").ok().map(|a| PathBuf::from(a).join(r"Microsoft\Windows\Start Menu\Programs\Startup")), Hive::CurrentUser, "currentUser"),
        (std::env::var("ProgramData").ok().map(|a| PathBuf::from(a).join(r"Microsoft\Windows\Start Menu\Programs\StartUp")), Hive::LocalMachine, "allUsers"),
    ];
    for (dir, hive, scope) in folders {
        let Some(dir) = dir else { continue };
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for entry in rd.flatten() {
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if file_name.eq_ignore_ascii_case("desktop.ini") || !entry.path().is_file() {
                continue;
            }
            let (target, command) = if file_name.to_lowercase().ends_with(".lnk") {
                match std::fs::read(entry.path()).ok().as_deref().and_then(parse_lnk) {
                    Some((t, args)) => (Some(PathBuf::from(&t)), format!("\"{t}\"{}", args.map(|a| format!(" {a}")).unwrap_or_default())),
                    None => (None, entry.path().to_string_lossy().into_owned()),
                }
            } else {
                (Some(entry.path()), entry.path().to_string_lossy().into_owned())
            };
            let enabled = Some(approved(hive, "StartupFolder", &file_name).unwrap_or(true));
            let display = file_name.rsplit_once('.').map(|(n, _)| n.to_string()).unwrap_or(file_name.clone());
            let approval = Some((hive == Hive::LocalMachine, "StartupFolder", file_name.clone()));
            push(display, command, target, enabled, scope, "Startup folder", dir.to_string_lossy().into_owned(), approval);
        }
    }
    items.sort_by_key(|i| i.name.to_lowercase());
    items
}

#[cfg(not(windows))]
pub fn list() -> Vec<StartupItem> {
    Vec::new()
}

/// The StartupApproved value Task Manager writes: 02 = enabled; 03 + the time it was
/// turned off = disabled.
pub fn approved_value(enabled: bool, now_filetime: u64) -> [u8; 12] {
    let mut v = [0u8; 12];
    v[0] = if enabled { 0x02 } else { 0x03 };
    if !enabled {
        v[4..].copy_from_slice(&now_filetime.to_le_bytes());
    }
    v
}

/// Turn a startup app on or off. The item is looked up again from Windows by id, so the
/// UI can't point this at anything else.
#[cfg(windows)]
pub fn set_enabled(id: &str, enabled: bool) -> crate::error::AppResult<StartupItem> {
    use crate::error::AppError;
    use crate::winreg::Hive;

    let item = list().into_iter().find(|i| i.id == id).ok_or_else(|| AppError::NotFound("That startup app is no longer there. Refresh the list.".into()))?;
    let Some((machine, sub, value)) = item.approval.clone() else {
        return Err(AppError::InvalidInput("Run-once entries can't be turned on or off; Windows removes them after they run.".into()));
    };
    if !enabled && item.safety.level == SafetyLevel::Protected {
        return Err(AppError::InvalidInput(format!("WinBS won't disable this. {}", item.safety.reason)));
    }
    // 100-ns intervals since 1601, as Windows stores times.
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64 / 100).unwrap_or(0) + 116_444_736_000_000_000;
    let path = format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\{sub}");
    let hive = if machine { Hive::LocalMachine } else { Hive::CurrentUser };
    crate::winreg::set_binary(hive, &path, &value, &approved_value(enabled, now)).map_err(|code| {
        if code == 5 {
            AppError::InvalidInput("This one starts for every user on the PC. Use File > Restart as administrator, then try again.".into())
        } else {
            AppError::Io(std::io::Error::from_raw_os_error(code as i32))
        }
    })?;
    tracing::info!(name = %item.name, enabled, "changed startup app");
    list().into_iter().find(|i| i.id == id).ok_or_else(|| AppError::NotFound("That startup app is no longer there.".into()))
}

#[cfg(not(windows))]
pub fn set_enabled(_id: &str, _enabled: bool) -> crate::error::AppResult<StartupItem> {
    Err(crate::error::AppError::InvalidInput("Only available on Windows.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn approved_values_match_task_manager() {
        assert_eq!(approved_value(true, 123), [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        let off = approved_value(false, 0x0102030405060708);
        assert_eq!(off[0], 3);
        assert_eq!(&off[4..], &0x0102030405060708u64.to_le_bytes());
        // The reader treats an even first byte as enabled.
        assert_eq!(approved_value(true, 0)[0] & 1, 0);
        assert_eq!(off[0] & 1, 1);
    }

    #[test]
    fn executable_extraction() {
        let none = |_: &Path| false;
        assert_eq!(executable_of(r#""C:\Program Files\App\app.exe" --min"#, none), Some(PathBuf::from(r"C:\Program Files\App\app.exe")));
        let exists = |p: &Path| p == Path::new(r"C:\Program Files\App\app.exe");
        assert_eq!(executable_of(r"C:\Program Files\App\app.exe -silent", exists), Some(PathBuf::from(r"C:\Program Files\App\app.exe")));
        assert_eq!(executable_of(r"C:\Program Files\App\app -silent", exists), Some(PathBuf::from(r"C:\Program Files\App\app.exe")));
    }

    #[cfg(windows)]
    #[test]
    fn parses_a_real_shortcut() {
        let dir = tempfile::tempdir().unwrap();
        let lnk = dir.path().join("test.lnk");
        let target = std::env::var("SystemRoot").unwrap() + r"\notepad.exe";
        let script = format!(
            "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{}'); $s.TargetPath='{}'; $s.Arguments='--hello'; $s.Save()",
            lnk.display(),
            target
        );
        let ok = std::process::Command::new("powershell").args(["-NoProfile", "-Command", &script]).status().unwrap().success();
        assert!(ok);
        let (t, args) = parse_lnk(&std::fs::read(&lnk).unwrap()).unwrap();
        assert!(t.eq_ignore_ascii_case(&target), "{t}");
        assert_eq!(args.as_deref(), Some("--hello"));
    }

    #[cfg(windows)]
    #[test]
    fn lists_without_panicking() {
        let items = list();
        assert!(items.iter().all(|i| !i.entry_name.is_empty()));
    }
}
