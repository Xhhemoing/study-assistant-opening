"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { ArrowUp, BookOpen, ChevronDown, LockKeyhole, Paperclip, Square, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { isSystemQueryPurpose, type ComposerPurpose, type SourceRecord, type QueryHistory, type TutorMode } from "@aistudy/contracts";
import { inferComposerIntent, requestsOneTutorQuestion } from "@aistudy/domain";
import { secondaryButtonClass } from "../design/ui";
import { useImeSafeComposition } from "../v3/input/keyboard-system";
import { ComposerAttachments, extractClipboardFiles, useComposerAttachmentPreviews } from "./composer-attachments";
import { isSourceSelectable } from "./source-page-controls";
import { MAX_ASSISTANT_SOURCE_IDS } from "./course-source-selection";
import type { UploadStripController } from "./upload-strip";

const MODE_LABELS: Record<TutorMode, string> = { hint: "只给提示", explain: "展开讲解", listen: "听我讲一遍", think_together: "一起想一想" };
const PURPOSE_LABELS: Partial<Record<ComposerPurpose, string>> = { teach: "带我学习", plan: "准备计划", query: "查学习记录", explain_state: "解释学习状态" };
type IntentOverride = { mode?: TutorMode; purpose?: ComposerPurpose; strategyTemplateId?: string };

/**
 * 末尾输入 `@关键词` 时解析参考材料引用（仅在行首或空白/中文标点后触发，避免邮箱误触发）。
 * 返回 triggerStart 以便选中后只清理 `@关键词`，不破坏前文草稿。
 */
export type ComposerMentionOption = { id: string; label: string; detail?: string };
export function assistantContextHint(selectedSourceIds: string[]): string {
  return selectedSourceIds.length === 0
    ? "自由交流"
    : `已选材料：${selectedSourceIds.length} 份`;
}

/** Only uploaded+ready sources can be mounted via `@`; hide candidates once at the 32-source cap. */
export function buildComposerMentionOptions(
  sources: readonly Pick<SourceRecord, "id" | "name" | "uploadState" | "parseState">[],
  membershipIds: ReadonlySet<string>,
  selectedCount = 0,
): ComposerMentionOption[] {
  if (selectedCount >= MAX_ASSISTANT_SOURCE_IDS) return [];
  return sources
    .filter(isSourceSelectable)
    .sort((left, right) => Number(membershipIds.has(right.id)) - Number(membershipIds.has(left.id)))
    .map(source => ({ id: source.id, label: source.name, detail: membershipIds.has(source.id) ? "本课资料" : undefined }));
}

// One readable draft travels through the existing privacy, retry and recovery paths.
const prefix = "学习材料：\n";
const divider = "\n\n我的问题：";

export function studyDraft(material: string, question: string) {
  return material ? prefix + material + divider + question : question;
}

export function readStudyDraft(text: string) {
  const split = text.lastIndexOf(divider);
  return text.startsWith(prefix) && split >= prefix.length
    ? { material: text.slice(prefix.length, split), question: text.slice(split + divider.length) }
    : { material: "", question: text };
}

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
export type ComposerSubmit = IntentOverride & { text: string; privacy: ComposerPrivacy; clientKey: string; querySystem?: boolean };
export type ComposerSubmitResult = { accepted: boolean; retryNotSent?: true };
type Props = {
  allowDiscussion?: boolean;
  material?: string; questionMode?: boolean; attachments?: ReactNode; upload?: UploadStripController; sendDisabled?: boolean; emptyText?: string;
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
  modePrefill?: { mode: TutorMode; nonce: number; fromSpeech?: boolean } | null;
  purposePrefill?: { purpose: ComposerPurpose; nonce: number } | null;
  onClearIntentOverride?: () => void;
  onDraftChange: (value: string) => void;
  onSubmit: (input: ComposerSubmit) => void | Promise<void | ComposerSubmitResult>;
};
function newClientKey(): string {
  return `ck-${safeRandomUUID()}`;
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
export function shouldSubmitShortcut(event: { key: string; ctrlKey: boolean; metaKey: boolean; isComposing: boolean; keyCode?: number; shiftKey?: boolean }, questionMode = false): boolean {
  return event.key === "Enter" && !event.isComposing && event.keyCode !== 229
    && (questionMode ? !event.shiftKey : event.ctrlKey || event.metaKey);
}
export function Composer({ material, compact = false, practiceMode = false, questionMode = false, attachments, upload, sendDisabled, emptyText, contextChips = [], onRemoveContext, mentionOptions, onSelectMention, defaultMode, disabled, pending, privacy = "saved", onPrivacyChange,
  onCancel, onContext, contextLabel, draft, draftId, intent, modePrefill = null, purposePrefill = null, onClearIntentOverride, onDraftChange, onSubmit, queryAvailable = false, contextBlocked = false, history, allowDiscussion }: Props) {
  const [override, setOverride] = useState<IntentOverride>({});
  const [dragging, setDragging] = useState(false);
  const { uploadFiles, getPreviewUrl } = useComposerAttachmentPreviews(upload);
  const attachmentsForTurn = upload?.items.filter(item => item.state !== "saved" ||
    (item.source && contextChips.some(chip => chip.id === item.source?.id)));
  const otherChips = contextChips.filter(chip => !onRemoveContext ||
    !attachmentsForTurn?.some(item => item.source?.id === chip.id));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const mentionMenuId = useId();
  const [mentionIndex, setMentionIndex] = useState(0);
  // 记住被 Esc 或外部点击关掉的那份草稿：再输入一个字符才重新打开，不反复弹回。
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const effectivePrivacy = practiceMode ? "saved" : privacy;
  const lastPrivacy = useRef(effectivePrivacy);
  if (lastPrivacy.current !== effectivePrivacy) {
    lastPrivacy.current = effectivePrivacy;
    setOverride({});
  }
  const lastPurposePrefill = useRef<number | null>(null);
  if (purposePrefill && purposePrefill.nonce !== lastPurposePrefill.current) {
    lastPurposePrefill.current = purposePrefill.nonce;
    if (!isSystemQueryPurpose({ purpose: purposePrefill.purpose }) || queryAvailable) setOverride(current => ({ mode: current.mode, purpose: purposePrefill.purpose }));
  }
  const lastPrefill = useRef<number | null>(null);
  if (modePrefill && modePrefill.nonce !== lastPrefill.current) {
    lastPrefill.current = modePrefill.nonce;
    if (!practiceMode || modePrefill.mode === "hint" || modePrefill.mode === "explain") {
      setOverride(current => modePrefill.fromSpeech && (current.mode || current.purpose)
        ? current : { purpose: current.strategyTemplateId ? undefined : current.purpose, mode: modePrefill.mode });
    }
  }
  const [sending, setSending] = useState(false);
  const materialPrompt = override.mode === "think_together" ? "请带我一步一步理清思路，等我回答再往下讲。" : "请帮我读懂题意，只提示第一步。";
  const message = material?.trim() ? studyDraft(material.trim(), draft.trim() || materialPrompt) : draft;
  const { querySystem } = inferComposerIntent({ text: message, ...override, defaultMode, practiceMode, history });
  const sendKey = useRef<{ clientKey: string; fingerprint: string } | null>(null);
  const locked = useRef(false), composing = useRef(false), form = useRef<HTMLFormElement>(null);
  const { onCompositionStart: imeStart, onCompositionEnd: imeEnd, isImeBusy } = useImeSafeComposition();
  const blocked = Boolean(pending || disabled || sending);
  const discussion = override.strategyTemplateId;
  const singleQuestion = discussion && !querySystem && requestsOneTutorQuestion(message);
  const sendingIntent: IntentOverride = singleQuestion ? { mode: "hint", purpose: "answer" } : override;
  const sendBlocked = blocked || sendDisabled || (contextBlocked && !querySystem) || (querySystem && (!queryAvailable || discussion !== undefined));
  const overrideLabel = [override.purpose ? PURPOSE_LABELS[override.purpose] : null,
    override.mode && !isSystemQueryPurpose({ purpose: override.purpose }) ? MODE_LABELS[override.mode] : null].filter(Boolean).join(" · ") || "回答问题";
  const mentionAtCapacity = contextChips.length >= MAX_ASSISTANT_SOURCE_IDS;
  const canMention = !mentionAtCapacity && Boolean(mentionOptions?.length && onSelectMention);
  const mentionToken = !mentionAtCapacity && onSelectMention && mentionOptions?.length ? mentionQueryOf(draft) : null;
  const selectedIds = new Set(contextChips.map(chip => chip.id));
  const mentionNeedle = mentionToken?.query.toLocaleLowerCase() ?? "";
  const mentionMatches = mentionToken === null ? [] : (mentionOptions ?? [])
    .filter(option => !selectedIds.has(option.id) && (!mentionNeedle || option.label.toLocaleLowerCase().includes(mentionNeedle) || (option.detail ?? "").toLocaleLowerCase().includes(mentionNeedle)))
    .slice(0, 6);
  const mentionOpen = Boolean(!blocked && mentionMatches.length > 0 && mentionDismissed !== draft);
  const mentionActive = Math.min(mentionIndex, Math.max(mentionMatches.length - 1, 0));
  useEffect(() => {
    if (!mentionOpen) return;
    const close = (event: PointerEvent) => {
      if (mentionMenuRef.current?.contains(event.target as Node)) return;
      setMentionDismissed(draft);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [mentionOpen, draft]);
  /** 选中一个 `@` 参考材料：写入现有 contextChips 并移除末尾 `@关键词`，保留前文与焦点。 */
  function applyMention(option: ComposerMentionOption) {
    if (!onSelectMention || !mentionToken || mentionAtCapacity) return;
    onSelectMention(option.id);
    setMentionIndex(0);
    setMentionDismissed(null);
    onDraftChange(draft.slice(0, mentionToken.start));
    textareaRef.current?.focus();
  }
  function clearOverride() { setOverride({}); onClearIntentOverride?.(); }
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = message.trim() || emptyText;
    if (!text || sendBlocked || locked.current || composing.current) return;
    locked.current = true; setSending(true);
    const issued = nextClientKey({ clientKey: sendKey.current?.clientKey ?? null, fingerprint: sendKey.current?.fingerprint ?? null,
      nextFingerprint: (sendingIntent.strategyTemplateId ? sendingIntent.strategyTemplateId + "\u0000" : "") + logicalSendFingerprint({ text, privacy: effectivePrivacy, ...intent, ...sendingIntent }) });
    sendKey.current = issued;
    try {
      const result = await onSubmit({ text, ...sendingIntent, privacy: effectivePrivacy, clientKey: issued.clientKey });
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
  return <form ref={form} aria-busy={Boolean(pending || sending)} className="relative mx-auto w-full max-w-[740px] shrink-0 px-3 pb-3 pt-1 sm:px-4" onSubmit={handleSubmit}>
    <div className="mb-1 flex min-h-7 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1 text-cap text-text-3">
      {onPrivacyChange && !practiceMode ? <details className="group">
        <summary className="inline-flex min-h-7 cursor-pointer list-none items-center gap-1 rounded-pill px-2 text-cap text-text-3 transition-colors hover:bg-surface-2 hover:text-text-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden"><LockKeyhole size={12} aria-hidden /><span>{effectivePrivacy === "saved" ? "保存对话" : "临时对话"}</span><ChevronDown size={12} aria-hidden className="transition-transform duration-150 group-open:rotate-180" /></summary>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-ctl border border-line/80 bg-surface px-2.5 py-1.5 text-xs text-text-2">
          <label className="flex items-center gap-2">对话保存方式<select className="min-h-8 rounded-lg border border-line bg-bg px-2 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60" value={effectivePrivacy} disabled={blocked} onChange={event => onPrivacyChange(event.target.value as ComposerPrivacy)} aria-label="隐私模式"><option value="saved">保存对话</option><option value="ephemeral">临时对话</option></select></label>
        </div>
      </details> : <span className="inline-flex min-h-7 items-center gap-1 px-1.5"><LockKeyhole size={12} aria-hidden />{effectivePrivacy === "saved" ? "保存对话" : "临时对话"}</span>}
      {allowDiscussion && effectivePrivacy === "saved" ? <select aria-label="多模型讨论" disabled={blocked}
        className="min-h-9 max-w-full rounded-ctl bg-transparent px-1 text-xs text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
        value={singleQuestion ? "paused" : discussion ?? ""} onChange={event => {
          clearOverride();
          if (event.target.value) setOverride({ mode: "think_together", purpose: "answer", strategyTemplateId: event.target.value });
        }}>
        {singleQuestion ? <option value="paused" disabled>多模型讨论 · 本轮暂停</option> : null}
        <option value="">多模型讨论 · 关</option>
        <option value="discussion-2">2 轮 · 提议与质疑</option>
        <option value="discussion-3">3 轮 · 加入小结</option>
        <option value="discussion-5">5 轮 · 修订与复核</option>
      </select> : null}
      {!discussion && (override.mode || override.purpose) ? <span className="inline-flex min-h-7 items-center gap-1 rounded-pill border border-line bg-surface-2 pl-2.5 text-text-2"><span>{overrideLabel}</span><button type="button" className="inline-flex size-7 items-center justify-center rounded-full hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50" disabled={blocked} onClick={clearOverride} aria-label="撤回本轮选择，恢复自动判断" title="撤回本轮选择"><X size={12} aria-hidden /></button></span> : null}
      {discussion ? <p role="status" className="w-full px-2 text-xs leading-5 text-text-2">{querySystem ? "查学习记录前，请先关闭讨论。" : singleQuestion ? "本轮只问一句，不展开讨论。删去这条要求可恢复讨论。" : "本次会把问题和上下文交给「共同思考」的主模型和备用模型。每轮单独计入用量。"}</p> : null}
    </div>
    <div
      data-dragging={dragging ? "true" : undefined}
      onDragOver={event => {
        if (!upload || blocked || upload.busy) return;
        const hasFiles = Array.from(event.dataTransfer?.types ?? []).includes("Files") || (event.dataTransfer?.files?.length ?? 0) > 0;
        if (!hasFiles) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={event => {
        if (!upload) return;
        const files = extractClipboardFiles(event.dataTransfer);
        if (!files.length) return;
        event.preventDefault();
        setDragging(false);
        if (blocked || upload.busy) return;
        uploadFiles(files);
      }}
      className="relative overflow-hidden rounded-[21px] border border-line bg-surface shadow-float transition-[border-color,box-shadow] duration-150 ease-out-strong focus-within:border-studio-pine focus-within:ring-2 focus-within:ring-studio-pine-soft data-[dragging=true]:border-studio-pine data-[dragging=true]:ring-2 data-[dragging=true]:ring-studio-pine-soft motion-reduce:transition-none"
    >
      <ComposerLoader active={Boolean(pending)} />
      <textarea id={draftId} ref={textareaRef} className={`max-h-40 ${compact ? "min-h-14" : "min-h-18"} w-full resize-y border-0 bg-transparent px-3.5 pb-1.5 pt-3 text-base leading-6 text-text outline-none placeholder:text-text-3 disabled:opacity-60 md:text-sm`}
        value={draft} disabled={blocked} onChange={(event) => onDraftChange(event.target.value)}
        onPaste={event => {
          if (!upload || blocked || upload.busy) return;
          const files = extractClipboardFiles(event.clipboardData);
          if (!files.length) return;
          event.preventDefault();
          uploadFiles(files);
        }}
        onCompositionStart={() => { composing.current = true; imeStart(); }} onCompositionEnd={() => { composing.current = false; imeEnd(); }}
        onKeyDown={(event) => {
          // `@` 浮层优先吃掉方向键/Enter/Esc；中文输入法合成中（含 Safari 100ms 竞态窗）一律交回 IME。
          const imeBusy = isImeBusy(event) || composing.current;
          if (!imeBusy && mentionOpen) {
            const count = mentionMatches.length;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setMentionIndex((mentionActive + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
              return;
            }
            if (event.key === "Escape") { event.preventDefault(); setMentionDismissed(draft); return; }
            if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); applyMention(mentionMatches[mentionActive]!); return; }
          }
          if (shouldSubmitShortcut({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, keyCode: event.keyCode, isComposing: imeBusy }, questionMode)) { event.preventDefault(); form.current?.requestSubmit(); }
        }}
        placeholder={material?.trim() ? materialPrompt : material !== undefined ? (canMention ? "说说你卡在哪一步，或输入 @ 选择资料" : "说说你卡在哪一步，或贴一道题…") : canMention ? "自由交流，或基于已选材料提问…（输入 @ 选材料）" : "自由交流，或基于已选材料提问…"} aria-label="消息输入" />
      {upload ? <ComposerAttachments upload={upload} items={attachmentsForTurn ?? []} onRemoveContext={onRemoveContext} getPreviewUrl={getPreviewUrl} disabled={blocked} /> : null}
      {otherChips.length ? <ul aria-label="提问上下文" className="flex flex-wrap gap-1.5 px-3 pb-1.5">
        {otherChips.map(chip => <li key={chip.id} className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-pill border border-line bg-surface-2 pl-2.5 text-xs text-text-2"><span className="break-words">{chip.label}</span>{onRemoveContext ? <button type="button" disabled={blocked} aria-label={`不使用 ${chip.label}`} className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring" onClick={() => onRemoveContext(chip.id)}><X size={12} aria-hidden="true" /></button> : null}</li>)}
      </ul> : null}
      <div aria-label="消息操作" className={`flex items-center justify-between gap-2 px-2.5 pb-2 pt-1 ${material === undefined ? "" : "[&_button]:min-h-11 [&_button]:min-w-11"}`}>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {attachments}
          {onContext ? <button type="button" className={secondaryButtonClass} aria-label="选择参考材料" title={contextLabel} disabled={blocked} onClick={onContext}><Paperclip size={14} aria-hidden /></button> : null}
        </div>
        <div className="flex items-center gap-1.5">
          {pending && onCancel ? <button type="button" className="inline-flex size-9 pointer-coarse:size-10 items-center justify-center rounded-pill bg-studio-pine text-studio-on-pine transition-[opacity,transform] duration-150 ease-out-strong hover:opacity-90 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine focus-visible:ring-offset-2 motion-reduce:transition-none" onClick={onCancel} aria-label="停止回答" title="停止回答"><Square size={14} aria-hidden="true" /></button> : <button type="submit" className="inline-flex size-9 pointer-coarse:size-10 shrink-0 items-center justify-center rounded-pill bg-studio-pine text-studio-on-pine transition-[opacity,transform] duration-150 ease-out-strong hover:opacity-90 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine focus-visible:ring-offset-2 disabled:pointer-events-none disabled:bg-surface-2 disabled:text-text-3 motion-reduce:transition-none" disabled={sendBlocked || (!message.trim() && !emptyText)} aria-label="发送" title={questionMode ? "发送 · Enter（Shift + Enter 换行）" : "发送 · Ctrl / ⌘ + Enter"}>
            <ArrowUp size={16} aria-hidden="true" />
          </button>}
        </div>
      </div>
    </div>
    {querySystem || practiceMode || effectivePrivacy === "ephemeral" ? <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 px-1 text-xs leading-5 text-text-2">
      {practiceMode ? <span>练习辅导会保存对话并记录帮助。</span> : null}
      {querySystem ? <span>{queryAvailable ? "查询你的学习记录。" : "学习记录暂时不可查询，可以继续编辑问题。"}</span>
        : !practiceMode && effectivePrivacy === "ephemeral" ? <span>本轮仅保留在当前标签页；刷新后不会恢复。</span> : null}
    </div> : null}
    {mentionOpen ? <div aria-label="快速挂载参考材料" className="absolute inset-x-2 bottom-full z-20 mb-1.5 overflow-hidden rounded-tile glass p-1 shadow-overlay" id={mentionMenuId} ref={mentionMenuRef} role="region">
      {mentionMatches.map((option, index) => <button
        aria-current={index === mentionActive ? "true" : undefined}
        className={`flex w-full items-center justify-between gap-3 rounded-ctl px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ease-standard motion-reduce:transition-none ${index === mentionActive ? "bg-surface-2 text-text" : "text-text-2 hover:bg-surface-2/60 hover:text-text"}`}
        data-active={index === mentionActive ? "true" : undefined}
        key={option.id}
        onClick={() => applyMention(option)}
        onMouseEnter={() => setMentionIndex(index)}
        onPointerDown={event => event.preventDefault()}
        type="button"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium"><BookOpen size={12} aria-hidden="true" className="shrink-0 text-accent" /><span className="truncate">{option.label}</span></span>
        {option.detail ? <span className="shrink-0 text-text-3">{option.detail}</span> : null}
      </button>)}
    </div> : null}
  </form>;
}
