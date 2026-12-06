// Options (property sheet), About, Keyboard shortcuts and Clear history dialogs.

import { useEffect, useState } from "react";
import { api, errorMessage } from "./lib/api";
import { SAFETY_LABELS } from "./lib/categories";
import { formatBytes } from "./lib/format";
import { TABS, notify, recycle, refreshScans, restartAsAdmin, setState, updateSettings, useApp, type AppState, type Settings } from "./lib/store";
import type { RuleInfo, SystemDetails } from "./lib/types";
import { Dialog, PropRow } from "./win/Controls";
import { G, Glyph, SafetyIndicator } from "./win/Glyph";
import { reveal } from "./tabs/shared";
import { SignInDialog } from "./SignIn";

const close = () => setState({ dialog: null });

export function DialogHost() {
  const dialog = useApp((s) => s.dialog);
  const confirmRecycle = useApp((s) => s.confirmRecycle);
  if (confirmRecycle) return <RecycleDialog item={confirmRecycle} />;
  if (dialog === "options") return <OptionsDialog />;
  if (dialog === "about") return <AboutDialog />;
  if (dialog === "shortcuts") return <ShortcutsDialog />;
  if (dialog === "clearHistory") return <ClearHistoryDialog />;
  if (dialog === "signIn") return <SignInDialog />;
  return null;
}

function useSystemDetails() {
  const [d, setD] = useState<SystemDetails | null>(null);
  useEffect(() => {
    api.systemDetails().then(setD).catch(() => undefined);
  }, []);
  return d;
}

type Page = "general" | "appearance" | "safety";

function OptionsDialog() {
  const settings = useApp((s) => s.settings);
  const [draft, setDraft] = useState<Settings>(settings);
  const [page, setPage] = useState<Page>("general");
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const set = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));
  const apply = () => updateSettings(draft);

  return (
    <Dialog
      title="Options"
      onClose={close}
      width={560}
      buttons={
        <>
          <button
            type="button"
            className="btn default"
            onClick={() => {
              apply();
              close();
            }}
          >
            OK
          </button>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={apply} disabled={!dirty}>
            Apply
          </button>
        </>
      }
    >
      <div className="tabstrip" role="tablist" style={{ background: "transparent", padding: 0 }}>
        {(
          [
            ["general", "General"],
            ["appearance", "Appearance"],
            ["safety", "Safety and privacy"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" className="tab" aria-selected={page === id} onClick={() => setPage(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex min-h-[330px] flex-col gap-[11px] border border-t-0 p-[11px]" style={{ borderColor: "var(--line-strong)", background: "var(--pane)" }}>
        {page === "general" && (
          <>
            <fieldset className="group">
              <legend>Startup</legend>
              <label className="flex items-center gap-[7px]">
                Open WinBS on
                <select className="combo" value={draft.startTab} onChange={(e) => set({ startTab: e.target.value as Settings["startTab"] })}>
                  {TABS.map((t) => (
                    <option key={t.id} value={t.id}>
                      the {t.label} tab
                    </option>
                  ))}
                  <option value="last">the tab I used last</option>
                </select>
              </label>
            </fieldset>
            <fieldset className="group">
              <legend>Scanning</legend>
              <label className="flex items-center gap-[7px]">
                Folders read at once
                <select className="combo" value={draft.scanThreads} onChange={(e) => set({ scanThreads: Number(e.target.value) })}>
                  <option value={0}>Automatic (recommended)</option>
                  <option value={2}>2 (gentler on hard drives)</option>
                  <option value={4}>4</option>
                  <option value={8}>8 (fastest on SSDs)</option>
                </select>
              </label>
              <div className="mt-[7px]" style={{ color: "var(--text-2)" }}>
                Scanning reads file information only. It never opens, changes or deletes your files.
              </div>
            </fieldset>
            <fieldset className="group">
              <legend>Sizes</legend>
              <label className="flex items-center gap-[7px]">
                <input type="radio" name="units" checked={!draft.decimalUnits} onChange={() => set({ decimalUnits: false })} />
                Like File Explorer (1 KB = 1,024 bytes)
              </label>
              <label className="mt-[5px] flex items-center gap-[7px]">
                <input type="radio" name="units" checked={draft.decimalUnits} onChange={() => set({ decimalUnits: true })} />
                Like drive makers (1 kB = 1,000 bytes)
              </label>
            </fieldset>
          </>
        )}
        {page === "appearance" && (
          <>
            <fieldset className="group">
              <legend>Theme</legend>
              {(
                [
                  ["system", "Use my Windows setting"],
                  ["light", "Light"],
                  ["dark", "Dark"],
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="mb-[5px] flex items-center gap-[7px]">
                  <input type="radio" name="theme" checked={draft.theme === v} onChange={() => set({ theme: v })} />
                  {label}
                </label>
              ))}
              <label className="mt-[4px] flex items-center gap-[7px]">
                <input type="checkbox" checked={draft.useWindowsAccent} onChange={(e) => set({ useWindowsAccent: e.target.checked })} />
                Use my Windows accent color
              </label>
            </fieldset>
            <fieldset className="group">
              <legend>Treemap</legend>
              <label className="flex items-center gap-[7px]">
                Color tiles
                <select className="combo" value={draft.treemapColors} onChange={(e) => set({ treemapColors: e.target.value as Settings["treemapColors"] })}>
                  <option value="type">by file type</option>
                  <option value="safety">by safety</option>
                </select>
              </label>
              <label className="mt-[7px] flex items-center gap-[7px]">
                <input type="checkbox" checked={draft.treemapLabels} onChange={(e) => set({ treemapLabels: e.target.checked })} />
                Show names on tiles
              </label>
            </fieldset>
            <fieldset className="group">
              <legend>Window</legend>
              <label className="flex items-center gap-[7px]">
                <input type="checkbox" checked={draft.showStatusBar} onChange={(e) => set({ showStatusBar: e.target.checked })} />
                Show the status bar
              </label>
              <label className="mt-[5px] flex items-center gap-[7px]">
                <input type="checkbox" checked={draft.showDetails} onChange={(e) => set({ showDetails: e.target.checked })} />
                Show the details pane
              </label>
            </fieldset>
          </>
        )}
        {page === "safety" && <SafetyPage draft={draft} set={set} />}
      </div>
    </Dialog>
  );
}

function SafetyPage({ draft, set }: { draft: Settings; set: (p: Partial<Settings>) => void }) {
  const [rules, setRules] = useState<RuleInfo[]>([]);
  const details = useSystemDetails();
  useEffect(() => {
    api.safetyRules().then(setRules).catch(() => undefined);
  }, []);
  return (
    <>
      <fieldset className="group">
        <legend>Safety guidance</legend>
        <div style={{ color: "var(--text-2)" }}>
          WinBS rates items with fixed rules about known Windows locations. Names alone are never trusted, and anything unrecognized is marked Review first. The
          ratings are guidance, not a guarantee.
        </div>
        <div className="mt-[7px] max-h-[110px] overflow-y-auto border p-[5px]" style={{ borderColor: "var(--line)" }}>
          {rules.map((r) => (
            <div key={r.rule} className="flex gap-2 py-[2px]">
              <span style={{ width: 104, flexShrink: 0 }}>
                <SafetyIndicator level={r.level} />
              </span>
              <span className="min-w-0">{r.reason}</span>
            </div>
          ))}
        </div>
        <label className="mt-[7px] flex items-center gap-[7px]">
          <input type="checkbox" checked={draft.includeProtected} onChange={(e) => set({ includeProtected: e.target.checked })} />
          Show {SAFETY_LABELS.protected.toLowerCase()} items in Large Files, Duplicates and Empty Folders
        </label>
      </fieldset>
      <fieldset className="group">
        <legend>Privacy</legend>
        <div>Scan results stay on this PC. WinBS does not connect to the internet.</div>
        <PropRow label="Scan database">
          {details ? `${details.databasePath} (${formatBytes(details.databaseBytes)})` : ""}
        </PropRow>
        <div className="mt-[5px] flex gap-[7px]">
          <button type="button" className="btn" onClick={() => details && reveal(details.databasePath)} disabled={!details}>
            Open folder
          </button>
          <button type="button" className="btn" onClick={() => setState({ dialog: "clearHistory" })}>
            Clear scan history…
          </button>
        </div>
      </fieldset>
      <fieldset className="group">
        <legend>Administrator access</legend>
        <div className="flex items-center gap-[7px]">
          <Glyph g={G.admin} size={14} />
          <span className="flex-1">
            {details?.elevated
              ? "WinBS is running as administrator and can read protected folders."
              : "WinBS is running as a standard user. Some protected folders cannot be read."}
          </span>
          {details && !details.elevated && (
            <button type="button" className="btn" onClick={() => void restartAsAdmin()}>
              Restart as administrator
            </button>
          )}
        </div>
      </fieldset>
    </>
  );
}

function AboutDialog() {
  const d = useSystemDetails();
  return (
    <Dialog
      title="About WinBS"
      onClose={close}
      width={440}
      buttons={
        <button type="button" className="btn default" onClick={close}>
          OK
        </button>
      }
    >
      <div className="flex gap-[11px]">
        <img src="/icon.png" width={48} height={48} alt="" />
        <div>
          <div className="text-[14px] font-semibold">WinBS</div>
          <div>Version {d?.version ?? ""}</div>
          <div className="mt-[7px]" style={{ color: "var(--text-2)" }}>
            Shows what is using your storage and which of it is safe to deal with. It only changes something when you ask, and every change is checked against its safety rules first.
          </div>
        </div>
      </div>
      <div className="mt-[11px] border-t pt-[7px]" style={{ borderColor: "var(--line)" }}>
        <PropRow label="Windows">{d ? `${d.osName} (build ${d.osBuild})` : ""}</PropRow>
        <PropRow label="WebView2">{d?.webviewVersion ?? ""}</PropRow>
        <PropRow label="Built with">Tauri, React, d3-hierarchy and SQLite</PropRow>
        <PropRow label="Log files">{d?.logDir ?? ""}</PropRow>
      </div>
    </Dialog>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Ctrl+1 to Ctrl+9", "Switch tabs"],
  ["Ctrl+Tab, Ctrl+Shift+Tab", "Next or previous tab"],
  ["Ctrl+F", "Search in the current tab"],
  ["F5", "Refresh, or rescan in Disk Analyzer"],
  ["Ctrl+O", "Scan a folder"],
  ["Alt, then a letter", "Open a menu"],
  ["Arrow keys, Home, End", "Move through lists"],
  ["Right, Left", "Expand or collapse a folder"],
  ["Backspace", "Up one folder in Disk Analyzer"],
  ["Enter", "Open the selected item"],
  ["Shift+F10, Menu key", "Show the context menu"],
  ["Ctrl+Shift+C", "Copy the selected item's path"],
  ["Alt+Enter", "Properties of the selected item"],
  ["Esc", "Close a menu or dialog"],
];

function ShortcutsDialog() {
  return (
    <Dialog
      title="Keyboard shortcuts"
      onClose={close}
      width={440}
      buttons={
        <button type="button" className="btn default" onClick={close}>
          OK
        </button>
      }
    >
      <div className="grid grid-cols-[170px_1fr] gap-y-[5px]">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k} className="contents">
            <span style={{ color: "var(--text-2)" }}>{k}</span>
            <span>{v}</span>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function ClearHistoryDialog() {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const freed = await api.clearScanHistory();
      await refreshScans();
      setState({ scanId: null, dataVersion: Date.now() });
      notify("info", `Scan history cleared. ${formatBytes(freed)} freed.`);
      close();
    } catch (e) {
      notify("error", errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Clear scan history"
      onClose={close}
      width={420}
      buttons={
        <>
          <button type="button" className="btn default" onClick={() => void run()} disabled={busy}>
            {busy ? "Clearing…" : "Clear history"}
          </button>
          <button type="button" className="btn" onClick={close} disabled={busy}>
            Cancel
          </button>
        </>
      }
    >
      <div className="flex gap-[11px]">
        <Glyph g={G.warning} size={28} style={{ color: "var(--review)" }} />
        <div>
          Remove all saved scan results from WinBS? You will need to scan again to use Disk Analyzer and the scan-based tools.
          <div className="mt-[7px]" style={{ color: "var(--text-2)" }}>
            This deletes only WinBS's own database records. Your files are not affected.
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function RecycleDialog({ item }: { item: NonNullable<AppState["confirmRecycle"]> }) {
  const cancel = () => setState({ confirmRecycle: null });
  const go = () => {
    setState({ confirmRecycle: null });
    void recycle([item.path], item.name);
  };
  return (
    <Dialog
      title="Move to Recycle Bin"
      onClose={cancel}
      width={460}
      buttons={
        <>
          <button type="button" className="btn default" onClick={go}>
            Move to Recycle Bin
          </button>
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
        </>
      }
    >
      <p className="m-0">
        Move {item.folder ? "the folder" : ""} <b>{item.name}</b> ({formatBytes(item.size)}) to the Recycle Bin?
      </p>
      <p className="mt-[7px] mb-0 selectable break-all" style={{ color: "var(--text-2)" }}>
        {item.path}
      </p>
      <p className="mt-[7px] mb-0" style={{ color: "var(--text-2)" }}>
        You can restore it from the Recycle Bin. On drives without one, Windows asks before deleting it for good.
      </p>
    </Dialog>
  );
}
