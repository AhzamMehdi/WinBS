# WinBS

Filesystem intelligence and storage analysis for Windows 10/11.
Built with Rust + Tauri 2 + React + TypeScript + d3-hierarchy.

Scanning only ever reads. WinBS changes something only when you ask it to, and every
change goes through the safety rules first:

| Action | What it does | Undo |
| --- | --- | --- |
| Startup > Enable / Disable | Flips the `StartupApproved` switch, exactly like Task Manager. The Run entry or shortcut is untouched. Protected items (security software, Windows components) can't be disabled. | Enable it again |
| Junk Cleaner > Clean | Deletes files inside the known junk locations only. Never follows links or junctions, skips files in use, read-only files, protected locations and temp files under a day old; removes emptied subfolders but never the location itself. Recycle Bin is emptied with `SHEmptyRecycleBin`. | None: it's junk |
| Move to Recycle Bin (any file or folder from a scan) | `SHFileOperation` with undo, after a confirmation. Protected paths and whole drives are refused. Drives without a Recycle Bin get Windows' own "delete permanently?" prompt. | Restore from the Recycle Bin |
| Installed Apps > Uninstall | Starts the app's own registered uninstaller (looked up again by id). Protected apps are refused. | Reinstall |

Changes for all users (machine-wide startup entries, Windows caches) need File > Restart as
administrator.

## VORP account

WinBS is part of the VORP family. Signing in is optional: WinBS works fully without an
account, and File > Sign in to VORP links it to one (password, with the 2FA step if it's on,
or a one-time code by email). The session token is kept encrypted with Windows DPAPI in the
app data folder; File > Sign out deletes it.

What WinBS sends to VORP, only while signed in: the sign-in itself, and after each completed scan a small
summary — app version, number of scans kept, total bytes of the latest scan of each
location and when the last scan finished. File names, paths and scan contents never
leave the PC. All requests are made from Rust (`src-tauri/src/vorp.rs`); the UI's CSP
still allows IPC only. Set `WINBS_VORP_API` to point at a local VORP API for development.

## Interface

A traditional Windows desktop layout, following Microsoft's Win32 guidelines (Segoe UI 9pt,
23px controls, 22px list rows, 11px dialog margins), styled like current Windows 11 apps:

- Native title bar that follows the Windows theme, a **menu bar** with access keys (Alt),
  a per-tab **toolbar**, **Task Manager-style tabs** and a paned **status bar**.
- Details-view list views like File Explorer: sortable and resizable columns, keyboard
  navigation, right-click menus, virtualised rows, real Windows file/app/drive icons and
  type names.
- Tools > Options is a property sheet (General, Appearance, Safety and privacy) with
  OK/Cancel/Apply; Help has keyboard shortcuts and About.
- Light, dark or system theme; optional Windows accent colour; binary or decimal units.

### Tabs

| Tab | What it shows | Data source |
| --- | --- | --- |
| Drives | Capacity, free space, apps and junk at a glance | Win32 volume APIs |
| Disk Analyzer | Tree list over a treemap, address bar, details pane, search | Scan database |
| Junk Cleaner | Temp files, Windows/browser/app caches, thumbnails, logs, Recycle Bin; cleans them | Walk of known locations, `SHQueryRecycleBin` |
| Installed Apps | Name, publisher, install date, size, version, safety | Uninstall registry keys (+ measured folder size from scans) |
| Startup | Startup apps with the enabled state Task Manager uses | Run keys, Startup folders, `StartupApproved` |
| Large Files | Largest files by size and type | Scan database |
| Duplicates | Same-size candidates, verified byte for byte on request | Scan database + read-only file comparison |
| Empty Folders | Topmost folders with no files or links anywhere inside | Scan database |
| Insights | Space by type, by age, top extensions, where data lives | Scan database |

## Safety guidance

Every file, folder, app and startup entry gets a rule-based rating: **Generally safe**,
**Review first** or **Protected**, with the reason. Rules match known Windows locations
only (e.g. `%TEMP%`, browser cache folders, `C:\Windows`, `pagefile.sys`); names alone are
never trusted, and anything unrecognised is "Review first". Red, yellow and green are
reserved for these ratings and are not used for anything else.

## Treemap colours

Every file type has its own traditional colour: programs red, video purple, pictures orange,
documents blue, code green, archives yellow, audio pink, data cyan, system files brown,
other grey (`--cat-*` in `src/index.css`, light and dark). Any two types can touch in a
treemap; every pair is at least 16.5 OKLab ΔE apart in normal vision, but nine hues cannot
all stay apart for colour-blind readers, so colour is never the only cue: tiles are labelled
with name, size, share and type, the tooltip lists a folder's bytes by type, and the legend
under the map isolates one type on click.

Folder tiles take the colour of their largest type, with a strip along the bottom edge
showing the full mix; the per-type bytes are tallied during the scan (schema v3). Scans
made before v3 show folders as "other" until rescanned. When a type is highlighted, each
folder fills from the bottom by its share of that type. The "Space by file type" insight
uses the same colours.

## Development

Prerequisites: Rust (MSVC toolchain), Node 20+, pnpm, VS 2022 Build Tools, WebView2.

```sh
pnpm install
pnpm tauri dev          # run the app
pnpm tauri build        # build the NSIS installer
cd src-tauri && cargo test
```

> On machines low on memory, build with `CARGO_BUILD_JOBS=1` or `2`. Errors such as
> `memory allocation ... failed` or `invalid metadata files` mean the build ran out of memory.

Opt-in real-world scan check (read-only):

```sh
cd src-tauri
WINBS_SCAN_PATH='D:\some\folder' cargo test --release real_directory -- --ignored --nocapture
```

## Updates and releases

Updates are for signed-in VORP users: WinBS asks `projectvorp.com/api/winbs/update/...`
with the user's VORP token (Help > Check for updates, and quietly after sign-in). Signed-out
copies keep working, they just don't update. Every package is checked against the public key
in `tauri.conf.json` before it is installed.

To release version X.Y.Z:

1. Bump `version` in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Build with the signing key (kept off the repo, e.g. `~/.tauri/winbs-updater.key`; back it
   up, a lost key means installed copies can never update again):
   `TAURI_SIGNING_PRIVATE_KEY=~/.tauri/winbs-updater.key TAURI_SIGNING_PRIVATE_KEY_PASSWORD= pnpm tauri build`
3. Upload `WinBS_X.Y.Z_x64-setup.exe` to a release tagged `winbs-vX.Y.Z` in
   Project-VORP/vorp-releases, published with `--latest=false` so it never becomes VORP's
   latest release.
4. Update `winbs-latest.json` on that repo's `main` branch:
   `{ "version": "X.Y.Z", "notes": "...", "pub_date": "...", "platforms": { "windows-x86_64": { "url": "<exe download url>", "signature": "<contents of the .exe.sig file>" } } }`

## Architecture

```
src-tauri/src/
  scan/          parallel, cancellable walker; folder totals (size, counts, bytes per type)
  db.rs          SQLite schema (versioned), streaming writer, tree/children/search queries
  tools.rs       large files, duplicate candidates, empty folders, insights, path lookup
  dupes.rs       byte-for-byte duplicate verification (skips online-only and changed files)
  junk.rs        measurement and cleaning of known junk locations
  apps.rs        installed apps from the Uninstall registry keys
  startup.rs     startup entries, .lnk parsing, version resources
  safety.rs      rule-based safety guidance
  vorp.rs        VORP account sign-in, DPAPI-sealed session, usage summary
  shell.rs       shell icons/type names (COM worker thread), Explorer, Properties, elevation
  winreg.rs      minimal registry wrapper (one write: StartupApproved)
  actions.rs     Move to Recycle Bin, start an app's uninstaller
  update.rs      signed-in-only update check and install
  cmd_*.rs, commands.rs   typed Tauri commands (no shell access for the UI)
src/
  win/           Win32-style controls: menus, list view, treemap, dialogs, splitters
  tabs/          one file per tab, plus shared panes and menus
  lib/           typed API, store, settings, formatting, icon cache
```

## Known limitations

- Hard-linked files (common in `C:\Windows\WinSxS`) are counted once per link in scans.
  The Duplicates tab detects hard links when it compares contents.
- Without administrator rights, protected folders are counted as unreadable;
  File > Restart as administrator relaunches WinBS elevated.
- Microsoft Store apps, scheduled tasks and services are not listed yet.
- Scans made before schema v2 show folder tiles in grey until the drive is rescanned.
- Directory enumeration is used rather than raw MFT reading, so very large NTFS volumes
  scan slower than MFT-based tools.
