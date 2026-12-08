"use client";

import { ArrowUp, BookOpen, Paperclip, Square, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type ReactNode } from "react";
import { isSystemQueryPurpose, type ComposerPurpose, type QueryHistory, type TutorMode } from "@aistudy/contracts";
import { inferComposerIntent } from "@aistudy/domain";
import { secondaryButtonClass } from "../design/ui";
import { extractClipboardFiles } from "../inbox/global-intake-provider";
import { FileDropOverlay } from "../v3/motion/file-drop-overlay";

const MODE_LABELS: Record<TutorMode, string> = { hint: "只给提示", explain: "展开讲解", listen: "听我讲一遍", think_together: "一起想一想" };
const PURPOSE_LABELS: Partial<Record<ComposerPurpose, string>> = { teach: "带我学习", plan: "准备计划", query: "查学习记录", explain_state: "解释学习状态" };
type IntentOverride = { mode?: TutorMode; purpose?: ComposerPurpose };

/** `/` 学习意图快捷指令：直接写入现有 mode/purpose 单轮覆盖，不另造提交路径。 */
type SlashIntent = { token: string; hint: string; override: IntentOverride };
const SLASH_INTENTS: readonly SlashIntent[] = [
  { token: "/提示", hint: "只给下一步提示", override: { mode: "hint" } },
  { token: "/讲解", hint: "逐步展开讲清", override: { mode: "explain" } },
  { token: "/例题", hint: "用例题带我学", override: { purpose: "teach" } },
  { token: "/查记录", hint: "只看我的学习记录", override: { purpose: "query" } },
];

/** 已输入 `/xxx` 时解析待选意图；出现空格或换行就视为普通正文，不再弹菜单。 */
function slashQueryOf(draft: string): string | null {
  const match = /^\/(\S*)$/.exec(draft);
  return match ? match[1] ?? "" : null;
}

/**
 * 末尾输入 `@关键词` 时解析参考材料引用（仅在行首或空白/中文标点后触发，避免邮箱误触发）。
 * 返回 triggerStart 以便选中后只清理 `@关键词`，不破坏前文草稿。
 */
export type ComposerMentionOption = { id: string; label: string; detail?: string };
function mentionQueryOf(draft: string): { query: string; start: number } | null {
  const match = /(?:^|[\s，。！？、；：])@([^\s@]*)$/.exec(draft);
  if (!match) return null;
  const query = match[1] ?? "";
  return { query, start: draft.length - query.length - 1 };
}

/**
 * ComposerLoader：待回答期间沿输入框圆角外缘巡游的流光轨道（BoardUI composer-loader）。
 * 纯 CSS：`composer-orbit` 只旋转 conic-gradient 角度，不改变元素几何；450ms 淡入淡出，
 * 减少动效时动画停止、退化为柔和静光边，不再出现“灰框禁用”的死气感。
 */
function ComposerLoader({ active }: { active: boolean }) {
  return <span
    aria-hidden="true"
    className={`composer-orbit pointer-events-none transition-opacity duration-[450ms] ease-standard ${active ? "opacity-100" : "opacity-0"}`}
    data-composer-loader={active ? "active" : "idle"}
  />;
}
export type ComposerPrivacy = "saved" | "ephemeral";
export type ComposerSubmit = { text: string; mode?: TutorMode; privacy: ComposerPrivacy; clientKey: string; querySystem?: boolean; purpose?: ComposerPurpose };
export type ComposerSubmitResult = { accepted: boolean; retryNotSent?: true };
type Props = {
  questionMode?: boolean; startMode?: boolean; attachments?: ReactNode; sendDisabled?: boolean; emptyText?: string;
  contextChips?: { id: string; label: string }[]; onRemoveContext?: (id: string) => void;
  /** Optional `@` quick-mention candidates (mounted into contextChips on select). */
  mentionOptions?: readonly ComposerMentionOption[]; onSelectMention?: (id: string) => void;
  compact?: boolean; practiceMode?: boolean; defaultMode?: TutorMode; disabled?: boolean; pending?: boolean; privacy?: ComposerPrivacy;
  queryAvailable?: boolean; contextBlocked?: boolean;
  history?: QueryHistory;
  onPrivacyChange?: (privacy: ComposerPrivacy) => void; onCancel?: () => void;
  onContext?: () => void; contextLabel?: string; draft: string;
  draftId?: string;
  intent?: { sourceSelection?: "auto" | "selected" | "none"; sourceIds: readonly string[]; currentPage?: number | null; chunkId?: string | null };
  /** Explicit, reversible choices; ordinary requests leave routing to the server. */
  modePrefill?: { mode: TutorMode; nonce: number } | null;
  purposePrefill?: { purpose: ComposerPurpose; nonce: number } | null;
  onClearIntentOverride?: () => void;
  onDraftChange: (value: string) => void;
  onSubmit: (input: ComposerSubmit) => void | Promise<void | ComposerSubmitResult>;
  /** Optional drag-and-drop / paste file intake handler for the composer. */
  onFiles?: (files: File[]) => void;
};
function newClientKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `ck-${crypto.randomUUID()}` : `ck-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
/** Retries of an unchanged logical send reuse the original client key. */
export function logicalSendFingerprint(input: {
  text: string; mode?: TutorMode; privacy?: ComposerPrivacy; sourceSelection?: "auto" | "selected" | "none"; sourceIds?: readonly string[]; currentPage?: number | null; chunkId?: string | null; querySystem?: boolean; purpose?: ComposerPurpose;
}): string {
  return `${input.privacy ? `${input.privacy}\u0000` : ""}${input.sourceSelection ? `${input.sourceSelection}\u0000` : ""}${input.purpose ? `${input.purpose}\u0000` : ""}${input.querySystem ? "query\u0000" : ""}${input.mode ?? "auto"}\u0000${input.text.trim()}\u0000${[...(input.sourceIds ?? [])].sort().join(",")}\u0000${input.currentPage ?? ""}\u0000${input.chunkId ?? ""}`;
}
export function nextClientKey(state: {
  clientKey: string | null; fingerprint: string | null; nextFingerprint: string; mint?: () => string;
}): { clientKey: string; fingerprint: string } {
  if (state.clientKey && state.fingerprint === state.nextFingerprint) return { clientKey: state.clientKey, fingerprint: state.fingerprint };
  return { clientKey: (state.mint ?? newClientKey)(), fingerprint: state.nextFingerprint };
}
export function shouldSubmitShortcut(event: { key: string; ctrlKey: boolean; metaKey: boolean; isComposing: boolean; keyCode?: number; shiftKey?: boolean }, _questionMode = false): boolean {
  return event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && !event.shiftKey;
}
export function Composer({ compact = false, practiceMode = false, questionMode = false, startMode = false, attachments, sendDisabled, emptyText, contextChips = [], onRemoveContext, mentionOptions, onSelectMention, defaultMode, disabled, pending, privacy = "saved",
  onCancel, onContext, contextLabel, draft, draftId, intent, modePrefill = null, purposePrefill = null, onClearIntentOverride, onDraftChange, onSubmit, onFiles, queryAvailable = false, contextBlocked = false, history }: Props) {
  const [override, setOverride] = useState<IntentOverride>({});
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepth = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const slashMenuId = useId();
  const [slashIndex, setSlashIndex] = useState(0);
  // 记住被 Esc 或外部点击关掉的那份草稿：再输入一个字符才重新打开，不反复弹回。
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null);
  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const mentionMenuId = useId();
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const effectivePrivacy = practiceMode ? "saved" : privacy;
  const lastPurposePrefill = useRef<number | null>(null);
  if (purposePrefill && purposePrefill.nonce !== lastPurposePrefill.current) {
    lastPurposePrefill.current = purposePrefill.nonce;
    if (!isSystemQueryPurpose({ purpose: purposePrefill.purpose }) || queryAvailable) setOverride(current => ({ ...current, purpose: purposePrefill.purpose }));
  }
  const lastPrefill = useRef<number | null>(null);
  if (modePrefill && modePrefill.nonce !== lastPrefill.current) {
    lastPrefill.current = modePrefill.nonce;
    if (!practiceMode || modePrefill.mode === "hint" || modePrefill.mode === "explain") {
      setOverride(current => ({ ...current, mode: modePrefill.mode }));
    }
  }
  const [sending, setSending] = useState(false);
  const { querySystem } = inferComposerIntent({ text: draft, ...override, defaultMode, practiceMode, history });
  const sendKey = useRef<{ clientKey: string; fingerprint: string } | null>(null);
  const locked = useRef(false), composing = useRef(false), form = useRef<HTMLFormElement>(null);
  const blocked = Boolean(pending || disabled || sending);
  const sendBlocked = blocked || sendDisabled || (contextBlocked && !querySystem) || (querySystem && !queryAvailable);
  const overrideLabel = [override.purpose ? PURPOSE_LABELS[override.purpose] : null,
    override.mode && !isSystemQueryPurpose({ purpose: override.purpose }) ? MODE_LABELS[override.mode] : null].filter(Boolean).join(" · ") || "回答问题";
  const slashQuery = slashQueryOf(draft);
  const slashMatches = slashQuery === null ? [] : SLASH_INTENTS.filter(intent => intent.token.startsWith(`/${slashQuery}`) && !(intent.override.purpose === "query" && !queryAvailable));
  const slashOpen = Boolean(!blocked && slashMatches.length > 0 && slashDismissed !== draft);
  const slashActive = Math.min(slashIndex, Math.max(slashMatches.length - 1, 0));
  const slashOptionId = (index: number) => `${slashMenuId}-option-${index}`;
  const mentionToken = !slashOpen && onSelectMention && mentionOptions?.length ? mentionQueryOf(draft) : null;
  const selectedIds = new Set(contextChips.map(chip => chip.id));
  const mentionNeedle = mentionToken?.query.toLocaleLowerCase() ?? "";
  const mentionMatches = mentionToken === null ? [] : (mentionOptions ?? [])
    .filter(option => !selectedIds.has(option.id) && (!mentionNeedle || option.label.toLocaleLowerCase().includes(mentionNeedle) || (option.detail ?? "").toLocaleLowerCase().includes(mentionNeedle)))
    .slice(0, 6);
  const mentionOpen = Boolean(!blocked && !slashOpen && mentionMatches.length > 0 && mentionDismissed !== draft);
  const mentionActive = Math.min(mentionIndex, Math.max(mentionMatches.length - 1, 0));
  const mentionOptionId = (index: number) => `${mentionMenuId}-option-${index}`;
  useEffect(() => {
    if (!slashOpen && !mentionOpen) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (slashOpen && slashMenuRef.current?.contains(target)) return;
      if (mentionOpen && mentionMenuRef.current?.contains(target)) return;
      if (slashOpen) setSlashDismissed(draft);
      if (mentionOpen) setMentionDismissed(draft);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [slashOpen, mentionOpen, draft]);
  /** 选中一个 `/` 意图：写入现有单轮覆盖并清空触发符，焦点留在输入框，不发送。 */
  function applySlashIntent(intent: SlashIntent) {
    // 练习辅导只接受提示/讲解两种模式；其余覆盖沿用现有 purposePrefill 的同一约束。
    if (intent.override.mode && practiceMode && intent.override.mode !== "hint" && intent.override.mode !== "explain") return;
    setOverride(current => ({ ...current, ...intent.override }));
    setSlashIndex(0);
    setSlashDismissed(null);
    onDraftChange("");
    textareaRef.current?.focus();
  }
  /** 选中一个 `@` 参考材料：写入现有 contextChips 并移除末尾 `@关键词`，保留前文与焦点。 */
  function applyMention(option: ComposerMentionOption) {
    if (!onSelectMention || !mentionToken) return;
    onSelectMention(option.id);
    setMentionIndex(0);
    setMentionDismissed(null);
    onDraftChange(draft.slice(0, mentionToken.start));
    textareaRef.current?.focus();
  }
  function clearOverride() { setOverride({}); onClearIntentOverride?.(); }
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim() || emptyText;
    if (!text || sendBlocked || locked.current || composing.current) return;
    locked.current = true; setSending(true);
    const issued = nextClientKey({ clientKey: sendKey.current?.clientKey ?? null, fingerprint: sendKey.current?.fingerprint ?? null,
      nextFingerprint: logicalSendFingerprint({ text, privacy: effectivePrivacy, ...intent, ...override }) });
    sendKey.current = issued;
    try {
      const result = await onSubmit({ text, ...override, privacy: effectivePrivacy, clientKey: issued.clientKey });
      if (result?.accepted !== false) { sendKey.current = null; clearOverride(); }
      else if (effectivePrivacy === "ephemeral" && result.retryNotSent && sendKey.current === issued) {
        // No automatic resend: the next explicit click creates the new key.
        // Preserve both the draft and the one-turn choices.
        sendKey.current = null;
      }
    } catch {
      // The parent shows the error; retain this intent's idempotency key.
    } finally { locked.current = false; setSending(false); }
  }
  function hasDraggedFiles(dataTransfer: DataTransfer | null | undefined): boolean {
    if (!dataTransfer) return false;
    if (dataTransfer.files && dataTransfer.files.length > 0) return true;
    if (dataTransfer.types) return Array.from(dataTransfer.types).includes("Files");
    return false;
  }
  function handleDragEnter(event: DragEvent<HTMLFormElement>) {
    if (!onFiles || blocked || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current += 1;
    setDraggingFiles(true);
  }
  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    if (!onFiles || blocked || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDraggingFiles(true);
  }
  function handleDragLeave(event: DragEvent<HTMLFormElement>) {
    if (!onFiles || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDraggingFiles(false);
  }
  function handleDrop(event: DragEvent<HTMLFormElement>) {
    if (!onFiles || blocked || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length) onFiles(files);
  }
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (!onFiles || blocked) return;
    const files = extractClipboardFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    onFiles(files);
  }
  return <form ref={form} aria-busy={Boolean(pending || sending)} data-dragging-files={draggingFiles ? "true" : undefined} className={`relative shrink-0 rounded-panel glass [--glass-bg:var(--glass-bg-strong)] p-2.5 sm:p-3 ${startMode ? "" : "mx-2 mb-2 sm:mx-4 sm:mb-3"} ${draggingFiles ? "ring-2 ring-accent/40" : ""}`} onSubmit={handleSubmit} onDragEnter={handleDragEnter} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
    <ComposerLoader active={Boolean(pending)} />
    <FileDropOverlay label="松开即可添加参考材料" open={Boolean(onFiles && draggingFiles)} variant="compact" />
    {override.mode || override.purpose ? <div className="mb-1.5 flex min-h-7 items-center justify-end px-1 text-xs text-text-2">
      <span className="inline-flex min-h-7 items-center gap-1 rounded-full border border-line bg-surface-2 pl-2.5"><span>{overrideLabel}</span><button type="button" className="inline-flex size-7 items-center justify-center rounded-full hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50" disabled={blocked} onClick={clearOverride} aria-label="撤回本轮选择，恢复自动判断" title="撤回本轮选择"><X size={13} aria-hidden /></button></span>
    </div> : null}
    <div className={`overflow-hidden rounded-[var(--radius-ctl,12px)] border bg-surface [box-shadow:var(--field-shadow)] transition-[border-color,box-shadow,background-color] duration-150 ease-out-strong focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25 motion-reduce:transition-none ${draggingFiles ? "border-accent bg-accent-soft/20 ring-2 ring-accent/25" : "border-line-strong"}`}>
      <textarea id={draftId} ref={textareaRef} aria-activedescendant={slashOpen ? slashOptionId(slashActive) : mentionOpen ? mentionOptionId(mentionActive) : undefined} aria-controls={slashOpen ? slashMenuId : mentionOpen ? mentionMenuId : undefined} aria-expanded={slashOpen || mentionOpen} className={`max-h-40 ${compact ? "min-h-16" : "min-h-20"} w-full resize-y border-0 bg-transparent px-3.5 py-2.5 text-base leading-7 text-text outline-none placeholder:text-text-3 disabled:opacity-60 md:text-sm`}
        value={draft} disabled={blocked} onChange={(event) => onDraftChange(event.target.value)} onPaste={handlePaste}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(event) => {
          // `/` 与 `@` 浮层优先吃掉方向键/Enter/Esc；中文输入法合成中的按键一律交回 IME。
          if (!event.nativeEvent.isComposing && !composing.current) {
            if (slashOpen) {
              const count = slashMatches.length;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setSlashIndex((slashActive + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
                return;
              }
              if (event.key === "Escape") { event.preventDefault(); setSlashDismissed(draft); return; }
              if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); applySlashIntent(slashMatches[slashActive]!); return; }
            } else if (mentionOpen) {
              const count = mentionMatches.length;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setMentionIndex((mentionActive + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
                return;
              }
              if (event.key === "Escape") { event.preventDefault(); setMentionDismissed(draft); return; }
              if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); applyMention(mentionMatches[mentionActive]!); return; }
            }
          }
          if (shouldSubmitShortcut({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, keyCode: event.keyCode, isComposing: event.nativeEvent.isComposing || composing.current }, questionMode)) { event.preventDefault(); form.current?.requestSubmit(); }
        }}
        placeholder={startMode ? "问一道题、一个概念，或说说你的考试安排" : mentionOptions?.length && onSelectMention ? "自由交流，或基于已选材料提问…（输入 @ 引用材料）" : "自由交流，或基于已选材料提问…"} aria-label="消息输入" />
      {contextChips.length ? <ul aria-label="提问上下文" className="flex flex-wrap gap-1.5 px-3 pb-2">
        {contextChips.map(chip => <li key={chip.id} className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-full border border-line bg-surface-2 pl-2.5 text-xs text-text-2"><span className="break-words">{chip.label}</span>{onRemoveContext ? <button type="button" disabled={blocked} aria-label={`不使用 ${chip.label}`} className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring" onClick={() => onRemoveContext(chip.id)}><X size={13} aria-hidden="true" /></button> : null}</li>)}
      </ul> : null}
      <div aria-label="消息操作" className="flex items-center justify-between gap-2 border-t border-line bg-surface-2/35 px-2.5 py-1.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {attachments}
          {onContext ? <button type="button" className={secondaryButtonClass} aria-label="选择参考材料" title={contextLabel} disabled={blocked} onClick={onContext}><Paperclip size={14} aria-hidden /></button> : null}
        </div>
        <div className="flex items-center gap-1.5">
          {pending && onCancel ? <button type="button" className="keycap-ink inline-flex size-10 pointer-coarse:size-11 items-center justify-center rounded-xl transition-[background-color,box-shadow,transform] duration-150 ease-out-strong active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 motion-reduce:transition-none" onClick={onCancel} aria-label="停止回答" title="停止回答"><Square size={15} aria-hidden="true" /></button> : <button type="submit" className="keycap-ink inline-flex size-10 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-xl transition-[background-color,box-shadow,transform] duration-150 ease-out-strong hover:bg-ink/92 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:pointer-events-none disabled:border-line disabled:bg-surface-2 disabled:text-text-3 disabled:[box-shadow:none] motion-reduce:transition-none" disabled={sendBlocked || (!draft.trim() && !emptyText)} aria-label="发送" title="发送 · Enter（Shift + Enter 换行）">
            <ArrowUp size={17} aria-hidden="true" />
          </button>}
        </div>
      </div>
    </div>
    {querySystem || practiceMode || effectivePrivacy === "ephemeral" ? <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 px-1 text-xs leading-5 text-text-2">
      {practiceMode ? <span>练习辅导会保存对话并记录帮助。</span> : null}
      {querySystem ? <span>{queryAvailable ? "查询你的学习记录。" : "学习记录暂时不可查询，可以继续编辑问题。"}</span>
        : !practiceMode && effectivePrivacy === "ephemeral" ? <span>本轮仅保留在当前标签页；刷新后不会恢复。</span> : null}
    </div> : null}
    {slashOpen ? <div aria-label="学习意图快捷指令" className="absolute inset-x-2 bottom-full z-20 mb-1.5 overflow-hidden rounded-tile glass p-1 shadow-overlay" id={slashMenuId} ref={slashMenuRef} role="listbox">
      {slashMatches.map((intent, index) => <button
        aria-selected={index === slashActive}
        className={`flex w-full items-center justify-between gap-3 rounded-ctl px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ease-standard motion-reduce:transition-none ${index === slashActive ? "bg-surface-2 text-text" : "text-text-2 hover:bg-surface-2/60 hover:text-text"}`}
        id={slashOptionId(index)}
        key={intent.token}
        onClick={() => applySlashIntent(intent)}
        onMouseEnter={() => setSlashIndex(index)}
        onPointerDown={event => event.preventDefault()}
        role="option"
        type="button"
      >
        <span className="font-medium">{intent.token}</span>
        <span className="truncate text-text-3">{intent.hint}</span>
      </button>)}
    </div> : null}
    {mentionOpen ? <div aria-label="快速挂载参考材料" className="absolute inset-x-2 bottom-full z-20 mb-1.5 overflow-hidden rounded-tile glass p-1 shadow-overlay" id={mentionMenuId} ref={mentionMenuRef} role="listbox">
      {mentionMatches.map((option, index) => <button
        aria-selected={index === mentionActive}
        className={`flex w-full items-center justify-between gap-3 rounded-ctl px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ease-standard motion-reduce:transition-none ${index === mentionActive ? "bg-surface-2 text-text" : "text-text-2 hover:bg-surface-2/60 hover:text-text"}`}
        id={mentionOptionId(index)}
        key={option.id}
        onClick={() => applyMention(option)}
        onMouseEnter={() => setMentionIndex(index)}
        onPointerDown={event => event.preventDefault()}
        role="option"
        type="button"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium"><BookOpen size={12} aria-hidden="true" className="shrink-0 text-accent" /><span className="truncate">{option.label}</span></span>
        {option.detail ? <span className="shrink-0 text-text-3">{option.detail}</span> : null}
      </button>)}
    </div> : null}
  </form>;
}
