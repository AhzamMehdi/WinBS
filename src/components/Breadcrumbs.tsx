import type { Crumb } from "../lib/types";
import { IconChevron, IconUp } from "./Icons";

export function Breadcrumbs({ crumbs, onNavigate }: { crumbs: Crumb[]; onNavigate: (id: number) => void }) {
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : null;
  return (
    <nav className="flex min-w-0 items-center gap-1" aria-label="Breadcrumb">
      <button
        type="button"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40"
        disabled={!parent}
        onClick={() => parent && onNavigate(parent.id)}
        title="Up to parent folder (Backspace)"
      >
        <IconUp />
      </button>
      <ol className="flex min-w-0 items-center overflow-hidden">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={c.id} className={`flex min-w-0 items-center ${last ? "shrink-0" : "shrink"}`}>
              {i > 0 && <IconChevron className="mx-0.5 shrink-0 text-faint" width={12} height={12} />}
              <button
                type="button"
                disabled={last}
                onClick={() => onNavigate(c.id)}
                className={`truncate rounded px-1.5 py-0.5 ${last ? "font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg"}`}
                title={c.name}
              >
                {c.name}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
