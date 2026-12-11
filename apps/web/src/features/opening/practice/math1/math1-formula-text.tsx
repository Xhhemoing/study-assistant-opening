"use client";

import "katex/dist/katex.min.css";
import katex from "katex";
import { useMemo } from "react";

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
  const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let lastIndex = 0;
  for (const match of text.matchAll(regex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      out.push({ kind: "text", content: text.slice(lastIndex, idx) });
    }
    if (match[1] !== undefined) {
      out.push({ kind: "display", content: match[1].trim() });
    } else if (match[2] !== undefined) {
      out.push({ kind: "inline", content: match[2].trim() });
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
      className={`font-math inline-block max-w-full overflow-x-auto align-middle ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export function MathProse({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  const segments = useMemo(() => splitMathSegments(text), [text]);
  return (
    <span className={className}>
      {segments.map((seg, i) => {
        if (seg.kind === "text") return <span key={i}>{seg.content}</span>;
        const html = renderKatexSafe(seg.content, seg.kind === "display");
        if (!html) return <span key={i} className="font-math">{seg.content}</span>;
        if (seg.kind === "display") {
          return (
            <span
              key={i}
              className="my-2 block overflow-x-auto py-1"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <span
            key={i}
            className="inline-block align-baseline"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
}
