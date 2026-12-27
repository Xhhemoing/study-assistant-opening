"use client";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Group, Panel, Separator, type PanelImperativeHandle } from "react-resizable-panels";
import { PanelsTopLeft, X } from "lucide-react";
import { useLayoutPref, type SplitPane } from "../shell/use-layout-pref";
import { ui } from "../ui/controls";

export type SplitPaneSpec = { label: string; icon: ReactNode; render: () => ReactNode };
export type SplitPanes = Partial<Record<SplitPane, SplitPaneSpec>>;

/** A single auxiliary surface; legacy multi-pane preferences show the most recent available pane. */
export const MAX_SPLIT_PANES = 1;
export function toggleSplitPane(current: readonly SplitPane[], pane: SplitPane): SplitPane[] {
  return current.includes(pane) ? current.filter(item => item !== pane).slice(-MAX_SPLIT_PANES) : [pane];
}
export function visibleSplitPanes(current: readonly SplitPane[], panes: SplitPanes): SplitPane[] {
  return current.filter(pane => Boolean(panes[pane])).slice(-MAX_SPLIT_PANES);
}

const LAST_PANE_KEY = "aistudy.split.last-pane";
let lastPane: SplitPane | null = null;
function rememberPane(pane: SplitPane) {
  lastPane = pane;
  try { window.localStorage.setItem(LAST_PANE_KEY, pane); } catch { /* This session still remembers the choice. */ }
}
function availablePanes(panes: SplitPanes) { return (Object.keys(panes) as SplitPane[]).filter(pane => panes[pane]); }
function previousPane(panes: SplitPanes): SplitPane | undefined {
  let saved: string | null = lastPane;
  try { saved = window.localStorage.getItem(LAST_PANE_KEY); } catch { /* Use this session's choice. */ }
  return availablePanes(panes).find(pane => pane === saved) ?? availablePanes(panes)[0];
}
const WIDE_QUERY = "(min-width: 1024px)";
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY);
    const sync = () => setWide(query.matches);
    sync(); query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return wide;
}

export const DEFAULT_SPLIT_TOOLS_WIDTH = 30;
export const SPLIT_SETTLE_MS = 320;
export const SPLIT_SNAP_THRESHOLD = 3;
export const SPLIT_PRESETS = [
  { tools: 30, label: "7:3", ariaLabel: "将分栏设为 7:3（默认）" },
  { tools: 40, label: "6:4", ariaLabel: "将分栏设为 6:4" },
  { tools: 50, label: "5:5", ariaLabel: "将分栏设为 5:5" },
] as const;

/** Snap drag-released widths near a preset ratio; leave other widths untouched. */
export function snapSplitWidth(toolsWidth: number): number {
  for (const preset of SPLIT_PRESETS) {
    if (Math.abs(toolsWidth - preset.tools) <= SPLIT_SNAP_THRESHOLD) return preset.tools;
  }
  return toolsWidth;
}

function prefersReducedMotion(element: Element | null): boolean {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
  if (element?.closest?.('[data-motion="reduce"]')) return true;
  if (typeof document !== "undefined" && document.documentElement?.getAttribute("data-motion") === "reduce") return true;
  return false;
}

/** One stable main/editor tree: resizable on desktop, content/tool switching on narrow screens. */
export function SplitView({ panes, children, suspended = false, restoring = false, onSuspendedPaneAvailable, onRestoreClose }: {
  panes: SplitPanes; children: ReactNode; suspended?: boolean; restoring?: boolean;
  onSuspendedPaneAvailable?: (available: boolean) => void;
  onRestoreClose?: () => void;
}) {
  const [pref, setPref] = useLayoutPref();
  const wide = useWide();
  const [settling, setSettling] = useState(false);
  const visited = useRef(new Set<SplitPane>());
  const previousPane = useRef<SplitPane | undefined>(undefined);
  const wasSuspended = useRef(false);
  const capturedPane = useRef<SplitPane | undefined>(undefined);
  const requested = visibleSplitPanes(pref.split, panes)[0];
  if (suspended && !wasSuspended.current) capturedPane.current = previousPane.current;
  if (!suspended) { capturedPane.current = undefined; previousPane.current = requested; }
  wasSuspended.current = suspended;
  const restorable = capturedPane.current && panes[capturedPane.current] && visited.current.has(capturedPane.current) ? capturedPane.current : undefined;
  const selected = suspended ? restoring ? restorable : undefined : requested;
  const restoreMode = Boolean(suspended && restoring);
  const fullWidth = Boolean(selected && (!wide || restoreMode));
  const available = availablePanes(panes);
  const tabs = restoreMode ? restorable ? [restorable] : [] : available;
  const saved = selected ? pref.splitLayouts[selected] : undefined;
  const desiredWidth = selected ? saved?.[selected] ?? DEFAULT_SPLIT_TOOLS_WIDTH : 0;
  const [measuredLayout, setMeasuredLayout] = useState<{ pane: SplitPane; tools: number } | null>(null);
  const activeToolsWidth = selected && measuredLayout?.pane === selected ? measuredLayout.tools : desiredWidth;
  const toolPanel = useRef<PanelImperativeHandle | null>(null);
  const groupEl = useRef<HTMLDivElement | null>(null);
  const surface = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const dragging = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  if (selected) visited.current.add(selected);
  const clearSettling = useCallback(() => {
    if (settleTimer.current !== null) {
      clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    setSettling(false);
  }, []);
  const beginSettling = useCallback(() => {
    if (dragging.current || prefersReducedMotion(groupEl.current)) {
      clearSettling();
      return;
    }
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    setSettling(true);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      setSettling(false);
    }, SPLIT_SETTLE_MS);
  }, [clearSettling]);
  const applyPresetWidth = useCallback((toolsWidth: number) => {
    if (!wide || !selected || suspended || restoreMode) return;
    dragging.current = false;
    beginSettling();
    toolPanel.current?.resize(`${toolsWidth}%`);
    const applied = toolPanel.current?.getSize?.()?.asPercentage;
    setMeasuredLayout(typeof applied === "number" && Number.isFinite(applied) && applied > 0 ? { pane: selected, tools: applied } : null);
    setPref({ splitLayouts: { ...pref.splitLayouts, [selected]: { main: 100 - toolsWidth, [selected]: toolsWidth } } });
  }, [wide, selected, suspended, restoreMode, beginSettling, pref.splitLayouts, setPref]);
  const close = useCallback(() => {
    if (suspended) { if (restoring) onRestoreClose?.(); }
    else setPref({ split: [] });
  }, [suspended, restoring, onRestoreClose, setPref]);

  useEffect(() => () => {
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
  }, []);
  useEffect(() => {
    const releaseDrag = () => { dragging.current = false; };
    window.addEventListener("pointerup", releaseDrag);
    window.addEventListener("pointercancel", releaseDrag);
    return () => {
      window.removeEventListener("pointerup", releaseDrag);
      window.removeEventListener("pointercancel", releaseDrag);
    };
  }, []);
  useEffect(() => { onSuspendedPaneAvailable?.(Boolean(suspended && restorable)); }, [suspended, restorable, onSuspendedPaneAvailable]);
  useEffect(() => { if (selected && !suspended) rememberPane(selected); }, [selected, suspended]);
  useEffect(() => {
    if (!selected) {
      toolPanel.current?.collapse();
      return;
    }
    const width = fullWidth ? "100%" : `${desiredWidth}%`;
    toolPanel.current?.resize(width);
    // The separator mounts in this commit. Apply the requested width again if the
    // group still measured the closed panel before registering its new constraints.
    if (typeof requestAnimationFrame === "undefined") return;
    const frame = requestAnimationFrame(() => {
      if (!dragging.current && toolPanel.current?.getSize()?.asPercentage === 0) toolPanel.current.resize(width);
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, fullWidth, desiredWidth]);
  useEffect(() => {
    if (selected) {
      if (!wasOpen.current) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (fullWidth) surface.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    } else if (wasOpen.current && opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    wasOpen.current = Boolean(selected);
  }, [selected, fullWidth]);
  useEffect(() => {
    if (!selected) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || surface.current?.closest("[hidden],[inert]")) return;
      if ([...document.querySelectorAll('dialog[open],[role="dialog"][data-state="open"]')].some(element => !element.closest("[hidden],[inert]"))) return;
      event.preventDefault(); close();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [selected, close]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (suspended || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const next = event.key === "ArrowRight" ? (index + 1) % available.length : event.key === "ArrowLeft" ? (index + available.length - 1) % available.length : event.key === "Home" ? 0 : event.key === "End" ? available.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    setPref({ split: [available[next]!] });
    document.getElementById(`${id}-tab-${available[next]}`)?.focus({ preventScroll: true });
  }

  return <Group orientation="horizontal" elementRef={groupEl} data-split-group data-settling={settling ? "true" : undefined} className="h-full min-h-0"
    onTransitionEnd={event => {
      if (!settling) return;
      if (event.propertyName !== "flex-grow" && event.propertyName !== "flex-basis") return;
      if (event.target instanceof Element && event.target.hasAttribute("data-panel")) clearSettling();
    }}
    onLayoutChanged={(layout, meta) => {
      dragging.current = false;
      if (!wide || !selected || suspended || restoreMode) return;
      const rawTools = layout.tools;
      if (typeof rawTools === "number" && Number.isFinite(rawTools)) {
        setMeasuredLayout({ pane: selected, tools: rawTools });
      }
      if (!meta.isUserInteraction) return;
      if (typeof rawTools === "number" && Number.isFinite(rawTools)) {
        const snapped = snapSplitWidth(rawTools);
        if (Math.abs(snapped - rawTools) > 0.05) {
          beginSettling();
          toolPanel.current?.resize(`${snapped}%`);
          const applied = toolPanel.current?.getSize?.()?.asPercentage;
          setMeasuredLayout(typeof applied === "number" && Number.isFinite(applied) && applied > 0 ? { pane: selected, tools: applied } : null);
          setPref({ splitLayouts: { ...pref.splitLayouts, [selected]: { main: 100 - snapped, [selected]: snapped } } });
          return;
        }
      }
      setPref({ splitLayouts: { ...pref.splitLayouts, [selected]: { main: layout.main!, [selected]: layout.tools! } } });
    }}>
    <Panel key="main" id="main" minSize={wide && !restoreMode ? "40%" : "0%"} className="min-w-0">
      <div hidden={fullWidth} inert={fullWidth} className={fullWidth ? "hidden" : "h-full min-h-0"}>{children}</div>
    </Panel>
    {wide && selected && !restoreMode ? <Separator key="separator" disableDoubleClick data-split-separator aria-label={`调整「${panes[selected]!.label}」栏宽度`} title="拖动调整宽度，双击恢复默认 7:3"
      onPointerDown={() => { dragging.current = true; clearSettling(); }}
      onKeyDown={() => clearSettling()}
      onDoubleClick={() => applyPresetWidth(DEFAULT_SPLIT_TOOLS_WIDTH)}
      className="group relative w-3 shrink-0 cursor-col-resize outline-none">
      <span aria-hidden="true" className="absolute inset-y-4 left-1/2 w-px -translate-x-1/2 rounded-pill bg-line transition-colors duration-(--duration-micro) group-hover:bg-line-strong group-focus-visible:w-0.5 group-focus-visible:bg-accent group-data-[separator=active]:bg-accent" />
      <span aria-hidden="true" className="absolute left-1/2 top-1/2 h-8 w-1 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-line-strong/0 transition-[background-color,transform] duration-150 ease-out-strong group-hover:bg-line-strong group-focus-visible:bg-accent group-data-[separator=active]:scale-y-110 group-data-[separator=active]:bg-accent" />
    </Separator> : null}
    <Panel key="tools" id="tools" panelRef={toolPanel} collapsible={!selected} collapsedSize="0%" minSize={fullWidth ? "100%" : selected ? "260px" : "0%"} maxSize={selected ? fullWidth ? "100%" : "60%" : "0%"} defaultSize="0%" className="min-w-0">
      <section ref={surface} hidden={!selected} aria-label="学习工具" className={selected ? "flex h-full min-h-0 flex-col overflow-hidden rounded-panel border border-line/80 bg-surface p-2.5 shadow-card" : "hidden"}>
        <header className="flex min-h-11 shrink-0 items-center gap-1.5 border-b border-line/60 pb-2">
          <div role="tablist" aria-label="学习工具" className="well-recessed flex min-w-0 flex-1 flex-wrap gap-0.5 rounded-xl p-0.5">
            {tabs.map((pane, index) => <button key={pane} id={`${id}-tab-${pane}`} role="tab" type="button" aria-selected={selected === pane} aria-controls={`${id}-panel-${pane}`} tabIndex={selected === pane ? 0 : -1} className={`min-h-8 rounded-lg px-3 text-xs font-medium transition-[color,background-color,box-shadow,transform] duration-150 ease-out-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 active:scale-[0.98] ${selected === pane ? "bg-surface text-text shadow-card" : "text-text-2 hover:text-text"}`} onClick={() => { if (!suspended) setPref({ split: [pane] }); }} onKeyDown={event => navigate(event, index)}>{panes[pane]!.label}</button>)}
          </div>
          {wide && !restoreMode ? <div role="group" aria-label="分栏比例预设" data-split-presets="true" className="well-recessed inline-flex shrink-0 items-center gap-0.5 rounded-lg p-0.5">
            {SPLIT_PRESETS.map(preset => {
              const active = Math.abs(activeToolsWidth - preset.tools) <= 1;
              return <button key={preset.tools} type="button" aria-label={preset.ariaLabel} aria-pressed={active} data-split-preset={preset.tools}
                className={`min-h-7 rounded-md px-1.5 text-[11px] font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${active ? "bg-surface text-text shadow-card" : "text-text-3 hover:text-text"}`}
                onClick={() => applyPresetWidth(preset.tools)}>{preset.label}</button>;
            })}
          </div> : null}
          <button type="button" className={ui.iconSm} aria-label="关闭学习工具" onClick={close}><X size={15} aria-hidden="true" /></button>
        </header>
        {available.map(pane => <div key={pane} id={`${id}-panel-${pane}`} role="tabpanel" aria-labelledby={`${id}-tab-${pane}`} hidden={selected !== pane} tabIndex={0} className={selected === pane ? "min-h-0 flex-1 overflow-y-auto pt-2" : "hidden"}>{visited.current.has(pane) ? panes[pane]!.render() : null}</div>)}
      </section>
    </Panel>
  </Group>;
}

/** A single entry toggles the last available tool; the layout preference remains the source of visibility. */
export function SplitControls({ panes }: { panes: SplitPanes }) {
  const [pref, setPref] = useLayoutPref();
  const selected = visibleSplitPanes(pref.split, panes)[0];
  if (!availablePanes(panes).length) return null;
  return <button type="button" className={ui.toolbarButton} aria-expanded={Boolean(selected)} onClick={() => {
    const next = selected ? null : previousPane(panes);
    if (next) rememberPane(next);
    setPref({ split: next ? [next] : [] });
  }}><PanelsTopLeft size={16} aria-hidden="true" /><span>工具</span></button>;
}
