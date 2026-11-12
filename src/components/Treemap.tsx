// Canvas treemap built on d3-hierarchy.
//
// Rendering to canvas (rather than thousands of SVG nodes) keeps interaction smooth.
// Hover is handled with direct DOM/canvas updates, so mouse movement never triggers a
// React re-render. Areas are exact: folders whose children were not all loaded carry an
// "N smaller items" leaf holding the remainder.

import { hierarchy, treemap, treemapSquarify, type HierarchyRectangularNode } from "d3-hierarchy";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { resolveCategoryColors, CATEGORY_LABELS } from "../lib/categories";
import { formatBytes, formatCount, formatDate } from "../lib/format";
import type { Aggregate, Category, Entry, SortKey, TreeNode } from "../lib/types";

interface Datum {
  key: string;
  entry: Entry | null;
  others: (Aggregate & { parent: Entry }) | null;
  children?: Datum[];
}

type LNode = HierarchyRectangularNode<Datum>;

function toDatum(node: TreeNode, isRoot: boolean): Datum {
  const hasChildren = node.children.length > 0 || (isRoot && node.others != null);
  if (!hasChildren && !isRoot) {
    return { key: `e${node.entry.id}`, entry: node.entry, others: null };
  }
  const children: Datum[] = node.children.map((c) => toDatum(c, false));
  if (node.others && node.others.size > 0) {
    children.push({ key: `o${node.entry.id}`, entry: null, others: { ...node.others, parent: node.entry } });
  }
  return { key: `e${node.entry.id}`, entry: node.entry, others: null, children };
}

function compare(sort: SortKey) {
  return (a: { data: Datum; value?: number }, b: { data: Datum; value?: number }) => {
    // "Smaller items" always sinks to the end.
    if (a.data.others && !b.data.others) return 1;
    if (b.data.others && !a.data.others) return -1;
    const ea = a.data.entry;
    const eb = b.data.entry;
    switch (sort) {
      case "name":
        return (ea?.name ?? "").localeCompare(eb?.name ?? "", undefined, { sensitivity: "base" });
      case "type": {
        const ka = ea?.kind === "directory" ? "" : (ea?.extension ?? "~");
        const kb = eb?.kind === "directory" ? "" : (eb?.extension ?? "~");
        return ka.localeCompare(kb) || (b.value ?? 0) - (a.value ?? 0);
      }
      case "modified":
        return (eb?.modifiedMs ?? 0) - (ea?.modifiedMs ?? 0);
      default:
        return (b.value ?? 0) - (a.value ?? 0);
    }
  };
}

const HEADER = 16;

export interface TreemapProps {
  tree: TreeNode;
  /** Absolute path of the folder being displayed (used for tooltips). */
  basePath: string;
  sort: SortKey;
  theme: string;
  highlight: Category | null;
  selectedId: number | null;
  onSelect: (entry: Entry) => void;
  onOpenFolder: (entry: Entry) => void;
}

export const Treemap = memo(function Treemap(props: TreemapProps) {
  const { tree, basePath, sort, theme, highlight, selectedId, onSelect, onOpenFolder } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const hoverRef = useRef<LNode | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // Track container size.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setSize({ w: Math.floor(width), h: Math.floor(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Layout (only recomputed when data, sort or size change).
  const nodes = useMemo(() => {
    if (size.w < 10 || size.h < 10) return [] as LNode[];
    const root = hierarchy<Datum>(toDatum(tree, true))
      .sum((d) => (d.children ? 0 : d.entry ? d.entry.size : (d.others?.size ?? 0)))
      .sort(compare(sort));
    const laid = treemap<Datum>()
      .tile(treemapSquarify.ratio(1.2))
      .size([size.w, size.h])
      .paddingInner(1)
      .paddingOuter((n) => (n.depth === 0 ? 0 : 2))
      .paddingTop((n) => (n.depth === 1 ? HEADER : 0))
      .round(true)(root);
    return laid.descendants().filter((n) => n.depth > 0 && n.x1 - n.x0 >= 1 && n.y1 - n.y0 >= 1);
  }, [tree, sort, size.w, size.h]);

  // Draw.
  const draw = useMemo(() => {
    return () => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = size.w * dpr;
      canvas.height = size.h * dpr;
      canvas.style.width = `${size.w}px`;
      canvas.style.height = `${size.h}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const cs = getComputedStyle(wrap);
      const colors = resolveCategoryColors(wrap);
      const gap = cs.getPropertyValue("--treemap-gap").trim();
      const label = cs.getPropertyValue("--treemap-label").trim();
      const header = cs.getPropertyValue("--treemap-header").trim();
      const accent = cs.getPropertyValue("--accent").trim();
      const faint = cs.getPropertyValue("--text-faint").trim();

      ctx.fillStyle = gap;
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.textBaseline = "top";

      const hovered = hoverRef.current;

      for (const n of nodes) {
        const w = n.x1 - n.x0;
        const h = n.y1 - n.y0;
        const e = n.data.entry;
        const isContainer = !!n.children;
        const dimmed =
          highlight != null &&
          !isContainer &&
          (e ? (e.kind === "directory" ? highlight !== "folder" : e.category !== highlight) : true);

        ctx.globalAlpha = dimmed ? 0.18 : 1;
        if (isContainer) {
          ctx.fillStyle = header;
        } else if (n.data.others) {
          ctx.fillStyle = faint;
          ctx.globalAlpha = dimmed ? 0.1 : 0.35;
        } else if (e?.kind === "link") {
          ctx.fillStyle = gap;
        } else {
          ctx.fillStyle = colors[e?.category ?? "other"];
        }
        ctx.fillRect(n.x0, n.y0, w, h);

        if (n === hovered) {
          ctx.globalAlpha = 0.18;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(n.x0, n.y0, w, h);
        }
        ctx.globalAlpha = 1;

        // Labels
        const name = e ? e.name : `${formatCount(n.data.others!.count)} smaller items`;
        if (isContainer) {
          if (w > 30) {
            ctx.font = "600 11px 'Segoe UI Variable Text','Segoe UI',sans-serif";
            ctx.fillStyle = label;
            drawText(ctx, `${name}  ·  ${formatBytes(n.value ?? 0)}`, n.x0 + 4, n.y0 + 2, w - 8);
          }
        } else if (w > 36 && h > 15 && !dimmed) {
          ctx.font = "11px 'Segoe UI Variable Text','Segoe UI',sans-serif";
          ctx.fillStyle = label;
          ctx.globalAlpha = n.data.others ? 0.8 : 0.92;
          drawText(ctx, name, n.x0 + 4, n.y0 + 3, w - 8);
          if (h > 30) {
            ctx.globalAlpha = 0.65;
            drawText(ctx, formatBytes(n.value ?? 0), n.x0 + 4, n.y0 + 16, w - 8);
          }
          ctx.globalAlpha = 1;
        }

        if (e && e.id === selectedId) {
          ctx.strokeStyle = accent;
          ctx.lineWidth = 2;
          ctx.strokeRect(n.x0 + 1, n.y0 + 1, w - 2, h - 2);
        }
      }
    };
  }, [nodes, size.w, size.h, highlight, selectedId]);

  useEffect(() => {
    draw();
  }, [draw, theme]);

  const hitTest = (x: number, y: number): LNode | null => {
    // Later nodes are deeper; search backwards to find the innermost match.
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (x >= n.x0 && x < n.x1 && y >= n.y0 && y < n.y1) return n;
    }
    return null;
  };

  const local = (ev: React.MouseEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };

  const onMove = (ev: React.MouseEvent) => {
    const { x, y } = local(ev);
    const n = hitTest(x, y);
    const tip = tipRef.current!;
    if (n !== hoverRef.current) {
      hoverRef.current = n;
      requestAnimationFrame(draw);
      if (n) tip.innerHTML = tooltipHtml(n, basePath);
      canvasRef.current!.style.cursor = n ? "pointer" : "default";
    }
    if (!n) {
      tip.style.display = "none";
      return;
    }
    tip.style.display = "block";
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const left = x + 14 + tw > size.w ? x - tw - 10 : x + 14;
    const top = y + 14 + th > size.h ? y - th - 10 : y + 14;
    tip.style.transform = `translate(${Math.max(0, left)}px, ${Math.max(0, top)}px)`;
  };

  const onLeave = () => {
    hoverRef.current = null;
    tipRef.current!.style.display = "none";
    requestAnimationFrame(draw);
  };

  const onClick = (ev: React.MouseEvent) => {
    const { x, y } = local(ev);
    const n = hitTest(x, y);
    if (!n) return;
    if (n.data.others) {
      // Open the folder that holds the smaller items (unless it is the current folder).
      if (n.depth > 1) onOpenFolder(n.data.others.parent);
      return;
    }
    const e = n.data.entry!;
    if (e.kind === "directory") onOpenFolder(e);
    else onSelect(e);
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden" data-theme-key={theme}>
      <canvas ref={canvasRef} onMouseMove={onMove} onMouseLeave={onLeave} onClick={onClick} />
      <div
        ref={tipRef}
        className="pointer-events-none absolute left-0 top-0 z-10 hidden max-w-sm rounded-md border border-line bg-surface px-3 py-2 text-[12px] shadow-lg"
      />
      {nodes.length === 0 && size.w > 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-muted">
          {tree.entry.size === 0 ? "This folder is empty (or contains only zero-byte items)." : ""}
        </div>
      )}
    </div>
  );
});

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number) {
  if (maxW <= 4) return;
  if (ctx.measureText(text).width <= maxW) {
    ctx.fillText(text, x, y);
    return;
  }
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + "…").width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  if (lo > 0) ctx.fillText(text.slice(0, lo) + "…", x, y);
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function joinPath(...parts: string[]): string {
  return parts.reduce((acc, p) => (acc === "" ? p : acc.endsWith("\\") ? acc + p : `${acc}\\${p}`), "");
}

function tooltipHtml(n: LNode, basePath: string): string {
  if (n.data.others) {
    const o = n.data.others;
    return `<div class="font-semibold">${formatCount(o.count)} smaller items</div>
      <div class="text-muted">in ${esc(o.parent.name)}</div>
      <div class="num mt-1">${formatBytes(o.size)}</div>
      <div class="mt-1 text-faint">Click to open the folder and see them individually.</div>`;
  }
  const e = n.data.entry!;
  const type =
    e.kind === "directory"
      ? "Folder"
      : e.kind === "link"
        ? "Link (not followed)"
        : `${e.extension ? `.${e.extension} · ` : ""}${CATEGORY_LABELS[e.category]}`;
  const extra =
    e.kind === "directory"
      ? `<div class="text-muted num">${formatCount(e.fileCount)} files · ${formatCount(e.dirCount)} folders</div>`
      : "";
  const path =
    n.depth > 1 && n.parent?.data.entry ? joinPath(basePath, n.parent.data.entry.name, e.name) : joinPath(basePath, e.name);
  return `<div class="font-semibold break-all">${esc(e.name)}</div>
    <div class="font-mono text-[11px] text-faint break-all">${esc(path)}</div>
    <div class="num mt-0.5">${formatBytes(e.size)}</div>
    <div class="text-muted">${esc(type)}</div>
    ${extra}
    <div class="text-faint">Modified ${esc(formatDate(e.modifiedMs))}</div>
    <div class="mt-1 text-faint">${e.kind === "directory" ? "Click to open" : "Click for details"}</div>`;
}
