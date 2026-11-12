import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { categoryVar } from "../lib/categories";
import { formatBytes, formatDate, percent } from "../lib/format";
import type { Entry, SearchHit, SortKey } from "../lib/types";
import { IconFolder, IconLink } from "./Icons";
import { Button } from "./ui";

const PAGE = 200;

function KindIcon({ e }: { e: Entry }) {
  if (e.kind === "directory") return <IconFolder className="shrink-0 text-muted" />;
  if (e.kind === "link") return <IconLink className="shrink-0 text-muted" />;
  return <span className="mx-[3px] h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `var(${categoryVar(e.category)})` }} />;
}

function typeText(e: Entry) {
  if (e.kind === "directory") return "Folder";
  if (e.kind === "link") return "Link";
  return e.extension ? e.extension.toUpperCase() : "File";
}

function SortHeader({
  label,
  k,
  sort,
  desc,
  onSort,
  className = "",
}: {
  label: string;
  k: SortKey;
  sort: SortKey;
  desc: boolean;
  onSort: (k: SortKey, desc: boolean) => void;
  className?: string;
}) {
  const active = sort === k;
  return (
    <button
      type="button"
      className={`truncate text-left hover:text-fg ${active ? "text-fg" : ""} ${className}`}
      onClick={() => onSort(k, active ? !desc : k === "size" || k === "modified")}
    >
      {label}
      {active ? (desc ? " ↓" : " ↑") : ""}
    </button>
  );
}

const GRID = "grid grid-cols-[minmax(0,1fr)_90px_110px_70px_140px] items-center gap-3";

function Row({
  e,
  parentSize,
  selected,
  onSelect,
  onOpen,
  subtitle,
}: {
  e: Entry;
  parentSize: number;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  subtitle?: string;
}) {
  return (
    <div
      role="row"
      tabIndex={0}
      className={`${GRID} cursor-default px-3 py-1 text-[12px] ${selected ? "bg-accent-soft" : "hover:bg-surface-2"}`}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") onOpen();
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <KindIcon e={e} />
        <div className="min-w-0">
          <div className={`truncate ${e.hidden ? "text-muted" : ""}`} title={e.name}>
            {e.name}
          </div>
          {subtitle && (
            <div className="truncate font-mono text-[10px] text-faint" title={subtitle}>
              {subtitle}
            </div>
          )}
        </div>
      </div>
      <div className="num text-right">{formatBytes(e.size)}</div>
      <div className="flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full bg-accent/70" style={{ width: `${parentSize ? (e.size / parentSize) * 100 : 0}%` }} />
        </div>
        <span className="num w-10 text-right text-[11px] text-muted">{percent(e.size, parentSize)}</span>
      </div>
      <div className="truncate text-muted">{typeText(e)}</div>
      <div className="num truncate text-muted">{formatDate(e.modifiedMs)}</div>
    </div>
  );
}

/** Paginated, sortable list of a folder's direct children. */
export function ContentsList({
  parent,
  sort,
  desc,
  onSort,
  selectedId,
  onSelect,
  onOpenFolder,
  reloadKey,
}: {
  parent: Entry;
  sort: SortKey;
  desc: boolean;
  onSort: (k: SortKey, desc: boolean) => void;
  selectedId: number | null;
  onSelect: (e: Entry) => void;
  onOpenFolder: (e: Entry) => void;
  reloadKey: number;
}) {
  const [items, setItems] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError(null);
    api
      .children(parent.id, sort, desc, 0, PAGE)
      .then((p) => {
        if (stale) return;
        setItems(p.items);
        setTotal(p.total);
      })
      .catch((e) => !stale && setError(errorMessage(e)))
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [parent.id, sort, desc, reloadKey]);

  const loadMore = async () => {
    setLoading(true);
    try {
      const p = await api.children(parent.id, sort, desc, items.length, PAGE);
      setItems((prev) => [...prev, ...p.items]);
      setTotal(p.total);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className={`${GRID} border-b border-line px-3 py-1.5 text-[11px] text-muted`}>
        <SortHeader label="Name" k="name" sort={sort} desc={desc} onSort={onSort} />
        <SortHeader label="Size" k="size" sort={sort} desc={desc} onSort={onSort} className="text-right" />
        <span>% of folder</span>
        <SortHeader label="Type" k="type" sort={sort} desc={desc} onSort={onSort} />
        <SortHeader label="Modified" k="modified" sort={sort} desc={desc} onSort={onSort} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" role="table">
        {error && <div className="p-3 text-danger">{error}</div>}
        {!error && items.length === 0 && !loading && <div className="p-3 text-muted">This folder is empty.</div>}
        {items.map((e) => (
          <Row
            key={e.id}
            e={e}
            parentSize={parent.size}
            selected={e.id === selectedId}
            onSelect={() => onSelect(e)}
            onOpen={() => (e.kind === "directory" ? onOpenFolder(e) : onSelect(e))}
          />
        ))}
        {items.length < total && (
          <div className="flex items-center gap-3 p-3">
            <Button onClick={() => void loadMore()} disabled={loading}>
              Load more
            </Button>
            <span className="num text-[12px] text-muted">
              Showing {items.length.toLocaleString()} of {total.toLocaleString()}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function SearchResults({
  hits,
  truncated,
  rootSize,
  selectedId,
  onPick,
}: {
  hits: SearchHit[];
  truncated: boolean;
  rootSize: number;
  selectedId: number | null;
  onPick: (hit: SearchHit) => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className={`${GRID} border-b border-line px-3 py-1.5 text-[11px] text-muted`}>
        <span>Name (largest first)</span>
        <span className="text-right">Size</span>
        <span>% of scan</span>
        <span>Type</span>
        <span>Modified</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {hits.length === 0 && <div className="p-3 text-muted">No matches.</div>}
        {hits.map((h) => (
          <Row
            key={h.entry.id}
            e={h.entry}
            parentSize={rootSize}
            selected={h.entry.id === selectedId}
            onSelect={() => onPick(h)}
            onOpen={() => onPick(h)}
            subtitle={h.path}
          />
        ))}
        {truncated && (
          <div className="p-3 text-[12px] text-muted">Showing the largest {hits.length} matches. Refine the search to narrow results.</div>
        )}
      </div>
    </div>
  );
}
