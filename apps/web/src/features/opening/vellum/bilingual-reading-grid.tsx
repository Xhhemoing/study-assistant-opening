"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Sigma } from "lucide-react";
import type {
  PortalPayload,
  PresetLabId,
  ReadingSegmentBlock,
  SymbolPerspectiveAnchor,
} from "./stage-types";

export type { ReadingSegmentBlock };

export type BilingualReadingGridProps = {
  sourceId: string;
  version: number;
  blocks: readonly ReadingSegmentBlock[];
  bilingual: boolean;
  focusedSegId?: string | null;
  symbolAnchors: readonly SymbolPerspectiveAnchor[];
  onOpenPortal: (triggerEl: HTMLElement, payload: PortalPayload) => void;
  /** Optional inline slot rendered directly beneath the matching segId inside the CSS Grid (`col-span-full`). */
  renderActivePortal?: (segId: string) => ReactNode;
};

const EQUATION_OBSERVER_ROOT_MARGIN = "1200px 0px";

/**
 * Hardware gate (Master Bible Ch. 7): disables Pyodide WebWorker preload
 * on mobile viewports (<768px) or low-RAM devices (<4GB).
 */
export function shouldDisablePyodidePreload(env?: {
  innerWidth?: number;
  deviceMemory?: number;
}): boolean {
  const width =
    env?.innerWidth !== undefined
      ? env.innerWidth
      : typeof window !== "undefined"
        ? window.innerWidth
        : 1280;
  const memory =
    env && "deviceMemory" in env
      ? env.deviceMemory
      : typeof navigator !== "undefined"
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
        : undefined;

  if (width < 768) return true;
  if (memory !== undefined && memory < 4) return true;
  return false;
}

function detectPresetLabId(block: ReadingSegmentBlock): PresetLabId | undefined {
  const combined = `${block.eqHash ?? ""} ${block.latex ?? ""} ${block.sourceText}`.toLowerCase();
  if (
    combined.includes("attention") ||
    combined.includes("softmax") ||
    combined.includes("d_k") ||
    combined.includes("√d")
  ) {
    return "attention-eq1";
  }
  if (
    combined.includes("green") ||
    combined.includes("格林") ||
    combined.includes("\\oint") ||
    combined.includes("∮")
  ) {
    return "greens-singularity";
  }
  return undefined;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Renders typographic math tokens from LaTeX / formula source without leaking raw `^` or `_`.
 */
function FormattedMathExpression({ expression }: { expression: string }) {
  const cleaned = expression
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1 / $2")
    .replace(/\\sqrt\{([^{}]+)\}/g, "√($1)")
    .replace(/\\oint/g, "∮")
    .replace(/\\int/g, "∫")
    .replace(/\\sum/g, "∑")
    .replace(/\\partial/g, "∂")
    .replace(/\\nabla/g, "∇")
    .replace(/\\alpha/g, "α")
    .replace(/\\beta/g, "β")
    .replace(/\\gamma/g, "γ")
    .replace(/\\delta/g, "δ")
    .replace(/\\varepsilon|\\epsilon/g, "ε")
    .replace(/\\theta/g, "θ")
    .replace(/\\lambda/g, "λ")
    .replace(/\\mu/g, "μ")
    .replace(/\\pi/g, "π")
    .replace(/\\sigma/g, "σ")
    .replace(/\\phi|\\varphi/g, "φ")
    .replace(/\\omega/g, "ω")
    .replace(/\\cdot/g, "·")
    .replace(/\\times/g, "×")
    .replace(/\\le/g, "≤")
    .replace(/\\ge/g, "≥")
    .replace(/\\infty/g, "∞");

  // Tokenize sub/superscripts so raw `^` and `_` are replaced with semantic <sup> / <sub>.
  const parts: ReactNode[] = [];
  const tokenRe = /(\^|\_)(?:\{([^{}]+)\}|([A-Za-z0-9α-ωΑ-Ω]+))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <Fragment key={`t-${keyIdx++}`}>{cleaned.slice(lastIndex, match.index)}</Fragment>,
      );
    }
    const op = match[1];
    const body = match[2] ?? match[3] ?? "";
    if (op === "^") {
      parts.push(
        <sup key={`sup-${keyIdx++}`} className="text-[0.75em] leading-none">
          {body}
        </sup>,
      );
    } else {
      parts.push(
        <sub key={`sub-${keyIdx++}`} className="text-[0.75em] leading-none">
          {body}
        </sub>,
      );
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < cleaned.length) {
    parts.push(<Fragment key={`tail-${keyIdx++}`}>{cleaned.slice(lastIndex)}</Fragment>);
  }

  return <span className="font-serif italic tracking-wide text-(--vellum-ink-primary)">{parts}</span>;
}

/**
 * Weaves click-only symbol perspective buttons into prose text (ZERO hover popups).
 */
function renderTextWithSymbolAnchors(
  text: string,
  symbolAnchors: readonly SymbolPerspectiveAnchor[],
  onOpenPortal: (triggerEl: HTMLElement, payload: PortalPayload) => void,
): ReactNode {
  if (symbolAnchors.length === 0 || !text) return text;

  const bySymbol = new Map<string, SymbolPerspectiveAnchor>();
  for (const anchor of symbolAnchors) {
    if (anchor.symbol && !bySymbol.has(anchor.symbol)) {
      bySymbol.set(anchor.symbol, anchor);
    }
  }
  const tokens = Array.from(bySymbol.keys()).sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return text;

  const regex = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "g");
  const segments = text.split(regex);
  if (segments.length === 1) return text;

  return segments.map((part, idx) => {
    const matched = bySymbol.get(part);
    if (!matched) {
      return <Fragment key={`p-${idx}`}>{part}</Fragment>;
    }
    return (
      <button
        key={`sym-${matched.id}-${idx}`}
        type="button"
        data-symbol-portal={matched.id}
        aria-label={`查看符号 ${matched.symbol} 的前文定义`}
        onClick={(event) => {
          onOpenPortal(event.currentTarget, { kind: "symbol", item: matched });
        }}
        className="mx-0.5 inline cursor-pointer rounded-sm border-b border-dashed border-(--vellum-indigo) px-0.5 font-serif text-(--vellum-ink-primary) transition-colors hover:bg-(--vellum-indigo-soft) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
      >
        {part}
      </button>
    );
  });
}

/**
 * Full-document bilingual reading grid:
 * - Mounts ALL semantic `<p>` and `<h3>` blocks across all pages in ONE pass
 *   (ZERO `content-visibility: auto`, ZERO virtualization) for 100% native `Ctrl+F` (E2E-04).
 * - Wraps each physical page in `<section data-study-reading-text="true" data-source-id ... data-page-kind="physical">`
 *   for seamless `selectedReaderExcerpt()` compatibility.
 * - Single-write line-locked CSS Grid (`md:grid-cols-2` when `bilingual`, `col-span-full` for display equations).
 * - Lazy-hydrates display equations 1200px ahead via one shared IntersectionObserver,
 *   keeping searchable equation text in the placeholder before hydration.
 */
export function BilingualReadingGrid({
  sourceId,
  version,
  blocks,
  bilingual,
  focusedSegId = null,
  symbolAnchors,
  onOpenPortal,
  renderActivePortal,
}: BilingualReadingGridProps) {
  const [hydratedEqIds, setHydratedEqIds] = useState<ReadonlySet<string>>(() => new Set());
  const equationElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);

  const pageGroups = useMemo(() => {
    const groups: Array<{ page: number; items: ReadingSegmentBlock[] }> = [];
    const byPage = new Map<number, ReadingSegmentBlock[]>();
    for (const block of blocks) {
      let bucket = byPage.get(block.page);
      if (!bucket) {
        bucket = [];
        byPage.set(block.page, bucket);
        groups.push({ page: block.page, items: bucket });
      }
      bucket.push(block);
    }
    return groups;
  }, [blocks]);

  // Single shared IntersectionObserver with 1200px lookahead for display equations.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const newlyVisible: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const segId = (entry.target as HTMLElement).dataset.segId;
          if (segId) {
            newlyVisible.push(segId);
            observer.unobserve(entry.target);
          }
        }
        if (newlyVisible.length > 0) {
          setHydratedEqIds((prev) => {
            const next = new Set(prev);
            let changed = false;
            for (const id of newlyVisible) {
              if (!next.has(id)) {
                next.add(id);
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
      },
      { rootMargin: EQUATION_OBSERVER_ROOT_MARGIN },
    );

    observerRef.current = observer;
    for (const [segId, el] of equationElementsRef.current.entries()) {
      if (!hydratedEqIds.has(segId)) {
        observer.observe(el);
      }
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [blocks, hydratedEqIds]);

  return (
    <div
      data-bilingual-reading-grid="true"
      data-bilingual={bilingual ? "true" : "false"}
      className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-8"
    >
      {pageGroups.map(({ page, items }) => (
        <section
          key={page}
          data-study-reading-text="true"
          data-source-id={sourceId}
          data-source-version={version}
          data-source-page={page}
          data-page={page}
          data-page-kind="physical"
          aria-label={`第 ${page} 页精读正文`}
          className={
            bilingual
              ? "grid grid-cols-1 gap-x-8 gap-y-4 border-b border-(--vellum-hairline) pb-6 md:grid-cols-2"
              : "grid grid-cols-1 gap-y-4 border-b border-(--vellum-hairline) pb-6"
          }
        >
          <div className="col-span-full flex items-center justify-between text-cap tabular-nums text-(--vellum-ink-secondary)">
            <span>p.{page}</span>
          </div>

          {items.map((block) => {
            const focusOpacityClass =
              focusedSegId && focusedSegId !== block.segId
                ? "opacity-30 transition-opacity"
                : "opacity-100 transition-opacity";

            const ocrClass = block.lowConfidenceOcr
              ? "vellum-ocr-wavy underline decoration-warn decoration-wavy decoration-[1.5px]"
              : "";

            const ocrBadge = block.lowConfidenceOcr ? (
              <button
                type="button"
                aria-label="识别待校对"
                data-ocr-suspect-badge={block.segId}
                onClick={(event) => {
                  onOpenPortal(event.currentTarget, {
                    kind: "ocr_suspect",
                    segId: block.segId,
                    rawText: block.sourceText,
                    anchor: { srcId: sourceId, page: block.page, segId: block.segId },
                  });
                }}
                className="ml-1.5 inline-flex items-center gap-0.5 rounded-pill bg-warn-soft px-1.5 py-0.5 text-cap font-medium text-warn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
              >
                <AlertCircle size={11} aria-hidden="true" />
                <span>待校</span>
              </button>
            ) : null;

            const portalSlot = renderActivePortal ? renderActivePortal(block.segId) : null;

            if (block.kind === "display_equation") {
              const isHydrated = hydratedEqIds.has(block.segId);
              const eqFormula = block.latex ?? block.sourceText;
              const eqHash = block.eqHash ?? block.segId;
              const presetLabId = detectPresetLabId(block);

              return (
                <Fragment key={block.segId}>
                  <figure
                    ref={(el) => {
                      if (el) {
                        equationElementsRef.current.set(block.segId, el);
                        if (observerRef.current && !hydratedEqIds.has(block.segId)) {
                          observerRef.current.observe(el);
                        }
                      } else {
                        equationElementsRef.current.delete(block.segId);
                      }
                    }}
                    data-eq-hash={block.eqHash}
                    data-seg-id={block.segId}
                    data-source-page={block.page}
                    data-equation-hydrated={isHydrated ? "true" : "false"}
                    className={`col-span-full my-3 flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-(--vellum-hairline) bg-(--vellum-code) px-4 py-3 ${focusOpacityClass}`}
                  >
                    {isHydrated ? (
                      <div
                        data-equation-rendered="true"
                        className="min-w-0 flex-1 overflow-x-auto text-center text-base leading-7"
                      >
                        <FormattedMathExpression expression={eqFormula} />
                      </div>
                    ) : (
                      <div
                        data-equation-placeholder="true"
                        className="min-w-0 flex-1 overflow-x-auto text-center font-serif text-sm text-(--vellum-ink-primary)"
                      >
                        {block.sourceText || eqFormula}
                      </div>
                    )}

                    <button
                      type="button"
                      data-equation-portal-trigger={block.segId}
                      onClick={(event) => {
                        onOpenPortal(event.currentTarget, {
                          kind: "equation",
                          eqHash,
                          latex: eqFormula,
                          anchor: {
                            srcId: sourceId,
                            page: block.page,
                            segId: block.segId,
                            ...(block.eqHash ? { eqHash: block.eqHash } : {}),
                          },
                          ...(presetLabId ? { presetLabId } : {}),
                        });
                      }}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-pill border border-(--vellum-hairline-strong) bg-(--vellum-float) px-2.5 text-cap font-medium text-(--vellum-ink-secondary) transition-colors hover:border-(--vellum-indigo) hover:text-(--vellum-indigo) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--vellum-indigo)"
                    >
                      <Sigma size={12} aria-hidden="true" />
                      <span>{presetLabId ? "活体公式" : "公式透视"}</span>
                    </button>
                  </figure>
                  {portalSlot}
                </Fragment>
              );
            }

            if (block.kind === "heading") {
              return (
                <Fragment key={block.segId}>
                  <h3
                    data-seg-id={block.segId}
                    data-source-page={block.page}
                    className={`font-serif text-lg font-semibold leading-snug text-(--vellum-ink-primary) ${ocrClass} ${focusOpacityClass}`}
                  >
                    {renderTextWithSymbolAnchors(block.sourceText, symbolAnchors, onOpenPortal)}
                    {ocrBadge}
                  </h3>
                  {bilingual ? (
                    <p
                      data-seg-translation={block.segId}
                      className={`font-serif text-base font-medium leading-snug text-(--vellum-ink-secondary) ${focusOpacityClass}`}
                    >
                      {block.translatedText ?? ""}
                    </p>
                  ) : null}
                  {portalSlot}
                </Fragment>
              );
            }

            return (
              <Fragment key={block.segId}>
                <p
                  data-seg-id={block.segId}
                  data-source-page={block.page}
                  className={`font-serif text-[16.5px] leading-[1.72] text-(--vellum-ink-primary) ${ocrClass} ${focusOpacityClass}`}
                >
                  {renderTextWithSymbolAnchors(block.sourceText, symbolAnchors, onOpenPortal)}
                  {ocrBadge}
                </p>
                {bilingual ? (
                  <p
                    data-seg-translation={block.segId}
                    className={`font-serif text-[15px] leading-[1.76] text-(--vellum-ink-secondary) ${focusOpacityClass}`}
                  >
                    {block.translatedText ?? ""}
                  </p>
                ) : null}
                {portalSlot}
              </Fragment>
            );
          })}
        </section>
      ))}
    </div>
  );
}
