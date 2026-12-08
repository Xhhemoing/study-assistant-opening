"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, BookOpen, Check, Copy, ExternalLink, FlaskConical, X } from "lucide-react";
import {
  restoreReaderReturnPoint,
  type ReaderReturnPoint,
} from "../inbox/reader-return-point";
import { createVellumImeGuard } from "./vellum-ime-guard";
import { getVellumCopy, type VellumLocale } from "./vellum-copy";
import type { PortalPayload, VellumAnchorV1 } from "./stage-types";

export type { PortalPayload };

export type InplacePortalProps = {
  payload: PortalPayload | null;
  returnPoint?: ReaderReturnPoint | null;
  locale?: VellumLocale;
  onClose: () => void;
  onJumpToDefinition?: (anchor: VellumAnchorV1) => void;
};

export type AttentionDkOption = 4 | 64 | 512;
export type GreensRadiusOption = 0.25 | 0.5 | 1.0;

const BASE_LOGITS_4X4: readonly (readonly number[])[] = [
  [0.9, 0.3, -0.2, 0.1],
  [0.2, 1.1, 0.4, -0.3],
  [-0.1, 0.5, 0.8, 0.2],
  [0.3, -0.2, 0.4, 1.0],
];

function softmaxRow(values: readonly number[]): number[] {
  const maxVal = Math.max(...values);
  const exps = values.map((v) => Math.exp(v - maxVal));
  const sum = exps.reduce((acc, v) => acc + v, 0);
  return exps.map((v) => Number((v / sum).toFixed(3)));
}

/**
 * Deterministic Tier-1 interactive lab for Transformer Eq.(1):
 * Compares unscaled Q·K^T variance growth (proportional to sqrt(d_k)) against 1/sqrt(d_k) scaled weights.
 */
export function computeAttentionLabMatrix(dk: AttentionDkOption): {
  dk: AttentionDkOption;
  scaleFactor: number;
  unscaledWeights: number[][];
  scaledWeights: number[][];
  peakUnscaled: number;
} {
  const sqrtDk = Math.sqrt(dk);
  // As d_k grows, raw dot-product std grows ~ sqrt(d_k) / 2 relative to base logits.
  const growth = sqrtDk / 2;
  const unscaledWeights = BASE_LOGITS_4X4.map((row) =>
    softmaxRow(row.map((v) => v * growth)),
  );
  const scaledWeights = BASE_LOGITS_4X4.map((row) =>
    softmaxRow(row.map((v) => (v * growth) / sqrtDk)),
  );
  const peakUnscaled = Math.max(...unscaledWeights.flat());
  return {
    dk,
    scaleFactor: Number((1 / sqrtDk).toFixed(4)),
    unscaledWeights,
    scaledWeights,
    peakUnscaled,
  };
}

/**
 * Deterministic Tier-1 interactive lab for Green's Theorem singularity excision.
 */
export function computeGreensSingularityLab(radius: GreensRadiusOption): {
  radius: GreensRadiusOption;
  outerCirculation: string;
  innerHoleCirculation: string;
  netDoubleIntegral: string;
} {
  return {
    radius,
    outerCirculation: "2π",
    innerHoleCirculation: "2π",
    netDoubleIntegral: "0",
  };
}

/**
 * Click-only in-place collapsible portal card:
 * - ZERO hover activation (strictly click / Enter)
 * - Tier-1 deterministic interactive micro-labs (`attention-eq1`, `greens-singularity`)
 *   with automatic "复制 LaTeX / Copy LaTeX" fallback for every equation
 * - Top-priority capture-phase `Esc` handler respecting IME guard & restoring focus via `restoreReaderReturnPoint`
 */
export function InplacePortal({
  payload,
  returnPoint = null,
  locale = "zh-CN",
  onClose,
  onJumpToDefinition,
}: InplacePortalProps) {
  const copy = getVellumCopy(locale);
  const [dk, setDk] = useState<AttentionDkOption>(64);
  const [greensRadius, setGreensRadius] = useState<GreensRadiusOption>(0.5);
  const [copied, setCopied] = useState(false);

  const handleCloseWithFocusRestore = useCallback(() => {
    onClose();
    if (returnPoint) {
      restoreReaderReturnPoint(returnPoint);
    }
  }, [onClose, returnPoint]);

  // Top-priority Escape stack handler (capture phase) with full IME protection.
  useEffect(() => {
    if (!payload) return;
    const guard = createVellumImeGuard();

    const onCompStart = () => guard.onCompositionStart();
    const onCompEnd = () => guard.onCompositionEnd();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (guard.isComposingOrInGrace(event)) return;
      if (event.key !== "Escape") return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      handleCloseWithFocusRestore();
    };

    document.addEventListener("compositionstart", onCompStart, true);
    document.addEventListener("compositionend", onCompEnd, true);
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("compositionstart", onCompStart, true);
      document.removeEventListener("compositionend", onCompEnd, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [handleCloseWithFocusRestore, payload]);

  useEffect(() => {
    setCopied(false);
  }, [payload]);

  const attentionLab = useMemo(() => computeAttentionLabMatrix(dk), [dk]);
  const greensLab = useMemo(() => computeGreensSingularityLab(greensRadius), [greensRadius]);

  const handleCopyLatex = useCallback(async (latex: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(latex);
      }
      setCopied(true);
    } catch {
      setCopied(true);
    }
  }, []);

  if (!payload) return null;

  const isEn = locale === "en";

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-label={isEn ? "In-place perspective card" : "原位透视卡"}
      data-inplace-portal={payload.kind}
      className="col-span-full my-2 space-y-3 rounded-tile border border-(--vellum-hairline-strong) bg-(--vellum-float) p-4 text-(--vellum-ink-primary) shadow-card"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-meta font-medium">
          {payload.kind === "symbol" ? (
            <>
              <span className="inline-flex min-w-7 items-center justify-center rounded-sm border border-(--vellum-indigo) bg-(--vellum-indigo-soft) px-1.5 py-0.5 font-serif text-sm text-(--vellum-indigo)">
                {payload.item.symbol}
              </span>
              <span>
                {isEn ? "Symbol definition" : "符号前文定义"} · p.{payload.item.anchor.page}
              </span>
            </>
          ) : payload.kind === "equation" ? (
            <>
              <FlaskConical size={15} aria-hidden="true" className="text-(--vellum-celadon)" />
              <span>
                {payload.presetLabId
                  ? isEn
                    ? "Interactive Equation Lab"
                    : "活体公式微实验"
                  : isEn
                    ? "Equation Perspective"
                    : "公式原位透视"}{" "}
                · p.{payload.anchor.page}
              </span>
            </>
          ) : payload.kind === "citation" ? (
            <>
              <BookOpen size={15} aria-hidden="true" className="text-(--vellum-indigo)" />
              <span>
                {payload.label} · p.{payload.anchor.page}
              </span>
            </>
          ) : (
            <>
              <AlertTriangle size={15} aria-hidden="true" className="text-(--vellum-amber)" />
              <span>
                {isEn ? "OCR Suspect Verification" : "低置信识别待校"} · p.{payload.anchor.page}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          data-inplace-portal-close="true"
          aria-label={copy.escape.portalClose}
          onClick={handleCloseWithFocusRestore}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-pill text-(--vellum-ink-secondary) transition-colors hover:bg-(--vellum-code) hover:text-(--vellum-ink-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      {payload.kind === "symbol" ? (
        <div className="space-y-2.5">
          <p className="font-serif text-[15px] leading-relaxed text-(--vellum-ink-primary)">
            {payload.item.definition}
          </p>
          {payload.item.latex ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl bg-(--vellum-code) px-3 py-1.5 text-cap text-(--vellum-ink-secondary)">
              <code className="font-mono">{payload.item.latex}</code>
              <button
                type="button"
                data-copy-latex-button="true"
                onClick={() => void handleCopyLatex(payload.item.latex!)}
                className="inline-flex items-center gap-1 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-float) px-2.5 py-0.5 text-cap font-medium text-(--vellum-ink-primary) hover:border-(--vellum-indigo)"
              >
                {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                <span>{copied ? (isEn ? "Copied" : "已复制") : isEn ? "Copy LaTeX" : "复制 LaTeX"}</span>
              </button>
            </div>
          ) : null}
          {onJumpToDefinition ? (
            <button
              type="button"
              data-jump-definition-button="true"
              onClick={() => onJumpToDefinition(payload.item.anchor)}
              className="inline-flex items-center gap-1 text-cap font-medium text-(--vellum-indigo) hover:underline"
            >
              <ExternalLink size={12} aria-hidden="true" />
              <span>{isEn ? "Jump to definition" : "跳至首次定义处"}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {payload.kind === "equation" ? (
        <div className="space-y-3">
          {payload.presetLabId === "attention-eq1" ? (
            <div
              data-tier1-lab="attention-eq1"
              className="space-y-3 rounded-ctl border border-(--vellum-hairline) bg-(--vellum-code) p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-cap font-medium text-(--vellum-ink-secondary)">
                  {isEn ? "Key dimension dₖ (1/√dₖ scaling):" : "切换维度 dₖ 观察 Softmax 饱和："}
                </span>
                <div role="group" aria-label="选择维度 d_k" className="flex items-center gap-1">
                  {([4, 64, 512] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      data-dk-option={option}
                      aria-pressed={dk === option}
                      onClick={() => setDk(option)}
                      className={`h-7 rounded-pill border px-2.5 text-cap font-medium tabular-nums transition-colors ${
                        dk === option
                          ? "border-(--vellum-celadon) bg-(--vellum-celadon) text-(--vellum-float)"
                          : "border-(--vellum-hairline-strong) bg-(--vellum-float) text-(--vellum-ink-primary) hover:border-(--vellum-celadon)"
                      }`}
                    >
                      dₖ = {option}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-cap text-(--vellum-vermilion)">
                    {isEn
                      ? `Unscaled Q·Kᵀ (peak ${attentionLab.peakUnscaled})`
                      : `未缩放 Q·Kᵀ（峰值 ${attentionLab.peakUnscaled}）`}
                  </p>
                  <table
                    data-attention-matrix="unscaled"
                    className="w-full border-collapse text-center text-cap tabular-nums"
                  >
                    <tbody>
                      {attentionLab.unscaledWeights.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="border border-(--vellum-hairline) bg-(--vellum-float) px-1.5 py-1"
                            >
                              {cell.toFixed(3)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-1.5">
                  <p className="text-cap text-(--vellum-celadon)">
                    {isEn
                      ? `Scaled by 1/√dₖ (${attentionLab.scaleFactor})`
                      : `除以 √dₖ 后（系数 ${attentionLab.scaleFactor}）`}
                  </p>
                  <table
                    data-attention-matrix="scaled"
                    className="w-full border-collapse text-center text-cap tabular-nums"
                  >
                    <tbody>
                      {attentionLab.scaledWeights.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="border border-(--vellum-hairline) bg-(--vellum-float) px-1.5 py-1"
                            >
                              {cell.toFixed(3)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {payload.presetLabId === "greens-singularity" ? (
            <div
              data-tier1-lab="greens-singularity"
              className="space-y-3 rounded-ctl border border-(--vellum-hairline) bg-(--vellum-code) p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-cap font-medium text-(--vellum-ink-secondary)">
                  {isEn ? "Excised hole radius ε around origin:" : "调节奇点挖洞半径 ε："}
                </span>
                <div role="group" aria-label="选择挖洞半径 ε" className="flex items-center gap-1">
                  {([0.25, 0.5, 1.0] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      data-greens-radius={r}
                      aria-pressed={greensRadius === r}
                      onClick={() => setGreensRadius(r)}
                      className={`h-7 rounded-pill border px-2.5 text-cap font-medium tabular-nums transition-colors ${
                        greensRadius === r
                          ? "border-(--vellum-celadon) bg-(--vellum-celadon) text-(--vellum-float)"
                          : "border-(--vellum-hairline-strong) bg-(--vellum-float) text-(--vellum-ink-primary) hover:border-(--vellum-celadon)"
                      }`}
                    >
                      ε = {r.toFixed(2)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-cap">
                <div className="rounded-sm border border-(--vellum-hairline) bg-(--vellum-float) p-2">
                  <div className="text-(--vellum-ink-secondary)">外边界 ∮C</div>
                  <div className="mt-0.5 font-serif text-sm font-semibold text-(--vellum-celadon)">
                    {greensLab.outerCirculation}
                  </div>
                </div>
                <div className="rounded-sm border border-(--vellum-hairline) bg-(--vellum-float) p-2">
                  <div className="text-(--vellum-ink-secondary)">内洞 ∮Cε (ε={greensLab.radius})</div>
                  <div className="mt-0.5 font-serif text-sm font-semibold text-(--vellum-celadon)">
                    {greensLab.innerHoleCirculation}
                  </div>
                </div>
                <div className="rounded-sm border border-(--vellum-hairline) bg-(--vellum-float) p-2">
                  <div className="text-(--vellum-ink-secondary)">环域 ∬(∂Q/∂x−∂P/∂y)</div>
                  <div className="mt-0.5 font-serif text-sm font-semibold text-(--vellum-ink-primary)">
                    {greensLab.netDoubleIntegral}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Automatic universal fallback & LaTeX copy action for ALL equations */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl bg-(--vellum-code) px-3 py-2 text-cap">
            <code className="min-w-0 flex-1 break-all font-mono text-(--vellum-ink-primary)">
              {payload.latex}
            </code>
            <button
              type="button"
              data-copy-latex-button="true"
              onClick={() => void handleCopyLatex(payload.latex)}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-float) px-3 text-cap font-medium text-(--vellum-ink-primary) transition-colors hover:border-(--vellum-celadon) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              <span>
                {copied
                  ? isEn
                    ? "Copied LaTeX"
                    : "已复制 LaTeX"
                  : isEn
                    ? "Copy LaTeX"
                    : "复制 LaTeX"}
              </span>
            </button>
          </div>
        </div>
      ) : null}

      {payload.kind === "citation" ? (
        <div className="space-y-2">
          <p className="font-serif text-[15px] leading-relaxed text-(--vellum-ink-secondary)">
            {payload.excerpt}
          </p>
          {onJumpToDefinition ? (
            <button
              type="button"
              data-jump-definition-button="true"
              onClick={() => onJumpToDefinition(payload.anchor)}
              className="inline-flex items-center gap-1 text-cap font-medium text-(--vellum-indigo) hover:underline"
            >
              <ExternalLink size={12} aria-hidden="true" />
              <span>{isEn ? "Jump to citation" : "跳至原页引文"}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {payload.kind === "ocr_suspect" ? (
        <div className="space-y-2">
          <p className="text-cap text-(--vellum-amber)">
            {isEn
              ? "Low-confidence OCR text — verify against the original scan page before citing."
              : "此段文字识别置信度偏低，请对照原页核对后再采纳。"}
          </p>
          <p className="rounded-ctl bg-(--vellum-code) px-3 py-2 font-serif text-sm text-(--vellum-ink-primary)">
            {payload.rawText}
          </p>
          {onJumpToDefinition ? (
            <button
              type="button"
              data-jump-definition-button="true"
              onClick={() => onJumpToDefinition(payload.anchor)}
              className="inline-flex items-center gap-1 text-cap font-medium text-(--vellum-indigo) hover:underline"
            >
              <ExternalLink size={12} aria-hidden="true" />
              <span>{isEn ? "Compare on original page" : "切回原页对照"}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
