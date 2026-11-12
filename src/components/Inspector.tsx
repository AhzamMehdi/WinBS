import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { CATEGORY_LABELS } from "../lib/categories";
import { formatBytes, formatCount, formatDate } from "../lib/format";
import type { EntryDetails } from "../lib/types";
import { IconFile, IconFolder, IconLink } from "./Icons";
import { Badge, Button } from "./ui";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-2 py-1.5">
      <div className="text-faint">{label}</div>
      <div className="selectable min-w-0 break-words text-fg">{children}</div>
    </div>
  );
}

function Unavailable({ note }: { note: string }) {
  return (
    <span className="text-faint" title={note}>
      Not available yet
    </span>
  );
}

export function Inspector({
  entryId,
  reloadKey,
  onOpenFolder,
}: {
  entryId: number | null;
  reloadKey: number;
  onOpenFolder: (id: number) => void;
}) {
  const [details, setDetails] = useState<EntryDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (entryId == null) {
      setDetails(null);
      return;
    }
    let stale = false;
    setError(null);
    api
      .details(entryId)
      .then((d) => !stale && setDetails(d))
      .catch((e) => !stale && setError(errorMessage(e)));
    return () => {
      stale = true;
    };
  }, [entryId, reloadKey]);

  if (entryId == null) {
    return <div className="p-4 text-muted">Select a file or folder to see its details.</div>;
  }
  if (error) return <div className="p-4 text-danger">{error}</div>;
  if (!details || details.entry.id !== entryId) return <div className="p-4 text-faint">Loading…</div>;

  const { entry: e, live } = details;
  const Icon = e.kind === "directory" ? IconFolder : e.kind === "link" ? IconLink : IconFile;
  const typeLabel =
    e.kind === "directory"
      ? "Folder"
      : e.kind === "link"
        ? "Symbolic link / junction"
        : `${CATEGORY_LABELS[e.category]} file`;

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(details.path);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4">
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
          <Icon width={18} height={18} />
        </div>
        <div className="min-w-0">
          <div className="selectable break-all text-[14px] font-semibold">{e.name}</div>
          <div className="num text-[13px] text-muted">{formatBytes(e.size, 2)}</div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {e.hidden && <Badge>Hidden</Badge>}
        {e.system && <Badge>System</Badge>}
        {e.readOnly && <Badge>Read-only</Badge>}
        {e.access === "denied" && <Badge tone="warn">Access denied</Badge>}
        {e.access === "error" && <Badge tone="warn">Read error</Badge>}
        {e.scanState === "notFollowed" && <Badge tone="accent">Link not followed</Badge>}
        {e.scanState === "notScanned" && <Badge tone="warn">Not scanned</Badge>}
        {!live.exists && <Badge tone="danger">No longer on disk</Badge>}
        {live.exists && live.changedSinceScan && <Badge tone="warn">Changed since scan</Badge>}
      </div>

      <div className="mt-3 flex gap-2">
        <Button onClick={() => void copyPath()}>{copied ? "Copied" : "Copy path"}</Button>
        {e.kind === "directory" && <Button onClick={() => onOpenFolder(e.id)}>Open in map</Button>}
      </div>

      <div className="mt-4 divide-y divide-line border-y border-line text-[12px]">
        <Row label="Location">
          <span className="font-mono text-[11px]">{details.path}</span>
        </Row>
        <Row label="Parent">
          <span className="font-mono text-[11px]">{details.parentPath ?? "—"}</span>
        </Row>
        <Row label="Type">{typeLabel}</Row>
        <Row label="Extension">{e.extension ? `.${e.extension}` : "—"}</Row>
        <Row label="Size">
          <span className="num">
            {formatBytes(e.size, 2)} ({e.size.toLocaleString()} bytes)
          </span>
        </Row>
        <Row label="Size on disk">
          {e.kind === "file" ? (
            live.allocatedSize != null ? (
              <span className="num">{formatBytes(live.allocatedSize, 2)}</span>
            ) : (
              <span className="text-faint">Unavailable</span>
            )
          ) : (
            <span className="text-faint">Only measured for files</span>
          )}
        </Row>
        {e.kind === "directory" && (
          <>
            <Row label="Contains">
              <span className="num">
                {formatCount(e.fileCount)} files, {formatCount(e.dirCount)} folders
              </span>
            </Row>
            <Row label="Direct items">
              <span className="num">{formatCount(e.childCount)}</span>
            </Row>
          </>
        )}
        <Row label="Created">{formatDate(e.createdMs)}</Row>
        <Row label="Modified">{formatDate(e.modifiedMs)}</Row>
        <Row label="Attributes">
          <span className="num font-mono text-[11px]">0x{e.attributes.toString(16).padStart(4, "0")}</span>
        </Row>
      </div>

      <div className="mt-4 text-[11px] uppercase tracking-wide text-faint">Intelligence</div>
      <div className="mt-1 divide-y divide-line border-y border-line text-[12px]">
        <Row label="Application">
          <Unavailable note="Application ownership arrives with the Application Intelligence milestone." />
        </Row>
        <Row label="Safety">
          <Unavailable note="Safety classification arrives with the File Intelligence milestone." />
        </Row>
        <Row label="Recommendation">
          <Unavailable note="Recommendations are not produced until classification exists." />
        </Row>
      </div>
      <p className="mt-2 text-[11px] text-faint">
        WinBS does not classify or remove files in this version. Scanning is read-only.
      </p>
    </div>
  );
}
