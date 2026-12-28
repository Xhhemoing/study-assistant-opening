"use client";
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  useEffect,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import { ArrowRight, ArrowUp, AtSign, BookOpen, Camera, FileText, Paperclip, Sparkles, X } from "lucide-react";
import { TransitionLink } from "../motion/view-transition";
import { motion } from "../motion";
import { NAV_TOOLS, featureHref } from "../shell/features";

export type ContextChip = {
  id: string;
  label: string;
  kind?: "course" | "source";
};

/** 第一条为首选行动：给一句理由和预计时间（来自真实计划，不由模型临时推断） */
export type Suggestion = {
  id: string;
  label: string;
  meta?: string;
  reason?: string;
  minutes?: number;
  href: string;
};

export type StartComposerSecondaryAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
};

export type StartComposerProps = {
  greeting?: string;
  /** 由已有记录直接计算（继续位置、到期数、考期），不等模型；没有就传空数组 */
  suggestions?: Suggestion[];
  examples?: string[];
  context: ContextChip[];
  availableContext?: ContextChip[];
  onAddContext?: (chip: ContextChip) => void;
  onRemoveContext: (id: string) => void;
  onSubmit: (text: string, files: File[]) => void | Promise<void>;
  draft: string;
  onDraftChange: (text: string) => void;
  inputRef?: Ref<HTMLTextAreaElement>;
  inputAriaLabel?: string;
  placeholder?: string;
  submitLabel?: string;
  secondaryAction?: StartComposerSecondaryAction;
  busy?: boolean;
  onBusyChange?: (busy: boolean) => void;
  compact?: boolean;
  hideHeader?: boolean;
  hideFooterNav?: boolean;
};

/**
 * 居中 Agent-First 输入台：支持多目标任务派发、拍题、上传、@ 上下文快速挂载，
 * 以及按入口区分的无障碍输入标签与辅助动作。
 */
export function StartComposer({
  greeting = "",
  suggestions = [],
  examples = [],
  context,
  availableContext = [],
  onAddContext,
  onRemoveContext,
  onSubmit,
  draft,
  onDraftChange,
  inputRef,
  inputAriaLabel = "提问",
  placeholder = "读讲义、排冲刺计划、出一组盲测题，或直接问任何学习问题…",
  submitLabel,
  secondaryAction,
  busy = false,
  onBusyChange,
  compact = false,
  hideHeader = false,
  hideFooterNav = false,
}: StartComposerProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const setTextareaRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      textareaRef.current = node;
      if (typeof inputRef === "function") {
        inputRef(node);
      } else if (inputRef && "current" in inputRef) {
        inputRef.current = node;
      }
    },
    [inputRef],
  );
  const inputId = useId();
  const pickerId = useId();

  const effectiveBusy = busy || submitting;
  useEffect(() => {
    onBusyChange?.(effectiveBusy || files.length > 0);
  }, [effectiveBusy, files.length, onBusyChange]);
  const canSend = (Boolean(draft.trim()) || files.length > 0) && !effectiveBusy;
  const selectedIds = useMemo(() => new Set(context.map(chip => chip.id)), [context]);

  const filteredAvailable = useMemo(() => {
    const needle = pickerQuery.trim().toLocaleLowerCase();
    return availableContext.filter(item => {
      if (selectedIds.has(item.id)) return false;
      if (!needle) return true;
      return item.label.toLocaleLowerCase().includes(needle);
    });
  }, [availableContext, pickerQuery, selectedIds]);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    setPickerOpen(false);
    setPickerQuery("");
    const currentFiles = files;
    setSubmitting(true);
    try {
      await onSubmit(draft.trim(), currentFiles);
      setFiles([]);
    } catch {
      // Preserve attachments so the learner can retry after an upload or dispatch failure.
    } finally {
      setSubmitting(false);
    }
  }

  function handleDraftChange(next: string) {
    if (effectiveBusy) return;
    onDraftChange(next);
    if (onAddContext && /(?:^|\s)@$/.test(next) && availableContext.length > 0) {
      setPickerOpen(true);
      setPickerQuery("");
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (effectiveBusy) return;
    if (event.key === "Escape" && pickerOpen) {
      event.preventDefault();
      setPickerOpen(false);
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    void submit();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const list = input.files;
    const picked = list ? Array.from(list) : [];
    input.value = "";
    if (effectiveBusy || picked.length === 0) return;
    setFiles(current => [...current, ...picked]);
  }

  function pickContext(chip: ContextChip) {
    if (effectiveBusy) return;
    onAddContext?.(chip);
    setPickerOpen(false);
    setPickerQuery("");
    if (/(?:^|\s)@$/.test(draft)) {
      onDraftChange(draft.replace(/@$/, "").trimEnd());
    }
    textareaRef.current?.focus();
  }

  const toolButton = `inline-flex h-(--control-h-sm) shrink-0 items-center gap-1.5 rounded-pill px-3 text-meta font-medium text-text-2 hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45 ${motion.colors}`;

  const composerBody = (
    <>
      <form
        onSubmit={event => {
          void submit(event);
        }}
        className="rounded-[21px] border border-line bg-surface p-4 pb-3 shadow-float transition-[border-color,box-shadow] duration-(--duration-state) [view-transition-name:composer] focus-within:border-studio-pine focus-within:ring-2 focus-within:ring-studio-pine-soft"
      >
        {context.length > 0 ? (
          <ul aria-label="已选学习上下文" className="mb-2 flex flex-wrap items-center gap-1.5 px-1">
            {context.map(chip => (
              <li
                key={chip.id}
                className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-pill border border-line bg-surface-2 pl-2.5 pr-1 text-cap font-medium text-text"
              >
                {chip.kind === "source" ? (
                  <FileText size={12} aria-hidden="true" className="shrink-0 text-accent" />
                ) : (
                  <BookOpen size={12} aria-hidden="true" className="shrink-0 text-accent" />
                )}
                <span className="truncate">{chip.label}</span>
                <button
                  type="button"
                  disabled={effectiveBusy}
                  aria-label={`不使用 ${chip.label}`}
                  onClick={() => onRemoveContext(chip.id)}
                  className="grid size-6 shrink-0 place-items-center rounded-pill text-text-2 hover:bg-text/10 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <textarea
          ref={setTextareaRef}
          id={inputId}
          aria-label={inputAriaLabel}
          value={draft}
          disabled={effectiveBusy}
          onChange={event => handleDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
          rows={compact ? 2 : 3}
          placeholder={placeholder}
          className="block w-full resize-none bg-transparent px-1.5 py-1 text-read text-text placeholder:text-text-3 focus:outline-none disabled:opacity-60"
        />

        {files.length > 0 ? (
          <ul aria-label="待发送附件" className="mt-2 flex flex-wrap gap-1.5 px-1">
            {files.map((file, index) => (
              <li
                key={`${file.name}-${index}`}
                className="flex h-7 items-center gap-1 rounded-pill border border-line bg-surface-2 pl-2.5 pr-1 text-cap text-text motion-safe:animate-pop"
              >
                <span className="max-w-48 truncate">{file.name}</span>
                <button
                  type="button"
                  disabled={effectiveBusy}
                  aria-label={`移除 ${file.name}`}
                  onClick={() => setFiles(current => current.filter((_, i) => i !== index))}
                  className="grid size-6 place-items-center rounded-pill text-text-2 hover:bg-text/10 hover:text-text disabled:pointer-events-none disabled:opacity-45"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-line/70 pt-2">
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            disabled={effectiveBusy}
            hidden
            onChange={handleFileChange}
          />
          <input
            ref={fileRef}
            type="file"
            multiple
            disabled={effectiveBusy}
            hidden
            onChange={handleFileChange}
          />
          <button
            type="button"
            disabled={effectiveBusy}
            onClick={() => cameraRef.current?.click()}
            className={toolButton}
          >
            <Camera size={15} aria-hidden="true" />
            <span>拍题</span>
          </button>
          <button
            type="button"
            disabled={effectiveBusy}
            onClick={() => fileRef.current?.click()}
            className={toolButton}
          >
            <Paperclip size={15} aria-hidden="true" />
            <span>上传</span>
          </button>
          {onAddContext ? (
            <button
              type="button"
              disabled={effectiveBusy}
              aria-expanded={pickerOpen && !effectiveBusy}
              aria-controls={pickerId}
              onClick={() => setPickerOpen(open => !open)}
              className={`${toolButton} ${pickerOpen && !effectiveBusy ? "bg-surface-2 text-text" : ""}`}
            >
              <AtSign size={15} aria-hidden="true" />
              <span>上下文</span>
            </button>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {secondaryAction ? (
              <button
                type="button"
                title={secondaryAction.title}
                disabled={secondaryAction.disabled || effectiveBusy}
                onClick={secondaryAction.onClick}
                className={`inline-flex h-(--control-h-sm) items-center justify-center rounded-pill border border-line-strong bg-surface px-3 text-meta font-medium text-text shadow-card hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45 ${motion.colors}`}
              >
                {secondaryAction.label}
              </button>
            ) : null}

            {submitLabel ? (
              <button
                type="submit"
                disabled={!canSend}
                className="inline-flex h-9 items-center gap-1.5 rounded-pill bg-studio-pine px-4 text-meta font-medium text-studio-on-pine transition-[opacity,transform] duration-(--duration-state) ease-spring hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine enabled:active:scale-95 disabled:pointer-events-none disabled:bg-surface-2 disabled:text-text-3"
              >
                <span>{effectiveBusy ? "派发中…" : submitLabel}</span>
                <ArrowUp size={15} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                aria-label="发送"
                disabled={!canSend}
                className="grid size-9 place-items-center rounded-pill bg-studio-pine text-studio-on-pine transition-[opacity,transform] duration-(--duration-state) ease-spring hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine enabled:active:scale-95 disabled:pointer-events-none disabled:bg-surface-2 disabled:text-text-3"
              >
                <ArrowUp size={17} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {onAddContext && pickerOpen && !effectiveBusy ? (
          <div
            id={pickerId}
            role="region"
            aria-label="选择课程或资料上下文"
            className="mt-2 space-y-2 rounded-tile border border-line bg-bg/95 p-2.5 shadow-card"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="筛选课程或资料"
                value={pickerQuery}
                onChange={event => setPickerQuery(event.target.value)}
                placeholder="输入课程名或资料名快速筛选…"
                className="h-8 min-w-0 flex-1 rounded-ctl border border-line bg-surface px-2.5 text-meta text-text placeholder:text-text-3 focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                aria-label="关闭上下文选择"
                onClick={() => setPickerOpen(false)}
                className="grid size-8 shrink-0 place-items-center rounded-pill text-text-2 hover:bg-surface-2 hover:text-text"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            {filteredAvailable.length > 0 ? (
              <ul aria-label="可选学习上下文" className="max-h-40 space-y-1 overflow-y-auto">
                {filteredAvailable.map(item => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => pickContext(item)}
                      className="flex w-full items-center gap-2 rounded-ctl px-2.5 py-1.5 text-left text-meta text-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    >
                      {item.kind === "source" ? (
                        <FileText size={14} aria-hidden="true" className="shrink-0 text-text-2" />
                      ) : (
                        <BookOpen size={14} aria-hidden="true" className="shrink-0 text-accent" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      <span className="shrink-0 text-cap text-text-3">
                        {item.kind === "source" ? "资料" : "课程"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-2 py-1 text-cap text-text-2">
                {availableContext.length === 0 ? "暂无可挂载的课程或资料。" : "没有匹配的课程或资料。"}
              </p>
            )}
          </div>
        ) : null}
      </form>

      {suggestions.length > 0 ? (
        <div className="space-y-1.5">
          {suggestions[0] ? (
            <TransitionLink
              href={suggestions[0].href}
              direction="forward"
              vtSource="object-title"
              className="group flex items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3 shadow-card transition-[border-color,box-shadow,transform,background-color] duration-(--duration-micro) hover:border-line-strong hover:shadow-float active:scale-[0.995]"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-cap tabular-nums text-text-2">
                  先做这个{suggestions[0].minutes ? ` · 约 ${suggestions[0].minutes} 分钟` : ""}
                </span>
                <span data-vt-title className="block truncate text-ui-lg font-medium text-text">
                  {suggestions[0].label}
                </span>
                {suggestions[0].reason ? (
                  <span className="block truncate text-meta text-text-2">{suggestions[0].reason}</span>
                ) : null}
              </span>
              <span
                aria-hidden="true"
                className="keycap-ink grid size-9 shrink-0 place-items-center rounded-pill bg-ink text-on-ink transition-transform duration-(--duration-micro) group-hover:translate-x-0.5"
              >
                <ArrowRight size={16} aria-hidden="true" />
              </span>
            </TransitionLink>
          ) : null}
          {suggestions.length > 1 ? (
            <ul aria-label="其他继续" className={`flex flex-wrap gap-2 pt-1 ${motion.stagger}`}>
              {suggestions.slice(1, 3).map(item => (
                <li key={item.id}>
                  <TransitionLink
                    href={item.href}
                    className="group inline-flex h-(--control-h-sm) items-center gap-2 rounded-pill border border-line bg-surface px-3 text-meta text-text-2 transition-colors hover:border-line-strong hover:text-text"
                  >
                    <span data-vt-title>
                      {item.label}
                      {item.meta ? <span className="ml-1.5 text-text-3">{item.meta}</span> : null}
                    </span>
                  </TransitionLink>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : examples.length > 0 ? (
        <ul aria-label="可以这样问" className={`flex flex-wrap gap-2 ${motion.stagger}`}>
          {examples.map(example => (
            <li key={example}>
              <button
                type="button"
                disabled={effectiveBusy}
                onClick={() => {
                  onDraftChange(example);
                  textareaRef.current?.focus();
                }}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 py-1 text-left text-meta text-text-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45 ${motion.press}`}
              >
                <Sparkles size={12} aria-hidden="true" className="shrink-0 text-accent" />
                <span>{example}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  if (hideHeader) {
    return <div className="space-y-3">{composerBody}</div>;
  }

  return (
    <div className={`mx-auto flex min-h-full w-full max-w-[680px] flex-col justify-center gap-5 px-4 py-10 ${motion.stagger}`}>
      <h1 className="sr-only">开始</h1>
      {greeting ? <p className="pb-1 text-hero font-semibold tracking-[-0.02em] text-text">{greeting}</p> : null}
      {composerBody}
      {!hideFooterNav ? (
        <nav aria-label="学习工具" className="flex flex-wrap gap-x-1 gap-y-1 text-meta text-text-2">
          {NAV_TOOLS.map(item => (
            <TransitionLink key={item.id} href={item.route} className="rounded-pill px-2.5 py-1 hover:bg-surface-2 hover:text-text">
              {item.id === "sprint" ? "考前冲刺" : item.label}
            </TransitionLink>
          ))}
          <TransitionLink href={featureHref("course-new")} className="rounded-pill px-2.5 py-1 hover:bg-surface-2 hover:text-text">
            新建课程
          </TransitionLink>
        </nav>
      ) : null}
    </div>
  );
}
