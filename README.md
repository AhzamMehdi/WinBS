# WinBS

Filesystem intelligence and storage analysis for Windows 10/11.
Built with Rust + Tauri 2 + React + TypeScript + D3.

**Milestone 1 (this version): read-only scanning and storage visualisation.**
WinBS does not delete, move or modify any file. There is no AI, cleanup, uninstaller or
registry functionality yet; those sections are shown in the UI as "Not available".

## Features

- Drive detection: letter, label, filesystem, drive type, capacity, used and free space.
  Drives that aren't ready (e.g. an empty card reader) are shown as unavailable and don't raise system dialogs.
- Parallel, cancellable scanner for a whole drive or any chosen folder, with live progress
  and partial results (largest top-level folders so far).
- Folder sizes aggregated in memory, so the filesystem is traversed only once.
- Results persisted in SQLite (`%APPDATA%\com.winbs.app\winbs.sqlite`).
- Interactive canvas treemap (d3-hierarchy, two levels deep) with tooltips, click-to-open folders,
  breadcrumbs, Backspace / Alt+↑ to go up, and file-type highlighting.
- Sortable, paginated contents list (size / name / type / modified).
- Name search across a whole scan, filterable by files/folders and file type.
- Inspector panel with metadata, plus live size-on-disk and change detection re-read from disk when an item is selected.
- Light, dark and system themes.

## Development

Prerequisites: Rust (MSVC toolchain), Node 20+, pnpm, VS 2022 Build Tools, WebView2.

```sh
pnpm install
pnpm tauri dev          # run the app
pnpm tauri build        # build the NSIS installer
cd src-tauri && cargo test
```

Opt-in real-world scan check (read-only; asserts that folder sizes equal the sum of their children):

```sh
cd src-tauri
WINBS_SCAN_PATH='D:\some\folder' cargo test --release real_directory -- --ignored --nocapture
```

Set `WINBS_LOG=debug` for verbose logs. Logs go to `%LOCALAPPDATA%\com.winbs.app\logs\winbs.log`.

> If the build fails with `memory allocation ... failed`, `invalid metadata files` or
> `STATUS_STACK_BUFFER_OVERRUN`, the machine is out of commit memory. Build with fewer jobs
> (`CARGO_BUILD_JOBS=2`), or increase the pagefile.

## Architecture

```
src-tauri/src/
  scan/walker.rs   parallel traversal (OS threads + LIFO work queue), in-memory folder accumulators
  scan/mod.rs      orchestration: scan record, writer thread, progress reporter, finalisation
  scan/tests.rs    traversal / size / junction / access-denied / cancellation / persistence tests
  db.rs            SQLite schema, streaming writer, read queries (tree, children, search, ancestors)
  platform.rs      Win32: drives, elevation, size on disk (read-only)
  commands.rs      typed Tauri commands (no shell, no filesystem writes)
  categories.rs    descriptive file-type categories (not a safety signal)
src/
  lib/             typed API wrappers, store, formatting
  components/      Treemap (canvas), Inspector, lists, breadcrumbs
  views/           Overview, Storage Map, Settings, placeholders
```

Key decisions:

- **Blocking I/O on OS threads.** Directory listing is a blocking syscall. On Windows,
  `DirEntry::metadata()` comes from the `FindFirstFileExW` data, so files are never opened.
- **Reparse points are never followed.** Symlinks, junctions and mount points are recorded
  as `link` entries, which rules out cycles and double counting. Cloud placeholders (e.g.
  OneDrive) are not name-surrogate reparse points and are traversed normally.
- **Bounded memory.** File rows stream to the SQLite writer through a bounded channel. Only
  directory nodes stay in memory.
- **No full paths in the database.** Paths are rebuilt from the parent chain on demand. Each
  scan's entry IDs form a contiguous range, which makes deleting old scans cheap.
- **Exact treemap areas.** Children that aren't loaded are summarised as "N smaller items".
- `PRAGMA user_version` versions the schema for future tables (applications, classification,
  cleanup history).

## Known limitations

- Hard-linked files (common in `C:\Windows\WinSxS`) are counted once per link, so a full C:
  scan can total more than the volume's used space. Deduplicating needs per-file handles,
  which would be much slower.
- Sizes are logical sizes. Size on disk (compression, sparse files, cloud placeholders) is
  measured only for the selected file in the inspector.
- Without administrator rights, protected folders (e.g. `System Volume Information`) are
  counted as unreadable and excluded from totals.
- Uses directory enumeration, not raw MFT reading, so it is slower than MFT-based tools
  on very large NTFS volumes.
- Only the newest scan per root is kept. A cancelled scan does not replace the last complete one.
