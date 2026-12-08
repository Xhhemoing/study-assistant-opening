import type { AssetGraphContext, AssetGraphLens, AssetGraphNodeId } from "@aistudy/contracts";

/** A read-only handoff: the existing workbench owns learning writes and intent keys. */
export function freeMapHref(options: {
  context: AssetGraphContext;
  lens: AssetGraphLens;
  focus?: AssetGraphNodeId | null;
  view?: "workbench";
  minutes?: 15;
  example?: "series";
}): string {
  const params = new URLSearchParams({ context: options.context.kind, lens: options.lens });
  if (options.context.kind !== "workspace") params.set("id", options.context.id);
  if (options.focus) params.set("focus", options.focus);
  if (options.view) params.set("view", options.view);
  if (options.minutes) params.set("minutes", String(options.minutes));
  if (options.example) params.set("example", options.example);
  return `/opening/map?${params.toString()}`;
}

export function FreeMapModes({ mode, onChange }: {
  mode: "exam" | "study";
  onChange: (mode: "exam" | "study") => void;
}) {
  return (
    <div className="flex shrink-0 gap-1 rounded-ctl border border-line bg-surface-2 p-1" role="group" aria-label="观察方式">
      {([['exam', '考前复习'], ['study', '整理关系']] as const).map(([value, label]) => (
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => onChange(value)}
          className={`rounded-ctl px-3 py-1.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${mode === value ? 'bg-accent text-white' : 'text-text-2 hover:bg-surface'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}
