"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { getVellumCopy, type VellumLocale } from "./vellum-copy";
import { createVellumImeGuard, isEditableElement } from "./vellum-ime-guard";

export type InkDiffTargetKind = "note" | "card" | "local_preview";
export type InkDiffCardStatus = "pending" | "accepted" | "rejected" | "reverted";

export type InkDiffLineItem = {
  id: string;
  kind: "added" | "removed" | "pending";
  text: string;
};

export type ServerTemplatedDiffSummaryInput = {
  targetKind: InkDiffTargetKind;
  targetLabel?: string;
  addedCount: number;
  removedCount: number;
  pendingReviewCount?: number;
  locale?: VellumLocale;
};

/**
 * Generates a strictly server-templated diff summary from integer counts and target kind.
 * Raw LLM-authored prose summaries are never accepted or rendered.
 */
export function formatServerTemplatedDiffSummary(
  input: ServerTemplatedDiffSummaryInput,
): string {
  const locale = input.locale ?? "zh-CN";
  const added = Math.max(0, Math.floor(Number.isFinite(input.addedCount) ? input.addedCount : 0));
  const removed = Math.max(
    0,
    Math.floor(Number.isFinite(input.removedCount) ? input.removedCount : 0),
  );
  const pending = Math.max(
    0,
    Math.floor(
      Number.isFinite(input.pendingReviewCount ?? 0) ? (input.pendingReviewCount ?? 0) : 0,
    ),
  );

  if (locale === "en") {
    const noun =
      input.targetKind === "card"
        ? "review card"
        : input.targetKind === "local_preview"
          ? "local draft preview"
          : "study note";
    const label = input.targetLabel ? ` (${input.targetLabel})` : "";
    const pendingSuffix = pending > 0 ? ` · ${pending} pending review` : "";
    return `Proposed ${noun}${label}: +${added} added / -${removed} removed${pendingSuffix}`;
  }

  const noun =
    input.targetKind === "card"
      ? "复习卡"
      : input.targetKind === "local_preview"
        ? "本地文件预览"
        : "正式笔记";
  const label = input.targetLabel ? `「${input.targetLabel}」` : "";
  const pendingSuffix = pending > 0 ? ` · 待校 ${pending} 处` : "";
  return `候选更新${noun}${label}：新增 +${added} / 删减 -${removed}${pendingSuffix}`;
}

export type InkDiffCardProps = {
  proposalId: string;
  targetKind: InkDiffTargetKind;
  targetLabel?: string;
  addedCount: number;
  removedCount: number;
  pendingReviewCount?: number;
  /** Optional structured line preview (each line explicitly tagged added/removed/pending). */
  lines?: readonly InkDiffLineItem[];
  status?: InkDiffCardStatus;
  /** When true, the user edited the document after apply; sovereign lock disables undo. */
  userEditedAfterApply?: boolean;
  /** In immersive mode, collapses to a single-line footer micro-pill (press `A` to expand). */
  immersive?: boolean;
  locale?: VellumLocale;
  onAccept: (proposalId: string) => Promise<void> | void;
  onReject: (proposalId: string) => Promise<void> | void;
  onUndo?: (proposalId: string) => Promise<void> | void;
};

/**
 * Shared Kyoto Vellum Primitive: `InkDiffCard` (Master Bible v3.0 Ch. 1 Redline 1, Ch. 3.2, Ch. 7 E2E-07).
 * - Displays ONLY server-templated diff summary (`+added / -removed` + accessible `+ / - / 待校` markers)
 * - Accept button transitions to celadon ink-bleed state & is strictly idempotent against double-clicks
 * - Single `Cmd/Ctrl+Z` sovereign undo button disables & shows sovereignty lock when `userEditedAfterApply === true`
 * - In `immersive === true`, collapses to a single-line footer micro-pill expandable via `A` (respecting IME guard)
 */
export function InkDiffCard({
  proposalId,
  targetKind,
  targetLabel,
  addedCount,
  removedCount,
  pendingReviewCount = 0,
  lines = [],
  status: controlledStatus,
  userEditedAfterApply = false,
  immersive = false,
  locale = "zh-CN",
  onAccept,
  onReject,
  onUndo,
}: InkDiffCardProps) {
  const copy = getVellumCopy(locale);
  const isEn = locale === "en";

  const [internalStatus, setInternalStatus] = useState<InkDiffCardStatus>(
    controlledStatus ?? "pending",
  );
  const status = controlledStatus ?? internalStatus;
  const [expandedInImmersive, setExpandedInImmersive] = useState(false);
  const [busyAction, setBusyAction] = useState<"accept" | "reject" | "undo" | null>(null);

  const acceptInFlightRef = useRef(false);
  const rejectInFlightRef = useRef(false);
  const undoInFlightRef = useRef(false);

  const safeAdded = Math.max(0, Math.floor(Number.isFinite(addedCount) ? addedCount : 0));
  const safeRemoved = Math.max(0, Math.floor(Number.isFinite(removedCount) ? removedCount : 0));
  const safePending = Math.max(
    0,
    Math.floor(Number.isFinite(pendingReviewCount) ? pendingReviewCount : 0),
  );

  const templatedSummary = formatServerTemplatedDiffSummary({
    targetKind,
    targetLabel,
    addedCount: safeAdded,
    removedCount: safeRemoved,
    pendingReviewCount: safePending,
    locale,
  });

  const handleAccept = useCallback(async () => {
    if (status !== "pending" || acceptInFlightRef.current) return;
    acceptInFlightRef.current = true;
    setBusyAction("accept");
    try {
      await onAccept(proposalId);
      setInternalStatus("accepted");
    } finally {
      acceptInFlightRef.current = false;
      setBusyAction(null);
    }
  }, [onAccept, proposalId, status]);

  const handleReject = useCallback(async () => {
    if (status !== "pending" || rejectInFlightRef.current) return;
    rejectInFlightRef.current = true;
    setBusyAction("reject");
    try {
      await onReject(proposalId);
      setInternalStatus("rejected");
    } finally {
      rejectInFlightRef.current = false;
      setBusyAction(null);
    }
  }, [onReject, proposalId, status]);

  const handleUndo = useCallback(async () => {
    if (
      status !== "accepted" ||
      userEditedAfterApply ||
      !onUndo ||
      undoInFlightRef.current
    ) {
      return;
    }
    undoInFlightRef.current = true;
    setBusyAction("undo");
    try {
      await onUndo(proposalId);
      setInternalStatus("reverted");
    } finally {
      undoInFlightRef.current = false;
      setBusyAction(null);
    }
  }, [onUndo, proposalId, status, userEditedAfterApply]);

  // Keyboard bindings:
  // 1) Immersive mode: press `A` to expand pill (respecting IME guard), `Esc` to collapse.
  // 2) Accepted & unlocked: `Cmd/Ctrl+Z` triggers single sovereign undo (never inside editable fields).
  useEffect(() => {
    const guard = createVellumImeGuard();
    const onCompStart = () => guard.onCompositionStart();
    const onCompEnd = () => guard.onCompositionEnd();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (guard.isComposingOrInGrace(event)) return;

      if (immersive && !expandedInImmersive) {
        const single = guard.resolveSingleKey(event);
        if (single === "A") {
          event.preventDefault();
          setExpandedInImmersive(true);
          return;
        }
      }

      if (immersive && expandedInImmersive && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setExpandedInImmersive(false);
        return;
      }

      if (
        status === "accepted" &&
        !userEditedAfterApply &&
        onUndo &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "z" &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        void handleUndo();
      }
    };

    document.addEventListener("compositionstart", onCompStart, true);
    document.addEventListener("compositionend", onCompEnd, true);
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("compositionstart", onCompStart, true);
      document.removeEventListener("compositionend", onCompEnd, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [expandedInImmersive, handleUndo, immersive, onUndo, status, userEditedAfterApply]);

  // Immersive collapsed footer micro-pill (press `A` to expand)
  if (immersive && !expandedInImmersive) {
    return (
      <div
        data-ink-diff-pill="true"
        data-ink-diff-proposal-id={proposalId}
        data-ink-diff-state={status}
        className="inline-flex items-center gap-2 rounded-pill border border-(--vellum-amber) bg-(--vellum-float) px-3 py-1.5 text-cap text-(--vellum-ink-primary) shadow-card"
      >
        <Sparkles size={13} aria-hidden="true" className="text-(--vellum-amber)" />
        <span className="font-medium">
          {copy.zen.pendingProposalsLabel}
        </span>
        <span
          aria-label={isEn ? `Added ${safeAdded}` : `新增 ${safeAdded} 处`}
          className="font-mono text-micro font-semibold text-(--vellum-celadon)"
        >
          +{safeAdded}
        </span>
        <span
          aria-label={isEn ? `Removed ${safeRemoved}` : `删减 ${safeRemoved} 处`}
          className="font-mono text-micro font-semibold text-(--vellum-vermilion)"
        >
          -{safeRemoved}
        </span>
        <span
          aria-label={isEn ? "Pending human confirmation" : "待校候选提案"}
          className="rounded-pill bg-(--vellum-amber-soft) px-1.5 py-0.5 text-micro font-medium text-(--vellum-amber)"
        >
          待校
        </span>
        <button
          type="button"
          data-ink-diff-expand="true"
          onClick={() => setExpandedInImmersive(true)}
          className="inline-flex items-center gap-1 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-paper) px-2 py-0.5 text-micro font-medium text-(--vellum-ink-primary) hover:border-(--vellum-celadon) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
        >
          <span>{isEn ? "Expand" : "展开"}</span>
          <kbd className="font-mono">A</kbd>
          <ChevronUp size={12} aria-hidden="true" />
        </button>
      </div>
    );
  }

  const cardToneClass =
    status === "accepted"
      ? "border-(--vellum-celadon) bg-(--vellum-celadon-soft)"
      : status === "rejected"
        ? "border-(--vellum-hairline) bg-(--vellum-code) opacity-75"
        : "border-(--vellum-hairline-strong) bg-(--vellum-float)";

  return (
    <article
      data-ink-diff-card="true"
      data-ink-diff-proposal-id={proposalId}
      data-ink-diff-state={status}
      aria-label={templatedSummary}
      className={`space-y-3 rounded-tile border p-3.5 text-(--vellum-ink-primary) shadow-card transition-colors duration-300 motion-reduce:transition-none ${cardToneClass}`}
    >
      {/* Header with server-templated summary & accessible + / - / 待校 markers */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <p
            data-ink-diff-summary="true"
            className="text-meta font-medium text-(--vellum-ink-primary)"
          >
            {templatedSummary}
          </p>

          <div className="flex flex-wrap items-center gap-1.5 text-micro font-medium">
            <span
              data-ink-diff-added-badge="true"
              aria-label={isEn ? `Added ${safeAdded}` : `新增 ${safeAdded} 处`}
              className="inline-flex items-center rounded-pill bg-(--vellum-celadon-soft) px-2 py-0.5 font-mono text-(--vellum-celadon)"
            >
              +{safeAdded}
            </span>
            <span
              data-ink-diff-removed-badge="true"
              aria-label={isEn ? `Removed ${safeRemoved}` : `删减 ${safeRemoved} 处`}
              className="inline-flex items-center rounded-pill bg-(--vellum-vermilion-soft) px-2 py-0.5 font-mono text-(--vellum-vermilion)"
            >
              -{safeRemoved}
            </span>
            {status === "pending" || safePending > 0 ? (
              <span
                data-ink-diff-pending-badge="true"
                aria-label={
                  isEn
                    ? `Pending review (${Math.max(1, safePending)})`
                    : `待校 ${Math.max(1, safePending)} 项`
                }
                className="inline-flex items-center rounded-pill bg-(--vellum-amber-soft) px-2 py-0.5 text-(--vellum-amber)"
              >
                待校{safePending > 0 ? ` ${safePending}` : ""}
              </span>
            ) : null}
          </div>
        </div>

        {immersive ? (
          <button
            type="button"
            data-ink-diff-collapse="true"
            aria-label={isEn ? "Collapse proposal pill" : "收拢为页脚微胶囊"}
            onClick={() => setExpandedInImmersive(false)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-pill text-(--vellum-ink-secondary) hover:bg-(--vellum-code) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
          >
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Optional structured diff lines with accessible +, -, 待校 prefixes */}
      {lines.length > 0 ? (
        <ul
          data-ink-diff-lines="true"
          className="space-y-1 rounded-ctl border border-(--vellum-hairline) bg-(--vellum-paper) p-2.5 font-mono text-cap"
        >
          {lines.map((line) => {
            const marker =
              line.kind === "added" ? "+" : line.kind === "removed" ? "-" : "待校";
            const lineTone =
              line.kind === "added"
                ? "text-(--vellum-celadon)"
                : line.kind === "removed"
                  ? "text-(--vellum-vermilion)"
                  : "text-(--vellum-amber)";
            const markerAria =
              line.kind === "added"
                ? isEn
                  ? "Added line"
                  : "新增内容"
                : line.kind === "removed"
                  ? isEn
                    ? "Removed line"
                    : "删减内容"
                  : isEn
                    ? "Pending review line"
                    : "待校内容";

            return (
              <li
                key={line.id}
                data-diff-line-kind={line.kind}
                className={`flex items-baseline gap-2 ${lineTone}`}
              >
                <span aria-label={markerAria} className="shrink-0 font-semibold">
                  {marker}
                </span>
                <span className="min-w-0 break-words">{line.text}</span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        {status === "pending" ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-ink-diff-accept="true"
              disabled={busyAction !== null}
              onClick={() => void handleAccept()}
              className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-(--vellum-celadon) px-3.5 text-cap font-medium text-(--vellum-float) transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Check size={13} aria-hidden="true" />
              <span>
                {busyAction === "accept"
                  ? isEn
                    ? "Applying…"
                    : "洇墨转正中…"
                  : isEn
                    ? "Accept"
                    : "采纳转正"}
              </span>
            </button>

            <button
              type="button"
              data-ink-diff-reject="true"
              disabled={busyAction !== null}
              onClick={() => void handleReject()}
              className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-paper) px-3 text-cap font-medium text-(--vellum-ink-secondary) transition-colors hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) disabled:cursor-not-allowed disabled:opacity-45"
            >
              <X size={13} aria-hidden="true" />
              <span>{isEn ? "Reject" : "暂不采纳"}</span>
            </button>
          </div>
        ) : status === "accepted" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <span className="inline-flex items-center gap-1.5 text-cap font-medium text-(--vellum-celadon)">
              <Check size={13} aria-hidden="true" />
              <span>{isEn ? "Applied to sovereign notes" : "已洇墨转正"}</span>
            </span>

            {userEditedAfterApply ? (
              <div className="flex items-center gap-2">
                <span
                  data-sovereignty-lock="true"
                  className="inline-flex items-center gap-1 text-micro font-medium text-(--vellum-amber)"
                >
                  <Lock size={12} aria-hidden="true" />
                  <span>
                    {isEn
                      ? "Edited by you — sovereign lock active"
                      : "你已亲手修改，主权已锁定，禁止自动回滚"}
                  </span>
                </span>
                <button
                  type="button"
                  data-ink-diff-undo="true"
                  disabled
                  aria-disabled="true"
                  className="inline-flex h-7 items-center gap-1 rounded-pill border border-(--vellum-hairline) bg-(--vellum-paper) px-2.5 text-micro text-(--vellum-ink-secondary) opacity-45 cursor-not-allowed"
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>{isEn ? "Undo" : "撤回"}</span>
                  <kbd className="font-mono">⌘/Ctrl+Z</kbd>
                </button>
              </div>
            ) : onUndo ? (
              <button
                type="button"
                data-ink-diff-undo="true"
                disabled={busyAction !== null}
                onClick={() => void handleUndo()}
                className="inline-flex h-7 items-center gap-1 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-float) px-2.5 text-micro font-medium text-(--vellum-ink-primary) transition-colors hover:border-(--vellum-celadon) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo) disabled:cursor-not-allowed disabled:opacity-45"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>{isEn ? "Undo" : "单次撤回"}</span>
                <kbd className="font-mono">⌘/Ctrl+Z</kbd>
              </button>
            ) : null}
          </div>
        ) : status === "reverted" ? (
          <span className="text-cap text-(--vellum-ink-secondary)">
            {isEn ? "Reverted back to draft." : "已原子撤回至候选草稿。"}
          </span>
        ) : (
          <span className="text-cap text-(--vellum-ink-secondary)">
            {isEn ? "Proposal dismissed." : "已搁置该候选提案。"}
          </span>
        )}
      </div>
    </article>
  );
}
