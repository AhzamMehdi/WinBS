import { useEffect, type ComponentType, type SVGProps } from "react";
import {
  IconApps,
  IconBroom,
  IconClose,
  IconLock,
  IconMap,
  IconOverview,
  IconSettings,
  IconShield,
} from "./components/Icons";
import { initApp, setState, useApp, type View } from "./lib/store";
import { OverviewView } from "./views/OverviewView";
import { PlaceholderView, SettingsView } from "./views/OtherViews";
import { StorageMapView } from "./views/StorageMapView";

interface NavItem {
  view: View;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  available: boolean;
}

const NAV: NavItem[] = [
  { view: "overview", label: "Overview", icon: IconOverview, available: true },
  { view: "map", label: "Storage Map", icon: IconMap, available: true },
  { view: "cleanup", label: "Smart Cleanup", icon: IconBroom, available: false },
  { view: "applications", label: "Applications", icon: IconApps, available: false },
  { view: "intelligence", label: "File Intelligence", icon: IconShield, available: false },
  { view: "settings", label: "Settings", icon: IconSettings, available: true },
];

function Sidebar() {
  const view = useApp((s) => s.view);
  const running = useApp((s) => s.runningScanId != null);
  const elevated = useApp((s) => s.system?.elevated);
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-surface">
      <div className="flex items-center gap-2 px-4 pb-4 pt-5">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-[12px] font-bold text-white">W</div>
        <div>
          <div className="text-[14px] font-semibold leading-tight">WinBS</div>
          <div className="text-[11px] leading-tight text-faint">Storage intelligence</div>
        </div>
      </div>
      <nav className="flex flex-1 flex-col gap-0.5 px-2">
        {NAV.map((item) => {
          const active = view === item.view;
          const Icon = item.icon;
          return (
            <button
              key={item.view}
              type="button"
              onClick={() => setState({ view: item.view })}
              className={`flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] ${
                active ? "bg-surface-3 font-medium text-fg" : "text-muted hover:bg-surface-2 hover:text-fg"
              } ${item.available ? "" : "opacity-60"}`}
            >
              <Icon />
              <span className="flex-1">{item.label}</span>
              {item.view === "map" && running && <span className="h-1.5 w-1.5 rounded-full bg-accent" title="Scan running" />}
              {!item.available && <span className="text-[10px] uppercase tracking-wide text-faint">Soon</span>}
            </button>
          );
        })}
      </nav>
      <div className="border-t border-line px-4 py-3 text-[11px] text-faint">
        <div className="flex items-center gap-1.5">
          <IconLock width={12} height={12} />
          {elevated == null ? "…" : elevated ? "Administrator" : "Standard user"}
        </div>
        <div className="mt-0.5">Read-only · no deletion</div>
      </div>
    </aside>
  );
}

function NoticeBar() {
  const notice = useApp((s) => s.notice);
  if (!notice) return null;
  return (
    <div
      className={`flex items-center gap-3 border-b border-line px-4 py-2 text-[12px] ${
        notice.kind === "error" ? "bg-danger-soft text-danger" : "bg-accent-soft text-fg"
      }`}
      role={notice.kind === "error" ? "alert" : "status"}
    >
      <span className="flex-1">{notice.text}</span>
      <button type="button" onClick={() => setState({ notice: null })} aria-label="Dismiss" className="opacity-70 hover:opacity-100">
        <IconClose width={14} height={14} />
      </button>
    </div>
  );
}

function Content() {
  const view = useApp((s) => s.view);
  switch (view) {
    case "overview":
      return <OverviewView />;
    case "map":
      return <StorageMapView />;
    case "settings":
      return <SettingsView />;
    case "cleanup":
      return (
        <PlaceholderView
          title="Smart Cleanup"
          description="Reviewing and safely removing cleanup candidates, with quarantine and restore. Requires the File Intelligence engine first."
        />
      );
    case "applications":
      return (
        <PlaceholderView
          title="Applications"
          description="Installed applications, their storage, official uninstallers and leftover review."
        />
      );
    case "intelligence":
      return (
        <PlaceholderView
          title="File Intelligence"
          description="Deterministic local classification of files as safe to review, needs review, or protected."
        />
      );
  }
}

export default function App() {
  useEffect(() => {
    void initApp();
  }, []);
  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <NoticeBar />
        <div className="min-h-0 flex-1">
          <Content />
        </div>
      </main>
    </div>
  );
}
