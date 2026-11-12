import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useState } from "react";
import { IconDrive, IconFolder, IconRefresh } from "../components/Icons";
import { ScanProgressPanel } from "../components/ScanProgressPanel";
import { Badge, Button, Panel, UsageBar } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { formatBytes, formatCount, formatRelative } from "../lib/format";
import { openScanInMap, setState, startScan, useApp } from "../lib/store";
import type { DriveInfo, DriveType, ScanSummary } from "../lib/types";

const DRIVE_TYPE: Record<DriveType, string> = {
  fixed: "Local disk",
  removable: "Removable",
  network: "Network",
  optical: "Optical",
  ramDisk: "RAM disk",
  unknown: "Unknown",
};

function sameRoot(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}

export function OverviewView() {
  const scans = useApp((s) => s.scans);
  const runningScanId = useApp((s) => s.runningScanId);
  const [drives, setDrives] = useState<DriveInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDrives(await api.listDrives());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const scanFolder = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: "Choose a folder to scan" });
      if (typeof picked === "string") await startScan(picked);
    } catch (e) {
      setState({ notice: { kind: "error", text: errorMessage(e) } });
    }
  };

  const busy = runningScanId != null;
  const available = drives?.filter((d) => d.available) ?? [];
  const total = available.reduce((a, d) => a + (d.totalBytes ?? 0), 0);
  const used = available.reduce((a, d) => a + (d.usedBytes ?? 0), 0);
  const lastScan = scans.find((s) => s.status !== "running") ?? null;
  const folderScans = scans.filter((s) => s.rootPath.length > 3 && s.status !== "running");

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-semibold">Overview</h1>
            <p className="text-muted">See where your storage goes. Scanning only reads metadata — nothing is changed or deleted.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => void load()} title="Refresh drives">
              <IconRefresh /> Refresh
            </Button>
            <Button onClick={() => void scanFolder()} disabled={busy}>
              <IconFolder /> Scan a folder…
            </Button>
          </div>
        </div>

        <ScanProgressPanel showPartial={false} />

        {/* Summary */}
        <div className="grid grid-cols-4 gap-3">
          <SummaryTile label="Total capacity" value={formatBytes(total)} sub={`${available.length} available volume${available.length === 1 ? "" : "s"}`} />
          <SummaryTile label="Used" value={formatBytes(used)} sub={total ? `${((used / total) * 100).toFixed(0)}% of capacity` : "—"} />
          <SummaryTile label="Free" value={formatBytes(total - used)} sub="across available volumes" />
          <SummaryTile
            label="Last scan"
            value={lastScan ? formatRelative(lastScan.finishedAtMs ?? lastScan.startedAtMs) : "Never"}
            sub={lastScan ? `${lastScan.rootPath} · ${statusText(lastScan)}` : "Scan a drive to begin"}
          />
        </div>

        {error && <div className="rounded-md bg-danger-soft px-3 py-2 text-danger">Could not list drives: {error}</div>}

        <div>
          <h2 className="mb-2 text-[13px] font-semibold text-muted">Drives</h2>
          {drives == null ? (
            <div className="text-faint">Detecting drives…</div>
          ) : drives.length === 0 ? (
            <div className="text-muted">No drives detected.</div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3">
              {drives.map((d) => (
                <DriveCard
                  key={d.root}
                  drive={d}
                  lastScan={scans.find((s) => sameRoot(s.rootPath, d.root) && s.status !== "running") ?? null}
                  busy={busy}
                />
              ))}
            </div>
          )}
        </div>

        {folderScans.length > 0 && (
          <div>
            <h2 className="mb-2 text-[13px] font-semibold text-muted">Folder scans</h2>
            <Panel className="divide-y divide-line">
              {folderScans.map((s) => (
                <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                  <IconFolder className="text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium" title={s.rootPath}>
                      {s.rootPath}
                    </div>
                    <div className="num text-[12px] text-muted">
                      {formatBytes(s.totalSize)} · {formatCount(s.fileCount)} files · {formatRelative(s.finishedAtMs)}
                    </div>
                  </div>
                  <StatusBadge scan={s} />
                  {s.status !== "failed" && <Button onClick={() => openScanInMap(s.id)}>View</Button>}
                  <Button variant="ghost" onClick={() => void startScan(s.rootPath)} disabled={busy}>
                    Rescan
                  </Button>
                </div>
              ))}
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}

function statusText(s: ScanSummary) {
  switch (s.status) {
    case "completed":
      return "complete";
    case "cancelled":
      return "partial";
    case "failed":
      return "failed";
    default:
      return "running";
  }
}

function StatusBadge({ scan }: { scan: ScanSummary }) {
  if (scan.status === "completed") return <Badge tone="ok">Complete</Badge>;
  if (scan.status === "cancelled") return <Badge tone="warn">Partial</Badge>;
  if (scan.status === "failed") return <Badge tone="danger">Failed</Badge>;
  return <Badge tone="accent">Running</Badge>;
}

function SummaryTile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Panel className="px-4 py-3">
      <div className="text-[11px] uppercase tracking-wide text-faint">{label}</div>
      <div className="num mt-0.5 text-[20px] font-semibold">{value}</div>
      <div className="truncate text-[12px] text-muted" title={sub}>
        {sub}
      </div>
    </Panel>
  );
}

function DriveCard({ drive: d, lastScan, busy }: { drive: DriveInfo; lastScan: ScanSummary | null; busy: boolean }) {
  const title = d.label ? `${d.label} (${d.letter}:)` : `${DRIVE_TYPE[d.driveType]} (${d.letter}:)`;
  return (
    <Panel className={`flex flex-col gap-3 p-4 ${d.available ? "" : "opacity-70"}`}>
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-surface-2 text-muted">
          <IconDrive width={18} height={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{title}</div>
          <div className="text-[12px] text-muted">
            {DRIVE_TYPE[d.driveType]}
            {d.filesystem ? ` · ${d.filesystem}` : ""}
          </div>
        </div>
      </div>

      {d.available && d.totalBytes != null ? (
        <div>
          <UsageBar used={d.usedBytes ?? 0} total={d.totalBytes} />
          <div className="num mt-1.5 flex justify-between text-[12px] text-muted">
            <span>{formatBytes(d.usedBytes)} used</span>
            <span>
              {formatBytes(d.freeBytes)} free of {formatBytes(d.totalBytes)}
            </span>
          </div>
        </div>
      ) : (
        <div className="text-[12px] text-warn">Unavailable{d.error ? `: ${d.error}` : ""}</div>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
        <div className="min-w-0 text-[12px] text-muted">
          {lastScan ? (
            <span className="flex items-center gap-1.5">
              <StatusBadge scan={lastScan} />
              <span className="truncate">
                {formatRelative(lastScan.finishedAtMs)} · {formatBytes(lastScan.totalSize)}
              </span>
            </span>
          ) : (
            "Not scanned yet"
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {lastScan && lastScan.status !== "failed" && <Button onClick={() => openScanInMap(lastScan.id)}>View</Button>}
          <Button variant="primary" disabled={!d.available || busy} onClick={() => void startScan(d.root)}>
            {lastScan ? "Rescan" : "Scan"}
          </Button>
        </div>
      </div>
    </Panel>
  );
}
