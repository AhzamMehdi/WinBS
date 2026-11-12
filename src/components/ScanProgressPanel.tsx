import { cancelScan, useApp } from "../lib/store";
import { formatBytes, formatCount, formatDuration } from "../lib/format";
import { Button, Panel, Stat } from "./ui";

/** Live scan status with partial results (largest top-level items found so far). */
export function ScanProgressPanel({ showPartial = true }: { showPartial?: boolean }) {
  const progress = useApp((s) => s.progress);
  const runningScanId = useApp((s) => s.runningScanId);
  if (runningScanId == null) return null;

  const finalizing = progress?.phase === "finalizing";
  const maxSize = progress?.topLevel[0]?.size ?? 0;

  return (
    <Panel className="p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-semibold">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
            </span>
            {finalizing ? "Finalising folder totals…" : "Scanning"} {progress?.rootPath}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-faint" title={progress?.currentPath}>
            {progress?.currentPath || "Starting…"}
          </div>
        </div>
        <Button variant="danger" onClick={() => void cancelScan()} disabled={finalizing}>
          Cancel scan
        </Button>
      </div>

      <div className="mt-4 grid grid-cols-5 gap-4">
        <Stat label="Size found" value={formatBytes(progress?.bytes ?? 0)} />
        <Stat label="Files" value={formatCount(progress?.files ?? 0)} />
        <Stat label="Folders" value={formatCount(progress?.dirs ?? 0)} />
        <Stat label="Unreadable" value={formatCount(progress?.errors ?? 0)} />
        <Stat label="Elapsed" value={formatDuration(progress?.elapsedMs ?? 0)} />
      </div>

      {showPartial && progress && progress.topLevel.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 text-[11px] uppercase tracking-wide text-faint">Largest so far (partial)</div>
          <div className="space-y-1">
            {progress.topLevel.map((item) => (
              <div key={item.name} className="flex items-center gap-3 text-[12px]">
                <div className="w-48 truncate text-muted" title={item.name}>
                  {item.name}
                </div>
                <div className="h-2 flex-1 overflow-hidden rounded-sm bg-surface-3">
                  <div
                    className="h-full rounded-sm"
                    style={{
                      width: `${maxSize ? Math.max(0.5, (item.size / maxSize) * 100) : 0}%`,
                      background: item.isDir ? "var(--cat-executable)" : "var(--cat-other)",
                    }}
                  />
                </div>
                <div className="num w-20 text-right text-muted">{formatBytes(item.size)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}
