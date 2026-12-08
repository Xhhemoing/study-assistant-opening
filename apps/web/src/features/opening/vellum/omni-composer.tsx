"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  AtSign,
  BookOpen,
  FileText,
  Lock,
  Paperclip,
  RotateCcw,
  Slash,
  X,
} from "lucide-react";
import type { ContextChip } from "../v3/start/start-composer";
import { clearVellumDraft, useDebouncedVellumDraft } from "./draft-storage";
import { isSoftKeyboardLikelyOpen } from "./shell-viewport-reducer";
import type { VellumAnchorV1 } from "./stage-types";
import { getVellumCopy, type VellumLocale } from "./vellum-copy";
import { isImeComposingEvent } from "./vellum-ime-guard";

export type OmniComposerVariant = "center" | "margin" | "mobile";

export type OmniComposerProps = {
  variant: OmniComposerVariant;
  draftKey: string;
  activeRunId?: string | null;
  activeRunRevision?: number;
  sealedMode?: boolean;
  currentAnchor?: VellumAnchorV1 | null;
  context: ContextChip[];
  availableContext: ContextChip[];
  busy?: boolean;
  locale?: VellumLocale;
  onAddContext: (chip: ContextChip) => void;
  onRemoveContext: (id: string) => void;
  onDispatch: (text: string, files: File[], anchor?: VellumAnchorV1) => Promise<void>;
  onSteer?: (instruction: string, expectedRevision: number) => Promise<void>;
};

export type ParsedSlashCommand = {
  kind: "steer" | "skill" | "none";
  name?: string;
  body: string;
};

/**
 * Parses `/steer <instruction>` and `/<skill> <body>` commands cleanly.
 */
export function parseSlashCommand(raw: string): ParsedSlashCommand {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) {
    return { kind: "none", body: trimmed };
  }
  const match = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) {
    return { kind: "none", body: trimmed };
  }
  const command = match[1]!.toLowerCase();
  const body = (match[2] ?? "").trim();
  if (command === "steer") {
    return { kind: "steer", name: "steer", body };
  }
  return { kind: "skill", name: command, body };
}

/**
 * Adaptive Kyoto Vellum OmniComposer:
 * - `"center"` (`max-w-3xl`), `"margin"` (`w-[340px]`), `"mobile"` (`h-12` thumb capsule + safe-area)
 * - 800ms LWW localStorage draft auto-save & restore (`vellum:draft:{draftKey}`)
 * - `/steer` and `/<skill>` command parser
 * - Explicit gray-out + micro-copy when `sealedMode === true`
 * - Mobile `visualViewport` soft-keyboard hide (`innerHeight - vv.height >= 120px`)
 */
export function OmniComposer({
  variant,
  draftKey,
  activeRunId = null,
  activeRunRevision = 1,
  sealedMode = false,
  currentAnchor = null,
  context,
  availableContext,
  busy = false,
  locale = "zh-CN",
  onAddContext,
  onRemoveContext,
  onDispatch,
  onSteer,
}: OmniComposerProps) {
  const copy = getVellumCopy(locale);
  const isEn = locale === "en";
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [softKeyboardOpen, setSoftKeyboardOpen] = useState(false);

  const { restored, dismissRestored, flush } = useDebouncedVellumDraft(draftKey, draft, 800);

  // Mobile soft-keyboard yield: hide bottom thumb capsule when visualViewport shrinks >= 120px.
  useEffect(() => {
    if (variant !== "mobile" || typeof window === "undefined") return;
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      setSoftKeyboardOpen(isSoftKeyboardLikelyOpen(window.innerHeight, vv.height));
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener("resize", update);

    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [variant]);

  const effectiveDisabled = sealedMode || busy || submitting;
  const parsedCommand = useMemo(() => parseSlashCommand(draft), [draft]);
  const isSteerDispatch =
    parsedCommand.kind === "steer" && Boolean(activeRunId) && Boolean(onSteer);
  const canSubmit =
    !effectiveDisabled &&
    (isSteerDispatch
      ? parsedCommand.body.length > 0
      : draft.trim().length > 0 || files.length > 0);

  const selectedIds = useMemo(() => new Set(context.map((c) => c.id)), [context]);
  const selectableContext = useMemo(
    () => availableContext.filter((c) => !selectedIds.has(c.id)),
    [availableContext, selectedIds],
  );

  const handleSubmit = useCallback(
    async (event?: FormEvent) => {
      event?.preventDefault();
      if (!canSubmit) return;
      setSubmitting(true);
      try {
        const parsed = parseSlashCommand(draft);
        if (parsed.kind === "steer" && activeRunId && onSteer) {
          await onSteer(parsed.body, activeRunRevision);
        } else {
          await onDispatch(draft.trim(), files, currentAnchor ?? undefined);
        }
        setDraft("");
        setFiles([]);
        setPickerOpen(false);
        dismissRestored();
        clearVellumDraft(draftKey);
      } finally {
        setSubmitting(false);
      }
    },
    [
      activeRunId,
      activeRunRevision,
      canSubmit,
      currentAnchor,
      dismissRestored,
      draft,
      draftKey,
      files,
      onDispatch,
      onSteer,
    ],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
      if (effectiveDisabled) return;
      if (
        isImeComposingEvent({
          key: event.key,
          keyCode: event.keyCode,
          isComposing: event.nativeEvent.isComposing,
        })
      ) {
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void handleSubmit();
      }
    },
    [effectiveDisabled, handleSubmit],
  );

  const handleFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      if (effectiveDisabled) return;
      const picked = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
      event.currentTarget.value = "";
      if (picked.length > 0) {
        setFiles((prev) => [...prev, ...picked]);
      }
    },
    [effectiveDisabled],
  );

  if (variant === "mobile" && softKeyboardOpen) {
    return null;
  }

  if (variant === "mobile") {
    return (
      <div
        data-omni-composer="mobile"
        data-omni-mobile-capsule="true"
        data-sealed={sealedMode ? "true" : "false"}
        className="w-full border-t border-(--vellum-hairline) bg-(--vellum-rail) px-3 pb-[env(safe-area-inset-bottom)]"
      >
        {sealedMode ? (
          <div
            data-omni-sealed-notice="true"
            role="status"
            className="flex h-12 items-center gap-2 text-cap text-(--vellum-ink-secondary)"
          >
            <Lock size={14} aria-hidden="true" className="shrink-0 text-(--vellum-vermilion)" />
            <span className="truncate">{copy.micro.sealedCompanionDisabled}</span>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex h-12 items-center gap-2"
          >
            <input
              id={inputId}
              type="text"
              aria-label={isEn ? "Study composer" : "研学输入框"}
              value={draft}
              disabled={effectiveDisabled}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => flush()}
              onKeyDown={handleKeyDown}
              placeholder={isEn ? "Ask, /steer, or /skill…" : "提问、/steer 转向或 / 技能…"}
              className="h-8 min-w-0 flex-1 rounded-pill border border-(--vellum-hairline) bg-(--vellum-float) px-3 text-meta text-(--vellum-ink-primary) placeholder:text-(--vellum-ink-secondary) focus:border-(--vellum-indigo) focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              aria-label={isEn ? "Send" : "发送"}
              disabled={!canSubmit}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-pill bg-(--vellum-ink-primary) text-(--vellum-float) disabled:opacity-40"
            >
              <ArrowUp size={15} aria-hidden="true" />
            </button>
          </form>
        )}
      </div>
    );
  }

  const containerWidthClass =
    variant === "margin" ? "w-[340px] max-w-full" : "mx-auto w-full max-w-3xl";

  return (
    <div
      data-omni-composer={variant}
      data-sealed={sealedMode ? "true" : "false"}
      className={`space-y-2 ${containerWidthClass}`}
    >
      {restored && draft.trim() === "" && !sealedMode ? (
        <div
          data-omni-draft-restore="true"
          className="flex items-center justify-between gap-2 rounded-pill border border-(--vellum-hairline) bg-(--vellum-float) px-3 py-1 text-cap text-(--vellum-ink-secondary)"
        >
          <span className="truncate">
            {isEn ? "Unsent draft recovered" : "检测到上次未发送草稿"}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-omni-draft-apply="true"
              onClick={() => {
                setDraft(restored.text);
                dismissRestored();
              }}
              className="inline-flex items-center gap-1 rounded-pill bg-(--vellum-celadon-soft) px-2 py-0.5 font-medium text-(--vellum-celadon)"
            >
              <RotateCcw size={11} aria-hidden="true" />
              <span>{isEn ? "Restore" : "恢复"}</span>
            </button>
            <button
              type="button"
              aria-label={isEn ? "Dismiss draft" : "忽略草稿"}
              onClick={dismissRestored}
              className="inline-flex size-5 items-center justify-center rounded-pill hover:bg-(--vellum-code)"
            >
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className={`rounded-tile border p-3 shadow-card transition-colors ${
          sealedMode
            ? "border-(--vellum-hairline) bg-(--vellum-rail) opacity-75"
            : "border-(--vellum-hairline-strong) bg-(--vellum-float) focus-within:border-(--vellum-indigo)"
        }`}
      >
        {sealedMode ? (
          <div
            data-omni-sealed-notice="true"
            role="status"
            className="mb-2 flex items-center gap-2 rounded-ctl border border-(--vellum-vermilion)/30 bg-(--vellum-vermilion-soft) px-2.5 py-1.5 text-cap text-(--vellum-vermilion)"
          >
            <Lock size={13} aria-hidden="true" className="shrink-0" />
            <span>{copy.micro.sealedCompanionDisabled}</span>
          </div>
        ) : null}

        {context.length > 0 ? (
          <ul aria-label="已选学习上下文" className="mb-2 flex flex-wrap gap-1.5">
            {context.map((chip) => (
              <li
                key={chip.id}
                className="inline-flex h-6 items-center gap-1 rounded-pill border border-(--vellum-hairline) bg-(--vellum-code) pl-2 pr-1 text-cap text-(--vellum-ink-primary)"
              >
                {chip.kind === "source" ? (
                  <FileText size={11} aria-hidden="true" className="text-(--vellum-celadon)" />
                ) : (
                  <BookOpen size={11} aria-hidden="true" className="text-(--vellum-celadon)" />
                )}
                <span className="max-w-36 truncate">{chip.label}</span>
                <button
                  type="button"
                  disabled={effectiveDisabled}
                  aria-label={`移除 ${chip.label}`}
                  onClick={() => onRemoveContext(chip.id)}
                  className="inline-flex size-4 items-center justify-center rounded-pill text-(--vellum-ink-secondary) hover:text-(--vellum-ink-primary) disabled:opacity-40"
                >
                  <X size={10} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <textarea
          id={inputId}
          aria-label={isEn ? "Study composer" : "研学输入框"}
          value={draft}
          disabled={effectiveDisabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => flush()}
          onKeyDown={handleKeyDown}
          rows={variant === "margin" ? 2 : 3}
          placeholder={
            sealedMode
              ? copy.micro.sealedCompanionDisabled
              : isEn
                ? "Ask about this page, use @ to attach context, or /steer to redirect…"
                : "围绕当前页提问，输入 @ 挂载资料，或 /steer 实时转向…"
          }
          className="block w-full resize-none bg-transparent text-meta text-(--vellum-ink-primary) placeholder:text-(--vellum-ink-secondary) focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />

        {files.length > 0 ? (
          <ul aria-label="待发送附件" className="mt-2 flex flex-wrap gap-1.5">
            {files.map((file, idx) => (
              <li
                key={`${file.name}-${idx}`}
                className="inline-flex h-6 items-center gap-1 rounded-pill border border-(--vellum-hairline) bg-(--vellum-code) pl-2 pr-1 text-cap"
              >
                <span className="max-w-36 truncate">{file.name}</span>
                <button
                  type="button"
                  disabled={effectiveDisabled}
                  aria-label={`移除 ${file.name}`}
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                  className="inline-flex size-4 items-center justify-center rounded-pill"
                >
                  <X size={10} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-(--vellum-hairline) pt-2">
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              disabled={effectiveDisabled}
              hidden
              onChange={handleFileChange}
            />
            <button
              type="button"
              disabled={effectiveDisabled}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-7 items-center gap-1 rounded-pill px-2.5 text-cap text-(--vellum-ink-secondary) hover:bg-(--vellum-code) hover:text-(--vellum-ink-primary) disabled:pointer-events-none disabled:opacity-45"
            >
              <Paperclip size={13} aria-hidden="true" />
              <span>{isEn ? "Attach" : "附件"}</span>
            </button>
            <button
              type="button"
              disabled={effectiveDisabled}
              aria-expanded={pickerOpen && !effectiveDisabled}
              onClick={() => setPickerOpen((open) => !open)}
              className="inline-flex h-7 items-center gap-1 rounded-pill px-2.5 text-cap text-(--vellum-ink-secondary) hover:bg-(--vellum-code) hover:text-(--vellum-ink-primary) disabled:pointer-events-none disabled:opacity-45"
            >
              <AtSign size={13} aria-hidden="true" />
              <span>{isEn ? "Context" : "上下文"}</span>
            </button>
            {parsedCommand.kind !== "none" ? (
              <span
                data-slash-command-badge={parsedCommand.kind}
                className="inline-flex h-6 items-center gap-1 rounded-pill bg-(--vellum-indigo-soft) px-2 text-cap font-medium text-(--vellum-indigo)"
              >
                <Slash size={11} aria-hidden="true" />
                <span>{parsedCommand.name}</span>
              </span>
            ) : null}
          </div>

          <button
            type="submit"
            data-omni-submit="true"
            disabled={!canSubmit}
            className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-(--vellum-ink-primary) px-3 text-cap font-medium text-(--vellum-float) transition-opacity disabled:pointer-events-none disabled:opacity-40"
          >
            <span>
              {isSteerDispatch
                ? isEn
                  ? "Steer"
                  : "转向"
                : isEn
                  ? "Send"
                  : "发送"}
            </span>
            <ArrowUp size={13} aria-hidden="true" />
          </button>
        </div>

        {pickerOpen && !effectiveDisabled ? (
          <div
            role="region"
            aria-label="选择学习上下文"
            className="mt-2 rounded-ctl border border-(--vellum-hairline) bg-(--vellum-paper) p-2"
          >
            {selectableContext.length > 0 ? (
              <ul className="max-h-32 space-y-1 overflow-y-auto">
                {selectableContext.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onAddContext(item);
                        setPickerOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-cap text-(--vellum-ink-primary) hover:bg-(--vellum-code)"
                    >
                      <span className="truncate">{item.label}</span>
                      <span className="text-(--vellum-ink-secondary)">
                        {item.kind === "source" ? "资料" : "课程"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-2 py-1 text-cap text-(--vellum-ink-secondary)">
                {isEn ? "No additional context available." : "暂无更多可挂载上下文。"}
              </p>
            )}
          </div>
        ) : null}
      </form>
    </div>
  );
}
