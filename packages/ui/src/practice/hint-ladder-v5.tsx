"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

export type HintCardView = Readonly<{
  tier: 1 | 2 | 3 | 4;
  title: string;
  body: string;
}>;

export type HintLadderV5Props = {
  unlockedLevel: 0 | 1 | 2 | 3 | 4;
  hints: readonly HintCardView[];
  earliestNextUnlockAt: string | null;
  dwellMs: number;
  alreadyOnPracticeTrack: boolean;
  busy?: boolean;
  blockedReason?: string | null;
  onRequestNextHint: (confirmedFullSolution?: boolean) => void;
};

const NEXT_TIER_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: "第 1 级：方向",
  2: "第 2 级：关键式",
  3: "第 3 级：换了数字的同类例题",
  4: "第 4 级：查看本题完整解（记 ○）",
};

/**
 * 4-Tier Progressive Hint Ladder (Conclusion #3 + D-03 + Wave 4B P1 #10):
 * - Zero auto-pop, zero ticking countdown alarm.
 * - Calm 2px hairline progress bar driven strictly by GPU transform: scaleX(...) (zero layout reflow).
 * - Pauses client visual hairline cue when tab is hidden; server enforces wall-clock soft gate.
 * - Skips redundant L4 confirmation once learner is already on the ○ track (L1-L3 already viewed).
 */
export function HintLadderV5({
  unlockedLevel,
  hints,
  earliestNextUnlockAt,
  dwellMs,
  alreadyOnPracticeTrack: _alreadyOnPracticeTrack,
  busy = false,
  blockedReason,
  onRequestNextHint,
}: HintLadderV5Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmL4, setConfirmL4] = useState(false);

  const unlockAtMs = earliestNextUnlockAt ? Date.parse(earliestNextUnlockAt) : 0;
  const isWaiting = unlockedLevel > 0 && unlockedLevel < 4 && Number.isFinite(unlockAtMs) && nowMs < unlockAtMs;

  useEffect(() => {
    setConfirmL4(false);
  }, [unlockedLevel]);

  useEffect(() => {
    if (!isWaiting) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [isWaiting]);

  const progressRatio =
    isWaiting && dwellMs > 0
      ? Math.min(1, Math.max(0.05, 1 - (unlockAtMs - nowMs) / dwellMs))
      : 1;

  const nextTier = unlockedLevel < 4 ? ((unlockedLevel + 1) as 1 | 2 | 3 | 4) : null;

  function handleNextClick() {
    if (!nextTier || isWaiting || busy) return;
    // Unconditional 2-step confirmation before revealing L4 full solution (Dot Wave 6 P1 #4)
    if (nextTier === 4 && !confirmL4) {
      setConfirmL4(true);
      return;
    }
    const isL4Confirmed = nextTier === 4 && confirmL4;
    setConfirmL4(false);
    onRequestNextHint(isL4Confirmed);
  }

  return (
    <section
      data-testid="hint-ladder-v5"
      aria-label="四级提示"
      className="mt-2.5 space-y-2 border-t border-line pt-2.5"
    >
      {hints.map(h => (
        <div
          key={h.tier}
          data-hint-tier={h.tier}
          className="studio-v16-fold border-l-2 border-l-studio-pine p-4"
        >
          <p className="mb-1 text-ui-lg font-semibold text-studio-pine">{h.title}</p>
          <p className="font-serif text-read leading-[1.76] text-text">{h.body}</p>
        </div>
      ))}

      {nextTier ? (
        <button
          type="button"
          data-testid="hint-next-btn"
          disabled={isWaiting || busy}
          onClick={handleNextClick}
          className={`relative flex min-h-10 w-full items-center justify-between gap-3 overflow-hidden rounded-pill px-4 py-1.5 text-left text-ui-lg font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${
            isWaiting || busy
              ? "cursor-not-allowed bg-studio-well text-text-3"
              : "studio-v11-keycap text-text hover:text-studio-pine"
          }`}
        >
          <span>
            {busy
              ? "正在准备提示…"
              : isWaiting
                ? "先按上面这一步试一下（改步重交仍错可提前展开）"
                : confirmL4
                  ? "确认展开本题完整解（本题记 ○，再点一次确认）"
                  : `展开 ${NEXT_TIER_LABELS[nextTier]}`}
          </span>
          <span className="inline-flex shrink-0 items-center text-text-2">
            {isWaiting ? (
              <span className="text-ui">阅读保护中</span>
            ) : (
              <ChevronDown size={16} aria-hidden="true" />
            )}
          </span>
          {isWaiting ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-studio-pine transition-transform duration-200 ease-linear motion-reduce:transition-none"
              style={{ transform: `scaleX(${progressRatio})` }}
            />
          ) : null}
        </button>
      ) : null}

      {blockedReason ? (
        <p role="status" className="text-ui-lg text-text-2">
          {blockedReason}
        </p>
      ) : null}
    </section>
  );
}
