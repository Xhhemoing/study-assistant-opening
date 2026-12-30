"use client";

import {
  Check,
  Copy,
  FilePlus2,
  Layers2,
  MoreHorizontal,
  RotateCcw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { secondaryButtonClass } from "../design/ui";
import { ui } from "../v3/ui/controls";
import { EscapePriority, useEscapeLayer } from "../v3/input/keyboard-system";
import {
  ExplanationActions,
  explanationActionPrompt,
  type ExplanationAction,
} from "../teaching/explanation-actions";

export function MessageActions({
  text,
  onPrompt,
  onReplyMode,
  onQuickReply,
  onOpenMindMap,
  onRegenerate,
  regenerateDisabled = false,
  onSave,
  onCreateCard,
  showExplanationControls = true,
  missingProvenance = false,
  querySaveUnsupported = false,
}: {
  text: string;
  onPrompt?: (text: string) => void;
  onReplyMode?: (mode: "hint" | "explain") => void;
  onQuickReply?: (action: "practice" | "rephrase") => void;
  onOpenMindMap?: () => void;
  onRegenerate?: () => void;
  regenerateDisabled?: boolean;
  onSave?: () => void;
  onCreateCard?: () => void;
  showExplanationControls?: boolean;
  missingProvenance?: boolean;
  querySaveUnsupported?: boolean;
}) {
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const copied = copiedText === text;

  const actions: ExplanationAction[] = [
    ...(onReplyMode ? (["confused"] as const) : []),
    ...(onPrompt ? (["example", "faster"] as const) : []),
    ...(onReplyMode ? (["deeper"] as const) : []),
  ];

  useEscapeLayer(EscapePriority.INLINE_POPOVER_OR_MENU, menuOpen, () => setMenuOpen(false));

  useEffect(() => {
    if (copiedText === null) return;
    const timer = window.setTimeout(() => setCopiedText(null), 2_000);
    return () => window.clearTimeout(timer);
  }, [copiedText]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuContainerRef.current?.contains(event.target as Node)) return;
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);

  async function copy() {
    try {
      let copiedByClipboard = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          copiedByClipboard = true;
        } catch {
          copiedByClipboard = false;
        }
      }
      if (!copiedByClipboard) {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "true");
        area.className = "fixed -left-[9999px] top-0";
        document.body.append(area);
        area.select();
        try {
          if (!document.execCommand("copy")) throw new Error("copy unavailable");
        } finally {
          area.remove();
        }
      }
      setCopiedText(text);
      setError("");
      setMenuOpen(false);
    } catch {
      setError("当前环境限制自动复制，请选中回答文字后按 ⌘C / Ctrl+C 复制。");
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="sr-only" role="status">
        {copied ? "回答已复制" : ""}
      </span>

      {/* G-03 strict slot: <= 3 core visible actions + 1 overflow trigger */}
      <div
        data-testid="assistant-primary-actions"
        className="inline-flex flex-wrap items-center gap-1.5"
      >
        <button
          data-primary-action="copy"
          className={ui.secondary}
          type="button"
          onClick={() => void copy()}
        >
          {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
          {copied ? "已复制" : "复制"}
        </button>

        {onSave || missingProvenance || querySaveUnsupported ? (
          <button
            data-primary-action="save"
            className={secondaryButtonClass}
            type="button"
            disabled={missingProvenance || querySaveUnsupported || !onSave}
            onPointerDown={event => event.preventDefault()}
            onClick={onSave}
          >
            <FilePlus2 size={13} aria-hidden="true" />保存
          </button>
        ) : null}

        {onCreateCard || missingProvenance || querySaveUnsupported ? (
          <button
            data-primary-action="create-card"
            className={secondaryButtonClass}
            type="button"
            disabled={missingProvenance || querySaveUnsupported || !onCreateCard}
            onPointerDown={event => event.preventDefault()}
            onClick={onCreateCard}
          >
            <Layers2 size={13} aria-hidden="true" />制成卡片
          </button>
        ) : null}

        <div ref={menuContainerRef} className="relative">
          <button
            type="button"
            data-overflow-trigger="true"
            aria-label="更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(open => !open)}
            className="inline-grid min-h-[34px] min-w-[34px] place-items-center rounded-pill border border-transparent text-text-3 transition-colors duration-(--duration-micro) hover:border-line hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
          >
            <MoreHorizontal size={15} aria-hidden="true" />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              aria-label="更多回复操作"
              className="absolute left-0 top-10 z-20 min-w-[180px] rounded-ctl border border-line bg-surface p-1 shadow-float"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => void copy()}
                className="flex min-h-[36px] w-full items-center gap-2 rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
              >
                {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                <span>{copied ? "已复制回答" : "复制回答"}</span>
              </button>
              {onRegenerate ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={regenerateDisabled}
                  onClick={() => {
                    setMenuOpen(false);
                    onRegenerate();
                  }}
                  className="flex min-h-[36px] w-full items-center gap-2 rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text disabled:opacity-50"
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>重新回答</span>
                </button>
              ) : null}
              {onOpenMindMap ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    menuContainerRef.current?.querySelector("button")?.focus({ preventScroll: true });
                    setMenuOpen(false);
                    onOpenMindMap();
                  }}
                  className="flex min-h-[36px] w-full items-center rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
                >
                  对话脉络图
                </button>
              ) : null}
              {onReplyMode ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onReplyMode("hint");
                  }}
                  className="flex min-h-[36px] w-full items-center gap-2 rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
                >
                  <span>听不懂 · 给我提示</span>
                </button>
              ) : null}
              {onPrompt ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onPrompt(explanationActionPrompt("example"));
                    }}
                    className="flex min-h-[36px] w-full items-center gap-2 rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
                  >
                    <span>举个具体例子</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onPrompt(explanationActionPrompt("faster"));
                    }}
                    className="flex min-h-[36px] w-full items-center gap-2 rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
                  >
                    <span>换更简明版</span>
                  </button>
                </>
              ) : null}
              {onReplyMode ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onReplyMode("explain");
                  }}
                  className="flex min-h-[36px] w-full items-center gap-2 rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
                >
                  <span>再深入展开</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {onRegenerate ? (
        <button
          type="button"
          disabled={regenerateDisabled}
          onClick={onRegenerate}
          title="重新生成一版回答，保留原回答以便切换对比"
          className={secondaryButtonClass}
        >
          <RotateCcw size={13} aria-hidden="true" />重新回答
        </button>
      ) : null}
      {onQuickReply ? <button type="button" onClick={() => onQuickReply("practice")}
        title="发送一道新题请求，保留输入框里的草稿。对话练习不计入独立成绩。"
        className="inline-flex min-h-9 items-center rounded-pill bg-accent-soft px-3 text-sm font-medium text-accent transition-colors hover:bg-accent hover:text-on-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none">
        自己试一道
      </button> : null}
      {showExplanationControls ? <ExplanationActions
        availableActions={actions}
        onAction={action => {
          if (action === "confused" && onQuickReply) onQuickReply("rephrase");
          else if (action === "confused") onReplyMode?.("hint");
          else if (action === "deeper") onReplyMode?.("explain");
          else onPrompt?.(explanationActionPrompt(action));
        }}
      /> : null}

      {querySaveUnsupported ? (
        <p className="w-full text-xs leading-5 text-warn">
          临时系统查询暂不支持存为笔记或制成卡片；可复制结果，或使用保存会话保留本次查询结果。
        </p>
      ) : null}
      {missingProvenance ? (
        <p className="w-full text-xs leading-5 text-warn">
          这条内容缺少可验证的来源上下文，无法保存为关联笔记或制成记忆卡片。请重新提问后保存新的片段。
        </p>
      ) : null}
      {error ? (
        <p role="status" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
