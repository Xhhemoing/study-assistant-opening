"use client";

import { useState } from "react";
import { Check, Lock, RotateCcw } from "lucide-react";

export type HandwritingBBox = {
  /** Normalized 0-1000 coordinates matching SVG viewBox="0 0 1000 1000". */
  x: number;
  y: number;
  width: number;
  height: number;
};

export type HandwritingToken = {
  id: string;
  text: string;
  confidence: number;
  /** Top-3 candidate alternatives for low-confidence symbols (< 0.88). */
  candidates?: readonly string[];
  bbox?: HandwritingBBox;
};

export type HandwritingBlindCardProps = {
  imageUrl?: string;
  imageAlt?: string;
  /** Natural normalized image dimensions for proportional zero-drift SVG viewBox. */
  imageWidth?: number;
  imageHeight?: number;
  tokens: readonly HandwritingToken[];
  submitting?: boolean;
  onConfirmTranscription: (correctedTokens: readonly HandwritingToken[]) => void;
  onRetake?: () => void;
};

const LOW_CONFIDENCE_THRESHOLD = 0.88;

/**
 * v4.6 Blind-Transcription Handshake Card:
 * Strictly separates Step 2 (blind OCR confirmation without answer key) from Step 3 (grading).
 * Uses SVG viewBox="0 0 1000 1000" for bbox highlights (zero inline style props).
 */
export function HandwritingBlindCard({
  imageUrl,
  imageAlt = "手写演算草稿",
  imageWidth = 1000,
  imageHeight = 1000,
  tokens,
  submitting = false,
  onConfirmTranscription,
  onRetake,
}: HandwritingBlindCardProps) {
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [activeTokenId, setActiveTokenId] = useState<string | null>(() => {
    const firstLow = tokens.find(token => token.confidence < LOW_CONFIDENCE_THRESHOLD);
    return firstLow?.id ?? null;
  });

  const resolvedTokens = tokens.map(token => ({
    ...token,
    text: edited[token.id] ?? token.text,
  }));
  const lowConfidenceTokens = resolvedTokens.filter(
    token => token.confidence < LOW_CONFIDENCE_THRESHOLD && edited[token.id] === undefined,
  );
  const activeToken = resolvedTokens.find(token => token.id === activeTokenId) ?? null;

  function applyCorrection(tokenId: string, value: string) {
    setEdited(prev => ({ ...prev, [tokenId]: value }));
  }

  return (
    <section
      aria-labelledby="handwriting-blind-heading"
      data-testid="handwriting-blind-card"
      className="space-y-4 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div className="space-y-0.5">
          <h3 id="handwriting-blind-heading" className="text-sm font-semibold text-text">
            先确认手写识别内容，再进入批改
          </h3>
          <p className="text-xs text-text-2">
            {lowConfidenceTokens.length > 0
              ? `有 ${lowConfidenceTokens.length} 处字迹存疑，点击高亮片段即可直接改字。`
              : "所有片段已确认，可开始按你的真实手写步骤批改。"}
          </p>
        </div>
        <span
          data-testid="blind-lock-badge"
          className="inline-flex items-center gap-1.5 rounded-pill border border-line-strong bg-surface-2 px-2.5 py-1 text-xs font-medium text-text-2"
        >
          <Lock size={12} aria-hidden="true" />
          盲转录阶段 · 未接入标准答案
        </span>
      </div>

      {imageUrl ? (
        <div className="overflow-hidden rounded-panel border border-line bg-surface-2">
          {/* Same-origin proportional <svg><image/></svg>: eliminates object-contain letterbox drift */}
          <svg
            viewBox={`0 0 ${imageWidth} ${imageHeight}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={imageAlt}
            data-testid="handwriting-bbox-overlay"
            className="block max-h-72 h-auto w-full"
          >
            <image href={imageUrl} x="0" y="0" width={imageWidth} height={imageHeight} />
            {resolvedTokens.map(token => {
              if (!token.bbox) return null;
              const isActive = token.id === activeTokenId;
              const isLow = token.confidence < LOW_CONFIDENCE_THRESHOLD && edited[token.id] === undefined;
              if (!isActive && !isLow) return null;
              const x = (token.bbox.x / 1000) * imageWidth;
              const y = (token.bbox.y / 1000) * imageHeight;
              const bw = (token.bbox.width / 1000) * imageWidth;
              const bh = (token.bbox.height / 1000) * imageHeight;
              return (
                <rect
                  key={token.id}
                  x={x}
                  y={y}
                  width={bw}
                  height={bh}
                  rx={12}
                  strokeWidth={isActive ? 10 : 6}
                  className={isActive ? "fill-indigo/15 stroke-indigo" : "fill-ocr-uncertain/15 stroke-ocr-uncertain"}
                />
              );
            })}
          </svg>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5 rounded-panel border border-line bg-bg p-3 text-sm leading-7">
        {resolvedTokens.map(token => {
          const isLow = token.confidence < LOW_CONFIDENCE_THRESHOLD && edited[token.id] === undefined;
          const isActive = token.id === activeTokenId;
          const isCorrected = edited[token.id] !== undefined;
          return (
            <button
              key={token.id}
              type="button"
              data-low-confidence={isLow ? "true" : undefined}
              onClick={() => setActiveTokenId(token.id)}
              className={`rounded-ctl border px-2 py-0.5 font-mono text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                isActive
                  ? "border-accent bg-accent-soft text-text"
                  : isLow
                    ? "border-warn bg-warn-soft/70 text-warn"
                    : isCorrected
                      ? "border-accent/50 bg-accent-soft/40 text-text"
                      : "border-transparent text-text hover:bg-surface-2"
              }`}
            >
              {token.text}
            </button>
          );
        })}
      </div>

      {activeToken ? (
        <div
          data-testid="handwriting-token-editor"
          className="space-y-2.5 rounded-panel border border-line bg-surface-2/60 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-2">
            <span>正在核对片段</span>
            <span className="tabular-nums text-text-3">
              {activeToken.confidence < LOW_CONFIDENCE_THRESHOLD ? "字迹存疑，请确认" : "识别清晰"}
            </span>
          </div>
          {activeToken.candidates && activeToken.candidates.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-text-3">候选符号：</span>
              {activeToken.candidates.slice(0, 3).map(candidate => (
                <button
                  key={candidate}
                  type="button"
                  onClick={() => applyCorrection(activeToken.id, candidate)}
                  className={`min-h-8 rounded-pill border px-2.5 font-mono text-xs transition-colors ${
                    activeToken.text === candidate
                      ? "border-ink bg-ink text-on-ink"
                      : "border-line bg-surface text-text hover:bg-surface-2"
                  }`}
                >
                  {candidate}
                </button>
              ))}
            </div>
          ) : null}
          <label className="block space-y-1 text-xs text-text-2">
            <span>手动修改为</span>
            <input
              type="text"
              value={activeToken.text}
              onChange={event => applyCorrection(activeToken.id, event.target.value)}
              className="w-full rounded-ctl border border-line bg-surface px-3 py-1.5 font-mono text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          </label>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {onRetake ? (
          <button
            type="button"
            onClick={onRetake}
            disabled={submitting}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-ctl border border-line bg-surface px-3 text-xs font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text"
          >
            <RotateCcw size={13} aria-hidden="true" />
            重新拍照上传
          </button>
        ) : <span />}
        <button
          type="button"
          disabled={submitting}
          onClick={() => onConfirmTranscription(resolvedTokens)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-ctl bg-ink px-4 text-xs font-medium text-on-ink transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Check size={14} aria-hidden="true" />
          {submitting ? "正在提交批改…" : "确认转录无误，开始批改"}
        </button>
      </div>
    </section>
  );
}
