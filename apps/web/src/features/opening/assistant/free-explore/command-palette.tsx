"use client";

import type { ConversationSummary } from "@aistudy/contracts";
import { Inbox, Layers, MessageSquarePlus, Search, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ui } from "../../v3/ui/controls";
import { RUN_STATUS_LABELS } from "../../super-agent/run-stream";

type CommandItem = {
  id: string;
  label: string;
  group: "快捷动作" | "最近会话";
  taskStatus?: string;
  detail?: string;
  run: () => void;
};

type Props = {
  open: boolean;
  conversations: readonly ConversationSummary[];
  disabled?: boolean;
  onClose: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onSwitchMode: (mode: "chat" | "super") => void;
  onOpenSuggestions: () => void;
  onOpenImport: () => void;
};

/**
 * Linear / KokonutUI-style command palette (⌘K / Ctrl+K) for instant navigation
 * across recent explorations and common workspace actions.
 */
export function CommandPalette({
  open,
  conversations,
  disabled = false,
  onClose,
  onNewChat,
  onSelectConversation,
  onSwitchMode,
  onOpenSuggestions,
  onOpenImport,
}: Props) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const items = useMemo<CommandItem[]>(() => {
    const actions: CommandItem[] = [
      { id: "new", label: "开启新探索", group: "快捷动作", detail: "空白起手", run: onNewChat },
      { id: "chat", label: "回到对话", group: "快捷动作", detail: "自由追问与互动讲解", run: () => onSwitchMode("chat") },
      { id: "super", label: "派任务", group: "快捷动作", detail: "整理笔记、复习卡与组合任务", run: () => onSwitchMode("super") },
      { id: "suggestions", label: "打开待确认建议与记忆", group: "快捷动作", run: onOpenSuggestions },
      { id: "import", label: "导入外部讲解并安排复述", group: "快捷动作", run: onOpenImport },
    ];
    const needle = query.trim().toLocaleLowerCase();
    const sortedConversations = [...conversations].sort(
      (a, b) => Date.parse(b.updatedAt ?? "") - Date.parse(a.updatedAt ?? ""),
    );
    const matchingActions = actions.filter(
      item =>
        !needle ||
        item.label.toLocaleLowerCase().includes(needle) ||
        (item.detail ?? "").toLocaleLowerCase().includes(needle),
    );
    const matchingRecent: CommandItem[] = sortedConversations
      .filter(
        row =>
          !needle ||
          row.title.toLocaleLowerCase().includes(needle) ||
          (row.lastTurnPreview ?? "").toLocaleLowerCase().includes(needle),
      )
      .slice(0, 8)
      .map(row => ({
        id: `conv:${row.id}`,
        label: row.title,
        group: "最近会话",
        detail: row.lastTurnPreview ?? undefined,
        taskStatus: row.agentRun ? RUN_STATUS_LABELS[row.agentRun.status] : undefined,
        run: () => onSelectConversation(row.id),
      }));
    return [...matchingActions, ...matchingRecent];
  }, [conversations, onNewChat, onOpenImport, onOpenSuggestions, onSelectConversation, onSwitchMode, query]);

  const isItemDisabled = (item: CommandItem) =>
    disabled && (item.id === "new" || item.id.startsWith("conv:") || item.id === "chat" || item.id === "super");

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
      previousFocusRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "Tab" && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) return;
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      } else if (event.key === "ArrowDown" && items.length > 0) {
        event.preventDefault();
        setActiveIndex(index => (index + 1) % items.length);
      } else if (event.key === "ArrowUp" && items.length > 0) {
        event.preventDefault();
        setActiveIndex(index => (index - 1 + items.length) % items.length);
      } else if (event.key === "Enter" && items.length > 0) {
        if (document.activeElement instanceof HTMLButtonElement || document.activeElement instanceof HTMLAnchorElement) {
          return;
        }
        const chosen = items[Math.min(activeIndex, items.length - 1)];
        if (chosen && !isItemDisabled(chosen)) {
          event.preventDefault();
          onClose();
          chosen.run();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, items, activeIndex, disabled]);

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      data-command-palette="true"
      data-state="open"
      role="dialog"
      aria-modal="true"
      aria-label="快捷命令面板"
      className="fixed inset-0 z-50 flex items-start justify-center bg-bg/65 px-4 pt-16 backdrop-blur-sm"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-card">
        <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
          <Search size={15} aria-hidden="true" className="shrink-0 text-text-3" />
          <input
            ref={inputRef}
            aria-label="搜索会话或快捷命令"
            placeholder="搜索历史会话，或直接跳转动作…"
            value={query}
            onChange={event => setQuery(event.target.value)}
            className="min-w-0 flex-1 bg-transparent text-ui text-text outline-none placeholder:text-text-3"
          />
          <button type="button" className={ui.iconSm} aria-label="关闭命令面板" onClick={onClose}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto p-2">
          {!items.length ? (
            <p className="px-3 py-6 text-center text-meta text-text-3">没有匹配的历史或动作</p>
          ) : (
            <ul className="space-y-0.5" role="listbox" aria-label="快捷命令列表">
              {items.map((item, index) => {
                const isActive = index === Math.min(activeIndex, items.length - 1);
                return (
                <li key={item.id} role="option" aria-selected={isActive}>
                  <button
                    type="button"
                    disabled={isItemDisabled(item)}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => {
                      onClose();
                      item.run();
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-ctl px-3 py-2 text-left text-ui text-text transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      isActive ? "bg-surface-2" : "hover:bg-surface-2"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {item.id === "new" ? <MessageSquarePlus size={14} aria-hidden="true" className="shrink-0 text-text-3" /> :
                        item.id === "super" ? <Layers size={14} aria-hidden="true" className="shrink-0 text-text-3" /> :
                        item.id === "suggestions" ? <Inbox size={14} aria-hidden="true" className="shrink-0 text-text-3" /> :
                        item.id === "import" ? <Upload size={14} aria-hidden="true" className="shrink-0 text-text-3" /> : null}
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="shrink-0 text-cap text-text-3">{item.taskStatus ?? item.group}</span>
                  </button>
                </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
