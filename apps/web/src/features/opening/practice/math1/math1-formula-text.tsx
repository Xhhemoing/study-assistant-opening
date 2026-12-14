"use client";

import "katex/dist/katex.min.css";
import katex from "katex";
import { memo, useMemo } from "react";

type Segment =
  | { kind: "text"; content: string }
  | { kind: "inline"; content: string }
  | { kind: "display"; content: string };

function normalizeFormulaToLatex(raw: string): string {
  return raw
    .replace(/ℝⁿ/g, "\\mathbb{R}^n")
    .replace(/ℝ²/g, "\\mathbb{R}^2")
    .replace(/ℝ³/g, "\\mathbb{R}^3")
    .replace(/ℝ/g, "\\mathbb{R}")
    .replace(/ℚ/g, "\\mathbb{Q}")
    .replace(/∇/g, "\\nabla ")
    .replace(/∂/g, "\\partial ")
    .replace(/∬/g, "\\iint ")
    .replace(/∭/g, "\\iiint ")
    .replace(/∮/g, "\\oint ")
    .replace(/∫/g, "\\int ")
    .replace(/≤/g, "\\le ")
    .replace(/≥/g, "\\ge ")
    .replace(/≠/g, "\\ne ")
    .replace(/⇔/g, "\\iff ")
    .replace(/⇒/g, "\\implies ")
    .replace(/→/g, "\\to ")
    .replace(/∈/g, "\\in ")
    .replace(/⊂/g, "\\subset ")
    .replace(/×/g, "\\times ")
    .replace(/·/g, "\\cdot ")
    .replace(/π/g, "\\pi ")
    .replace(/θ/g, "\\theta ")
    .replace(/φ/g, "\\phi ")
    .replace(/ρ/g, "\\rho ")
    .replace(/λ/g, "\\lambda ")
    .replace(/Δ/g, "\\Delta ")
    .replace(/±/g, "\\pm ")
    .replace(/−/g, "-")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/⁴/g, "^4")
    .replace(/⁵/g, "^5")
    .replace(/¹/g, "^1")
    .replace(/⁰/g, "^0")
    .replace(/‖([^‖]+)‖/g, "\\|$1\\|")
    .replace(/√\(([^)]+)\)/g, "\\sqrt{$1}")
    .replace(/√([0-9a-zA-Z])/g, "\\sqrt{$1}");
}

function splitMathSegments(text: string): Segment[] {
  const out: Segment[] = [];
  const regex = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$\n]+?)\$|\\\(([^\n]+?)\\\)/g;
  let lastIndex = 0;
  for (const match of text.matchAll(regex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      out.push({ kind: "text", content: text.slice(lastIndex, idx) });
    }
    const display = match[1] ?? match[2];
    const inline = match[3] ?? match[4];
    if (display !== undefined) {
      out.push({ kind: "display", content: display.trim() });
    } else if (inline !== undefined) {
      out.push({ kind: "inline", content: inline.trim() });
    }
    lastIndex = idx + match[0].length;
  }
  if (lastIndex < text.length) {
    out.push({ kind: "text", content: text.slice(lastIndex) });
  }
  return out;
}

function renderKatexSafe(tex: string, displayMode: boolean): string | null {
  try {
    return katex.renderToString(normalizeFormulaToLatex(tex), {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      maxSize: 10,
      maxExpand: 120,
    });
  } catch {
    return null;
  }
}

export function MathFormulaBlock({
  formula,
  className = "",
}: {
  formula: string;
  className?: string;
}) {
  const html = useMemo(() => renderKatexSafe(formula, false), [formula]);
  if (!html) {
    return <span className={`font-math ${className}`}>{formula}</span>;
  }
  return (
    <span
      className={`font-math block max-w-full overflow-x-auto overflow-y-hidden py-0.5 ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function InlineMathFormula({ formula }: { formula: string }) {
  const html = useMemo(() => renderKatexSafe(formula, false), [formula]);
  if (!html) return <span className="font-math">{formula}</span>;
  return (
    <span
      className="font-math inline align-baseline [&_.katex]:text-[1.03em]"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export const MathProse = memo(function MathProse({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  return (
    <span className={className}>
      {text.split(/(\*\*.+?\*\*)/g).map((part, i) =>
        i % 2 === 1
          ? <strong key={i}>{renderSegments(part.slice(2, -2))}</strong>
          : <span key={i}>{renderSegments(part)}</span>,
      )}
    </span>
  );
});

function renderSegments(text: string) {
  return splitMathSegments(text).map((seg, i) => {
    if (seg.kind === "text") return seg.content;
    if (seg.kind === "inline") return <InlineMathFormula key={i} formula={seg.content} />;
    const html = renderKatexSafe(seg.content, true);
    if (!html) return <span key={i} className="font-math">{seg.content}</span>;
    return <span key={i} className="my-2 block overflow-x-auto overflow-y-hidden py-1" dangerouslySetInnerHTML={{ __html: html }} />;
  });
}
