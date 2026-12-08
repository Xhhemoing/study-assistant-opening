"use client";

import { Command, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { SearchHit } from "@aistudy/domain";
import { openAssistantDrawer } from "../assistant/assistant-entry";
import { ui } from "../design/ui";
import { SEARCH_DEBOUNCE_MS, filterPaletteCommands, getNextPaletteIndex, getPaletteKeyAction } from "./command-palette-model";
import { openingSearchHitHref, searchHitTypeLabel } from "./search-results-model";
import { createSearchApi } from "./search-api";

interface PaletteOption {
  id: string;
  label: string;
  description: string;
  href: string;
  kind: "page" | "command" | "result" | "agent";
  action?: "open-assistant" | "ask-agent";
  prompt?: string;
}
function buildOptions(query: string, hits: SearchHit[]): PaletteOption[] {
  const trimmed = query.trim();
  return [
    ...filterPaletteCommands(query),
    ...hits.flatMap((hit) => {
      const href = openingSearchHitHref(hit);
      return href ? [{ id: `result-${hit.type}-${hit.id}`, label: hit.title,
        description: `${searchHitTypeLabel(hit.type)} · ${hit.snippet || "暂无摘要"}${hit.lifecycle ? ` · ${hit.lifecycle}` : ""}${hit.courseMemberships?.length ? ` · ${hit.courseMemberships.map((course) => course.title).join("、")}` : ""}`,
        href, kind: "result" as const }] : [];
    }),
    ...(trimmed
      ? [{
          id: "ask-agent-query",
          label: `直接问伴学 Agent：“${trimmed}”`,
          description: "打开伴学侧栏并直接发送此问题",
          href: "/opening/assistant",
          kind: "agent" as const,
          action: "ask-agent" as const,
          prompt: trimmed,
        }]
      : []),
  ];
}

export function CommandPalette({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  const router = useRouter();
  const searchApi = useMemo(() => createSearchApi(), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const [composing, setComposing] = useState(false);
  const options = useMemo(() => buildOptions(query, hits), [query, hits]);

  useEffect(() => {
    function handleGlobalKeyDown(event: globalThis.KeyboardEvent) {
      if (!event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && !event.altKey && !event.shiftKey && !document.querySelector('dialog[open]:not([data-study-companion]),[role="dialog"][data-state="open"]') && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); onOpen(); }
    }
    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown);
  }, [onOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery(""); setHits([]); setActiveIndex(0); setError(""); setComposing(false);
    dialog.showModal();
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      dialog.close();
      if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open || composing || !query.trim()) { setHits([]); setLoading(false); setError(""); return; }
    let active = true;
    setLoading(true); setError(""); setHits([]);
    const timer = window.setTimeout(() => {
      searchApi.search(query, 12)
        .then((nextHits) => { if (active) setHits(nextHits); })
        .catch(() => { if (active) setError("内容搜索暂时不可用，请稍后重试。页面导航仍可使用。"); })
        .finally(() => { if (active) setLoading(false); });
    }, SEARCH_DEBOUNCE_MS);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, query, composing, retryToken, searchApi]);

  useEffect(() => { setActiveIndex((current) => Math.max(0, Math.min(current, Math.max(options.length - 1, 0)))); }, [options.length]);
  useEffect(() => {
    const option = options[activeIndex];
    if (open && option) document.getElementById(`command-option-${option.id}`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, options]);
  function selectOption(index: number) {
    const option = options[index];
    if (!option) return;
    onClose();
    if (option.action === "ask-agent" && option.prompt) {
      openAssistantDrawer("/opening/assistant", option.prompt);
      return;
    }
    if (option.action === "open-assistant") {
      openAssistantDrawer();
      return;
    }
    if (option.href) router.push(option.href);
  }
  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    const action = getPaletteKeyAction(event.key, event.nativeEvent.isComposing);
    if (action === "none") return;
    event.preventDefault();
    if (action === "close") return onClose();
    if (action === "select") return selectOption(activeIndex);
    setActiveIndex((current) => getNextPaletteIndex(current, action, options.length));
  }
  if (!open) return null;
  return <dialog ref={dialogRef} aria-labelledby="command-palette-title" aria-modal="true" role="dialog" className="fixed inset-x-4 bottom-auto top-[10dvh] m-0 mx-auto max-h-[80dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-hidden rounded-panel glass [--glass-bg:var(--glass-bg-strong)] p-0 text-text shadow-overlay outline-none backdrop:bg-ink/30 backdrop:backdrop-blur-[2px]" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
  }}>
    <div className="flex min-h-13 items-center gap-3 border-b border-line px-4">
      <Search aria-hidden="true" className="shrink-0 text-text-3" size={17} /><h2 id="command-palette-title" className="sr-only">快捷导航与内容搜索</h2>
      <input aria-activedescendant={options[activeIndex] ? `command-option-${options[activeIndex].id}` : undefined} ref={inputRef} aria-controls="command-palette-options" aria-expanded="true" aria-label="搜索页面、笔记和课程" autoComplete="off" className="min-h-12 min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-3" onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }} onCompositionStart={() => setComposing(true)} onCompositionEnd={event => { setComposing(false); setQuery(event.currentTarget.value); }} onKeyDown={handleKeyDown} placeholder="搜索页面、笔记和课程" role="combobox" value={query} />
      <kbd className="kbd-cap hidden gap-0.5 sm:inline-flex" aria-hidden="true"><Command size={11} />K</kbd><button aria-label="关闭搜索" className={ui.icon} onClick={onClose} type="button"><X aria-hidden="true" size={16} /></button>
    </div>
    <div className="max-h-[60dvh] overflow-y-auto p-2">
      <p className="px-3 py-1.5 text-xs font-medium text-text-3">{query.trim() ? "页面、操作与内容结果" : "页面与快捷操作"}</p>
      <div id="command-palette-options" role="listbox" aria-label="搜索选项" className={`space-y-0.5 ${query.trim() ? "" : "stagger-fast"}`}>{options.map((option, index) => <button aria-selected={activeIndex === index} className={`relative flex min-h-12 w-full items-center justify-between gap-3 overflow-hidden rounded-[var(--radius-ctl,12px)] px-3 py-2 pl-3.5 text-left transition-[color,background-color,transform] duration-150 ease-spring active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-reduce:transition-none motion-reduce:active:scale-100 ${activeIndex === index ? "bg-accent-soft/80 backdrop-blur-sm ring-1 ring-inset ring-accent/25" : "hover:bg-text/[0.05]"}`} id={`command-option-${option.id}`} key={option.id} onClick={() => selectOption(index)} onMouseEnter={() => setActiveIndex(index)} role="option" tabIndex={-1} type="button"><span aria-hidden="true" className={`absolute inset-y-1.5 left-0 w-0.5 rounded-pill bg-accent transition-[opacity,transform] duration-(--duration-micro) ease-out-strong ${activeIndex === index ? "scale-y-100 opacity-100" : "scale-y-75 opacity-0"}`} /><span className="min-w-0"><span className="flex items-center gap-1.5 truncate text-sm font-medium text-text">{option.kind === "agent" || option.action === "open-assistant" ? <Sparkles aria-hidden="true" className="shrink-0 text-accent" size={14} /> : null}<span className="truncate">{option.label}</span></span><span className="mt-0.5 block truncate text-xs text-text-3">{option.description}</span></span><span className={`shrink-0 rounded-pill px-2 py-0.5 text-[11px] font-medium ${activeIndex === index ? "bg-surface/75 text-accent backdrop-blur-sm" : "text-text-3"}`}>{option.kind === "page" ? "页面" : option.kind === "command" ? "操作" : option.kind === "agent" ? "伴学" : "内容"}</span></button>)}</div>
      {loading ? <p className="px-3 py-3 text-xs text-text-3" role="status">正在搜索内容…</p> : null}
      {error ? <div className="flex items-center justify-between gap-3 px-3 py-3" role="alert"><p className="text-xs leading-6 text-danger">{error}</p><button aria-label="重试搜索" className={ui.icon} onClick={() => setRetryToken((value) => value + 1)} type="button"><RefreshCw aria-hidden="true" size={15} /></button></div> : null}
      {query.trim() && !loading && !error && options.length === 0 ? <p className="px-3 py-6 text-center text-sm text-text-3" role="status">没有匹配的页面或内容</p> : null}
    </div>
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-surface-2/30 px-4 py-2 text-xs text-text-3 backdrop-blur-sm"><span className="inline-flex items-center gap-1"><kbd className="kbd-cap">↑</kbd><kbd className="kbd-cap">↓</kbd>选择</span><span className="inline-flex items-center gap-1"><kbd className="kbd-cap">↵</kbd>打开</span><span className="inline-flex items-center gap-1"><kbd className="kbd-cap">Esc</kbd>关闭</span></p>
  </dialog>;
}
