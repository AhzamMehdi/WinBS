//! Measures well-known junk locations (temporary files, caches, logs, Recycle Bin), and
//! cleans them on request. Cleaning only ever deletes inside those known locations, never
//! follows links or junctions out of them, skips anything in use, read-only or protected,
//! and leaves the location folders themselves in place.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::model::EntryKind;
use crate::safety::{self, SafetyLevel};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LocationStatus {
    Ok,
    /// Some items could not be read; totals are a lower bound.
    Partial,
    Denied,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JunkLocation {
    pub label: String,
    pub path: String,
    pub files: u64,
    pub bytes: u64,
    pub status: LocationStatus,
    pub level: SafetyLevel,
    pub reason: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JunkCategory {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    /// "files" or "items" (the Recycle Bin counts deleted items, not files).
    pub unit: &'static str,
    pub files: u64,
    pub bytes: u64,
    /// The most cautious level among its locations that hold data.
    pub level: SafetyLevel,
    pub locations: Vec<JunkLocation>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JunkReport {
    pub categories: Vec<JunkCategory>,
    pub measured_at_ms: i64,
    pub elapsed_ms: u64,
}

#[derive(Default)]
struct Tally {
    files: u64,
    bytes: u64,
    errors: u64,
}

/// Recursively count files under `dir` without following links.
fn measure_dir(dir: &Path, filter: Option<&dyn Fn(&str) -> bool>, recursive: bool) -> (Tally, bool) {
    let mut t = Tally::default();
    let mut stack = vec![dir.to_path_buf()];
    let mut root_ok = true;
    while let Some(d) = stack.pop() {
        let rd = match std::fs::read_dir(&d) {
            Ok(rd) => rd,
            Err(_) => {
                if d == dir {
                    root_ok = false;
                }
                t.errors += 1;
                continue;
            }
        };
        for e in rd {
            let Ok(e) = e else {
                t.errors += 1;
                continue;
            };
            let Ok(md) = e.metadata() else {
                t.errors += 1;
                continue;
            };
            let ft = md.file_type();
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                if recursive {
                    stack.push(e.path());
                }
            } else {
                if let Some(f) = filter {
                    if !f(&e.file_name().to_string_lossy().to_lowercase()) {
                        continue;
                    }
                }
                t.files += 1;
                t.bytes += md.len();
            }
        }
    }
    (t, root_ok)
}

struct Spec {
    label: String,
    path: PathBuf,
    filter: Option<fn(&str) -> bool>,
    recursive: bool,
}

fn spec(label: impl Into<String>, path: PathBuf) -> Spec {
    Spec { label: label.into(), path, filter: None, recursive: true }
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var(name).ok().map(PathBuf::from)
}

fn browser_specs() -> Vec<Spec> {
    let mut out = Vec::new();
    let Some(local) = env_path("LOCALAPPDATA") else { return out };
    let chromium = [
        ("Google Chrome", r"Google\Chrome\User Data"),
        ("Microsoft Edge", r"Microsoft\Edge\User Data"),
        ("Brave", r"BraveSoftware\Brave-Browser\User Data"),
        ("Vivaldi", r"Vivaldi\User Data"),
    ];
    for (browser, rel) in chromium {
        let root = local.join(rel);
        let Ok(rd) = std::fs::read_dir(&root) else { continue };
        for e in rd.flatten() {
            let profile = e.file_name().to_string_lossy().into_owned();
            let dir = e.path();
            if !dir.join("Cache").is_dir() {
                continue;
            }
            for sub in ["Cache", "Code Cache", "GPUCache"] {
                let p = dir.join(sub);
                if p.is_dir() {
                    out.push(spec(format!("{browser} ({profile}): {sub}"), p));
                }
            }
        }
        for sub in ["ShaderCache", "GrShaderCache"] {
            let p = root.join(sub);
            if p.is_dir() {
                out.push(spec(format!("{browser}: {sub}"), p));
            }
        }
    }
    if let Ok(rd) = std::fs::read_dir(local.join(r"Mozilla\Firefox\Profiles")) {
        for e in rd.flatten() {
            let p = e.path().join("cache2");
            if p.is_dir() {
                out.push(spec(format!("Firefox ({})", e.file_name().to_string_lossy()), p));
            }
        }
    }
    out
}

fn category_specs(id: &str) -> Vec<Spec> {
    let local = env_path("LOCALAPPDATA");
    let windows = env_path("SystemRoot");
    let program_data = env_path("ProgramData");
    let profile = env_path("USERPROFILE");
    let mut v = Vec::new();
    match id {
        "temp" => {
            if let Some(t) = env_path("TEMP") {
                v.push(spec("Your temporary files", t));
            }
            if let Some(w) = &windows {
                v.push(spec("Windows temporary files", w.join("Temp")));
            }
        }
        "windowsCache" => {
            if let Some(w) = &windows {
                v.push(spec("Windows Update downloads", w.join(r"SoftwareDistribution\Download")));
                v.push(spec(
                    "Delivery Optimization cache",
                    w.join(r"ServiceProfiles\NetworkService\AppData\Local\Microsoft\Windows\DeliveryOptimization\Cache"),
                ));
            }
        }
        "browserCache" => v = browser_specs(),
        "thumbnails" => {
            if let Some(l) = &local {
                v.push(Spec {
                    label: "Explorer thumbnail and icon cache".into(),
                    path: l.join(r"Microsoft\Windows\Explorer"),
                    filter: Some(|n| (n.starts_with("thumbcache_") || n.starts_with("iconcache_")) && n.ends_with(".db")),
                    recursive: false,
                });
            }
        }
        "appCache" => {
            if let Some(l) = &local {
                for (label, rel) in [
                    ("DirectX shader cache", "D3DSCache"),
                    ("NVIDIA shader cache", r"NVIDIA\DXCache"),
                    ("NVIDIA OpenGL cache", r"NVIDIA\GLCache"),
                    ("AMD shader cache", r"AMD\DxCache"),
                    ("npm cache", "npm-cache"),
                    ("pip cache", r"pip\cache"),
                    ("NuGet HTTP cache", r"NuGet\v3-cache"),
                    ("Yarn cache", r"Yarn\Cache"),
                ] {
                    v.push(spec(label, l.join(rel)));
                }
            }
            if let Some(p) = &profile {
                v.push(spec("Cargo download cache", p.join(r".cargo\registry\cache")));
                v.push(spec("Gradle cache", p.join(r".gradle\caches")));
            }
        }
        "logs" => {
            if let Some(l) = &local {
                v.push(spec("App crash dumps", l.join("CrashDumps")));
                v.push(spec("Your error reports", l.join(r"Microsoft\Windows\WER")));
            }
            if let Some(pd) = &program_data {
                v.push(spec("Windows error reports", pd.join(r"Microsoft\Windows\WER")));
            }
            if let Some(w) = &windows {
                v.push(spec("Windows memory dumps", w.join("Minidump")));
                v.push(spec("Windows logs", w.join("Logs")));
            }
        }
        _ => {}
    }
    v
}

const CATEGORIES: [(&str, &str, &str); 7] = [
    ("temp", "Temporary files", "Files apps create for short-term use and normally leave behind."),
    ("windowsCache", "Windows cache", "Windows Update downloads and the Delivery Optimization cache."),
    ("browserCache", "Browser cache", "Copies of web pages and scripts kept by Chrome, Edge, Brave, Vivaldi and Firefox."),
    ("recycleBin", "Recycle Bin", "Items you deleted that can still be restored."),
    ("thumbnails", "Thumbnail cache", "Preview images File Explorer keeps for pictures, videos and documents."),
    ("appCache", "Application cache", "Shader caches and developer package caches that their tools can rebuild."),
    ("logs", "Log files and crash reports", "Logs, error reports and memory dumps that are only needed for troubleshooting."),
];

fn level_rank(l: SafetyLevel) -> u8 {
    match l {
        SafetyLevel::Safe => 0,
        SafetyLevel::Review => 1,
        SafetyLevel::Protected => 2,
    }
}

fn measure_category(id: &'static str, name: &'static str, description: &'static str) -> JunkCategory {
    if id == "recycleBin" {
        return recycle_bin(name, description);
    }
    let mut locations: Vec<JunkLocation> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for s in category_specs(id) {
        let key = safety::norm(&s.path.to_string_lossy());
        if !seen.insert(key) {
            continue;
        }
        let path = s.path.to_string_lossy().into_owned();
        // A filtered location is judged by the files it measures, not the folder holding them.
        let sf = if s.filter.is_some() {
            safety::classify(&s.path.join("thumbcache_0.db").to_string_lossy(), EntryKind::File, 0)
        } else {
            safety::classify(&path, EntryKind::Directory, 0)
        };
        if !s.path.exists() {
            continue; // not present on this PC: don't list it
        }
        let filter = s.filter.map(|f| f as fn(&str) -> bool);
        let (t, root_ok) = measure_dir(&s.path, filter.as_ref().map(|f| f as &dyn Fn(&str) -> bool), s.recursive);
        let status = if !root_ok {
            LocationStatus::Denied
        } else if t.errors > 0 {
            LocationStatus::Partial
        } else {
            LocationStatus::Ok
        };
        locations.push(JunkLocation {
            label: s.label,
            path,
            files: t.files,
            bytes: t.bytes,
            status,
            level: sf.level,
            reason: sf.reason,
        });
    }
    locations.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    let level = locations
        .iter()
        .filter(|l| l.bytes > 0)
        .map(|l| l.level)
        .max_by_key(|l| level_rank(*l))
        .unwrap_or(SafetyLevel::Safe);
    JunkCategory {
        id,
        name,
        description,
        unit: "files",
        files: locations.iter().map(|l| l.files).sum(),
        bytes: locations.iter().map(|l| l.bytes).sum(),
        level,
        locations,
    }
}

fn recycle_bin(name: &'static str, description: &'static str) -> JunkCategory {
    let (items, bytes, ok) = query_recycle_bin();
    let sf = safety::classify(r"C:\$Recycle.Bin", EntryKind::Directory, 0);
    JunkCategory {
        id: "recycleBin",
        name,
        description,
        unit: "items",
        files: items,
        bytes,
        level: sf.level,
        locations: vec![JunkLocation {
            label: "Recycle Bin (all drives)".into(),
            path: String::new(),
            files: items,
            bytes,
            status: if ok { LocationStatus::Ok } else { LocationStatus::Denied },
            level: sf.level,
            reason: sf.reason,
        }],
    }
}

#[cfg(windows)]
fn query_recycle_bin() -> (u64, u64, bool) {
    use windows_sys::Win32::UI::Shell::{SHQUERYRBINFO, SHQueryRecycleBinW};
    let mut info = SHQUERYRBINFO { cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32, i64Size: 0, i64NumItems: 0 };
    // SAFETY: null root queries every drive's Recycle Bin.
    let hr = unsafe { SHQueryRecycleBinW(std::ptr::null(), &mut info) };
    if hr < 0 {
        return (0, 0, false);
    }
    (info.i64NumItems.max(0) as u64, info.i64Size.max(0) as u64, true)
}

#[cfg(not(windows))]
fn query_recycle_bin() -> (u64, u64, bool) {
    (0, 0, false)
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanResult {
    pub files: u64,
    pub bytes: u64,
    /// Files left alone: in use, read-only, too recent, or not ours to delete.
    pub skipped: u64,
}

/// Temporary files younger than this are left alone: an app may still be using them.
const TEMP_KEEP_SECS: u64 = 24 * 60 * 60;
const MAX_DEPTH: usize = 64;

/// Links, junctions and cloud placeholders all carry a reparse point; never touch them.
fn is_reparse(md: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        md.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        md.file_type().is_symlink()
    }
}

fn is_read_only(md: &std::fs::Metadata) -> bool {
    md.permissions().readonly()
}

/// Delete files under `dir` (not `dir` itself). Emptied subfolders are removed too.
fn clean_dir(dir: &Path, filter: Option<fn(&str) -> bool>, recursive: bool, keep_after: Option<std::time::SystemTime>, depth: usize, r: &mut CleanResult) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        r.skipped += 1;
        return;
    };
    for e in rd.flatten() {
        // DirEntry metadata does not follow links on Windows.
        let Ok(md) = e.metadata() else {
            r.skipped += 1;
            continue;
        };
        if md.file_type().is_symlink() || is_reparse(&md) {
            continue;
        }
        let path = e.path();
        if md.is_dir() {
            if recursive && depth < MAX_DEPTH {
                clean_dir(&path, filter, recursive, keep_after, depth + 1, r);
                // Only succeeds once it is empty; a non-empty folder is simply kept.
                let _ = std::fs::remove_dir(&path);
            }
            continue;
        }
        if let Some(f) = filter {
            if !f(&e.file_name().to_string_lossy().to_lowercase()) {
                continue;
            }
        }
        let recent = keep_after.is_some_and(|t| md.modified().is_ok_and(|m| m > t));
        if recent || is_read_only(&md) {
            r.skipped += 1;
            continue;
        }
        match std::fs::remove_file(&path) {
            Ok(()) => {
                r.files += 1;
                r.bytes += md.len();
            }
            Err(_) => r.skipped += 1, // in use or access denied
        }
    }
}

/// Clean the given categories (ids from the report). Unknown ids are ignored.
pub fn clean(ids: &[String]) -> CleanResult {
    let mut r = CleanResult::default();
    for id in ids {
        if id == "recycleBin" {
            let (items, bytes, ok) = query_recycle_bin();
            if ok && items > 0 && empty_recycle_bin() {
                r.files += items;
                r.bytes += bytes;
            }
            continue;
        }
        let keep_after = (id == "temp").then(|| std::time::SystemTime::now() - std::time::Duration::from_secs(TEMP_KEEP_SECS));
        for s in category_specs(id) {
            let sf = if s.filter.is_some() {
                safety::classify(&s.path.join("thumbcache_0.db").to_string_lossy(), EntryKind::File, 0)
            } else {
                safety::classify(&s.path.to_string_lossy(), EntryKind::Directory, 0)
            };
            // Never clean a location the safety rules protect, and never a link itself.
            if sf.level == SafetyLevel::Protected {
                continue;
            }
            match std::fs::symlink_metadata(&s.path) {
                Ok(md) if md.is_dir() && !is_reparse(&md) => {}
                _ => continue,
            }
            clean_dir(&s.path, s.filter, s.recursive, keep_after, 0, &mut r);
        }
    }
    tracing::info!(files = r.files, bytes = r.bytes, skipped = r.skipped, ?ids, "cleaned junk");
    r
}

#[cfg(windows)]
fn empty_recycle_bin() -> bool {
    use windows_sys::Win32::UI::Shell::{SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND, SHEmptyRecycleBinW};
    // SAFETY: null window and root empty every drive's Recycle Bin without UI.
    let hr = unsafe { SHEmptyRecycleBinW(std::ptr::null_mut(), std::ptr::null(), SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND) };
    hr >= 0
}

#[cfg(not(windows))]
fn empty_recycle_bin() -> bool {
    false
}

/// Measure every category in parallel.
pub fn measure() -> JunkReport {
    let started = std::time::Instant::now();
    let categories = std::thread::scope(|s| {
        let handles: Vec<_> = CATEGORIES.iter().map(|&(id, name, desc)| s.spawn(move || measure_category(id, name, desc))).collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect::<Vec<_>>()
    });
    JunkReport { categories, measured_at_ms: crate::db::now_ms(), elapsed_ms: started.elapsed().as_millis() as u64 }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_without_following_links_or_filtering_wrongly() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("thumbcache_32.db"), vec![0u8; 100]).unwrap();
        std::fs::write(dir.path().join("other.db"), vec![0u8; 50]).unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        std::fs::write(dir.path().join("sub").join("thumbcache_96.db"), vec![0u8; 7]).unwrap();

        let (all, ok) = measure_dir(dir.path(), None, true);
        assert!(ok);
        assert_eq!((all.files, all.bytes), (3, 157));
        let f = |n: &str| n.starts_with("thumbcache_");
        let (thumbs, _) = measure_dir(dir.path(), Some(&f), false);
        assert_eq!((thumbs.files, thumbs.bytes), (1, 100));
    }

    #[test]
    fn cleans_inside_only_and_keeps_recent_and_read_only() {
        let root = tempfile::tempdir().unwrap();
        let junk = root.path().join("junk");
        let outside = root.path().join("outside");
        std::fs::create_dir_all(junk.join("sub/deeper")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(junk.join("a.tmp"), vec![0u8; 10]).unwrap();
        std::fs::write(junk.join("sub/deeper/b.tmp"), vec![0u8; 5]).unwrap();
        std::fs::write(junk.join("ro.tmp"), b"x").unwrap();
        let mut p = std::fs::metadata(junk.join("ro.tmp")).unwrap().permissions();
        p.set_readonly(true);
        std::fs::set_permissions(junk.join("ro.tmp"), p).unwrap();
        std::fs::write(outside.join("keep.txt"), b"keep").unwrap();
        // A junction/symlink inside junk pointing outside must not be followed.
        #[cfg(windows)]
        let _ = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(junk.join("link")).arg(&outside).status();

        let mut r = CleanResult::default();
        clean_dir(&junk, None, true, None, 0, &mut r);
        assert_eq!((r.files, r.bytes), (2, 15));
        assert_eq!(r.skipped, 1, "read-only file is skipped");
        assert!(junk.is_dir(), "the location itself stays");
        assert!(!junk.join("sub").exists(), "emptied subfolders go");
        assert!(junk.join("ro.tmp").exists());
        assert!(outside.join("keep.txt").exists(), "nothing outside is touched");

        // Recent files are kept when a cutoff is given.
        std::fs::write(junk.join("new.tmp"), b"n").unwrap();
        let mut r = CleanResult::default();
        clean_dir(&junk, None, true, Some(std::time::SystemTime::now() - std::time::Duration::from_secs(3600)), 0, &mut r);
        assert!(junk.join("new.tmp").exists());

        let mut p = std::fs::metadata(junk.join("ro.tmp")).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        p.set_readonly(false);
        std::fs::set_permissions(junk.join("ro.tmp"), p).unwrap();
    }

    #[test]
    fn full_measurement_runs() {
        let report = measure();
        assert_eq!(report.categories.len(), 7);
        assert!(report.categories.iter().all(|c| c.locations.iter().all(|l| l.level != SafetyLevel::Protected)));
    }
}
