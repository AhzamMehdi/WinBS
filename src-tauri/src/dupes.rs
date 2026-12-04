//! Exact duplicate verification by byte-for-byte comparison. Read-only.
//!
//! Online-only cloud files are never opened (reading them would download them), files
//! that changed since the scan are skipped, and hard links to the same file are
//! reported separately because removing one frees no space.

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

pub struct Candidate {
    pub entry_id: i64,
    pub path: PathBuf,
    pub size: u64,
    pub attributes: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub entry_id: i64,
    pub reason: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Verification {
    /// Sets of distinct files with identical contents.
    pub identical: Vec<Vec<i64>>,
    /// Sets of entries that are hard links to one physical file.
    pub hard_links: Vec<Vec<i64>>,
    /// Entries whose contents differ from every other candidate.
    pub unique: Vec<i64>,
    pub skipped: Vec<Skipped>,
    pub bytes_read: u64,
    pub cancelled: bool,
}

const RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
const RECALL_ON_OPEN: u32 = 0x0004_0000;
const OFFLINE: u32 = 0x1000;

#[cfg(windows)]
fn file_identity(f: &File) -> Option<(u32, u64)> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};
    // SAFETY: zeroed POD out-struct and a valid open handle.
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    let ok = unsafe { GetFileInformationByHandle(f.as_raw_handle(), &mut info) } != 0;
    ok.then(|| (info.dwVolumeSerialNumber, ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64))
}

#[cfg(not(windows))]
fn file_identity(_: &File) -> Option<(u32, u64)> {
    None
}

pub fn verify(candidates: Vec<Candidate>, cancel: &AtomicBool, mut progress: impl FnMut(u64, u64)) -> Verification {
    let mut out = Verification::default();
    let mut open: Vec<(i64, File, u64)> = Vec::new();
    let mut identities: HashMap<(u32, u64), Vec<i64>> = HashMap::new();

    for c in candidates {
        if c.attributes & (RECALL_ON_DATA_ACCESS | RECALL_ON_OPEN | OFFLINE) != 0 {
            out.skipped.push(Skipped { entry_id: c.entry_id, reason: "Online-only file; opening it would download it.".into() });
            continue;
        }
        let md = match std::fs::symlink_metadata(&c.path) {
            Ok(m) => m,
            Err(_) => {
                out.skipped.push(Skipped { entry_id: c.entry_id, reason: "No longer exists.".into() });
                continue;
            }
        };
        if md.len() != c.size || !md.is_file() {
            out.skipped.push(Skipped { entry_id: c.entry_id, reason: "Changed since the scan.".into() });
            continue;
        }
        let f = match File::open(&c.path) {
            Ok(f) => f,
            Err(e) => {
                out.skipped.push(Skipped { entry_id: c.entry_id, reason: format!("Could not be opened: {e}") });
                continue;
            }
        };
        if let Some(id) = file_identity(&f) {
            let set = identities.entry(id).or_default();
            set.push(c.entry_id);
            if set.len() > 1 {
                continue; // same physical file as an earlier candidate
            }
        }
        open.push((c.entry_id, f, c.size));
    }
    out.hard_links = identities.into_values().filter(|s| s.len() > 1).collect();

    let size = open.first().map(|o| o.2).unwrap_or(0);
    let total = size * open.len() as u64;
    // Partition by content, chunk by chunk.
    let n = open.len().max(1) as u64;
    let chunk = ((64u64 << 20) / n).clamp(64 << 10, 1 << 20) as usize;
    let mut files: Vec<(i64, File)> = open.into_iter().map(|(id, f, _)| (id, f)).collect();
    let mut classes: Vec<Vec<usize>> = if files.len() > 1 { vec![(0..files.len()).collect()] } else { vec![] };
    let mut unique: Vec<usize> = if files.len() == 1 { vec![0] } else { vec![] };
    let mut failed: Vec<usize> = Vec::new();
    let mut offset = 0u64;
    let mut bufs: Vec<Vec<u8>> = vec![vec![0u8; chunk]; files.len()];

    while offset < size && !classes.is_empty() {
        if cancel.load(Ordering::Relaxed) {
            out.cancelled = true;
            break;
        }
        let len = ((size - offset) as usize).min(chunk);
        let mut next = Vec::new();
        for class in classes {
            let mut ok_members = Vec::new();
            for &i in &class {
                if files[i].1.read_exact(&mut bufs[i][..len]).is_ok() {
                    ok_members.push(i);
                    out.bytes_read += len as u64;
                } else {
                    failed.push(i);
                }
            }
            let mut groups: Vec<Vec<usize>> = Vec::new();
            for i in ok_members {
                match groups.iter_mut().find(|g| bufs[g[0]][..len] == bufs[i][..len]) {
                    Some(g) => g.push(i),
                    None => groups.push(vec![i]),
                }
            }
            for g in groups {
                if g.len() > 1 { next.push(g) } else { unique.push(g[0]) }
            }
        }
        classes = next;
        offset += len as u64;
        progress(out.bytes_read, total);
    }
    for i in failed {
        out.skipped.push(Skipped { entry_id: files[i].0, reason: "Read failed.".into() });
    }
    if !out.cancelled {
        out.identical = classes.into_iter().map(|c| c.into_iter().map(|i| files[i].0).collect()).collect();
        out.unique = unique.into_iter().map(|i| files[i].0).collect();
    }
    files.clear();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(id: i64, path: PathBuf) -> Candidate {
        let size = std::fs::metadata(&path).unwrap().len();
        Candidate { entry_id: id, path, size, attributes: 0 }
    }

    #[test]
    fn separates_identical_different_and_hard_linked_files() {
        let dir = tempfile::tempdir().unwrap();
        let data: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let mut other = data.clone();
        *other.last_mut().unwrap() ^= 1; // differs only in the final byte
        let a = dir.path().join("a.bin");
        let b = dir.path().join("b.bin");
        let c = dir.path().join("c.bin");
        let link = dir.path().join("a-link.bin");
        std::fs::write(&a, &data).unwrap();
        std::fs::write(&b, &data).unwrap();
        std::fs::write(&c, &other).unwrap();
        std::fs::hard_link(&a, &link).unwrap();

        let result = verify(vec![cand(1, a), cand(2, b), cand(3, c), cand(4, link)], &AtomicBool::new(false), |_, _| {});
        assert!(!result.cancelled);
        assert_eq!(result.identical, vec![vec![1, 2]]);
        assert_eq!(result.unique, vec![3]);
        assert_eq!(result.hard_links.len(), 1);
        let mut hl = result.hard_links[0].clone();
        hl.sort();
        assert_eq!(hl, vec![1, 4]);
    }

    #[test]
    fn skips_changed_and_cloud_files() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.bin");
        std::fs::write(&a, b"hello").unwrap();
        let changed = Candidate { entry_id: 1, path: a.clone(), size: 99, attributes: 0 };
        let cloud = Candidate { entry_id: 2, path: a, size: 5, attributes: RECALL_ON_DATA_ACCESS };
        let r = verify(vec![changed, cloud], &AtomicBool::new(false), |_, _| {});
        assert_eq!(r.skipped.len(), 2);
        assert!(r.identical.is_empty());
    }
}
