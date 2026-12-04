"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowRight, Clock, X } from "lucide-react";
import { TransitionLink } from "../motion/view-transition";
import {
  EscapePriority,
  useEscapeLayer,
  useOverlayFocusGuard,
} from "../input/keyboard-system";
import { MasteryBadge, type MasteryStatus } from "./semantic-badges";

export type MasteryImproveAction = {
  label: string;
  minutes: number;
  href?: string;
  onAction?: () => void;
};

export type MasteryDrawerPayload = {
  title: string;
  status: MasteryStatus;
  /** Optional dormancy/recalibration context, e.g. "待复测（原稳固 · 休眠 62 天自然衰减）" */
  contextNote?: string;
  /** Layer 2 Section 1: <= 3 concise evidence-based lines */
  reasons: readonly string[];
  /** Layer 2 Section 2: 1-2 direct actions with realistic minute estimates */
  improveActions: readonly MasteryImproveAction[];
  /** Layer 2 Section 3: "我其实很熟了" ALWAYS routes to a 2-min blind check, never directly mutates DB */
  blindCheckHref?: string;
  onStartBlindCheck?: () => void;
  onDefer?: () => void;
};

type MasteryDrawerContextValue = {
  open: boolean;
  payload: MasteryDrawerPayload | null;
  openMasteryDrawer: (payload: MasteryDrawerPayload) => void;
  closeMasteryDrawer: () => void;
};

const MasteryDrawerContext = createContext<MasteryDrawerContextValue>({
  open: false,
  payload: null,
  openMasteryDrawer: () => {},
  closeMasteryDrawer: () => {},
});

export function useMasteryDrawer() {
  return useContext(MasteryDrawerContext);
}

/**
 * Global mutually-exclusive Layer 2 fixed 3-section drawer (v4.6 §4.2 / RT-01).
 * Renders as a fixed overlay (never squeezes the 2-column main viewport).
 */
export function MasteryDrawerProvider({
  children,
  onOpenChange,
}: {
  children: ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const [payload, setPayload] = useState<MasteryDrawerPayload | null>(null);
  const open = payload !== null;

  const openMasteryDrawer = useCallback(
    (next: MasteryDrawerPayload) => {
      setPayload(next);
      onOpenChange?.(true);
    },
    [onOpenChange],
  );

  const closeMasteryDrawer = useCallback(() => {
    setPayload(null);
    onOpenChange?.(false);
  }, [onOpenChange]);

  const value = useMemo(
    () => ({ open, payload, openMasteryDrawer, closeMasteryDrawer }),
    [closeMasteryDrawer, open, openMasteryDrawer, payload],
  );

  return (
    <MasteryDrawerContext.Provider value={value}>
      {children}
      <MasteryDrawerOverlay payload={payload} onClose={closeMasteryDrawer} />
    </MasteryDrawerContext.Provider>
  );
}

function MasteryDrawerOverlay({
  payload,
  onClose,
}: {
  payload: MasteryDrawerPayload | null;
  onClose: () => void;
}) {
  const open = payload !== null;
  const panelRef = useRef<HTMLDivElement>(null);

  useEscapeLayer(EscapePriority.OVERLAY_MODAL_OR_SHEET, open, onClose);
  useOverlayFocusGuard({ isOpen: open, overlayRef: panelRef });

  if (!payload) return null;

  const reasons = payload.reasons.slice(0, 3);
  const improveActions = payload.improveActions.slice(0, 2);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-ink/25 backdrop-blur-[1px]"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${payload.title} 掌握状态说明`}
        data-mastery-drawer="open"
        tabIndex={-1}
        className="flex h-full w-full max-w-md flex-col border-l border-line bg-surface text-text shadow-float focus:outline-none"
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2">
              <MasteryBadge status={payload.status} />
              {payload.contextNote ? (
                <span className="truncate text-xs text-text-3">{payload.contextNote}</span>
              ) : null}
            </div>
            <h2 className="truncate text-base font-semibold leading-6 text-text">
              {payload.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭状态说明"
            className="inline-grid size-9 shrink-0 place-items-center rounded-pill text-text-2 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto overscroll-y-contain px-5 py-5">
          {/* Section 1: 为什么 */}
          <section aria-labelledby="mastery-why-heading" className="space-y-2">
            <h3 id="mastery-why-heading" className="text-xs font-semibold tracking-wide text-text-3">
              为什么是这个状态
            </h3>
            <ul className="space-y-2 text-sm leading-6 text-text">
              {reasons.length > 0 ? (
                reasons.map((reason, index) => (
                  <li key={index} className="rounded-ctl border border-line bg-bg px-3 py-2">
                    {reason}
                  </li>
                ))
              ) : (
                <li className="rounded-ctl border border-line bg-bg px-3 py-2 text-text-2">
                  尚无独立闭卷验证记录；完成一次无提示自测后将自动更新。
                </li>
              )}
            </ul>
          </section>

          {/* Section 2: 怎么提升 */}
          <section aria-labelledby="mastery-improve-heading" className="space-y-2.5">
            <h3
              id="mastery-improve-heading"
              className="text-xs font-semibold tracking-wide text-text-3"
            >
              怎么提升
            </h3>
            <div className="space-y-2">
              {improveActions.map((action, index) => {
                const content = (
                  <>
                    <span className="min-w-0 flex-1 text-left font-medium">{action.label}</span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-text-3">
                      <Clock size={12} aria-hidden="true" />
                      约 {action.minutes} 分钟
                    </span>
                    <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-text-3" />
                  </>
                );
                const cls =
                  "flex min-h-[44px] w-full items-center gap-2 rounded-ctl border border-line-strong bg-surface px-3.5 py-2.5 text-sm text-text transition-colors duration-(--duration-micro) hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none";
                if (action.href) {
                  return (
                    <TransitionLink key={index} href={action.href} onClick={onClose} className={cls}>
                      {content}
                    </TransitionLink>
                  );
                }
                return (
                  <button
                    key={index}
                    type="button"
                    onClick={() => {
                      onClose();
                      action.onAction?.();
                    }}
                    className={cls}
                  >
                    {content}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Section 3: 其他操作 */}
          <section aria-labelledby="mastery-other-heading" className="space-y-2 border-t border-line pt-4">
            <h3 id="mastery-other-heading" className="text-xs font-semibold tracking-wide text-text-3">
              其他操作
            </h3>
            <div className="flex flex-wrap gap-2">
              {payload.blindCheckHref ? (
                <TransitionLink
                  href={payload.blindCheckHref}
                  onClick={onClose}
                  className="inline-flex min-h-[40px] items-center rounded-pill border border-line bg-bg px-3.5 text-xs font-medium text-text-2 transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  我其实很熟了（2 分钟闭卷复核）
                </TransitionLink>
              ) : payload.onStartBlindCheck ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    payload.onStartBlindCheck?.();
                  }}
                  className="inline-flex min-h-[40px] items-center rounded-pill border border-line bg-bg px-3.5 text-xs font-medium text-text-2 transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  我其实很熟了（2 分钟闭卷复核）
                </button>
              ) : null}
              {payload.onDefer ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    payload.onDefer?.();
                  }}
                  className="inline-flex min-h-[40px] items-center rounded-pill px-3 text-xs text-text-3 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  暂时跳过
                </button>
              ) : null}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
