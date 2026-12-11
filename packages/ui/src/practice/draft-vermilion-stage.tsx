"use client";

export type PaperCropBox = Readonly<{
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}>;

export type DraftVermilionStageProps = {
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  alt?: string;
  firstErrorStepNumber?: number | null;
  firstErrorBbox?: PaperCropBox | null;
  dependentBboxes?: readonly PaperCropBox[];
  ocrSuspectBbox?: PaperCropBox | null;
  onReportMisaligned?: () => void;
};

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Build an authentic Kaoyan calculus paper-sheet SVG data URI (540×256) with stacked
 * mathematical fractions on Steps 1–2 and generous inter-row whitespace so the vermilion
 * open-arc circles Step 2 cleanly with >=14px clearance above/below and >=18px clear of "=".
 */
export function buildPaperSheetDataUri(
  lines: readonly string[],
  width = 500,
  height = 264,
  darkMode = false,
): string {
  const bgFill = darkMode ? "#22211E" : "#FDFBF7";
  const ruleStroke = darkMode ? "#33302B" : "#ECE7DC";
  const inkFill = darkMode ? "#ECEAE3" : "#231E18";
  const mutedFill = darkMode ? "#B6B3AA" : "#3E3B36";

  const parseFrac = (line: string): { prefix: string; num: string; den: string } | null => {
    const m = /^([^=]*=)\s*\((.+)\)\s*\/\s*\(([^()]+)\)\s*$/.exec(line.trim());
    if (!m) return null;
    return { prefix: m[1]!.trim(), num: m[2]!.trim(), den: m[3]!.trim() };
  };

  const f0 = lines[0] ? parseFrac(lines[0]) : null;
  const f1 = lines[1] ? parseFrac(lines[1]) : null;

  let bodySvg = "";
  if (f0 && f1) {
    const bar0W = Math.max(156, Math.min(276, Math.max(f0.num.length, f0.den.length) * 14 + 36));
    const bar1W = Math.max(180, Math.min(296, Math.max(f1.num.length, f1.den.length) * 14 + 34));
    const xStart = 122;
    const c0 = Math.round(xStart + bar0W / 2);
    const c1 = Math.round(xStart + bar1W / 2);
    bodySvg =
      `<text x="14" y="45" font-style="normal" font-size="18" fill="${mutedFill}">解：原式</text>` +
      `<text x="90" y="46">=</text>` +
      `<text x="${c0}" y="32" text-anchor="middle">${escXml(f0.num)}</text>` +
      `<line x1="${xStart}" y1="40" x2="${xStart + bar0W}" y2="40" stroke="${inkFill}" stroke-width="1.6"/>` +
      `<text x="${c0}" y="61" text-anchor="middle">${escXml(f0.den)}</text>` +
      `<text x="90" y="118">=</text>` +
      `<text x="${c1}" y="102" text-anchor="middle">${escXml(f1.num)}</text>` +
      `<line x1="${xStart}" y1="111" x2="${xStart + bar1W}" y2="111" stroke="${inkFill}" stroke-width="1.6"/>` +
      `<text x="${c1}" y="134" text-anchor="middle">${escXml(f1.den)}</text>` +
      `<text x="90" y="193">${escXml(lines[2] ?? "")}</text>` +
      `<text x="90" y="241" font-style="normal" font-size="22">${escXml(lines[3] ?? "")}</text>`;
  } else {
    const rowStep = Math.round(height / Math.max(4.14, lines.length + 0.14));
    bodySvg =
      `<text x="14" y="${Math.round(0.785 * rowStep)}" font-style="normal" font-size="19" fill="${mutedFill}">解：</text>` +
      lines
        .map((line, i) => `<text x="86" y="${Math.round((i + 0.785) * rowStep)}">${escXml(line)}</text>`)
        .join("");
  }

  const ruledLines = [72, 146, 206]
    .map(y => `<line x1="16" y1="${y}" x2="${width - 16}" y2="${y}" stroke="${ruleStroke}" stroke-width="1"/>`)
    .join("");

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
    `<rect width="${width}" height="${height}" fill="${bgFill}"/>` +
    ruledLines +
    `<g fill="${inkFill}" font-family="Charter,Georgia,serif" font-size="25" font-style="italic">${bodySvg}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Proportional Same-Origin <svg viewBox="0 0 W H"><image width={W} height={H} /></svg>
 * (02 §3.1 + Wave 4B P0 #2):
 * - Eliminates object-contain letterbox drift AND 1:1 square aspect distortion.
 * - Maps normalized [0, 1000] bboxes linearly into true W×H coordinates.
 * - Draws opaque white halo + sacred vermilion open-arc (28deg top-right notch) ONLY on first error.
 * - Keeps SVG free of tiny text annotations (dependent-step explanation lives in crisp 15px card below).
 */
export function DraftVermilionStage({
  imageUrl,
  imageWidth,
  imageHeight,
  alt = "学生纸面草稿与首个错步标注",
  firstErrorStepNumber,
  firstErrorBbox,
  dependentBboxes = [],
  ocrSuspectBbox,
  onReportMisaligned,
}: DraftVermilionStageProps) {
  const w = Math.max(100, Math.round(imageWidth));
  const h = Math.max(100, Math.round(imageHeight));
  const mapBox = (b: PaperCropBox) => {
    const x = (b.x0 / 1000) * w;
    const y = (b.y0 / 1000) * h;
    const bw = Math.max(24, ((b.x1 - b.x0) / 1000) * w);
    const bh = Math.max(24, ((b.y1 - b.y0) / 1000) * h);
    return { x, y, bw, bh };
  };

  const errRect = firstErrorBbox ? mapBox(firstErrorBbox) : null;
  const ocrRect = ocrSuspectBbox ? mapBox(ocrSuspectBbox) : null;
  const strokeUnit = Math.max(2.6, Math.min(w, h) * 0.0105);

  const openArcPath = errRect
    ? (() => {
        const padX = Math.max(10, w * 0.014);
        const padY = Math.max(6, h * 0.018);
        const x0 = Math.max(6, errRect.x - padX);
        const y0 = Math.max(6, errRect.y - padY);
        const x1 = Math.min(w - 6, errRect.x + errRect.bw + padX);
        const y1 = Math.min(h - 6, errRect.y + errRect.bh + padY);
        const rx = Math.min(28, (y1 - y0) * 0.45);
        const notchStartX = x1 - Math.max(22, (x1 - x0) * 0.12);
        const notchStartY = y0 + Math.max(12, (y1 - y0) * 0.24);
        return `M ${x1 - 4} ${notchStartY} C ${x1 + 9} ${y0 + (y1 - y0) * 0.55}, ${x1 + 4} ${y1}, ${x1 - rx} ${y1} L ${x0 + rx} ${y1} C ${x0 - 8} ${y1}, ${x0 - 9} ${y0}, ${x0 + rx} ${y0} L ${notchStartX} ${y0}`;
      })()
    : null;

  return (
    <div className="space-y-1.5">
      <div className="overflow-hidden rounded-[14px] bg-studio-panel shadow-[var(--well-shadow)]">
        <svg
          data-testid="draft-vermilion-svg"
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="xMinYMid meet"
          role="img"
          aria-label={alt}
          className="block max-h-[184px] sm:max-h-[192px] h-auto w-full"
        >
          <image href={imageUrl} x="0" y="0" width={w} height={h} />

          {/* Dependent downstream steps: calm neutral dashed outline only (text lives in readable finding card) */}
          {dependentBboxes.map((dep, idx) => {
            const r = mapBox(dep);
            return (
              <rect
                key={`dep-${idx}`}
                data-testid="dependent-step-box"
                x={r.x}
                y={r.y}
                width={r.bw}
                height={r.bh}
                rx={6}
                fill="none"
                stroke="var(--color-line-strong)"
                strokeWidth={Math.max(1.8, strokeUnit * 0.6)}
                strokeDasharray="7 5"
              />
            );
          })}

          {/* Low-confidence OCR suspect token: deep ochre dashed outline (NOT vermilion) */}
          {ocrRect ? (
            <rect
              data-testid="ocr-suspect-box"
              x={ocrRect.x}
              y={ocrRect.y}
              width={ocrRect.bw}
              height={ocrRect.bh}
              rx={5}
              fill="var(--color-ocr-uncertain-soft)"
              fillOpacity={0.55}
              stroke="var(--color-ocr-uncertain)"
              strokeWidth={Math.max(2, strokeUnit * 0.65)}
              strokeDasharray="5 4"
            />
          ) : null}

          {/* Sacred Vermilion Open-Arc ONLY on the unique proven first root-cause wrong step */}
          {errRect && openArcPath ? (
            <g data-testid="vermilion-first-error-arc">
              <rect
                x={errRect.x}
                y={errRect.y}
                width={errRect.bw}
                height={errRect.bh}
                rx={24}
                fill="var(--color-vermilion-wash)"
              />
              <path
                d={openArcPath}
                fill="none"
                stroke="var(--color-studio-panel)"
                strokeWidth={strokeUnit * 2.2}
                strokeLinecap="round"
              />
              <path
                d={openArcPath}
                fill="none"
                stroke="var(--color-vermilion)"
                strokeWidth={strokeUnit}
                strokeLinecap="round"
                className="vermilion-arc-draw"
              />
              {typeof firstErrorStepNumber === "number" ? (
                <g>
                  <circle
                    cx={Math.max(24, errRect.x - 24)}
                    cy={errRect.y + errRect.bh * 0.5}
                    r={Math.max(13, Math.min(w, h) * 0.052)}
                    fill="var(--color-vermilion)"
                  />
                  <text
                    x={Math.max(24, errRect.x - 24)}
                    y={errRect.y + errRect.bh * 0.5 + Math.max(5, Math.min(w, h) * 0.018)}
                    textAnchor="middle"
                    fill="var(--color-on-accent)"
                    fontFamily="monospace"
                    fontWeight="700"
                    fontSize={Math.max(15, Math.min(w, h) * 0.056)}
                  >
                    {firstErrorStepNumber}
                  </text>
                </g>
              ) : null}
            </g>
          ) : null}
        </svg>
      </div>
      {errRect && onReportMisaligned ? (
        <div className="mt-1.5 flex justify-end">
          <button
            type="button"
            onClick={onReportMisaligned}
            className="inline-flex min-h-11 items-center rounded-[8px] border border-line-strong bg-surface px-3 text-ui-lg font-medium text-text underline decoration-line-strong underline-offset-4 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            圈偏了？切回文字步骤
          </button>
        </div>
      ) : null}
    </div>
  );
}
