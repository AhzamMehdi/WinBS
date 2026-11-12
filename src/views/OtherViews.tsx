import { Panel } from "../components/ui";
import { setThemePref, useApp, type ThemePref } from "../lib/store";

export function PlaceholderView({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <Panel className="max-w-lg p-6">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-warn">Not available in this version</div>
        <h1 className="mt-1 text-[18px] font-semibold">{title}</h1>
        <p className="mt-2 text-muted">{description}</p>
        <p className="mt-3 text-[12px] text-faint">
          This section is intentionally empty. It will be built after the scanner and storage map are proven stable.
        </p>
      </Panel>
    </div>
  );
}

export function SettingsView() {
  const themePref = useApp((s) => s.themePref);
  const system = useApp((s) => s.system);
  const options: { value: ThemePref; label: string }[] = [
    { value: "system", label: "Match Windows" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];
  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <h1 className="text-[20px] font-semibold">Settings</h1>
        <Panel className="p-4">
          <div className="font-semibold">Appearance</div>
          <div className="mt-3 flex gap-2" role="radiogroup">
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={themePref === o.value}
                onClick={() => setThemePref(o.value)}
                className={`h-8 rounded-md border px-3 text-[13px] ${
                  themePref === o.value ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-muted hover:text-fg"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="font-semibold">About this installation</div>
          <dl className="mt-3 grid grid-cols-[160px_1fr] gap-y-2 text-[12px]">
            <dt className="text-faint">Version</dt>
            <dd>{system?.version ?? "—"}</dd>
            <dt className="text-faint">Permissions</dt>
            <dd>
              {system?.elevated
                ? "Running as administrator"
                : "Standard user — some protected system folders cannot be read and are reported as unreadable."}
            </dd>
            <dt className="text-faint">Scan database</dt>
            <dd className="selectable break-all font-mono text-[11px]">{system?.databasePath ?? "—"}</dd>
          </dl>
          <p className="mt-3 text-[12px] text-faint">
            Scan results are stored only on this computer. WinBS sends nothing over the network.
          </p>
        </Panel>
      </div>
    </div>
  );
}
