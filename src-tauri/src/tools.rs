//! Read-only analyses over a saved scan: large files, duplicate candidates,
//! empty folders, storage insights and path lookup.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::categories::Category;
use crate::db::{ENTRY_COLS, category_clause, entry_from_row};
use crate::error::{AppError, AppResult};
use crate::model::{EntryDto, SearchHit, attr};
use crate::safety::SafetyLevel;

/// Rebuilds absolute paths from parent links, memoising shared ancestors.
pub struct PathResolver<'c> {
    conn: &'c Connection,
    cache: HashMap<i64, PathBuf>,
}

impl<'c> PathResolver<'c> {
    pub fn new(conn: &'c Connection) -> Self {
        PathResolver { conn, cache: HashMap::new() }
    }

    pub fn path(&mut self, id: i64) -> AppResult<PathBuf> {
        let mut chain: Vec<(i64, String)> = Vec::new();
        let mut cur = Some(id);
        let mut base = PathBuf::new();
        while let Some(c) = cur {
            if let Some(p) = self.cache.get(&c) {
                base = p.clone();
                break;
            }
            let (parent, name): (Option<i64>, String) = self
                .conn
                .prepare_cached("SELECT parent_id, name FROM entries WHERE id = ?1")?
                .query_row(params![c], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?
                .ok_or_else(|| AppError::NotFound(format!("entry {c}")))?;
            chain.push((c, name));
            cur = parent;
        }
        for (cid, name) in chain.into_iter().rev() {
            base.push(name);
            self.cache.insert(cid, base.clone());
        }
        Ok(base)
    }

    pub fn hit(&mut self, entry: EntryDto) -> AppResult<SearchHit> {
        let p = self.path(entry.id)?;
        Ok(SearchHit { entry: entry.with_path(&p), path: p.to_string_lossy().into_owned() })
    }
}

pub fn scan_range(conn: &Connection, scan_id: i64) -> AppResult<(i64, i64)> {
    let (first, last): (i64, Option<i64>) = conn
        .query_row("SELECT id_first, id_last FROM scans WHERE id = ?1", params![scan_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("scan {scan_id}")))?;
    Ok((first, last.unwrap_or(i64::MAX)))
}

fn protected(h: &SearchHit) -> bool {
    h.entry.safety.as_ref().is_some_and(|s| s.level == SafetyLevel::Protected)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HitList {
    pub hits: Vec<SearchHit>,
    pub truncated: bool,
    /// Matches left out because they are in protected locations.
    pub hidden_protected: u64,
}

pub fn large_files(
    conn: &Connection,
    scan_id: i64,
    min_size: u64,
    category: Option<Category>,
    limit: u64,
    include_protected: bool,
) -> AppResult<HitList> {
    let (first, last) = scan_range(conn, scan_id)?;
    let fetch = if include_protected { limit + 1 } else { (limit * 4).min(4_000) };
    let mut sql = format!("SELECT {ENTRY_COLS} FROM entries WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3 AND kind = 0 AND size >= ?4");
    if let Some(c) = category {
        sql.push_str(&category_clause(c));
    }
    sql.push_str(" ORDER BY size DESC LIMIT ?5");
    let rows: Vec<EntryDto> = conn
        .prepare(&sql)?
        .query_map(params![first, last, scan_id, min_size as i64, fetch as i64], entry_from_row)?
        .collect::<Result<_, _>>()?;
    let mut resolver = PathResolver::new(conn);
    let mut hits = Vec::new();
    let mut hidden = 0;
    for e in rows {
        let h = resolver.hit(e)?;
        if !include_protected && protected(&h) {
            hidden += 1;
            continue;
        }
        hits.push(h);
    }
    let truncated = hits.len() as u64 > limit;
    hits.truncate(limit as usize);
    Ok(HitList { hits, truncated, hidden_protected: hidden })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub size: u64,
    pub same_name: bool,
    /// Bytes recoverable if all but one copy were removed (if contents match).
    pub potential_savings: u64,
    pub files: Vec<SearchHit>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateCandidates {
    pub groups: Vec<DuplicateGroup>,
    pub hidden_protected: u64,
}

/// Groups of files with identical sizes (candidates only: contents are not compared here).
pub fn duplicate_candidates(conn: &Connection, scan_id: i64, min_size: u64, limit: u64, include_protected: bool) -> AppResult<DuplicateCandidates> {
    let (first, last) = scan_range(conn, scan_id)?;
    let sizes: Vec<i64> = conn
        .prepare(
            "SELECT size FROM entries WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3 AND kind = 0 AND size >= ?4
             GROUP BY size HAVING COUNT(*) > 1 ORDER BY size * (COUNT(*) - 1) DESC LIMIT ?5",
        )?
        .query_map(params![first, last, scan_id, min_size.max(1) as i64, (limit * 5).min(2_000) as i64], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    if sizes.is_empty() {
        return Ok(DuplicateCandidates { groups: vec![], hidden_protected: 0 });
    }
    // Sizes come from the database as integers, so inlining them is safe.
    let list = sizes.iter().map(|s| s.to_string()).collect::<Vec<_>>().join(",");
    let members: Vec<EntryDto> = conn
        .prepare(&format!(
            "SELECT {ENTRY_COLS} FROM entries WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3 AND kind = 0 AND size IN ({list})"
        ))?
        .query_map(params![first, last, scan_id], entry_from_row)?
        .collect::<Result<_, _>>()?;
    let mut by_size: HashMap<u64, Vec<EntryDto>> = HashMap::new();
    for m in members {
        by_size.entry(m.size).or_default().push(m);
    }
    let mut resolver = PathResolver::new(conn);
    let mut groups = Vec::new();
    let mut hidden = 0;
    for size in sizes {
        let Some(entries) = by_size.remove(&(size as u64)) else { continue };
        let mut files = Vec::new();
        for e in entries {
            let h = resolver.hit(e)?;
            if !include_protected && protected(&h) {
                hidden += 1;
                continue;
            }
            files.push(h);
        }
        if files.len() < 2 {
            continue;
        }
        let first_name = files[0].entry.name.to_lowercase();
        let same_name = files.iter().all(|f| f.entry.name.to_lowercase() == first_name);
        files.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
        groups.push(DuplicateGroup { size: size as u64, same_name, potential_savings: size as u64 * (files.len() as u64 - 1), files });
        if groups.len() as u64 >= limit {
            break;
        }
    }
    Ok(DuplicateCandidates { groups, hidden_protected: hidden })
}

/// Topmost folders whose whole subtree contains no files and no links.
pub fn empty_folders(conn: &Connection, scan_id: i64, limit: u64, include_protected: bool) -> AppResult<HitList> {
    let (first, last) = scan_range(conn, scan_id)?;
    let cols = ENTRY_COLS.split(',').map(|c| format!("e.{}", c.trim())).collect::<Vec<_>>().join(", ");
    let sql = format!(
        "WITH RECURSIVE with_links(id) AS (
             SELECT parent_id FROM entries WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3 AND kind = 2 AND parent_id IS NOT NULL
             UNION
             SELECT e.parent_id FROM entries e JOIN with_links w ON e.id = w.id WHERE e.parent_id IS NOT NULL
         )
         SELECT {cols} FROM entries e JOIN entries p ON p.id = e.parent_id
         WHERE e.id BETWEEN ?1 AND ?2 AND e.scan_id = ?3 AND e.kind = 1
           AND e.file_count = 0 AND e.scan_state = 0 AND e.access = 0
           AND e.id NOT IN (SELECT id FROM with_links)
           AND (p.file_count > 0 OR p.access != 0 OR p.scan_state != 0 OR p.parent_id IS NULL OR p.id IN (SELECT id FROM with_links))
         LIMIT ?4"
    );
    let rows: Vec<EntryDto> = conn
        .prepare(&sql)?
        .query_map(params![first, last, scan_id, (limit * 4).min(20_000) as i64], entry_from_row)?
        .collect::<Result<_, _>>()?;
    let mut resolver = PathResolver::new(conn);
    let mut hits = Vec::new();
    let mut hidden = 0;
    for e in rows {
        let h = resolver.hit(e)?;
        if !include_protected && protected(&h) {
            hidden += 1;
            continue;
        }
        hits.push(h);
    }
    hits.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
    let truncated = hits.len() as u64 > limit;
    hits.truncate(limit as usize);
    Ok(HitList { hits, truncated, hidden_protected: hidden })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bucket {
    pub label: String,
    pub files: u64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderTotal {
    pub hit: SearchHit,
    pub direct_bytes: u64,
    pub direct_files: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insights {
    pub total_files: u64,
    pub total_bytes: u64,
    pub by_category: Vec<(Category, Bucket)>,
    pub top_extensions: Vec<Bucket>,
    pub by_age: Vec<Bucket>,
    pub largest_direct: Vec<FolderTotal>,
    pub hidden_bytes: u64,
    pub system_bytes: u64,
    pub links: u64,
    pub unreadable_folders: u64,
}

pub fn insights(conn: &Connection, scan_id: i64) -> AppResult<Insights> {
    let (first, last) = scan_range(conn, scan_id)?;
    let ext_rows: Vec<(Option<String>, i64, i64)> = conn
        .prepare("SELECT extension, COUNT(*), SUM(size) FROM entries WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3 AND kind = 0 GROUP BY extension")?
        .query_map(params![first, last, scan_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let mut cats: HashMap<Category, Bucket> = HashMap::new();
    let mut total_files = 0u64;
    let mut total_bytes = 0u64;
    let mut exts = Vec::new();
    for (ext, n, bytes) in ext_rows {
        let (n, bytes) = (n as u64, bytes.max(0) as u64);
        total_files += n;
        total_bytes += bytes;
        let c = Category::for_extension(ext.as_deref());
        let b = cats.entry(c).or_insert_with(|| Bucket { label: String::new(), files: 0, bytes: 0 });
        b.files += n;
        b.bytes += bytes;
        exts.push(Bucket { label: ext.map(|e| format!(".{e}")).unwrap_or_else(|| "(no extension)".into()), files: n, bytes });
    }
    let mut by_category: Vec<(Category, Bucket)> = cats.into_iter().collect();
    by_category.sort_by(|a, b| b.1.bytes.cmp(&a.1.bytes));
    exts.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    exts.truncate(15);

    let now = crate::db::now_ms();
    let day = 86_400_000i64;
    let bounds = [now - 30 * day, now - 182 * day, now - 365 * day, now - 3 * 365 * day];
    let age_rows: Vec<(i64, i64, i64)> = conn
        .prepare(
            "SELECT CASE WHEN modified_ms IS NULL THEN 5 WHEN modified_ms >= ?4 THEN 0 WHEN modified_ms >= ?5 THEN 1
                         WHEN modified_ms >= ?6 THEN 2 WHEN modified_ms >= ?7 THEN 3 ELSE 4 END AS b,
                    COUNT(*), SUM(size)
             FROM entries WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3 AND kind = 0 GROUP BY b ORDER BY b",
        )?
        .query_map(params![first, last, scan_id, bounds[0], bounds[1], bounds[2], bounds[3]], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let labels = ["Last 30 days", "1 to 6 months", "6 to 12 months", "1 to 3 years", "Over 3 years", "Unknown"];
    let by_age = labels
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let row = age_rows.iter().find(|r| r.0 == i as i64);
            Bucket { label: (*l).into(), files: row.map(|r| r.1 as u64).unwrap_or(0), bytes: row.map(|r| r.2.max(0) as u64).unwrap_or(0) }
        })
        .filter(|b| b.label != "Unknown" || b.files > 0)
        .collect();

    let folder_rows: Vec<(i64, i64, i64)> = conn
        .prepare(
            "SELECT parent_id, SUM(size) AS s, COUNT(*) FROM entries
             WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3 AND kind = 0 AND parent_id IS NOT NULL
             GROUP BY parent_id ORDER BY s DESC LIMIT 15",
        )?
        .query_map(params![first, last, scan_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let mut resolver = PathResolver::new(conn);
    let mut largest_direct = Vec::new();
    for (pid, bytes, n) in folder_rows {
        let entry = crate::db::get_entry(conn, pid)?;
        largest_direct.push(FolderTotal { hit: resolver.hit(entry)?, direct_bytes: bytes.max(0) as u64, direct_files: n as u64 });
    }

    let (hidden_bytes, system_bytes, links, unreadable): (i64, i64, i64, i64) = conn.query_row(
        &format!(
            "SELECT COALESCE(SUM(CASE WHEN kind = 0 AND attributes & {h} THEN size END), 0),
                    COALESCE(SUM(CASE WHEN kind = 0 AND attributes & {s} THEN size END), 0),
                    COALESCE(SUM(kind = 2), 0),
                    COALESCE(SUM(kind = 1 AND access != 0), 0)
             FROM entries WHERE id BETWEEN ?1 AND ?2 AND scan_id = ?3",
            h = attr::HIDDEN,
            s = attr::SYSTEM
        ),
        params![first, last, scan_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    Ok(Insights {
        total_files,
        total_bytes,
        by_category,
        top_extensions: exts,
        by_age,
        largest_direct,
        hidden_bytes: hidden_bytes as u64,
        system_bytes: system_bytes as u64,
        links: links as u64,
        unreadable_folders: unreadable as u64,
    })
}

/// Find an entry by absolute path in a scan whose root contains it.
pub fn find_by_path(conn: &Connection, scan_id: i64, path: &Path) -> AppResult<Option<EntryDto>> {
    let (root_id, root_path): (Option<i64>, String) =
        conn.query_row("SELECT root_entry_id, root_path FROM scans WHERE id = ?1", params![scan_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    let Some(mut cur) = root_id else { return Ok(None) };
    let target = crate::safety::norm(&path.to_string_lossy());
    let root = crate::safety::norm(&root_path);
    let rest = if target == root {
        ""
    } else if let Some(r) = target.strip_prefix(&format!("{}\\", root.trim_end_matches('\\'))) {
        r
    } else {
        return Ok(None);
    };
    let mut stmt = conn.prepare_cached("SELECT id FROM entries WHERE parent_id = ?1 AND name = ?2 COLLATE NOCASE LIMIT 1")?;
    for comp in rest.split('\\').filter(|c| !c.is_empty()) {
        match stmt.query_row(params![cur, comp], |r| r.get::<_, i64>(0)).optional()? {
            Some(id) => cur = id,
            None => return Ok(None),
        }
    }
    drop(stmt);
    Ok(Some(crate::db::get_entry(conn, cur)?.with_path(path)))
}

/// The newest browsable scan whose root contains `path`, preferring the most specific root.
pub fn scan_covering(conn: &Connection, path: &Path) -> AppResult<Option<i64>> {
    let target = crate::safety::norm(&path.to_string_lossy());
    let scans: Vec<(i64, String)> = conn
        .prepare("SELECT id, root_path FROM scans WHERE status IN ('completed','cancelled') ORDER BY id DESC")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut best: Option<(usize, i64)> = None;
    for (id, root) in scans {
        let r = crate::safety::norm(&root);
        let r_slash = format!("{}\\", r.trim_end_matches('\\'));
        if (target == r || target.starts_with(&r_slash)) && best.is_none_or(|(len, _)| r.len() > len) {
            best = Some((r.len(), id));
        }
    }
    Ok(best.map(|(_, id)| id))
}
