// Junk Cleaner: measured junk by category with safety guidance. The review dialog shows
// exactly what a cleanup includes; Clean deletes it (Rust skips anything in use, read-only,
// protected, or temp files under a day old) and measures again.

import { useEffect, useMemo, useState } from "react";
import { SAFETY_LABELS } from "../lib/categories";
import { formatAgo, formatBytes, formatCount } from "../lib/format";
import { api, errorMessage } from "../lib/api";
import { copyText, measureJunk, notify, openContextMenu, setState, useApp, setSelection } from "../lib/store";
import type { JunkCategory, JunkLocation } from "../lib/types";
import { Dialog, EmptyState, InfoBar, PropRow, Splitter, ToolButton, ToolSep, usePaneWidth } from "../win/Controls";
import { G, Glyph, SafetyIndicator, SafetyNote } from "../win/Glyph";
import { ListView, type Column } from "../win/ListView";
import { DetailsFrame, TabStatus, TabToolbar, reveal } from "./shared";

const CATEGORY_GLYPH: Record<string, string> = {
  temp: "",
  windowsCache: "",
  browserCache: "",
  recycleBin: "",
  thumbnails: "",
  appCache: "",
  logs: "",
};

type Row = { type: "category"; key: string; cat: JunkCategory } | { type: "location"; key: string; cat: JunkCategory; loc: JunkLocation };

export function JunkTab() {
  const junk = useApp((s) => s.junk);
  const report = junk.data;
  const [checked, setChecked] = useState<Set<string> | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [width, dragWidth] = usePaneWidth(300);

  useEffect(() => {
    if (!report && !junk.loading && !junk.error) void measureJunk();
  }, [report, junk.loading, junk.error]);
  useEffect(() => {
    const onRefresh = () => void measureJunk();
    window.addEventListener("winbs:refresh", onRefresh);
    return () => window.removeEventListener("winbs:refresh", onRefresh);
  }, []);

  // Default selection: categories that are generally safe and hold data.
  const ticks = useMemo(() => checked ?? new Set((report?.categories ?? []).filter((c) => c.level === "safe" && c.bytes > 0).map((c) => c.id)), [checked, report]);
  const toggle = (id: string) => {
    const next = new Set(ticks);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChecked(next);
  };

  const rows: Row[] = [];
  for (const cat of report?.categories ?? []) {
    rows.push({ type: "category", key: cat.id, cat });
    if (expanded.has(cat.id)) cat.locations.forEach((loc, i) => rows.push({ type: "location", key: `${cat.id}/${i}`, cat, loc }));
  }
  const sel = rows.find((r) => r.key === selected) ?? null;
  const chosen = (report?.categories ?? []).filter((c) => ticks.has(c.id));
  const chosenBytes = chosen.reduce((a, c) => a + c.bytes, 0);

  useEffect(() => {
    const path = sel?.type === "location" ? sel.loc.path : "";
    setSelection(path ? { name: sel!.type === "location" ? sel!.loc.label : "", path } : null);
  }, [sel]);

  const setExpand = (id: string, open: boolean) => {
    const next = new Set(expanded);
    if (open) next.add(id);
    else next.delete(id);
    setExpanded(next);
  };

  const columns: Column<Row>[] = [
    {
      key: "name",
      title: "Name",
      width: 300,
      render: (r) =>
        r.type === "category" ? (
          <>
            <span
              className="expander"
              onMouseDown={(e) => {
                e.stopPropagation();
                setExpand(r.cat.id, !expanded.has(r.cat.id));
              }}
            >
              {r.cat.locations.length > 0 && <Glyph g={expanded.has(r.cat.id) ? G.chevronDownSmall : G.chevronRightSmall} size={8} />}
            </span>
            <input
              type="checkbox"
              checked={ticks.has(r.cat.id)}
              onChange={() => toggle(r.cat.id)}
              onMouseDown={(e) => e.stopPropagation()}
              aria-label={`Include ${r.cat.name}`}
            />
            <Glyph g={CATEGORY_GLYPH[r.cat.id] ?? G.page} size={14} style={{ color: "var(--text-2)" }} />
            <span className="truncate">{r.cat.name}</span>
          </>
        ) : (
          <>
            <span style={{ width: 54, flexShrink: 0 }} />
            <span className="truncate">{r.loc.label}</span>
            {r.loc.status !== "ok" && (
              <span title={r.loc.status === "denied" ? "Needs administrator rights to measure" : "Some items could not be read"} style={{ color: "var(--text-3)" }}>
                <Glyph g={G.admin} size={11} />
              </span>
            )}
          </>
        ),
      tip: (r) => (r.type === "category" ? r.cat.description : r.loc.path),
    },
    {
      key: "items",
      title: "Items",
      width: 90,
      align: "right",
      render: (r) => formatCount(r.type === "category" ? r.cat.files : r.loc.files),
    },
    { key: "size", title: "Size", width: 90, align: "right", render: (r) => formatBytes(r.type === "category" ? r.cat.bytes : r.loc.bytes) },
    {
      key: "safety",
      title: "Safety",
      width: 120,
      render: (r) => {
        const level = r.type === "category" ? r.cat.level : r.loc.level;
        return <SafetyIndicator level={level} reason={r.type === "location" ? r.loc.reason : undefined} />;
      },
    },
    {
      key: "where",
      title: "Location",
      width: 300,
      render: (r) => <span className="truncate" style={{ color: "var(--text-2)" }}>{r.type === "category" ? r.cat.description : r.loc.path || "All drives"}</span>,
    },
  ];

  return (
    <>
      <TabToolbar>
        <ToolButton glyph={G.refresh} label={junk.loading ? "Measuring…" : "Measure again"} onClick={() => void measureJunk()} disabled={junk.loading} title="Measure again (F5)" />
        <ToolButton glyph={G.broom} label="Review selected…" onClick={() => setReview(true)} disabled={chosen.length === 0} />
        <ToolSep />
        <ToolButton
          glyph={G.reveal}
          label="Show in Explorer"
          onClick={() => sel?.type === "location" && sel.loc.path && reveal(sel.loc.path)}
          disabled={sel?.type !== "location" || !sel.loc.path}
        />
        <ToolSep />
        <ToolButton label="Select all" onClick={() => setChecked(new Set((report?.categories ?? []).map((c) => c.id)))} disabled={!report} />
        <ToolButton label="Select none" onClick={() => setChecked(new Set())} disabled={!report} />
      </TabToolbar>

      <InfoBar kind="info">WinBS measures junk but does not remove files yet. Use Review selected to see exactly what a cleanup would include.</InfoBar>
      {junk.error && <InfoBar>{junk.error}</InfoBar>}

      {!report ? (
        <EmptyState glyph={G.broom} title={junk.loading ? "Measuring junk…" : "Junk has not been measured"}>
          {junk.loading ? "Checking temporary files, caches, logs and the Recycle Bin." : "Choose Measure again on the toolbar."}
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1">
          <ListView
            id="junk"
            ariaLabel="Junk categories"
            className="min-h-0 min-w-0 flex-1"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.key}
            selected={selected}
            onSelect={(r) => setSelected(r.key)}
            onActivate={(r) => (r.type === "category" ? setExpand(r.cat.id, !expanded.has(r.cat.id)) : r.loc.path && reveal(r.loc.path))}
            onKeyDown={(e, r) => {
              if (!r) return false;
              if (e.key === " " && r.type === "category") {
                toggle(r.cat.id);
                return true;
              }
              if (e.key === "ArrowRight" && r.type === "category") {
                setExpand(r.cat.id, true);
                return true;
              }
              if (e.key === "ArrowLeft") {
                if (r.type === "category") setExpand(r.cat.id, false);
                else setSelected(r.cat.id);
                return true;
              }
              return false;
            }}
            onContextMenu={(r, e) =>
              r &&
              openContextMenu(
                e,
                r.type === "category"
                  ? [
                      { label: ticks.has(r.cat.id) ? "&Exclude from review" : "&Include in review", onClick: () => toggle(r.cat.id) },
                      { label: expanded.has(r.cat.id) ? "&Collapse" : "E&xpand", onClick: () => setExpand(r.cat.id, !expanded.has(r.cat.id)) },
                    ]
                  : [
                      { label: "Show in File &Explorer", disabled: !r.loc.path, onClick: () => reveal(r.loc.path) },
                      { label: "Copy &path", disabled: !r.loc.path, onClick: () => void copyText(r.loc.path) },
                    ],
              )
            }
          />
          <Splitter direction="vertical" onDrag={dragWidth} />
          <DetailsFrame width={width}>
            <div className="flex h-full flex-col gap-[11px] overflow-y-auto p-3">
              <fieldset className="group">
                <legend>Selected for review</legend>
                <div className="text-[13px] font-semibold">{formatBytes(chosenBytes)}</div>
                <div style={{ color: "var(--text-2)" }}>
                  in {chosen.length} of {report.categories.length} categories
                </div>
                <div className="mt-2 flex flex-col gap-[3px]">
                  {chosen.map((c) => (
                    <div key={c.id} className="flex items-center gap-2">
                      <SafetyIndicator level={c.level} short />
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      <span className="num">{formatBytes(c.bytes)}</span>
                    </div>
                  ))}
                </div>
              </fieldset>
              {sel && (
                <div>
                  <div className="font-semibold">{sel.type === "category" ? sel.cat.name : sel.loc.label}</div>
                  <div className="mt-1" style={{ color: "var(--text-2)" }}>
                    {sel.type === "category" ? sel.cat.description : sel.loc.path || "Recycle Bin on every drive"}
                  </div>
                  {sel.type === "location" && sel.loc.status !== "ok" && (
                    <div className="mt-2">
                      {sel.loc.status === "denied"
                        ? "WinBS needs administrator rights to measure this location, so it shows as empty."
                        : "Some items here could not be read, so the size is a minimum."}
                    </div>
                  )}
                  <div className="mt-2">
                    <SafetyNote
                      level={sel.type === "category" ? sel.cat.level : sel.loc.level}
                      reason={
                        sel.type === "location"
                          ? sel.loc.reason
                          : `${SAFETY_LABELS[sel.cat.level]} overall. Expand the category to see the guidance for each location.`
                      }
                    />
                  </div>
                </div>
              )}
              <div style={{ color: "var(--text-3)" }}>Measured {formatAgo(report.measuredAtMs)}.</div>
            </div>
          </DetailsFrame>
        </div>
      )}

      {review && report && <ReviewDialog categories={chosen} onClose={() => setReview(false)} />}

      <TabStatus>
        <div>{report ? `${formatBytes(report.categories.reduce((a, c) => a + c.bytes, 0))} found` : junk.loading ? "Measuring…" : ""}</div>
        <div className="min-w-0 flex-1">{report ? `${formatBytes(chosenBytes)} selected for review` : ""}</div>
      </TabStatus>
    </>
  );
}

function ReviewDialog({ categories, onClose }: { categories: JunkCategory[]; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const clean = async () => {
    setBusy(true);
    try {
      const { result, report } = await api.cleanJunk(categories.map((c) => c.id));
      setState({ junk: { data: report, loading: false, error: null } });
      const skipped = result.skipped ? ` ${formatCount(result.skipped)} in use or recent ${result.skipped === 1 ? "item was" : "items were"} left alone.` : "";
      notify("info", `Freed ${formatBytes(result.bytes)} by removing ${formatCount(result.files)} items.${skipped}`);
      onClose();
    } catch (e) {
      notify("error", errorMessage(e));
      setBusy(false);
    }
  };
  const total = categories.reduce((a, c) => a + c.bytes, 0);
  const files = categories.reduce((a, c) => a + c.files, 0);
  const reviewItems = categories.flatMap((c) => c.locations.filter((l) => l.level !== "safe" && l.bytes > 0));
  return (
    <Dialog
      title="Review cleanup"
      onClose={onClose}
      width={600}
      buttons={
        <>
          <button type="button" className="btn" disabled={busy || total === 0} onClick={() => void clean()}>
            {busy ? "Cleaning…" : "Clean"}
          </button>
          <button type="button" className="btn default" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </>
      }
    >
      <p className="m-0">
        A cleanup of the selected categories would include <b>{formatCount(files)} items</b> totalling <b>{formatBytes(total)}</b>:
      </p>
      <div className="mt-[7px] max-h-[300px] overflow-y-auto border p-2" style={{ borderColor: "var(--line-strong)", borderRadius: 4 }}>
        {categories.map((c) => (
          <div key={c.id} className="mb-2">
            <div className="flex items-center gap-2 font-semibold">
              <span className="min-w-0 flex-1">{c.name}</span>
              <span className="num">{formatBytes(c.bytes)}</span>
            </div>
            {c.locations
              .filter((l) => l.bytes > 0)
              .map((l) => (
                <div key={l.path || l.label} className="flex items-center gap-2 pl-4">
                  <SafetyIndicator level={l.level} reason={l.reason} short />
                  <span className="min-w-0 flex-1 truncate" title={l.path}>
                    {l.label}
                  </span>
                  <span className="num" style={{ color: "var(--text-2)" }}>
                    {formatBytes(l.bytes)}
                  </span>
                </div>
              ))}
          </div>
        ))}
      </div>
      {reviewItems.length > 0 && (
        <div className="mt-[11px]">
          <SafetyNote level="review" reason={`${reviewItems.length} location${reviewItems.length === 1 ? " needs" : "s need"} review first: ${reviewItems.map((l) => l.label).join(", ")}. Hover a dot to see why.`} />
        </div>
      )}
      <div className="mt-[11px]">
        <PropRow label="Removal">
          Deleted for good, not moved to the Recycle Bin (except Recycle Bin itself, which is emptied). Files in use, read-only files, protected locations and temporary files
          less than a day old are always skipped. Some locations need File &gt; Restart as administrator.
        </PropRow>
      </div>
    </Dialog>
  );
}
