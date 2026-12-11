"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { prefersReducedMotion } from "./motion-tokens";

export type InkOwner = "user" | "ai" | "verified";
export type EpistemicTier =
  | "draft-blind"
  | "zero-weight-hint"
  | "verified-hollow"
  | "verified-solid";

export interface PromotionEvidence {
  deterministicVerified: boolean;
  assistedHintUsed: boolean;
  blindRetest48hPassed: boolean;
}

/** Pure honest promotion rule: assisted turns require a 48h blind retest pass for solid seal. */
export function canPromoteToSolidSeal(ev: PromotionEvidence): boolean {
  return ev.deterministicVerified && (!ev.assistedHintUsed || ev.blindRetest48hPassed);
}

const DEFAULT_LABELS: Record<EpistemicTier, string> = {
  "draft-blind": "盲转录原稿",
  "zero-weight-hint": "受助分步提示 · 本轮不计入独立掌握",
  "verified-hollow": "验算通过 · 待 48h 盲测",
  "verified-solid": "独立掌握实心章",
};

/**
 * Trust-calibrated bamboo-green seal:
 * - Distinct background contrast between verified-hollow (outlined surface) and verified-solid (filled + 1px bevel)
 *   to eliminate Change Blindness during fast review scans.
 * - Live promotion (hollow -> solid) plays a 180ms Hitstop stamp (36ms anticipation hold at 1.14 -> 0.97 -> 1.0).
 */
export function SolidSealStamp({
  tier,
  label,
}: {
  tier: "verified-hollow" | "verified-solid";
  label?: string;
}) {
  const stampRef = useRef<HTMLSpanElement | null>(null);
  const prevTierRef = useRef(tier);
  const isSolid = tier === "verified-solid";
  const text = label ?? DEFAULT_LABELS[tier];

  useEffect(() => {
    const promoted = prevTierRef.current === "verified-hollow" && tier === "verified-solid";
    prevTierRef.current = tier;
    if (!promoted || prefersReducedMotion()) return;
    const el = stampRef.current;
    if (el && typeof el.animate === "function") {
      el.animate(
        [
          { transform: "scale(1.14)" },
          { transform: "scale(1.14)", offset: 0.2 },
          { transform: "scale(0.97)", offset: 0.68 },
          { transform: "scale(1)" },
        ],
        { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(4);
    }
  }, [tier]);

  return (
    <span
      ref={stampRef}
      data-seal-tier={tier}
      className={[
        "inline-flex items-center gap-1.5 rounded-[3px] px-2 py-0.5 text-xs font-semibold tracking-[0.01em] [text-box:trim-both_cap_alphabetic]",
        isSolid
          ? "bg-accent text-on-accent ring-1 ring-inset ring-accent shadow-[0_1px_2px_rgb(24_26_25/.12),inset_0_1px_0_rgb(255_255_255/.22)]"
          : "border border-dashed border-accent bg-surface text-accent",
      ].join(" ")}
    >
      <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden="true">
        <rect
          x="3"
          y="3"
          width="18"
          height="18"
          rx="2.5"
          fill={isSolid ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M8.5 12.5 11 15l4.8-5.6"
          fill="none"
          stroke={isSolid ? "var(--color-accent, #2D6A4F)" : "currentColor"}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span>{text}</span>
    </span>
  );
}

export interface ThreeInkSurfaceProps {
  owner: InkOwner;
  tier: EpistemicTier;
  stepNumber?: number;
  headerLabel?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Four-channel epistemic ink container (color + border style + label + data attributes).
 * Hard UI invariant: owner="ai" is unconditionally clamped to zero-weight-hint and never renders a seal.
 */
export function ThreeInkSurface({
  owner,
  tier,
  stepNumber,
  headerLabel,
  children,
  className = "",
}: ThreeInkSurfaceProps) {
  const clamped = owner === "ai" && (tier === "verified-hollow" || tier === "verified-solid");
  const effectiveTier: EpistemicTier = clamped ? "zero-weight-hint" : tier;
  const label = headerLabel ?? DEFAULT_LABELS[effectiveTier];

  const surfaceTone =
    owner === "user"
      ? "border-l-2 border-solid border-ink bg-surface text-text"
      : owner === "ai"
        ? "border-l-2 border-dashed border-line-strong bg-surface-2 text-text-2"
        : "border-l-2 border-solid border-accent bg-surface text-text";

  return (
    <section
      data-ink-owner={owner}
      data-epistemic-tier={effectiveTier}
      data-epistemic-clamped={clamped ? "true" : undefined}
      className={`rounded-r-md px-4 py-3 ${surfaceTone} ${className}`}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium">
          {stepNumber !== undefined ? (
            <span className="font-mono tabular-nums text-text-3">#{stepNumber}</span>
          ) : null}
          <span>{label}</span>
        </div>
        {owner === "verified" &&
        (effectiveTier === "verified-hollow" || effectiveTier === "verified-solid") ? (
          <SolidSealStamp tier={effectiveTier} />
        ) : null}
      </div>
      <div className="text-sm leading-relaxed">{children}</div>
    </section>
  );
}
