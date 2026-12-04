//! File-type categories, used for treemap colouring and filtering.
//!
//! This is purely descriptive (what *kind* of file it is). It is NOT a safety
//! classification and must never be used to decide whether something can be removed.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    Folder,
    Video,
    Audio,
    Image,
    Document,
    Archive,
    Executable,
    Code,
    Data,
    System,
    Other,
}

impl Category {
    pub const FILE_CATEGORIES: [Category; 9] = [
        Category::Video,
        Category::Audio,
        Category::Image,
        Category::Document,
        Category::Archive,
        Category::Executable,
        Category::Code,
        Category::Data,
        Category::System,
    ];

    pub fn extensions(self) -> &'static [&'static str] {
        match self {
            Category::Video => &[
                "mp4", "mkv", "avi", "mov", "wmv", "flv", "webm", "m4v", "mpg", "mpeg", "ts", "m2ts", "vob", "3gp",
            ],
            Category::Audio => &[
                "mp3", "wav", "flac", "aac", "ogg", "wma", "m4a", "opus", "aiff", "mid", "midi",
            ],
            Category::Image => &[
                "jpg", "jpeg", "png", "gif", "bmp", "tif", "tiff", "webp", "heic", "heif", "svg", "ico", "raw", "cr2",
                "nef", "arw", "dng", "psd", "avif",
            ],
            Category::Document => &[
                "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "txt", "md", "epub",
                "csv", "one", "pst", "ost",
            ],
            Category::Archive => &[
                "zip", "rar", "7z", "tar", "gz", "bz2", "xz", "zst", "cab", "iso", "img", "vhd", "vhdx", "vmdk",
                "wim", "esd", "msi", "msix", "appx", "appxbundle", "nupkg", "jar",
            ],
            Category::Executable => &["exe", "dll", "sys", "drv", "ocx", "cpl", "scr", "com", "efi", "mui", "winmd", "node"],
            Category::Code => &[
                "rs", "c", "h", "cpp", "hpp", "cs", "java", "py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "go", "rb",
                "php", "swift", "kt", "lua", "ps1", "bat", "cmd", "sh", "html", "css", "scss", "json", "xml", "yaml",
                "yml", "toml", "ini", "cfg", "pdb", "lib", "obj", "o", "a", "rlib", "pyc", "class", "wasm",
            ],
            Category::Data => &[
                "db", "sqlite", "sqlite3", "mdb", "accdb", "ldf", "mdf", "dat", "bin", "pak", "bak", "log", "etl",
                "evtx", "cache", "tmp", "edb", "jrs", "vdi", "blob", "idx",
            ],
            Category::System => &["pf", "cat", "manifest", "inf", "pnf", "mum", "regtrans-ms", "blf", "dmp", "hiberfil", "lnk"],
            Category::Folder | Category::Other => &[],
        }
    }

    /// Slot in a folder's per-category byte totals: the position in `FILE_CATEGORIES`.
    /// `None` for Folder and Other (a folder's "other" bytes are its size minus the slots).
    /// The order must match BYTES_ORDER in src/lib/categories.ts.
    pub fn bytes_slot(self) -> Option<usize> {
        Self::FILE_CATEGORIES.iter().position(|&c| c == self)
    }

    /// Category for a file extension (lowercase, without dot).
    pub fn for_extension(ext: Option<&str>) -> Category {
        let Some(ext) = ext else {
            return Category::Other;
        };
        // "ts" is ambiguous (MPEG transport stream vs TypeScript); video wins
        // because it is the one that matters for storage.
        for c in Self::FILE_CATEGORIES {
            if c.extensions().contains(&ext) {
                return c;
            }
        }
        Category::Other
    }
}

/// Extract a lowercase extension from a file name. Returns `None` for names
/// without an extension and for dot-files such as `.gitignore`.
pub fn extension_of(name: &str) -> Option<String> {
    let idx = name.rfind('.')?;
    if idx == 0 || idx == name.len() - 1 {
        return None;
    }
    let ext = &name[idx + 1..];
    if ext.len() > 16 {
        return None;
    }
    Some(ext.to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extensions() {
        assert_eq!(extension_of("movie.MKV").as_deref(), Some("mkv"));
        assert_eq!(extension_of(".gitignore"), None);
        assert_eq!(extension_of("noext"), None);
        assert_eq!(extension_of("trailing."), None);
        assert_eq!(extension_of("a.tar.gz").as_deref(), Some("gz"));
    }

    #[test]
    fn categories() {
        assert_eq!(Category::for_extension(Some("mkv")), Category::Video);
        assert_eq!(Category::for_extension(Some("dll")), Category::Executable);
        assert_eq!(Category::for_extension(Some("zzz")), Category::Other);
        assert_eq!(Category::for_extension(None), Category::Other);
    }
}
