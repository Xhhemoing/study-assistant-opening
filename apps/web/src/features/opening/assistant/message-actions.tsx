"use client";

import {
  Check,
  Copy,
  FilePlus2,
  HelpCircle,
  Layers2,
  MessageSquarePlus,
  MoreHorizontal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EscapePriority, useEscapeLayer } from "../v3/input/keyboard-system";
import { explanationActionPrompt } from "../teaching/explanation-actions";

export function MessageActions({
  text,
  onPrompt,
  onReplyMode,
  onSave,
  onCreateCard,
  missingProvenance = false,
  querySaveUnsupported = false,
}: {
  text: string;
  onPrompt?: (text: string) => void;
  onReplyMode?: (mode: "hint" | "explain") => void;
  onSave?: () => void;
  onCreateCard?: () => void;
  missingProvenance?: boolean;
  querySaveUnsupported?: boolean;
}) {
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const copied = copiedText === text;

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

  const canSaveNote = Boolean(onSave && !missingProvenance && !querySaveUnsupported);
  const canCreateCard = Boolean(onCreateCard && !missingProvenance && !querySaveUnsupported);
  const showSaveSlot = Boolean(
    onSave || onCreateCard || missingProvenance || querySaveUnsupported,
  );
  const primarySaveHandler = canSaveNote ? onSave : canCreateCard ? onCreateCard : undefined;
  const primarySaveLabel = onSave ? "存笔记" : "存闪卡";

  const pillClass =
    "inline-flex min-h-[34px] items-center gap-1.5 rounded-pill border border-line bg-surface px-3 text-xs font-medium text-text-2 transition-colors duration-(--duration-micro) hover:border-line-strong hover:bg-surface-2 hover:text-text disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none";

  return (
    <div className="mt-3 space-y-2">
      <span className="sr-only" role="status">
        {copied ? "回答已复制" : ""}
      </span>

      {/* G-03 strict slot: <= 3 core visible actions + 1 overflow trigger */}
      <div
        data-testid="assistant-primary-actions"
        className="flex flex-wrap items-center gap-1.5"
      >
        {onPrompt || onReplyMode ? (
          <button
            type="button"
            data-primary-action="follow-up"
            className={pillClass}
            onClick={() => {
              if (onPrompt) {
                onPrompt("请针对这段内容最容易卡壳的一步，再帮我拆解清楚。");
              } else {
                onReplyMode?.("explain");
              }
            }}
          >
            <MessageSquarePlus size={13} aria-hidden="true" />
            继续追问
          </button>
        ) : null}

        {onPrompt ? (
          <button
            type="button"
            data-primary-action="blind-quiz"
            className={pillClass}
            onClick={() =>
              onPrompt("请针对刚才的重点直接给我出 1 道无提示闭卷自测题，等我作答后再点评。")
            }
          >
            <HelpCircle size={13} aria-hidden="true" />
            考考我
          </button>
        ) : null}

        {showSaveSlot ? (
          <button
            type="button"
            data-primary-action="save"
            className={pillClass}
            disabled={!primarySaveHandler}
            onPointerDown={event => event.preventDefault()}
            onClick={primarySaveHandler}
          >
            {onSave ? (
              <FilePlus2 size={13} aria-hidden="true" />
            ) : (
              <Layers2 size={13} aria-hidden="true" />
            )}
            {primarySaveLabel}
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

              {onSave && canCreateCard ? (
                <button
                  type="button"
                  role="menuitem"
                  onPointerDown={event => event.preventDefault()}
                  onClick={() => {
                    setMenuOpen(false);
                    onCreateCard?.();
                  }}
                  className="flex min-h-[36px] w-full items-center gap-2 rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
                >
                  <Layers2 size={13} aria-hidden="true" />
                  <span>存为闪卡（进待激活箱）</span>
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

      {querySaveUnsupported ? (
        <p className="text-xs leading-5 text-warn">
          临时系统查询暂不支持存为笔记或闪卡；你可以在「更多操作」中复制，或使用保存会话保留记录。
        </p>
      ) : null}
      {missingProvenance ? (
        <p className="text-xs leading-5 text-warn">
          这条内容缺少可验证的来源上下文，暂无法存为关联笔记或闪卡。请重新提问后再保存。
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
