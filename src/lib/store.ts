// Minimal global store (no external dependency). Components subscribe with a selector
// and only re-render when the selected slice changes, so 5 Hz progress updates do not
// re-render the treemap.

import { useSyncExternalStore } from "react";
import { api, errorMessage } from "./api";
import type { ScanEvent, ScanProgress, ScanSummary, SystemInfo } from "./types";

export type View = "overview" | "map" | "cleanup" | "applications" | "intelligence" | "settings";
export type ThemePref = "system" | "light" | "dark";

export interface Notice {
  kind: "error" | "info";
  text: string;
}

export interface AppState {
  view: View;
  themePref: ThemePref;
  effectiveTheme: "light" | "dark";
  system: SystemInfo | null;
  scans: ScanSummary[];
  /** Live progress of the running scan, if any. */
  progress: ScanProgress | null;
  runningScanId: number | null;
  /** Scan currently shown in the Storage Map. */
  mapScanId: number | null;
  /** Bumped when the shown scan's data changes (e.g. a scan finished). */
  mapVersion: number;
  notice: Notice | null;
}

type Listener = () => void;

function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem("winbs.theme");
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    /* storage unavailable */
  }
  return "system";
}

const media = window.matchMedia("(prefers-color-scheme: dark)");

let state: AppState = {
  view: "overview",
  themePref: readThemePref(),
  effectiveTheme: "light",
  system: null,
  scans: [],
  progress: null,
  runningScanId: null,
  mapScanId: null,
  mapVersion: 0,
  notice: null,
};
const listeners = new Set<Listener>();

export function getState(): AppState {
  return state;
}

export function setState(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function applyTheme() {
  const effective = state.themePref === "system" ? (media.matches ? "dark" : "light") : state.themePref;
  document.documentElement.dataset.theme = effective;
  if (effective !== state.effectiveTheme) setState({ effectiveTheme: effective });
}

export function setThemePref(themePref: ThemePref) {
  try {
    localStorage.setItem("winbs.theme", themePref);
  } catch {
    /* ignore */
  }
  setState({ themePref });
  applyTheme();
}

media.addEventListener("change", applyTheme);

// ---------------------------------------------------------------------------
// Scans
// ---------------------------------------------------------------------------

export async function refreshScans() {
  try {
    setState({ scans: await api.listScans() });
  } catch (e) {
    setState({ notice: { kind: "error", text: `Could not load scan history: ${errorMessage(e)}` } });
  }
}

let pollTimer: number | undefined;

/** After a UI reload the progress channel is gone; fall back to polling. */
function pollActive() {
  window.clearInterval(pollTimer);
  pollTimer = window.setInterval(async () => {
    try {
      const p = await api.activeScan();
      if (p) {
        setState({ progress: p, runningScanId: p.scanId });
      } else {
        window.clearInterval(pollTimer);
        setState({ progress: null, runningScanId: null });
        await refreshScans();
        setState({ mapVersion: state.mapVersion + 1 });
      }
    } catch {
      window.clearInterval(pollTimer);
    }
  }, 500);
}

export async function initApp() {
  applyTheme();
  try {
    const [system, active] = await Promise.all([api.systemInfo(), api.activeScan()]);
    setState({ system });
    if (active) {
      setState({ progress: active, runningScanId: active.scanId, mapScanId: active.scanId });
      pollActive();
    }
  } catch (e) {
    setState({ notice: { kind: "error", text: errorMessage(e) } });
  }
  await refreshScans();
  const latest = state.scans.find((s) => s.status === "completed" || s.status === "cancelled");
  if (state.mapScanId == null && latest) setState({ mapScanId: latest.id });
}

export async function startScan(path: string) {
  if (state.runningScanId != null) {
    setState({ notice: { kind: "info", text: "A scan is already running." } });
    return;
  }
  const onEvent = (ev: ScanEvent) => {
    if (ev.type === "progress") {
      const { type: _t, ...progress } = ev;
      setState({ progress });
    } else {
      const { type: _t, ...summary } = ev;
      void onFinished(summary);
    }
  };
  try {
    const scanId = await api.startScan(path, onEvent);
    setState({ runningScanId: scanId, mapScanId: scanId, view: "map", notice: null });
    await refreshScans();
  } catch (e) {
    setState({ notice: { kind: "error", text: errorMessage(e) } });
  }
}

async function onFinished(summary: ScanSummary) {
  setState({ progress: null, runningScanId: null });
  await refreshScans();
  if (summary.status === "failed") {
    setState({ notice: { kind: "error", text: `Scan failed: ${summary.message ?? "unknown error"}` } });
  } else if (summary.status === "cancelled") {
    setState({ notice: { kind: "info", text: "Scan cancelled. Showing partial results." } });
  }
  setState({ mapVersion: state.mapVersion + 1 });
}

export async function cancelScan() {
  const id = state.runningScanId;
  if (id == null) return;
  try {
    await api.cancelScan(id);
  } catch (e) {
    setState({ notice: { kind: "error", text: errorMessage(e) } });
  }
}

export function openScanInMap(scanId: number) {
  setState({ mapScanId: scanId, view: "map" });
}
