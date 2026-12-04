"use client";

import { Drawer } from "@aistudy/ui";
import { ArrowRight, BookMarked, ChevronRight, GitBranch, Layers2, RefreshCw, ShieldAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { ui } from "../../v3/ui/controls";
import { drillActionPrompt, type ExplorableTerm } from "./exploration-parser";

export type DrillNode = {
  term: ExplorableTerm;
  relatedTerms: readonly ExplorableTerm[];
};

/** Pushes a drilled concept onto the breadcrumb stack, matching both term and sourceMessageId. */
export function pushDrillNode(
  stack: readonly DrillNode[],
  term: ExplorableTerm,
  relatedTerms: readonly ExplorableTerm[],
): DrillNode[] {
  const normalizedTerm = term.term.toLocaleLowerCase();
  const existingIndex = stack.findIndex(
    node =>
      node.term.sourceMessageId === term.sourceMessageId &&
      node.term.term.toLocaleLowerCase() === normalizedTerm,
  );
  if (existingIndex >= 0) return stack.slice(0, existingIndex + 1);
  return [...stack, { term, relatedTerms }];
}

type Props = {
  stack: readonly DrillNode[];
  mobile: boolean;
  disabled?: boolean;
  onJumpBreadcrumb: (index: number) => void;
  onDrillTerm: (term: ExplorableTerm, related: readonly ExplorableTerm[]) => void;
  onClose: () => void;
  onAskPrompt: (prompt: string) => void;
  onSaveTermNote?: (term: ExplorableTerm) => void;
  onCreateTermCard?: (term: ExplorableTerm) => void;
};

/**
 * AI Poker-inspired right elastic concept drill-down side-slot.
 * Keeps the main reading thread anchored while supporting multi-depth ancestor
 * breadcrumbs, angle switching, counter-examples, sibling divergence, and saving.
 */
export function FreeExploreSideSlot({
  stack,
  mobile,
  disabled = false,
  onJumpBreadcrumb,
  onDrillTerm,
  onClose,
  onAskPrompt,
  onSaveTermNote,
  onCreateTermCard,
}: Props) {
  const asideRef = useRef<HTMLElement>(null);
  const current = stack[stack.length - 1];
  const currentKey = current ? `${current.term.sourceMessageId}:${current.term.term}` : null;
  useEffect(() => {
    if (!mobile && currentKey) {
      asideRef.current?.focus({ preventScroll: true });
    }
  }, [mobile, currentKey]);
  if (!current) return null;

  const siblings = current.relatedTerms.filter(
    item =>
      item.sourceMessageId !== current.term.sourceMessageId ||
      item.term.toLocaleLowerCase() !== current.term.term.toLocaleLowerCase(),
  );

  const body = (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-3.5" data-free-explore-slot="true">
      {/* Ancestor breadcrumb keeps depth legible without adding extra columns */}
      <nav aria-label="下钻路径" className="flex flex-wrap items-center gap-1 text-cap text-text-3">
        <button
          type="button"
          onClick={onClose}
          className="rounded px-1.5 py-0.5 transition-colors hover:bg-surface-2 hover:text-text"
        >
          主线
        </button>
        {stack.map((node, index) => {
          const isLast = index === stack.length - 1;
          return (
            <span key={`${node.term.sourceMessageId}:${node.term.term}`} className="inline-flex items-center gap-1">
              <ChevronRight size={12} aria-hidden="true" />
              <button
                type="button"
                aria-current={isLast ? "page" : undefined}
                onClick={() => onJumpBreadcrumb(index)}
                className={`rounded px-1.5 py-0.5 transition-colors ${
                  isLast ? "font-medium text-text" : "hover:bg-surface-2 hover:text-text"
                }`}
              >
                {node.term.term}
              </button>
            </span>
          );
        })}
      </nav>

      <div className="space-y-2 rounded-panel border border-line bg-surface p-3.5 shadow-card">
        <h3 className="text-ui-lg font-semibold tracking-[-0.01em] text-text">{current.term.term}</h3>
        <p className="text-ui leading-6 text-text-2">{current.term.excerpt}</p>
      </div>

      {/* Zero-typing natural exploration actions */}
      <div className="space-y-2">
        <p className="text-cap font-medium text-text-3">继续弄懂这个点</p>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <button
            type="button"
            disabled={disabled}
            className={`${ui.secondary} justify-start`}
            onClick={() => onAskPrompt(drillActionPrompt("angle", current.term.term))}
          >
            <RefreshCw size={13} aria-hidden="true" />换个角度讲
          </button>
          <button
            type="button"
            disabled={disabled}
            className={`${ui.secondary} justify-start`}
            onClick={() => onAskPrompt(drillActionPrompt("counter", current.term.term))}
          >
            <ShieldAlert size={13} aria-hidden="true" />看边界反例
          </button>
          <button
            type="button"
            disabled={disabled}
            className={`${ui.secondary} justify-start`}
            onClick={() => onAskPrompt(drillActionPrompt("diverge", current.term.term))}
          >
            <GitBranch size={13} aria-hidden="true" />同级发散
          </button>
          <button
            type="button"
            disabled={disabled}
            className={`${ui.secondary} justify-start`}
            onClick={() => onAskPrompt(drillActionPrompt("follow_up", current.term.term))}
          >
            <ArrowRight size={13} aria-hidden="true" />深入追问
          </button>
        </div>
      </div>

      {onSaveTermNote || onCreateTermCard ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
          {onSaveTermNote ? (
            <button
              type="button"
              disabled={disabled}
              className={ui.toolbarButton}
              onClick={() => onSaveTermNote(current.term)}
            >
              <BookMarked size={13} aria-hidden="true" />记为笔记
            </button>
          ) : null}
          {onCreateTermCard ? (
            <button
              type="button"
              disabled={disabled}
              className={ui.toolbarButton}
              onClick={() => onCreateTermCard(current.term)}
            >
              <Layers2 size={13} aria-hidden="true" />制成卡片
            </button>
          ) : null}
        </div>
      ) : null}

      {siblings.length > 0 ? (
        <div className="space-y-2 border-t border-line/70 pt-3">
          <p className="text-cap font-medium text-text-3">继续下钻相邻概念</p>
          <div className="flex flex-wrap gap-1.5">
            {siblings.map(item => (
              <button
                key={item.term}
                type="button"
                onClick={() => onDrillTerm(item, current.relatedTerms)}
                className={ui.chip}
              >
                <span>{item.term}</span>
                <ArrowRight size={11} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );

  if (mobile) {
    return (
      <Drawer
        open={stack.length > 0}
        onClose={onClose}
        title={`概念下钻 · ${current.term.term}`}
        contentClassName="flex min-h-0 flex-1 flex-col"
      >
        {body}
      </Drawer>
    );
  }

  return (
    <aside
      ref={asideRef}
      tabIndex={-1}
      aria-label="概念下钻子卡"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
      className="hidden xl:flex xl:w-[340px] xl:shrink-0 xl:flex-col xl:border-l xl:border-line xl:bg-bg/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-safe:animate-enter"
    >
      <div className="flex h-(--topbar-h) shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <span className="truncate text-ui font-medium text-text">概念下钻</span>
        <button type="button" className={ui.iconSm} aria-label="收起概念子卡" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      {body}
    </aside>
  );
}
