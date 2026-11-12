import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ContentsList, SearchResults } from "../components/EntryList";
import { IconClose, IconRefresh, IconSearch } from "../components/Icons";
import { Inspector } from "../components/Inspector";
import { ScanProgressPanel } from "../components/ScanProgressPanel";
import { Treemap } from "../components/Treemap";
import { Button, Panel } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { CATEGORY_LABELS, FILE_CATEGORIES, categoryVar } from "../lib/categories";
import { formatBytes, formatCount, formatDate } from "../lib/format";
import { setState, startScan, useApp } from "../lib/store";
import type { Category, Crumb, Entry, KindFilter, SearchHit, SearchResult, SortKey, TreeNode } from "../lib/types";

export function StorageMapView() {
  const scanId = useApp((s) => s.mapScanId);
  const mapVersion = useApp((s) => s.mapVersion);
  const scans = useApp((s) => s.scans);
  const runningScanId = useApp((s) => s.runningScanId);
  const theme = useApp((s) => s.effectiveTheme);

  const scan = scans.find((s) => s.id === scanId) ?? null;
  const browsable = scans.filter((s) => s.status === "completed" || s.status === "cancelled");
  const isRunning = scanId != null && scanId === runningScanId;

  const [currentDirId, setCurrentDirId] = useState<number | null>(null);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const [basePath, setBasePath] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [sort, setSort] = useState<SortKey>("size");
  const [desc, setDesc] = useState(true);
  const [highlight, setHighlight] = useState<Category | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [tab, setTab] = useState<"contents" | "search">("contents");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [searchCategory, setSearchCategory] = useState<Category | null>(null);
  const [results, setResults] = useState<SearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Reset navigation when the scan (or its data) changes.
  const rootId = scan?.rootEntryId ?? null;
  useEffect(() => {
    setCurrentDirId(rootId);
    setSelectedId(rootId);
    setResults(null);
    setTab("contents");
  }, [scanId, rootId, mapVersion]);

  // Load treemap data + breadcrumbs for the current folder.
  useEffect(() => {
    if (currentDirId == null || isRunning) {
      setTree(null);
      return;
    }
    let stale = false;
    setLoadError(null);
    Promise.all([api.tree(currentDirId), api.details(currentDirId)])
      .then(([t, d]) => {
        if (stale) return;
        setTree(t);
        setCrumbs(d.ancestors);
        setBasePath(d.path);
      })
      .catch((e) => !stale && setLoadError(errorMessage(e)));
    return () => {
      stale = true;
    };
  }, [currentDirId, isRunning, mapVersion]);

  const openFolder = useCallback((id: number) => {
    setCurrentDirId(id);
    setSelectedId(id);
  }, []);
  const onOpenEntry = useCallback((e: Entry) => openFolder(e.id), [openFolder]);
  const onSelect = useCallback((e: Entry) => setSelectedId(e.id), []);

  // Backspace / Alt+Up: go to parent folder.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "SELECT") return;
      if (ev.key === "Backspace" || (ev.altKey && ev.key === "ArrowUp")) {
        if (crumbs.length > 1) {
          ev.preventDefault();
          openFolder(crumbs[crumbs.length - 2].id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [crumbs, openFolder]);

  // Debounced search.
  const searchSeq = useRef(0);
  useEffect(() => {
    if (scanId == null || isRunning) return;
    if (!query.trim() && !searchCategory) {
      setResults(null);
      return;
    }
    const seq = ++searchSeq.current;
    const t = window.setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const r = await api.search(scanId, query, kind, searchCategory);
        if (seq === searchSeq.current) {
          setResults(r);
          setTab("search");
        }
      } catch (e) {
        if (seq === searchSeq.current) setSearchError(errorMessage(e));
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [query, kind, searchCategory, scanId, isRunning]);

  const pickHit = (h: SearchHit) => {
    if (h.entry.kind === "directory") {
      openFolder(h.entry.id);
    } else if (h.entry.parentId != null) {
      setCurrentDirId(h.entry.parentId);
      setSelectedId(h.entry.id);
    }
  };

  const onSort = useCallback((k: SortKey, d: boolean) => {
    setSort(k);
    setDesc(d);
  }, []);

  const legend = useMemo(() => FILE_CATEGORIES, []);

  // ------------------------------------------------------------------ render

  if (scanId == null || (!scan && !isRunning)) {
    return (
      <EmptyState
        title="No scan selected"
        body="Choose a drive on the Overview page, or scan a specific folder, to build a storage map."
        action={
          <Button variant="primary" onClick={() => setState({ view: "overview" })}>
            Go to Overview
          </Button>
        }
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <h1 className="text-[18px] font-semibold">Storage Map</h1>
        <select
          className="h-8 max-w-[360px] rounded-md border border-line bg-surface px-2 text-[13px]"
          value={scanId}
          onChange={(e) => setState({ mapScanId: Number(e.target.value) })}
          aria-label="Scan"
        >
          {isRunning && scan && <option value={scan.id}>{scan.rootPath} (scanning…)</option>}
          {browsable.map((s) => (
            <option key={s.id} value={s.id}>
              {s.rootPath} · {formatDate(s.finishedAtMs)}
              {s.status === "cancelled" ? " (partial)" : ""}
            </option>
          ))}
        </select>
        {scan && !isRunning && (
          <div className="num text-[12px] text-muted">
            {formatBytes(scan.totalSize)} · {formatCount(scan.fileCount)} files · {formatCount(scan.dirCount)} folders
          </div>
        )}
        <div className="flex-1" />
        {scan && !isRunning && (
          <Button onClick={() => void startScan(scan.rootPath)} disabled={runningScanId != null}>
            <IconRefresh /> Rescan
          </Button>
        )}
      </div>

      {isRunning ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ScanProgressPanel />
          <p className="mt-3 text-[12px] text-muted">
            The interactive map opens automatically when the scan finishes. Cancelling keeps the partial results.
          </p>
        </div>
      ) : (
        <>
          {scan && <ScanBanners status={scan.status} errorCount={scan.errorCount} elevated={scan.elevated} />}

          {/* Toolbar */}
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <Breadcrumbs crumbs={crumbs} onNavigate={openFolder} />
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <IconSearch className="pointer-events-none absolute left-2.5 top-2 text-faint" />
                <input
                  className="h-8 w-64 rounded-md border border-line bg-surface pl-8 pr-7 text-[13px] placeholder:text-faint"
                  placeholder="Search names in this scan"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  maxLength={256}
                  spellCheck={false}
                />
                {query && (
                  <button
                    type="button"
                    className="absolute right-1.5 top-1.5 rounded p-0.5 text-faint hover:text-fg"
                    onClick={() => setQuery("")}
                    aria-label="Clear search"
                  >
                    <IconClose width={14} height={14} />
                  </button>
                )}
              </div>
              <select
                className="h-8 rounded-md border border-line bg-surface px-2 text-[13px]"
                value={kind}
                onChange={(e) => setKind(e.target.value as KindFilter)}
                aria-label="Entry kind"
              >
                <option value="all">Files & folders</option>
                <option value="files">Files only</option>
                <option value="folders">Folders only</option>
              </select>
              <select
                className="h-8 rounded-md border border-line bg-surface px-2 text-[13px]"
                value={searchCategory ?? ""}
                onChange={(e) => setSearchCategory((e.target.value || null) as Category | null)}
                aria-label="File type"
              >
                <option value="">Any type</option>
                {FILE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
              <select
                className="h-8 rounded-md border border-line bg-surface px-2 text-[13px]"
                value={sort}
                onChange={(e) => onSort(e.target.value as SortKey, e.target.value === "size" || e.target.value === "modified")}
                aria-label="Sort"
              >
                <option value="size">Sort by size</option>
                <option value="name">Sort by name</option>
                <option value="type">Sort by type</option>
                <option value="modified">Sort by modified</option>
              </select>
            </div>
          </div>

          {/* Body */}
          <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_340px] gap-3">
            <div className="flex min-h-0 flex-col gap-2">
              <Panel className="relative min-h-0 flex-[3] overflow-hidden">
                {loadError ? (
                  <div className="p-4 text-danger">{loadError}</div>
                ) : tree ? (
                  <Treemap
                    tree={tree}
                    basePath={basePath}
                    sort={sort}
                    theme={theme}
                    highlight={highlight}
                    selectedId={selectedId}
                    onSelect={onSelect}
                    onOpenFolder={onOpenEntry}
                  />
                ) : (
                  <div className="p-4 text-faint">Loading…</div>
                )}
              </Panel>

              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-[11px] text-faint">Highlight:</span>
                {legend.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setHighlight(highlight === c ? null : c)}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] ${
                      highlight === c ? "bg-surface-3 text-fg" : highlight ? "text-faint hover:text-fg" : "text-muted hover:text-fg"
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: `var(${categoryVar(c)})` }} />
                    {CATEGORY_LABELS[c]}
                  </button>
                ))}
                {highlight && (
                  <button type="button" className="ml-1 text-[11px] text-accent" onClick={() => setHighlight(null)}>
                    Clear
                  </button>
                )}
              </div>

              <Panel className="flex min-h-0 flex-[2] flex-col overflow-hidden">
                <div className="flex items-center gap-1 border-b border-line px-2 pt-1.5">
                  <TabButton active={tab === "contents"} onClick={() => setTab("contents")}>
                    Contents
                  </TabButton>
                  <TabButton active={tab === "search"} onClick={() => setTab("search")}>
                    Search results{results ? ` (${results.hits.length}${results.truncated ? "+" : ""})` : ""}
                  </TabButton>
                  {searching && <span className="ml-2 text-[11px] text-faint">Searching…</span>}
                </div>
                <div className="min-h-0 flex-1">
                  {tab === "contents" ? (
                    tree && (
                      <ContentsList
                        parent={tree.entry}
                        sort={sort}
                        desc={desc}
                        onSort={onSort}
                        selectedId={selectedId}
                        onSelect={onSelect}
                        onOpenFolder={onOpenEntry}
                        reloadKey={mapVersion}
                      />
                    )
                  ) : searchError ? (
                    <div className="p-3 text-danger">{searchError}</div>
                  ) : results ? (
                    <SearchResults
                      hits={results.hits}
                      truncated={results.truncated}
                      rootSize={scan?.totalSize ?? 0}
                      selectedId={selectedId}
                      onPick={pickHit}
                    />
                  ) : (
                    <div className="p-3 text-muted">Type in the search box to find files and folders by name.</div>
                  )}
                </div>
              </Panel>
            </div>

            <Panel className="min-h-0 overflow-hidden">
              <Inspector entryId={selectedId} reloadKey={mapVersion} onOpenFolder={openFolder} />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`-mb-px border-b-2 px-2.5 pb-1.5 text-[12px] font-medium ${
        active ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

function ScanBanners({ status, errorCount, elevated }: { status: string; errorCount: number; elevated: boolean }) {
  return (
    <>
      {status === "cancelled" && (
        <div className="rounded-md border border-line bg-warn-soft px-3 py-2 text-[12px] text-warn">
          This scan was cancelled. Sizes reflect only the folders scanned before cancellation; folders marked “Not
          scanned” show 0 bytes.
        </div>
      )}
      {errorCount > 0 && (
        <div className="rounded-md border border-line bg-surface px-3 py-2 text-[12px] text-muted">
          {errorCount.toLocaleString()} item{errorCount === 1 ? "" : "s"} could not be read and{" "}
          {errorCount === 1 ? "is" : "are"} not included in the totals.
          {!elevated && " Some protected system folders are only readable when WinBS runs as administrator."}
        </div>
      )}
    </>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-md text-center">
        <div className="text-[16px] font-semibold">{title}</div>
        <p className="mt-2 text-muted">{body}</p>
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}
