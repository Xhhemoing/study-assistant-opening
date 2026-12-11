"use client";

import { useState } from "react";
import { BookOpen, CornerUpLeft, ShieldAlert, X } from "lucide-react";
import type { FormulaPeekCard, WorkbenchAssistKind } from "./workbench-contract";

export type StudioCornerPeelProps = {
  disabled?: boolean;
  canEarnSolid: boolean;
  assistKind: WorkbenchAssistKind;
  peeking: boolean;
  peekCard: FormulaPeekCard | null;
  followUpProblemId: string | null;
  onConfirmPeel: () => Promise<void>;
  onClosePeel: () => void;
};

/**
 * Closed-Book Semi-Permeable Membrane: 「题中溯学 · 阻尼掀角」
 * - Keeps the closed-book desk 100% calm and uncluttered at rest.
 * - Requires an explicit damped confirmation step before peeling so the learner
 *   consciously accepts the honest `● → ○ 查过公式` transition (zero surprise, zero shame).
 * - Server persists the help release BEFORE returning the pre-vetted general theorem card
 *   (strictly excluding problem-specific steps or numeric answers).
 * - Closing ("合页续写") returns straight to the frozen draft & queues tomorrow's
 *   90-second unseen equivalent variant to win back `●`.
 */
export function StudioCornerPeel({
  disabled = false,
  canEarnSolid,
  assistKind,
  peeking,
  peekCard,
  followUpProblemId,
  onConfirmPeel,
  onClosePeel,
}: StudioCornerPeelProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleConfirm() {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await onConfirmPeel();
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="corner-peel-zone" className="mt-3">
      {/* Quiet damped edge trigger when sheet is closed */}
      {!peeking ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={disabled}
            data-testid="corner-peel-lookup-btn"
            onClick={() => {
              if (peekCard && !canEarnSolid) {
                void handleConfirm();
              } else {
                setConfirmOpen(v => !v);
              }
            }}
            className="studio-v11-keycap inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3 text-cap font-medium text-text-2 transition-colors hover:text-studio-pine disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <BookOpen size={13} aria-hidden="true" />
            <span>
              {assistKind === "formula_lookup"
                ? "再次掀角看通用定理（本题已记 ○ 查阅）"
                : "卡壳忘了公式？掀角查通用定理"}
            </span>
          </button>

          {assistKind === "formula_lookup" ? (
            <span
              data-testid="formula-lookup-badge"
              className="inline-flex items-center gap-1.5 rounded-pill border border-line-strong bg-warn-soft px-2.5 py-0.5 text-cap font-medium text-warn"
            >
              <span aria-hidden="true">○</span>
              <span>查过公式 · 明日 90 秒新变式可追回 ●</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Step 1: 24px damped resistance honest confirmation */}
      {confirmOpen && !peeking ? (
        <div
          role="region"
          aria-label="掀角查通用定理确认"
          data-testid="corner-peel-confirm-box"
          className="mt-2.5 rounded-tile border border-line-strong bg-studio-panel p-3.5 shadow-studio-card animate-enter"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-ui font-semibold text-text">
                确认拉开书角，只查看通用定理与公式？
              </p>
              <p className="text-cap leading-relaxed text-text-2">
                这里只展示教材通用定义与易错条件，绝不剧透本题解法。为守住考场真实感，确认后本题将诚实转为{" "}
                <strong className="text-warn">○ 查过公式</strong>（不污染 ●）；你的草稿原位冻结不动，合页后自动给明天排 1 道换数同款题，90 秒独立做对即可点亮 ●。
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={busy}
                  data-testid="corner-peel-confirm-btn"
                  onClick={() => void handleConfirm()}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-pill border border-studio-pine bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <span>{busy ? "正在翻开通用定理…" : "确认掀角查阅（本题记 ○）"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  className="inline-flex min-h-8 items-center rounded-pill bg-studio-well px-3 text-cap font-medium text-text-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  先自己再想想（保 ●）
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Step 2: Magic Frame Half-Sheet showing ONLY pre-vetted general theorem/formula */}
      {peeking && peekCard ? (
        <aside
          aria-label="题中溯学通用定理页"
          data-testid="corner-peel-sheet"
          className="mt-3 rounded-tile border border-studio-pine-border bg-studio-panel p-4 shadow-studio-card animate-slide-in"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-pill bg-warn-soft px-2.5 py-0.5 text-cap font-semibold text-warn">
                ○ 查过公式 · 草稿已原地冻结
              </span>
              <span className="text-ui font-semibold text-text">{peekCard.title}</span>
            </div>
            <button
              type="button"
              aria-label="合页继续做题"
              onClick={onClosePeel}
              className="inline-flex size-8 items-center justify-center rounded-pill text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="mt-3 space-y-2.5">
            <div className="rounded-ctl bg-studio-well/85 px-3.5 py-2.5 font-[family-name:var(--font-math)] text-[15px] font-medium text-text">
              {peekCard.generalFormula}
            </div>
            <p className="text-ui leading-relaxed text-text-2">
              <strong className="text-text">适用条件：</strong>
              {peekCard.conditions}
            </p>
            <p className="rounded-md border-l-[3px] border-l-warn bg-warn-soft/75 px-3 py-2 text-cap leading-relaxed text-text">
              <strong>高频红线：</strong>
              {peekCard.pitfall}
            </p>
            <p className="text-cap leading-relaxed text-text-3">
              出处：{peekCard.citation} — “{peekCard.excerpt}”
            </p>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <span className="text-cap text-text-2">
              {followUpProblemId
                ? "已悄悄为明天备好 1 道换数同款题，90 秒独立做对立刻点亮 ●。"
                : "仅显示通用定理，不含本题具体代入或答案。"}
            </span>
            <button
              type="button"
              data-testid="corner-peel-close-btn"
              onClick={onClosePeel}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-studio-pine bg-studio-pine px-4 text-ui font-semibold text-studio-on-pine transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <CornerUpLeft size={14} aria-hidden="true" />
              <span>合页续写</span>
            </button>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
