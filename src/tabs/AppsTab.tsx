// Installed Apps: what Windows lists under Installed apps, plus sizes measured by scans.
// Uninstall starts the app's own uninstaller (src-tauri/src/uninstall.rs): Protected apps
// are never uninstalled and Review first apps need a confirmation.

import { useEffect, useMemo, useState } from "react";
import { formatBytes, formatDay } from "../lib/format";
import { copyText, loadApps, openContextMenu, openInAnalyzer, uninstallApp, useApp, setSelection } from "../lib/store";
import type { InstalledApp } from "../lib/types";
import { Dialog, EmptyState, InfoBar, PropRow, SearchField, Splitter, ToolButton, ToolSep, usePaneWidth } from "../win/Controls";
import { G, Glyph, SafetyIndicator, SafetyNote, ShellIcon } from "../win/Glyph";
import { ListView, type Column } from "../win/ListView";
import { DetailsFrame, TabStatus, TabToolbar, reveal } from "./shared";

/** Prefer the size a scan actually measured; the registry estimate comes from the vendor and can be wrong. */
export function appSize(a: InstalledApp) {
  return a.measuredSize ?? a.estimatedSize ?? null;
}

type SortKey = "name" | "publisher" | "installed" | "size" | "version" | "safety";

/** Why Uninstall can't be used on this app, if it can't. */
function cantUninstall(a: InstalledApp): string | null {
  if (a.safety.level === "protected") return `WinBS doesn't uninstall this app. ${a.safety.reason}`;
  if (!a.uninstallCommand && !a.windowsInstaller) return "No uninstaller is registered for this app, so it can't be uninstalled cleanly.";
  return null;
}

export function AppsTab() {
  const apps = useApp((s) => s.apps);
  const [query, setQuery] = useState("");
  const [showSystem, setShowSystem] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "name", desc: false });
  const [selected, setSelected] = useState<string | null>(null);
  const [width, dragWidth] = usePaneWidth(320);
  const uninstalling = useApp((s) => s.uninstalling);
  const [confirm, setConfirm] = useState<InstalledApp | null>(null);
  const askUninstall = (a: InstalledApp) => !cantUninstall(a) && setConfirm(a);

  useEffect(() => {
    if (!apps.data && !apps.loading) void loadApps();
  }, [apps.data, apps.loading]);
  useEffect(() => {
    const onRefresh = () => void loadApps();
    window.addEventListener("winbs:refresh", onRefresh);
    return () => window.removeEventListener("winbs:refresh", onRefresh);
  }, []);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (apps.data ?? []).filter(
      (a) => (showSystem || !a.hiddenReason) && (!q || a.name.toLowerCase().includes(q) || (a.publisher ?? "").toLowerCase().includes(q)),
    );
    const rank = { safe: 0, review: 1, protected: 2 };
    const val = (a: InstalledApp): string | number => {
      switch (sort.key) {
        case "publisher":
          return (a.publisher ?? "").toLowerCase();
        case "installed":
          return a.installedMs ?? 0;
        case "size":
          return appSize(a) ?? -1;
        case "version":
          return a.version ?? "";
        case "safety":
          return rank[a.safety.level];
        default:
          return a.name.toLowerCase();
      }
    };
    return [...list].sort((x, y) => {
      const a = val(x);
      const b = val(y);
      const c = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });
      return sort.desc ? -c : c;
    });
  }, [apps.data, query, showSystem, sort]);

  const sel = rows.find((a) => a.id === selected) ?? null;
  useEffect(() => {
    setSelection(sel?.installLocation ? { name: sel.name, path: sel.installLocation } : null);
  }, [sel]);

  const menu = (a: InstalledApp) => [
    { label: "&Uninstall…", shortcut: "Del", disabled: !!cantUninstall(a), title: cantUninstall(a) ?? undefined, onClick: () => askUninstall(a) },
    { separator: true as const },
    { label: "Open install &folder", disabled: !a.installLocation, onClick: () => a.installLocation && reveal(a.installLocation) },
    {
      label: "Show in Disk &Analyzer",
      disabled: a.measuredEntryId == null,
      onClick: () => a.measuredScanId != null && a.measuredEntryId != null && openInAnalyzer(a.measuredScanId, a.measuredEntryId),
    },
    { separator: true as const },
    { label: "Copy &name", onClick: () => void copyText(a.name) },
    { label: "Copy uninstall &command", disabled: !a.uninstallCommand, onClick: () => a.uninstallCommand && void copyText(a.uninstallCommand) },
  ];

  const columns: Column<InstalledApp>[] = [
    {
      key: "name",
      title: "Name",
      width: 280,
      render: (a) => (
        <>
          <ShellIcon req={a.displayIcon ? { kind: "location", value: a.displayIcon } : null} fallback={G.apps} />
          <span className="truncate">{a.name}</span>
        </>
      ),
      tip: (a) => a.name,
    },
    { key: "publisher", title: "Publisher", width: 180, render: (a) => <span className="truncate">{a.publisher ?? ""}</span> },
    { key: "installed", title: "Installed on", width: 100, render: (a) => formatDay(a.installedMs), tip: (a) => (a.installedFromKeyTime ? "Estimated from the registry entry's date" : undefined) },
    {
      key: "size",
      title: "Size",
      width: 90,
      align: "right",
      render: (a) => formatBytes(appSize(a)),
      tip: (a) => (a.measuredSize != null ? "Measured from the install folder in your last scan" : a.estimatedSize != null ? "Estimate reported by the app's installer" : undefined),
    },
    { key: "version", title: "Version", width: 130, render: (a) => <span className="truncate">{a.version ?? ""}</span> },
    { key: "safety", title: "Safety", width: 110, render: (a) => <SafetyIndicator level={a.safety.level} reason={a.safety.reason} /> },
  ];

  const total = rows.reduce((s, a) => s + (appSize(a) ?? 0), 0);

  return (
    <>
      <TabToolbar>
        <span title={sel ? (cantUninstall(sel) ?? "") : ""} className="inline-flex">
          <ToolButton glyph={G.delete} label="Uninstall…" onClick={() => sel && askUninstall(sel)} disabled={!sel || !!cantUninstall(sel)} />
        </span>
        <ToolSep />
        <ToolButton glyph={G.reveal} label="Open install folder" onClick={() => sel?.installLocation && reveal(sel.installLocation)} disabled={!sel?.installLocation} />
        <ToolButton
          glyph={G.treemap}
          label="Show in Disk Analyzer"
          onClick={() => sel?.measuredScanId != null && sel.measuredEntryId != null && openInAnalyzer(sel.measuredScanId, sel.measuredEntryId)}
          disabled={sel?.measuredEntryId == null}
        />
        <ToolSep />
        <label className="flex items-center gap-[6px] px-1">
          <input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} />
          Show system components and updates
        </label>
        <ToolButton glyph={G.refresh} label="Refresh" showLabel={false} onClick={() => void loadApps()} title="Refresh (F5)" />
        <span className="flex-1" />
        <SearchField value={query} onChange={setQuery} placeholder="Search apps (Ctrl+F)" />
      </TabToolbar>
      {apps.error && <InfoBar>{apps.error}</InfoBar>}
      {!apps.data ? (
        <EmptyState glyph={G.apps} title={apps.loading ? "Reading installed apps…" : "Installed apps could not be read"} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <ListView
            id="apps"
            ariaLabel="Installed apps"
            className="min-h-0 min-w-0 flex-1"
            columns={columns}
            rows={rows}
            rowKey={(a) => a.id}
            selected={selected}
            onSelect={(a) => setSelected(a.id)}
            sort={sort}
            onSort={(key, desc) => setSort({ key: key as SortKey, desc })}
            onContextMenu={(a, e) => a && openContextMenu(e, menu(a))}
            onActivate={(a) => a.installLocation && reveal(a.installLocation)}
            onKeyDown={(e, a) => {
              if (e.key !== "Delete" || !a) return false;
              askUninstall(a);
              return true;
            }}
            empty={query ? "No apps match your search." : "No apps found."}
          />
          <Splitter direction="vertical" onDrag={dragWidth} />
          <DetailsFrame width={width}>{sel ? <AppDetails app={sel} running={uninstalling.includes(sel.id)} /> : <div className="p-3" style={{ color: "var(--text-2)" }}>Select an app to see its details.</div>}</DetailsFrame>
        </div>
      )}
      {confirm && <UninstallDialog app={confirm} onClose={() => setConfirm(null)} />}

      <TabStatus>
        <div>
          {rows.length} apps
          {!showSystem && apps.data ? `, ${apps.data.length - apps.data.filter((a) => !a.hiddenReason).length} hidden` : ""}
        </div>
        <div className="min-w-0 flex-1">{formatBytes(total)} reported</div>
      </TabStatus>
    </>
  );
}

function AppDetails({ app: a, running }: { app: InstalledApp; running: boolean }) {
  return (
    <div className="flex h-full flex-col overflow-y-auto p-3">
      {running && (
        <div className="mb-3 flex gap-[7px]" style={{ color: "var(--text-2)" }}>
          <Glyph g={G.info} size={14} />
          <span>Its uninstaller is running. Follow its steps; this list updates when the app is gone.</span>
        </div>
      )}
      <div className="flex items-center gap-3">
        <ShellIcon req={a.displayIcon ? { kind: "location", value: a.displayIcon, large: true } : null} size={32} fallback={G.apps} />
        <div className="min-w-0">
          <div className="selectable break-words text-[13px] font-semibold">{a.name}</div>
          <div style={{ color: "var(--text-2)" }}>{a.publisher ?? "Unknown publisher"}</div>
        </div>
      </div>
      <div className="mt-3 border-t pt-2" style={{ borderColor: "var(--line)" }}>
        <PropRow label="Version">{a.version ?? "Not reported"}</PropRow>
        <PropRow label="Installed on">
          {formatDay(a.installedMs)}
          {a.installedFromKeyTime && <span style={{ color: "var(--text-2)" }}> (estimated)</span>}
        </PropRow>
        <PropRow label="Reported size">{a.estimatedSize != null ? formatBytes(a.estimatedSize) : "Not reported"}</PropRow>
        <PropRow label="Measured size">
          {a.measuredSize != null ? (
            <>
              {formatBytes(a.measuredSize)}{" "}
              <button type="button" className="link" onClick={() => a.measuredScanId != null && a.measuredEntryId != null && openInAnalyzer(a.measuredScanId, a.measuredEntryId)}>
                Show
              </button>
            </>
          ) : (
            "Not in a saved scan"
          )}
        </PropRow>
        <PropRow label="Location">{a.installLocation ?? "Not reported"}</PropRow>
        <PropRow label="Installed for">{a.scope === "allUsers" ? "All users" : "Current user"}</PropRow>
        <PropRow label="Architecture">{a.architecture === "x86" ? "32-bit" : a.architecture === "x64" ? "64-bit" : "Not reported"}</PropRow>
        <PropRow label="Installer">{a.windowsInstaller ? "Windows Installer (MSI)" : "Program's own setup"}</PropRow>
        {a.hiddenReason && <PropRow label="Hidden">{a.hiddenReason}</PropRow>}
        <PropRow label="Uninstall">
          <span className="break-all" style={{ fontFamily: "var(--mono)", fontSize: 11 }}>
            {a.uninstallCommand ?? "No uninstaller registered"}
          </span>
        </PropRow>
        <PropRow label="Registry">
          <span className="break-all" style={{ fontFamily: "var(--mono)", fontSize: 11 }}>
            {a.registryKey}
          </span>
        </PropRow>
        {(a.aboutUrl || a.helpLink) && <PropRow label="Web">{a.aboutUrl ?? a.helpLink}</PropRow>}
      </div>
      <div className="mt-3">
        <SafetyNote level={a.safety.level} reason={a.safety.reason} />
      </div>
    </div>
  );
}

/** Confirm an uninstall. The app's own uninstaller does the work once it starts. */
function UninstallDialog({ app: a, onClose }: { app: InstalledApp; onClose: () => void }) {
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const review = a.safety.level === "review";
  const run = async () => {
    setBusy(true);
    await uninstallApp(a, ack);
    onClose();
  };
  return (
    <Dialog
      title="Uninstall"
      onClose={busy ? () => undefined : onClose}
      width={480}
      buttons={
        <>
          <button type="button" className="btn" onClick={() => void run()} disabled={busy || (review && !ack)}>
            {busy ? "Starting…" : "Uninstall"}
          </button>
          <button type="button" className="btn default" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </>
      }
    >
      <div className="flex gap-[11px]">
        <ShellIcon req={a.displayIcon ? { kind: "location", value: a.displayIcon, large: true } : null} size={32} fallback={G.apps} />
        <div className="min-w-0">
          <div>
            Uninstall <b>{a.name}</b>?
          </div>
          <div style={{ color: "var(--text-2)" }}>
            WinBS starts the app's own {a.windowsInstaller ? "Windows Installer uninstall" : "uninstaller"}. Follow its steps to finish, or cancel there.
            {a.scope === "allUsers" && " Windows may ask for administrator permission."}
          </div>
        </div>
      </div>
      <div className="mt-[11px]">
        <PropRow label="Publisher">{a.publisher ?? "Unknown"}</PropRow>
        <PropRow label="Version">{a.version ?? "Not reported"}</PropRow>
        <PropRow label="Size">{appSize(a) != null ? formatBytes(appSize(a)) : "Not reported"}</PropRow>
      </div>
      <div className="mt-[11px]">
        <SafetyNote level={a.safety.level} reason={a.safety.reason} />
      </div>
      {review && (
        <label className="mt-[11px] flex items-center gap-[7px]">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} disabled={busy} />
          I've checked this app and want to uninstall it
        </label>
      )}
    </Dialog>
  );
}
