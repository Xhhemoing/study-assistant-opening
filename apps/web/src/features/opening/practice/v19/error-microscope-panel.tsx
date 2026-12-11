"use client";

import { useMemo, useState } from "react";
import { Microscope } from "lucide-react";
import type { ErrorProbeSeed } from "../workbench-contract";

/**
 * Pure, zero-`eval` safe recursive-descent evaluator for simple single-variable x expressions
 * (`+`, `-`, `*`, `/`, `^`, `()`, `sqrt(...)`). Returns `null` on unsupported syntax or division by zero.
 */
function evalSafeMathExpr(expr: string, xVal: number): number | null {
  const s = expr
    .replace(/\s+/g, "")
    .replace(/−/g, "-")
    .replace(/√\(/g, "sqrt(")
    .replace(/\)\(/g, ")*(")
    .replace(/(\d)(x|sqrt\(|\()/gi, "$1*$2")
    .replace(/\b(x)(\(|sqrt\()/gi, "$1*$2");
  if (!s || s.length > 180 || !/^[0-9xX+\-*/^().sqrtSQRT]+$/.test(s)) return null;

  let pos = 0;
  function parseAdd(): number | null {
    let v = parseMul();
    if (v === null) return null;
    while (pos < s.length && (s[pos] === "+" || s[pos] === "-")) {
      const op = s[pos++]!;
      const r = parseMul();
      if (r === null) return null;
      v = op === "+" ? v + r : v - r;
    }
    return Number.isFinite(v) ? v : null;
  }
  function parseMul(): number | null {
    let v = parsePow();
    if (v === null) return null;
    while (pos < s.length && (s[pos] === "*" || s[pos] === "/")) {
      const op = s[pos++]!;
      const r = parsePow();
      if (r === null) return null;
      if (op === "/") {
        if (Math.abs(r) < 1e-12) return null;
        v /= r;
      } else {
        v *= r;
      }
    }
    return Number.isFinite(v) ? v : null;
  }
  function parsePow(): number | null {
    let v = parseUnary();
    if (v === null) return null;
    if (pos < s.length && s[pos] === "^") {
      pos++;
      const exp = parseUnary();
      if (exp === null || Math.abs(exp) > 8) return null;
      v = Math.pow(v, exp);
    }
    return Number.isFinite(v) ? v : null;
  }
  function parseUnary(): number | null {
    if (s[pos] === "-") {
      pos++;
      const v = parseUnary();
      return v === null ? null : -v;
    }
    if (s[pos] === "+") {
      pos++;
      return parseUnary();
    }
    return parseAtom();
  }
  function parseAtom(): number | null {
    if (s.slice(pos, pos + 5).toLowerCase() === "sqrt(") {
      pos += 5;
      const inner = parseAdd();
      if (inner === null || inner < 0 || s[pos] !== ")") return null;
      pos++;
      return Math.sqrt(inner);
    }
    if (s[pos] === "(") {
      pos++;
      const inner = parseAdd();
      if (inner === null || s[pos] !== ")") return null;
      pos++;
      return inner;
    }
    if (s[pos] === "x" || s[pos] === "X") {
      pos++;
      return xVal;
    }
    const numMatch = /^\d+(?:\.\d+)?/.exec(s.slice(pos));
    if (numMatch) {
      pos += numMatch[0].length;
      return Number(numMatch[0]);
    }
    return null;
  }

  const out = parseAdd();
  return out !== null && pos === s.length ? out : null;
}

function fmtNum(n: number | null, fallback?: string): string {
  if (n === null || !Number.isFinite(n)) return fallback ?? "无定义";
  const rounded = Math.abs(n) < 1e-9 ? 0 : Math.round(n * 10_000) / 10_000;
  return String(rounded);
}

export type ErrorMicroscopePanelProps = {
  seed: ErrorProbeSeed;
};

/**
 * V20 Error-Driven Personal Microscope:
 * Consumes real deterministic witnesses from `lf1-verifier-service.ts` to show how the learner's
 * OWN broken step diverges from their previous valid step — strictly zero answer leakage (D-06)!
 */
export function ErrorMicroscopePanel({ seed }: ErrorMicroscopePanelProps) {
  const [open, setOpen] = useState(false);
  const [sampleIdx, setSampleIdx] = useState(0);

  const mathSamples = useMemo(() => {
    if (seed.kind !== "math_bifurcation") return [];
    const list: Array<{ label: string; x: number; useWitness?: boolean }> = [];
    const parsedWitness = seed.witnessX ? Number(seed.witnessX) : NaN;
    if (Number.isFinite(parsedWitness)) {
      list.push({ label: `反例点 x=${seed.witnessX}`, x: parsedWitness, useWitness: true });
    }
    const a = seed.approachPoint;
    list.push(
      { label: `a + 0.1`, x: a + 0.1 },
      { label: `a + 0.01`, x: a + 0.01 },
      { label: `a − 0.01`, x: a - 0.01 },
    );
    return list;
  }, [seed]);

  if (!open) {
    return (
      <button
        type="button"
        data-testid="error-microscope-toggle"
        onClick={() => setOpen(true)}
        className="mt-2.5 inline-flex min-h-8 items-center gap-1.5 text-cap font-semibold text-studio-pine hover:underline"
      >
        <Microscope size={14} aria-hidden="true" />
        <span>看看这一步为什么算偏了（带数值对比，不剧透答案）</span>
      </button>
    );
  }

  return (
    <div
      data-testid="error-microscope-panel"
      className="v19-well mt-3 space-y-3 p-3.5 text-cap animate-enter"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-studio-pine">
          <Microscope size={14} aria-hidden="true" />
          <span>错步数值对比 · 上一步 vs 你的这一步</span>
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-micro text-text-3 hover:text-text"
        >
          收起对比
        </button>
      </div>

      {seed.kind === "math_bifurcation" ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {mathSamples.map((pt, idx) => (
              <button
                key={pt.label}
                type="button"
                onClick={() => setSampleIdx(idx)}
                className={`min-h-7 rounded-pill px-2.5 font-mono text-micro font-medium transition-colors ${
                  sampleIdx === idx
                    ? "bg-studio-pine text-studio-on-pine"
                    : "bg-studio-paper text-text-2 hover:text-text"
                }`}
              >
                {pt.label}
              </button>
            ))}
          </div>
          {(() => {
            const active = mathSamples[sampleIdx] ?? mathSamples[0];
            if (!active) return null;
            const prevVal = active.useWitness && seed.witnessPrevVal
              ? seed.witnessPrevVal
              : fmtNum(evalSafeMathExpr(seed.prevExprAscii, active.x));
            const stuVal = active.useWitness && seed.witnessStudentVal
              ? seed.witnessStudentVal
              : fmtNum(evalSafeMathExpr(seed.studentExprAscii, active.x));
            return (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="rounded-md bg-studio-paper px-3 py-2">
                  <p className="text-micro text-text-3">上一步已验真式（正确参考）</p>
                  <p className="mt-0.5 truncate font-mono text-cap text-text">{seed.prevExprAscii}</p>
                  <p className="mt-1 font-mono text-ui font-semibold tabular-nums text-studio-pine">
                    在 x = {active.x} 处 ⇒ {prevVal}
                  </p>
                </div>
                <div className="rounded-md bg-studio-paper px-3 py-2">
                  <p className="text-micro text-text-3">你写的这一步（数值不一致）</p>
                  <p className="mt-0.5 truncate font-mono text-cap text-vermilion">{seed.studentExprAscii}</p>
                  <p className="mt-1 font-mono text-ui font-semibold tabular-nums text-vermilion">
                    在 x = {active.x} 处 ⇒ {stuVal}
                  </p>
                </div>
              </div>
            );
          })()}
        </>
      ) : seed.kind === "cs408_pages_frame" ? (
        <div className="space-y-2">
          <p className="text-text-2">
            截至第 {seed.errStep - 1} 步结束时的真实 TLB 槽位（容量 {seed.cap}，左旧右新）：
            <span className="ml-1.5 font-mono font-semibold text-studio-pine">
              [{seed.priorTlbState.length > 0 ? seed.priorTlbState.join(" , ") : "空"}]
            </span>
          </p>
          <div className="rounded-md bg-studio-paper px-3 py-2 font-mono text-cap">
            <span className="text-text">第 {seed.errStep} 步事件：{seed.eventLabel}</span>
            <span className="ml-2 text-vermilion">你的填报：{seed.studentClaim} ✗</span>
          </div>
          <p className="border-l-2 border-l-warn pl-2.5 text-text-2">{seed.violatedRuleHint}</p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-text-2">
            TCP {seed.flavour} 前序轨迹（初始 cwnd={seed.initialCwnd}, ssthresh={seed.initialSsthresh}）在第 {seed.errStep} 步「{seed.eventLabel}」发生分叉：
          </p>
          <div className="flex flex-wrap items-center gap-2 font-mono text-micro tabular-nums">
            {seed.priorPoints.map(pt => (
              <span key={pt.step} className="rounded-pill bg-studio-paper px-2.5 py-0.5 text-studio-pine">
                步{pt.step}: cwnd={pt.cwnd} / ss={pt.ssthresh}
              </span>
            ))}
            <span className="rounded-pill bg-vermilion-soft px-2.5 py-0.5 font-semibold text-vermilion">
              你的步{seed.errStep}: cwnd={seed.studentClaim.cwnd} / ss={seed.studentClaim.ssthresh} / 恢复={seed.studentClaim.recovery ? "是" : "否"} ✗
            </span>
          </div>
          <p className="border-l-2 border-l-warn pl-2.5 text-text-2">{seed.violatedRuleHint}</p>
        </div>
      )}
    </div>
  );
}
