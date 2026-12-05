//! Cleaning against real temporary folders. These never touch the user's junk locations
//! or Recycle Bin: `clean_dir` is pointed at a temp directory.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use super::*;

fn write(path: &Path, len: usize) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, vec![7u8; len]).unwrap();
}

fn rules(cancel: &AtomicBool) -> Rules<'_> {
    Rules { filter: None, recursive: true, keep_after_ms: None, cancel }
}

fn run(dir: &Path, rules: &Rules) -> Tally {
    let mut t = Tally::default();
    clean_dir(dir, rules, &mut t, &mut |_| {});
    t
}

/// root/a.tmp (100), root/sub/b.tmp (1 000), root/sub/deep/c.tmp (5 000), root/empty/
fn junk() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("Temp");
    write(&root.join("a.tmp"), 100);
    write(&root.join("sub").join("b.tmp"), 1_000);
    write(&root.join("sub").join("deep").join("c.tmp"), 5_000);
    fs::create_dir(root.join("empty")).unwrap();
    (dir, root)
}

#[test]
fn removes_contents_but_keeps_the_location_itself() {
    let (_d, root) = junk();
    let cancel = AtomicBool::new(false);
    let t = run(&root, &rules(&cancel));
    assert_eq!((t.files, t.bytes, t.dirs), (3, 6_100, 3));
    assert!(root.is_dir(), "the location folder must stay");
    assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
}

#[test]
fn keeps_recent_files_and_their_folders() {
    let (_d, root) = junk();
    let cancel = AtomicBool::new(false);
    let mut r = rules(&cancel);
    // Everything was just created, so a cutoff an hour ago makes all of it recent.
    r.keep_after_ms = Some(crate::db::now_ms() - 60 * 60 * 1000);
    let t = run(&root, &r);
    assert_eq!((t.files, t.recent, t.dirs), (0, 3, 0));
    assert!(root.join("sub").join("deep").join("c.tmp").is_file());
    assert!(root.join("empty").is_dir(), "recent empty folders stay too");

    // A cutoff in the future makes nothing recent.
    r.keep_after_ms = Some(crate::db::now_ms() + 60 * 1000);
    let t = run(&root, &r);
    assert_eq!((t.files, t.recent), (3, 0));
}

#[test]
fn filters_apply_to_top_level_files_only() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write(&root.join("thumbcache_32.db"), 100);
    write(&root.join("iconcache_16.db"), 10);
    write(&root.join("other.db"), 50);
    write(&root.join("sub").join("thumbcache_96.db"), 7);
    let cancel = AtomicBool::new(false);
    let r = Rules { filter: Some(|n| n.starts_with("thumbcache_") && n.ends_with(".db")), recursive: false, keep_after_ms: None, cancel: &cancel };
    let t = run(root, &r);
    assert_eq!((t.files, t.bytes, t.dirs), (1, 100, 0));
    assert!(root.join("iconcache_16.db").is_file());
    assert!(root.join("other.db").is_file());
    assert!(root.join("sub").join("thumbcache_96.db").is_file());
}

#[test]
fn removes_read_only_files() {
    let dir = tempfile::tempdir().unwrap();
    let f = dir.path().join("locked.tmp");
    write(&f, 42);
    let mut p = fs::metadata(&f).unwrap().permissions();
    p.set_readonly(true);
    fs::set_permissions(&f, p).unwrap();
    let cancel = AtomicBool::new(false);
    let t = run(dir.path(), &rules(&cancel));
    assert_eq!((t.files, t.bytes), (1, 42));
    assert!(!f.exists());
}

#[cfg(windows)]
#[test]
fn files_in_use_are_counted_and_left() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = tempfile::tempdir().unwrap();
    let busy = dir.path().join("busy.tmp");
    write(&busy, 10);
    write(&dir.path().join("free.tmp"), 20);
    // No sharing at all, as an app holding its temp file open would.
    let _handle = fs::OpenOptions::new().read(true).share_mode(0).open(&busy).unwrap();
    let cancel = AtomicBool::new(false);
    let t = run(dir.path(), &rules(&cancel));
    assert_eq!((t.files, t.bytes, t.in_use), (1, 20, 1));
    assert!(busy.is_file());
    let (outcome, message) = summarize(&t, false, false);
    assert_eq!(outcome, Outcome::Partial);
    assert_eq!(message.as_deref(), Some("Left 1 in use."));
}

#[cfg(windows)]
fn mklink_junction(link: &Path, target: &Path) -> bool {
    std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(windows)]
#[test]
fn junctions_are_left_alone_and_not_followed() {
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("precious");
    write(&outside.join("keep.txt"), 500);
    let root = dir.path().join("Temp");
    write(&root.join("junk.tmp"), 5);
    assert!(mklink_junction(&root.join("link"), &outside));
    let cancel = AtomicBool::new(false);
    let t = run(&root, &rules(&cancel));
    assert_eq!((t.files, t.bytes), (1, 5));
    assert!(outside.join("keep.txt").is_file(), "a junction's target must never be cleaned");
    assert!(root.join("link").exists(), "the junction itself stays");
}

#[test]
fn stops_when_cancelled() {
    let (_d, root) = junk();
    let cancel = AtomicBool::new(true);
    let t = run(&root, &rules(&cancel));
    assert_eq!(t.files, 0);
    assert!(root.join("a.tmp").is_file());
}

fn known() -> safety::Known {
    safety::Known {
        windows: r"c:\windows".into(),
        program_files: vec![r"c:\program files".into()],
        program_data: r"c:\programdata".into(),
        local_app_data: r"c:\users\a\appdata\local".into(),
        app_data: r"c:\users\a\appdata\roaming".into(),
        temp: r"c:\users\a\appdata\local\temp".into(),
        user_profile: r"c:\users\a".into(),
    }
}

#[test]
fn implausible_locations_are_refused() {
    let k = known();
    let check = |cat: &str, p: &str| implausible(cat, Path::new(p), &k);
    assert!(check("temp", r"C:\Users\a\AppData\Local\Temp").is_none());
    assert!(check("temp", r"C:\Users\a\AppData\Local\Temp\2").is_none(), "per-session temp folders");
    assert!(check("temp", r"C:\Windows\Temp").is_none());
    assert!(check("temp", r"C:\").is_some());
    assert!(check("temp", r"C:\Users\a").is_some());
    assert!(check("temp", r"D:\Projects").is_some(), "TEMP pointing somewhere that isn't a temp folder");
    assert!(check("appCache", r"C:\Users\a\AppData\Local").is_some());
    assert!(check("appCache", r"C:\Users\a\AppData\Local\D3DSCache").is_none());
}

#[test]
fn summaries_describe_what_was_left() {
    let t = Tally { files: 0, ..Default::default() };
    assert_eq!(summarize(&t, false, false), (Outcome::Skipped, Some("Nothing to remove.".into())));
    let t = Tally { files: 3, recent: 2, ..Default::default() };
    assert_eq!(summarize(&t, false, false), (Outcome::Removed, Some("Kept 2 changed in the last 24 hours.".into())));
    let t = Tally { files: 3, denied: 4, ..Default::default() };
    assert_eq!(summarize(&t, false, false).0, Outcome::Partial);
    assert_eq!(summarize(&t, false, false).1.as_deref(), Some("Left 4 in use or needing administrator rights."));
    let t = Tally { failed: 1, last_error: Some("boom".into()), ..Default::default() };
    assert_eq!(summarize(&t, false, true).0, Outcome::Failed);
    let t = Tally { files: 1, ..Default::default() };
    assert_eq!(summarize(&t, true, true), (Outcome::Partial, Some("Stopped before the end.".into())));
}

#[test]
fn requests_are_validated() {
    let cancel = AtomicBool::new(false);
    let none: Vec<String> = vec![];
    let r =Request { category_ids: &none, acknowledge_review: false, elevated: false, cancel: &cancel, owner: 0 };
    assert!(clean(&r, &mut |_| {}, &mut |_| {}).is_err());
    let bad = vec!["windows".to_string()];
    let r = Request { category_ids: &bad, acknowledge_review: false, elevated: false, cancel: &cancel, owner: 0 };
    assert!(clean(&r, &mut |_| {}, &mut |_| {}).is_err());
}

#[test]
fn a_cancelled_request_cleans_nothing() {
    // Cancelled before it starts, so real junk locations on this PC are never touched.
    let cancel = AtomicBool::new(true);
    let ids = vec!["temp".to_string(), "recycleBin".to_string()];
    let r = Request { category_ids: &ids, acknowledge_review: true, elevated: false, cancel: &cancel, owner: 0 };
    let report = clean(&r, &mut |_| {}, &mut |_| panic!("nothing should be cleaned")).unwrap();
    assert!(report.cancelled);
    assert!(report.locations.is_empty());
}

#[test]
fn empty_and_left_out_locations_are_not_reported() {
    let dir = tempfile::tempdir().unwrap();
    let empty = dir.path().join("Temp");
    fs::create_dir(&empty).unwrap();
    write(&dir.path().join("cache").join("x.bin"), 9);
    let cancel = AtomicBool::new(false);
    let none: Vec<String> = vec![];
    let req = Request { category_ids: &none, acknowledge_review: false, elevated: false, cancel: &cancel, owner: 0 };
    let spec = |p: PathBuf| Spec { label: "x".into(), path: p, filter: None, recursive: true };
    let safe = Safety { level: SafetyLevel::Safe, rule: "temp", reason: "" };
    let review = Safety { level: SafetyLevel::Review, rule: "package-cache", reason: "" };
    // Nothing in it: not reported.
    assert!(clean_location("temp", &spec(empty), &safe, &req, &mut |_| {}).is_none());
    // Review first and not included: left alone and not reported.
    let cache = dir.path().join("cache");
    assert!(clean_location("appCache", &spec(cache.clone()), &review, &req, &mut |_| {}).is_none());
    assert!(cache.join("x.bin").is_file());
    // Included: cleaned and reported.
    let req = Request { acknowledge_review: true, ..req };
    let r = clean_location("appCache", &spec(cache.clone()), &review, &req, &mut |_| {}).unwrap();
    assert_eq!((r.outcome, r.files_removed, r.bytes_freed), (Outcome::Removed, 1, 9));
    assert!(cache.is_dir());
}

#[test]
fn logs_to_the_removal_history() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("t.sqlite");
    crate::db::init(&db).unwrap();
    let conn = crate::db::open(&db).unwrap();
    let r = CleanedLocation {
        category_id: "temp",
        label: "Your temporary files".into(),
        path: r"C:\Users\a\AppData\Local\Temp".into(),
        outcome: Outcome::Partial,
        files_removed: 12,
        bytes_freed: 3_000,
        message: Some("Left 1 in use.".into()),
    };
    log(&conn, &r).unwrap();
    let entries = crate::removal::recent_log(&conn, 10).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].path, r.path);
    assert_eq!((entries[0].bytes, entries[0].outcome.as_str(), entries[0].mode.as_str()), (3_000, "partial", "permanent"));
    assert_eq!(entries[0].message.as_deref(), Some("Junk Cleaner, Your temporary files: 12 files removed. Left 1 in use."));
}
