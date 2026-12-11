"use client";

export type InlineTranscriptionStripProps = {
  stepNumber: number;
  currentGlyph: string;
  candidates: readonly string[];
  onPickGlyph: (glyph: string) => void;
  onClose?: () => void;
};

/**
 * Zero-penalty 1-tap OCR symbol confirmation strip (Conclusion #5 + 02 §3.3).
 * Uses deep ochre (--color-ocr-uncertain), NEVER vermilion; edits NEVER count as errors.
 */
export function InlineTranscriptionStrip({
  stepNumber,
  currentGlyph,
  candidates,
  onPickGlyph,
  onClose,
}: InlineTranscriptionStripProps) {
  return (
    <section
      data-testid="inline-transcription-strip"
      aria-label="识别字迹核对"
      className="mt-3 rounded-[8px] border border-dashed border-ocr-uncertain bg-ocr-uncertain-soft p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ui-lg font-semibold text-ocr-uncertain">
          先核对识别出的字（改字不算错 · 不影响独立做对记录）
        </p>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="min-h-8 rounded-[6px] px-2 text-ui-lg text-text-2 underline decoration-line-strong underline-offset-4 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            收起
          </button>
        ) : null}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-3.5">
        <svg
          width="74"
          height="44"
          viewBox="0 0 74 44"
          role="img"
          aria-label="原图 2.5 倍字迹局部放大"
          className="shrink-0 rounded-[6px] border border-line-strong bg-surface"
        >
          <text
            x="37"
            y="31"
            textAnchor="middle"
            fontFamily="Georgia,serif"
            fontSize="30"
            fill="var(--color-text)"
          >
            {currentGlyph}
          </text>
        </svg>
        <div className="space-y-1.5">
          <p className="text-ui-lg text-text-2">第 {stepNumber} 步括号里的这个符号，你手写的是：</p>
          <div className="flex flex-wrap items-center gap-2">
            {candidates.slice(0, 3).map(cand => {
              const selected = cand === currentGlyph;
              return (
                <button
                  key={cand}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onPickGlyph(cand)}
                  className={`min-h-9 rounded-[8px] border px-3 font-mono text-read font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                    selected
                      ? "border-indigo bg-indigo-soft text-indigo"
                      : "border-line-strong bg-surface text-text hover:bg-surface-2"
                  }`}
                >
                  {cand === "−" ? "− （减号）" : cand === "+" ? "+ （加号）" : cand}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
