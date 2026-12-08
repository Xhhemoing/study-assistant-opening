"use client";

import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { ContinuumNodeSummary } from "../types";

export type InteractiveWidgetProps = {
  node: ContinuumNodeSummary;
  onCaptureInsight?: (insightText: string) => void;
};

export type InteractiveWidgetSpec = {
  id: string;
  title: string;
  subtitle: string;
  match: (node: ContinuumNodeSummary) => boolean;
  render: (props: InteractiveWidgetProps) => ReactNode;
};

/** 1. Complex Plane Roots & De Moivre Interactive Explorer */
function ComplexRootsLab({ onCaptureInsight }: InteractiveWidgetProps) {
  const [n, setN] = useState(3);
  const [angleDeg, setAngleDeg] = useState(180);
  const [radius, setRadius] = useState(8);

  const roots = useMemo(() => {
    const rootR = Math.pow(radius, 1 / n);
    const thetaRad = (angleDeg * Math.PI) / 180;
    return Array.from({ length: n }, (_, k) => {
      const phi = (thetaRad + 2 * Math.PI * k) / n;
      const re = rootR * Math.cos(phi);
      const im = rootR * Math.sin(phi);
      return { k, phiDeg: Math.round(((phi * 180) / Math.PI) % 360), re, im, rootR };
    });
  }, [angleDeg, n, radius]);

  const rootR = Math.pow(radius, 1 / n);
  const cx = 140;
  const cy = 96;
  const scale = 68 / Math.max(1.2, rootR);

  const polygonPoints = roots
    .map((r) => `${(cx + r.re * scale).toFixed(1)},${(cy - r.im * scale).toFixed(1)}`)
    .join(" ");

  return (
    <div className="space-y-3">
      <div className="grid gap-4 md:grid-cols-[290px_minmax(0,1fr)] md:items-center">
        <svg
          viewBox="0 0 280 192"
          className="w-full rounded-xl border border-vellum-hairline-faint bg-vellum-paper"
          role="img"
          aria-label="复平面 n 次方根分布图"
        >
          <line x1="20" y1={cy} x2="260" y2={cy} className="stroke-vellum-hairline" strokeWidth="1" />
          <line x1={cx} y1="16" x2={cx} y2="176" className="stroke-vellum-hairline" strokeWidth="1" />
          <circle
            cx={cx}
            cy={cy}
            r={Math.min(72, rootR * scale)}
            className="fill-none stroke-vellum-pine/30"
            strokeDasharray="3 3"
            strokeWidth="1.2"
          />
          {n >= 3 ? (
            <polygon
              points={polygonPoints}
              className="fill-vellum-pine/10 stroke-vellum-pine/55"
              strokeWidth="1.2"
            />
          ) : null}
          {roots.map((r) => {
            const px = cx + r.re * scale;
            const py = cy - r.im * scale;
            return (
              <g key={r.k}>
                <line
                  x1={cx}
                  y1={cy}
                  x2={px}
                  y2={py}
                  className={r.k === 0 ? "stroke-vellum-ochre" : "stroke-vellum-pine"}
                  strokeWidth="1.4"
                />
                <circle
                  cx={px}
                  cy={py}
                  r="4.5"
                  className={r.k === 0 ? "fill-vellum-ochre" : "fill-vellum-pine"}
                />
                <text
                  x={px + (r.re >= 0 ? 7 : -22)}
                  y={py + (r.im >= 0 ? -5 : 13)}
                  className="fill-vellum-ink-2 text-[10px] font-medium"
                >
                  w{r.k}
                </text>
              </g>
            );
          })}
          <text x="242" y={cy - 5} className="fill-vellum-ink-3 text-[9px]">Re</text>
          <text x={cx + 5} y="24" className="fill-vellum-ink-3 text-[9px]">Im</text>
        </svg>

        <div className="space-y-3 text-xs">
          <div className="font-mono text-vellum-ink-1">
            w<sup>{n}</sup> = {radius} · (cos {angleDeg}° + i sin {angleDeg}°)
            <span className="ml-2 text-vellum-pine">|wₖ| = {rootR.toFixed(2)}</span>
          </div>
          <label className="block space-y-1">
            <div className="flex justify-between text-vellum-ink-2">
              <span>开方次数 n</span>
              <span className="font-mono text-vellum-ink-1">{n} 个等距复根</span>
            </div>
            <input
              type="range"
              min={2}
              max={6}
              step={1}
              value={n}
              onChange={(e) => setN(Number(e.target.value))}
              className="w-full accent-vellum-pine"
            />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between text-vellum-ink-2">
              <span>原复数辐角 θ</span>
              <span className="font-mono text-vellum-ink-1">{angleDeg}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={330}
              step={30}
              value={angleDeg}
              onChange={(e) => setAngleDeg(Number(e.target.value))}
              className="w-full accent-vellum-ochre"
            />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between text-vellum-ink-2">
              <span>模长 r</span>
              <span className="font-mono text-vellum-ink-1">{radius}</span>
            </div>
            <input
              type="range"
              min={1}
              max={16}
              step={1}
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="w-full accent-vellum-pine"
            />
          </label>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {roots.map((r) => (
              <span
                key={r.k}
                className="rounded-md bg-vellum-recess px-2 py-0.5 font-mono text-[11px] text-vellum-ink-1"
              >
                w{r.k}: {r.re.toFixed(2)} {r.im >= 0 ? "+" : "−"} {Math.abs(r.im).toFixed(2)}i ({r.phiDeg}°)
              </span>
            ))}
          </div>
          {onCaptureInsight ? (
            <button
              type="button"
              onClick={() =>
                onCaptureInsight(
                  `[实验洞察] w^${n} = ${radius}∠${angleDeg}° 有 ${n} 个等距根（模 ${rootR.toFixed(2)}，辐角间隔 ${Math.round(360 / n)}°），绝不能只算主辐角漏根。`,
                )
              }
              className="text-vellum-pine underline-offset-4 hover:underline"
            >
              + 将当前实验结论记入手记
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 2. Sequence Limit & Epsilon-Band Lab */
function SequenceEpsilonLab({ onCaptureInsight }: InteractiveWidgetProps) {
  const [eps, setEps] = useState(0.2);
  const [mode, setMode] = useState<"recursive" | "oscillating">("recursive");

  const { points, limit, thresholdN } = useMemo(() => {
    const vals: number[] = [];
    if (mode === "recursive") {
      let cur = 1;
      for (let i = 1; i <= 18; i++) {
        vals.push(cur);
        cur = Math.sqrt(2 + cur);
      }
      const L = 2;
      const idx = vals.findIndex((_, i) => vals.slice(i).every((v) => Math.abs(v - L) < eps));
      return { points: vals, limit: L, thresholdN: idx >= 0 ? idx + 1 : null };
    }
    const L = 1.5;
    for (let i = 1; i <= 18; i++) {
      vals.push(L + ((i % 2 === 0 ? 1 : -1) * 1.1) / i);
    }
    const idx = vals.findIndex((_, i) => vals.slice(i).every((v) => Math.abs(v - L) < eps));
    return { points: vals, limit: L, thresholdN: idx >= 0 ? idx + 1 : null };
  }, [eps, mode]);

  const toY = (v: number) => 165 - ((v - 0.3) / 2.4) * 145;
  const bandTop = toY(limit + eps);
  const bandBot = toY(limit - eps);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => setMode("recursive")}
          className={`rounded-full px-2.5 py-1 transition ${
            mode === "recursive"
              ? "bg-vellum-pine text-vellum-paper"
              : "bg-vellum-recess text-vellum-ink-2 hover:text-vellum-ink-1"
          }`}
        >
          单调递推 aₙ₊₁ = √(2 + aₙ)
        </button>
        <button
          type="button"
          onClick={() => setMode("oscillating")}
          className={`rounded-full px-2.5 py-1 transition ${
            mode === "oscillating"
              ? "bg-vellum-pine text-vellum-paper"
              : "bg-vellum-recess text-vellum-ink-2 hover:text-vellum-ink-1"
          }`}
        >
          振荡夹逼 1.5 + (−1)ⁿ·1.1/n
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-[310px_minmax(0,1fr)] md:items-center">
        <svg
          viewBox="0 0 320 185"
          className="w-full rounded-xl border border-vellum-hairline-faint bg-vellum-paper"
          role="img"
          aria-label="数列极限与 ε 容差带图"
        >
          <rect
            x="24"
            y={Math.max(10, bandTop)}
            width="284"
            height={Math.max(2, bandBot - bandTop)}
            className="fill-vellum-pine/12"
          />
          <line
            x1="24"
            y1={toY(limit)}
            x2="308"
            y2={toY(limit)}
            className="stroke-vellum-pine"
            strokeDasharray="4 3"
            strokeWidth="1.2"
          />
          {points.map((v, idx) => {
            const x = 32 + idx * 15.5;
            const y = toY(v);
            const inside = Math.abs(v - limit) < eps;
            return (
              <circle
                key={idx}
                cx={x}
                cy={y}
                r="3.4"
                className={inside ? "fill-vellum-jade" : "fill-vellum-ochre"}
              />
            );
          })}
          <text x="26" y={toY(limit) - 4} className="fill-vellum-pine text-[10px] font-mono">
            L = {limit}
          </text>
        </svg>
        <div className="space-y-2.5 text-xs">
          <label className="block space-y-1">
            <div className="flex justify-between text-vellum-ink-2">
              <span>任意容差 ε</span>
              <span className="font-mono text-vellum-ink-1">ε = {eps.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.04}
              max={0.5}
              step={0.02}
              value={eps}
              onChange={(e) => setEps(Number(e.target.value))}
              className="w-full accent-vellum-pine"
            />
          </label>
          <p className="leading-relaxed text-vellum-ink-2">
            {thresholdN
              ? `从第 N = ${thresholdN} 项起，后续全部项均落入 (L − ε, L + ε) 绿色带宽内。`
              : "当前前 18 项尚未完全落入该容差带，继续增大项数才会全部进入。"}
          </p>
          {onCaptureInsight ? (
            <button
              type="button"
              onClick={() =>
                onCaptureInsight(
                  `[极限实验] 当 ε=${eps.toFixed(2)} 时，${mode === "recursive" ? "aₙ₊₁=√(2+aₙ)" : "振荡夹逼数列"} 在 N=${thresholdN ?? ">18"} 后全部落入 L=${limit} 的容差带。`,
                )
              }
              className="text-vellum-pine underline-offset-4 hover:underline"
            >
              + 记入手记
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 3. Taylor Polynomial Order Approximator for sin(x) */
function TaylorApproximationLab({ onCaptureInsight }: InteractiveWidgetProps) {
  const [order, setOrder] = useState<1 | 3 | 5 | 7>(3);
  const [probeX, setProbeX] = useState(1.2);

  const evalTaylor = (x: number, k: number) => {
    let sum = x;
    if (k >= 3) sum -= Math.pow(x, 3) / 6;
    if (k >= 5) sum += Math.pow(x, 5) / 120;
    if (k >= 7) sum -= Math.pow(x, 7) / 5040;
    return sum;
  };

  const { sinPath, taylorPath } = useMemo(() => {
    const mapX = (x: number) => 160 + (x / 3.4) * 140;
    const mapY = (y: number) => 94 - Math.max(-2.2, Math.min(2.2, y)) * 38;
    const xs = Array.from({ length: 69 }, (_, i) => -3.4 + (i * 6.8) / 68);
    const sPts = xs.map((x, i) => `${i === 0 ? "M" : "L"}${mapX(x).toFixed(1)},${mapY(Math.sin(x)).toFixed(1)}`).join(" ");
    const tPts = xs.map((x, i) => `${i === 0 ? "M" : "L"}${mapX(x).toFixed(1)},${mapY(evalTaylor(x, order)).toFixed(1)}`).join(" ");
    return { sinPath: sPts, taylorPath: tPts };
  }, [order]);

  const exactVal = Math.sin(probeX);
  const approxVal = evalTaylor(probeX, order);
  const absErr = Math.abs(exactVal - approxVal);
  const px = 160 + (probeX / 3.4) * 140;

  return (
    <div className="space-y-3">
      <div className="grid gap-4 md:grid-cols-[310px_minmax(0,1fr)] md:items-center">
        <svg
          viewBox="0 0 320 188"
          className="w-full rounded-xl border border-vellum-hairline-faint bg-vellum-paper"
          role="img"
          aria-label="Taylor 多项式逼近 sin(x) 曲线图"
        >
          <line x1="16" y1="94" x2="304" y2="94" className="stroke-vellum-hairline" strokeWidth="1" />
          <line x1="160" y1="14" x2="160" y2="174" className="stroke-vellum-hairline" strokeWidth="1" />
          <path d={sinPath} className="fill-none stroke-vellum-ink-3" strokeWidth="1.6" strokeDasharray="4 3" />
          <path d={taylorPath} className="fill-none stroke-vellum-pine" strokeWidth="2.1" />
          <line x1={px} y1="16" x2={px} y2="172" className="stroke-vellum-ochre/45" strokeWidth="1" />
          <circle cx={px} cy={94 - exactVal * 38} r="3.5" className="fill-vellum-ink-2" />
          <circle
            cx={px}
            cy={94 - Math.max(-2.2, Math.min(2.2, approxVal)) * 38}
            r="4"
            className="fill-vellum-ochre"
          />
          <text x="20" y="24" className="fill-vellum-ink-3 text-[9px]">虚线 sin(x) · 实线 T_{order}(x)</text>
        </svg>

        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {([1, 3, 5, 7] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setOrder(k)}
                className={`rounded-full px-2.5 py-1 font-mono transition ${
                  order === k
                    ? "bg-vellum-pine text-vellum-paper"
                    : "bg-vellum-recess text-vellum-ink-2 hover:text-vellum-ink-1"
                }`}
              >
                {k} 阶 T_{k}(x)
              </button>
            ))}
          </div>
          <label className="block space-y-1">
            <div className="flex justify-between text-vellum-ink-2">
              <span>探测点 x₀</span>
              <span className="font-mono text-vellum-ink-1">x₀ = {probeX.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={-2.5}
              max={2.5}
              step={0.1}
              value={probeX}
              onChange={(e) => setProbeX(Number(e.target.value))}
              className="w-full accent-vellum-ochre"
            />
          </label>
          <div className="rounded-lg bg-vellum-recess/70 px-3 py-2 font-mono text-[11px] text-vellum-ink-1">
            <div>sin({probeX.toFixed(2)}) = {exactVal.toFixed(5)}</div>
            <div>T_{order}({probeX.toFixed(2)}) = {approxVal.toFixed(5)}</div>
            <div className="text-vellum-ochre">余项误差 |R_{order}| = {absErr.toFixed(5)}</div>
          </div>
          {onCaptureInsight ? (
            <button
              type="button"
              onClick={() =>
                onCaptureInsight(
                  `[Taylor 实验] x₀=${probeX.toFixed(2)} 时 ${order} 阶展开误差 |R_${order}|=${absErr.toFixed(5)}；低次项抵消必须展到首个非零项并保留 k!。`,
                )
              }
              className="text-vellum-pine underline-offset-4 hover:underline"
            >
              + 记入手记
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 4. Signed Integral vs Geometric Area Lab (y = x^2 - 1 on [0, b]) */
function IntegralAreaLab({ onCaptureInsight }: InteractiveWidgetProps) {
  const [upperB, setUpperB] = useState(2.0);

  const signedIntegral = Math.pow(upperB, 3) / 3 - upperB;
  const negPart = upperB <= 1 ? -(Math.pow(upperB, 3) / 3 - upperB) : 2 / 3;
  const posPart = upperB <= 1 ? 0 : Math.pow(upperB, 3) / 3 - upperB - (-2 / 3);
  const geomArea = negPart + posPart;

  const mapX = (x: number) => 28 + (x / 2.2) * 268;
  const mapY = (y: number) => 126 - y * 28;
  const zeroY = mapY(0);

  const curvePts = Array.from({ length: 45 }, (_, i) => {
    const x = (i * 2.2) / 44;
    return `${i === 0 ? "M" : "L"}${mapX(x).toFixed(1)},${mapY(x * x - 1).toFixed(1)}`;
  }).join(" ");

  const buildRegion = (start: number, end: number) => {
    if (end <= start) return "";
    const steps = 20;
    const pts = Array.from({ length: steps + 1 }, (_, i) => {
      const x = start + ((end - start) * i) / steps;
      return `L${mapX(x).toFixed(1)},${mapY(x * x - 1).toFixed(1)}`;
    });
    return `M${mapX(start).toFixed(1)},${zeroY.toFixed(1)} ${pts.join(" ")} L${mapX(end).toFixed(1)},${zeroY.toFixed(1)} Z`;
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-4 md:grid-cols-[310px_minmax(0,1fr)] md:items-center">
        <svg
          viewBox="0 0 320 185"
          className="w-full rounded-xl border border-vellum-hairline-faint bg-vellum-paper"
          role="img"
          aria-label="定积分带符号面积与几何面积对比图"
        >
          <line x1="20" y1={zeroY} x2="306" y2={zeroY} className="stroke-vellum-hairline-strong" strokeWidth="1" />
          <line x1="28" y1="14" x2="28" y2="170" className="stroke-vellum-hairline" strokeWidth="1" />
          <path d={buildRegion(0, Math.min(1, upperB))} className="fill-vellum-ochre/25" />
          {upperB > 1 ? <path d={buildRegion(1, upperB)} className="fill-vellum-pine/25" /> : null}
          <path d={curvePts} className="fill-none stroke-vellum-ink-1" strokeWidth="1.8" />
          <line
            x1={mapX(upperB)}
            y1="18"
            x2={mapX(upperB)}
            y2="168"
            className="stroke-vellum-pine"
            strokeDasharray="3 3"
            strokeWidth="1.2"
          />
          <text x={mapX(1) - 10} y={zeroY + 14} className="fill-vellum-ochre text-[10px] font-mono">x=1 变号</text>
        </svg>

        <div className="space-y-2.5 text-xs">
          <div className="font-mono text-vellum-ink-1">y = x² − 1，积分区间 [0, {upperB.toFixed(2)}]</div>
          <label className="block space-y-1">
            <div className="flex justify-between text-vellum-ink-2">
              <span>拖动上限 b</span>
              <span className="font-mono text-vellum-ink-1">b = {upperB.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={2.2}
              step={0.05}
              value={upperB}
              onChange={(e) => setUpperB(Number(e.target.value))}
              className="w-full accent-vellum-pine"
            />
          </label>
          <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="rounded-lg bg-vellum-ochre-wash px-2.5 py-2 text-vellum-ochre">
              <div>带符号定积分 ∫f</div>
              <div className="mt-0.5 text-sm font-semibold">{signedIntegral.toFixed(3)}</div>
            </div>
            <div className="rounded-lg bg-vellum-pine-wash px-2.5 py-2 text-vellum-pine">
              <div>几何面积 ∫|f|</div>
              <div className="mt-0.5 text-sm font-semibold">{geomArea.toFixed(3)}</div>
            </div>
          </div>
          {onCaptureInsight ? (
            <button
              type="button"
              onClick={() =>
                onCaptureInsight(
                  `[积分面积实验] y=x²−1 在 [0,${upperB.toFixed(2)}] 上带符号积分=${signedIntegral.toFixed(3)}，但几何面积=${geomArea.toFixed(3)}，必须在 x=1 变号点拆分！`,
                )
              }
              className="text-vellum-pine underline-offset-4 hover:underline"
            >
              + 记入手记
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 5. Uniform Convergence Moving Peak Lab: f_n(x) = n*x / (1 + n^2*x^2) vs g_n(x) = x/n */
function UniformConvergenceLab({ onCaptureInsight }: InteractiveWidgetProps) {
  const [n, setN] = useState(4);
  const [showUniformRef, setShowUniformRef] = useState(true);

  const mapX = (x: number) => 26 + x * 272;
  const mapY = (y: number) => 162 - (y / 0.65) * 140;

  const { fnPath, gnPath } = useMemo(() => {
    const xs = Array.from({ length: 81 }, (_, i) => i / 80);
    const f = xs
      .map((x, i) => {
        const y = (n * x) / (1 + n * n * x * x);
        return `${i === 0 ? "M" : "L"}${mapX(x).toFixed(1)},${mapY(y).toFixed(1)}`;
      })
      .join(" ");
    const g = xs
      .map((x, i) => `${i === 0 ? "M" : "L"}${mapX(x).toFixed(1)},${mapY(x / n).toFixed(1)}`)
      .join(" ");
    return { fnPath: f, gnPath: g };
  }, [n]);

  const peakX = 1 / n;

  return (
    <div className="space-y-3">
      <div className="grid gap-4 md:grid-cols-[310px_minmax(0,1fr)] md:items-center">
        <svg
          viewBox="0 0 320 185"
          className="w-full rounded-xl border border-vellum-hairline-faint bg-vellum-paper"
          role="img"
          aria-label="一致收敛与移动峰值对比图"
        >
          <line x1="26" y1="162" x2="304" y2="162" className="stroke-vellum-hairline-strong" strokeWidth="1" />
          <line x1="26" y1={mapY(0.5)} x2="304" y2={mapY(0.5)} className="stroke-vellum-ochre/45" strokeDasharray="4 3" strokeWidth="1" />
          {showUniformRef ? (
            <path d={gnPath} className="fill-none stroke-vellum-jade" strokeWidth="1.6" strokeDasharray="3 2" />
          ) : null}
          <path d={fnPath} className="fill-none stroke-vellum-ochre" strokeWidth="2.1" />
          <circle cx={mapX(peakX)} cy={mapY(0.5)} r="4.5" className="fill-vellum-ochre" />
          <text x={Math.min(220, mapX(peakX) + 7)} y={mapY(0.5) - 6} className="fill-vellum-ochre text-[10px] font-mono">
            xₙ=1/{n}, sup=0.5
          </text>
          <text x="30" y="22" className="fill-vellum-ink-3 text-[9px]">
            赭石 fₙ=nx/(1+n²x²) · 竹青 gₙ=x/n
          </text>
        </svg>

        <div className="space-y-2.5 text-xs">
          <label className="block space-y-1">
            <div className="flex justify-between text-vellum-ink-2">
              <span>增大下标 n</span>
              <span className="font-mono text-vellum-ink-1">n = {n}</span>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              step={1}
              value={n}
              onChange={(e) => setN(Number(e.target.value))}
              className="w-full accent-vellum-ochre"
            />
          </label>
          <div className="rounded-lg bg-vellum-recess/70 px-3 py-2 font-mono text-[11px] space-y-1">
            <div className="text-vellum-ochre">sup |f_{n}(x) − 0| = 0.50（峰移向 x={peakX.toFixed(3)}，永不趋 0 → 不一致！）</div>
            <div className="text-vellum-jade">sup |g_{n}(x) − 0| = {(1 / n).toFixed(3)}（全区间压平 → 一致收敛）</div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-vellum-ink-2">
              <input
                type="checkbox"
                checked={showUniformRef}
                onChange={(e) => setShowUniformRef(e.target.checked)}
                className="accent-vellum-jade"
              />
              显示一致收敛对照 gₙ=x/n
            </label>
            {onCaptureInsight ? (
              <button
                type="button"
                onClick={() =>
                  onCaptureInsight(
                    `[一致收敛实验] fₙ(x)=nx/(1+n²x²) 虽逐点趋 0，但极大点 xₙ=1/n 随 n 移动，sup|fₙ|=1/2 不趋 0，故不一致收敛。`,
                  )
                }
                className="text-vellum-pine underline-offset-4 hover:underline"
              >
                + 记入手记
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

const BUILTIN_WIDGETS: InteractiveWidgetSpec[] = [
  {
    id: "math-complex-roots",
    title: "动态复平面 · n 次方根旋转仪",
    subtitle: "拖动次数与辐角，直观验证 De Moivre 与多值根分布",
    match: (node) => /复数|complex|de moivre|极形式|辐角/i.test(node.label),
    render: (props) => <ComplexRootsLab {...props} />,
  },
  {
    id: "math-sequence-epsilon",
    title: "动态数列 · ε-N 容差带实验室",
    subtitle: "压缩 ε 带宽，观察单调递推与振荡夹逼如何收敛",
    match: (node) => /数列|极限|递推|子列|sequence|limit/i.test(node.label),
    render: (props) => <SequenceEpsilonLab {...props} />,
  },
  {
    id: "math-taylor-approx",
    title: "动态 Taylor · 阶数逼近与余项探测",
    subtitle: "切换展开阶数，感受低次项抵消为何必须展到首个非零项",
    match: (node) => /taylor|泰勒|导数|微分|极值|凹凸|derivative|curve/i.test(node.label),
    render: (props) => <TaylorApproximationLab {...props} />,
  },
  {
    id: "math-integral-area",
    title: "动态积分 · 带符号积分 vs 几何面积",
    subtitle: "拖动上限越过变号点，一眼区分 ∫f 与 ∫|f|",
    match: (node) => /积分|ftc|面积|分部|部分分式|integral/i.test(node.label),
    render: (props) => <IntegralAreaLab {...props} />,
  },
  {
    id: "math-uniform-convergence",
    title: "动态级数 · 移动峰与一致收敛包络",
    subtitle: "增大 n 亲眼看见峰值滑向原点却始终卡在 1/2",
    match: (node) => /级数|收敛|函数列|series|uniform/i.test(node.label),
    render: (props) => <UniformConvergenceLab {...props} />,
  },
];

const widgetRegistry: InteractiveWidgetSpec[] = [...BUILTIN_WIDGETS];

/** Secondary development hook: register a custom interactive subject lab widget. */
export function registerInteractiveWidget(spec: InteractiveWidgetSpec): void {
  const existingIdx = widgetRegistry.findIndex((item) => item.id === spec.id);
  if (existingIdx >= 0) widgetRegistry[existingIdx] = spec;
  else widgetRegistry.unshift(spec);
}

export function resolveInteractiveWidgetForNode(
  node: ContinuumNodeSummary,
): InteractiveWidgetSpec | null {
  return widgetRegistry.find((spec) => spec.match(node)) ?? null;
}

export function InteractiveMathLabHost({ node, onCaptureInsight }: InteractiveWidgetProps) {
  const spec = useMemo(() => resolveInteractiveWidgetForNode(node), [node]);
  const [open, setOpen] = useState(true);
  if (!spec) return null;

  return (
    <section
      aria-label={spec.title}
      className="my-5 rounded-xl border border-vellum-hairline-faint bg-vellum-recess/40 px-4 py-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="size-3.5 text-vellum-pine" aria-hidden="true" />
          <span className="text-xs font-semibold text-vellum-ink-1">{spec.title}</span>
          <span className="hidden text-[11px] text-vellum-ink-3 sm:inline">· {spec.subtitle}</span>
        </div>
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="text-[11px] text-vellum-ink-3 transition hover:text-vellum-ink-1"
        >
          {open ? "收起实验" : "展开动手实验"}
        </button>
      </div>
      {open ? <div className="mt-3">{spec.render({ node, onCaptureInsight })}</div> : null}
    </section>
  );
}
