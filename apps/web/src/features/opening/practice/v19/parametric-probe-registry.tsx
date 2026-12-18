"use client";

import { useEffect, useMemo, useState } from "react";
import type { KnowledgeAtomNode } from "../knowledge-atom-graph";
import type { ProbePresetOverride } from "./stage-types";

const BELADY_SEQ = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5] as const;

export function simulatePagePolicy(seq: readonly number[], frames: number, policy: "FIFO" | "LRU") {
  const slots: number[] = [];
  const lastUsed = new Map<number, number>();
  let faults = 0;
  const trace: Array<{ step: number; page: number; fault: boolean; resident: number[] }> = [];
  seq.forEach((page, idx) => {
    const hit = slots.includes(page);
    if (!hit) {
      faults += 1;
      if (slots.length < frames) {
        slots.push(page);
      } else if (policy === "FIFO") {
        slots.shift();
        slots.push(page);
      } else {
        let victimIdx = 0;
        let oldest = Infinity;
        slots.forEach((p, i) => {
          const t = lastUsed.get(p) ?? -1;
          if (t < oldest) {
            oldest = t;
            victimIdx = i;
          }
        });
        slots.splice(victimIdx, 1, page);
      }
    }
    lastUsed.set(page, idx);
    trace.push({ step: idx + 1, page, fault: !hit, resident: [...slots] });
  });
  return { faults, trace };
}

function simulateTcpReno(initSsthresh: number, event: "dupack" | "timeout") {
  const points: Array<{ rtt: number; cwnd: number; ssthresh: number; phase: string }> = [];
  let cwnd = 1;
  let ssthresh = initSsthresh;
  for (let rtt = 1; rtt <= 10; rtt++) {
    let phase = cwnd < ssthresh ? "慢启动" : "拥塞避免";
    if (rtt === 6) {
      ssthresh = Math.max(Math.floor(cwnd / 2), 2);
      if (event === "dupack") {
        cwnd = ssthresh + 3;
        phase = "3×DupACK 快恢复";
      } else {
        cwnd = 1;
        phase = "RTO 超时慢启动";
      }
    } else if (rtt > 1) {
      if (cwnd < ssthresh) cwnd = Math.min(cwnd * 2, ssthresh);
      else cwnd += 1;
      phase = cwnd < ssthresh ? "慢启动" : "拥塞避免";
    }
    points.push({ rtt, cwnd, ssthresh, phase });
  }
  return points;
}

function validatePopSequence(seq: readonly number[]): { ok: boolean; reason: string } {
  const stack: number[] = [];
  let nextPush = 1;
  for (const target of seq) {
    while (nextPush <= seq.length && stack[stack.length - 1] !== target) {
      stack.push(nextPush++);
    }
    if (stack[stack.length - 1] !== target) {
      return { ok: false, reason: `弹到 ${target} 时栈顶为 ${stack[stack.length - 1] ?? "空"}，出现违法的 3-1-2 顺序。` };
    }
    stack.pop();
  }
  return { ok: true, reason: "合法出栈序列：每一步都能由压入新元素或弹出栈顶完成。" };
}

export type ParametricProbeRegistryProps = {
  node: KnowledgeAtomNode;
  compact?: boolean;
  presetOverride?: ProbePresetOverride | null;
};

/**
 * V19 5-Family Deterministic Parametric Probe Registry:
 * Every math (LF1/LF2/LF3) and CS 408 (Belady/TLB, TCP Reno/NewReno, Stack) atom mounts its OWN
 * real deterministic rule-driven probe inside a single borderless recessed ink well (.v19-well).
 * ZERO cross-subject fallback (TCP never falls back to a math limit probe!).
 */
export function ParametricProbeRegistry({
  node,
  compact = false,
  presetOverride,
}: ParametricProbeRegistryProps) {
  const [deltaPow, setDeltaPow] = useState(presetOverride?.limitDeltaPow ?? 3);
  const [lhopitalCase, setLhopitalCase] = useState<"trap" | "oscillate">(presetOverride?.lhopitalCase ?? "trap");
  const [radicalK, setRadicalK] = useState<1 | 2 | 3 | 4>(presetOverride?.radicalK ?? 2);
  const [beladyFrames, setBeladyFrames] = useState<3 | 4>(presetOverride?.beladyFrames ?? 3);
  const [tcpEvent, setTcpEvent] = useState<"dupack" | "timeout">(presetOverride?.tcpEvent ?? "dupack");
  const [tcpInitSs, setTcpInitSs] = useState<number>(8);
  const [stackPreset, setStackPreset] = useState<"valid" | "bad312">("bad312");
  const [stackTopInit, setStackTopInit] = useState<-1 | 0>(-1);
  const [linkedOrder, setLinkedOrder] = useState<"safe" | "broken">("safe");
  const [derivFn, setDerivFn] = useState<"abs" | "sq">("abs");
  const [derivStepPow, setDerivStepPow] = useState<1 | 2 | 3 | 4>(2);
  const [ruleCompare, setRuleCompare] = useState<"correct" | "wrong">("correct");

  useEffect(() => {
    if (!presetOverride) return;
    if (presetOverride.beladyFrames) setBeladyFrames(presetOverride.beladyFrames);
    if (presetOverride.tcpEvent) setTcpEvent(presetOverride.tcpEvent);
    if (presetOverride.radicalK) setRadicalK(presetOverride.radicalK);
    if (presetOverride.lhopitalCase) setLhopitalCase(presetOverride.lhopitalCase);
    if (typeof presetOverride.limitDeltaPow === "number") setDeltaPow(presetOverride.limitDeltaPow);
  }, [presetOverride]);

  const fifoSim = useMemo(() => simulatePagePolicy(BELADY_SEQ, beladyFrames, "FIFO"), [beladyFrames]);
  const lruSim = useMemo(() => simulatePagePolicy(BELADY_SEQ, beladyFrames, "LRU"), [beladyFrames]);
  const tcpPoints = useMemo(() => simulateTcpReno(tcpInitSs, tcpEvent), [tcpInitSs, tcpEvent]);

  // 1. CS 408 TCP Reno / NewReno Congestion Control SVG Curve Probe
  if (node.id === "408.net.tcp" || node.linkedSubject === "cs408_tcp") {
    const maxY = Math.max(12, ...tcpPoints.map(p => p.cwnd));
    const poly = tcpPoints
      .map(p => {
        const x = 24 + ((p.rtt - 1) / 9) * 352;
        const y = 96 - (p.cwnd / maxY) * 76;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    const r6 = tcpPoints[5]!;
    return (
      <div data-testid="probe-cs408-tcp" data-probe-family="cs408_tcp" className="v19-well p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            408 TCP 拥塞窗口互动演示 · 点事件看窗口实时变化
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {(
              [
                { id: "dupack", label: "3×DupACK 快恢复" },
                { id: "timeout", label: "RTO 超时归 1" },
              ] as const
            ).map(item => (
              <button
                key={item.id}
                type="button"
                data-testid={`tcp-event-${item.id}`}
                onClick={() => setTcpEvent(item.id)}
                className={`min-h-7 rounded-pill px-2.5 text-cap font-medium transition-colors ${
                  tcpEvent === item.id ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:text-text"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-cap text-text-2">
          <span>初始阈值 ssthresh：</span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5" role="group" aria-label="调节 TCP 初始慢启动阈值">
            {([4, 6, 8, 10, 12] as const).map(val => (
              <button
                key={val}
                type="button"
                onClick={() => setTcpInitSs(val)}
                className={`min-h-7 rounded-pill px-2 font-mono text-cap tabular-nums transition-colors ${
                  tcpInitSs === val ? "bg-studio-pine font-semibold text-studio-on-pine" : "text-text-2 hover:text-text"
                }`}
              >
                {val}
              </button>
            ))}
          </div>
          <span className="font-mono tabular-nums text-text">
            第 6 轮：{r6.phase} → ssthresh={r6.ssthresh}, cwnd={r6.cwnd}
          </span>
        </div>

        <svg
          viewBox="0 0 400 112"
          role="img"
          aria-label="TCP 拥塞窗口随轮次变化曲线"
          className="mt-2 h-[104px] w-full text-text"
        >
          <line x1="24" y1="96" x2="376" y2="96" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1" />
          <polyline
            fill="none"
            stroke="var(--color-studio-pine)"
            strokeWidth="2.2"
            strokeLinejoin="round"
            points={poly}
          />
          {tcpPoints.map(p => {
            const x = 24 + ((p.rtt - 1) / 9) * 352;
            const y = 96 - (p.cwnd / maxY) * 76;
            const isDrop = p.rtt === 6;
            return (
              <g key={p.rtt}>
                <circle
                  cx={x}
                  cy={y}
                  r={isDrop ? 4.5 : 2.8}
                  fill={isDrop ? "var(--color-vermilion)" : "var(--color-studio-pine)"}
                />
                <text x={x} y={y - 7} textAnchor="middle" fontSize="9.5" fill="currentColor" opacity="0.82">
                  {p.cwnd}
                </text>
              </g>
            );
          })}
        </svg>
        {!compact ? (
          <p className="mt-1 text-cap leading-relaxed text-text-2">
            {tcpEvent === "dupack"
              ? "收到 3 个重复 ACK 表示轻度拥塞：ssthresh 减半，cwnd 进入快恢复（ssthresh + 3），不回退至 1。"
              : "RTO 超时意味着网络重度拥塞：ssthresh 减半的同时 cwnd 直接清回 1，重新慢启动。"}
          </p>
        ) : null}
      </div>
    );
  }

  // 2a. CS 408 Linked Stack Pointer Alias & UAF Probe (strictly for linked_stack_push / linked_stack_pop!)
  if (node.id === "408.ds.linked_stack_push" || node.id === "408.ds.linked_stack_pop") {
    const isPush = node.id === "408.ds.linked_stack_push";
    return (
      <div
        data-testid="probe-cs408-linked-stack"
        data-probe-family="408_linked_stack"
        className="v19-well p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            {isPush
              ? "408 链栈头插指针顺序演示 · 对比正常入栈与自环断链"
              : "408 链栈出栈防 UAF 演示 · 对比安全释放与悬空读取"}
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {(
              [
                { id: "safe", label: "正确顺序" },
                { id: "broken", label: isPush ? "写反顺序（断链）" : "先 free 再读（UAF）" },
              ] as const
            ).map(item => (
              <button
                key={item.id}
                type="button"
                data-testid={`linked-stack-order-${item.id}`}
                onClick={() => setLinkedOrder(item.id)}
                className={`min-h-7 rounded-pill px-2.5 text-cap font-medium transition-colors ${
                  linkedOrder === item.id
                    ? item.id === "broken"
                      ? "bg-vermilion-soft font-semibold text-vermilion"
                      : "bg-studio-pine text-studio-on-pine"
                    : "text-text-2 hover:text-text"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <pre className="mt-2.5 overflow-x-auto rounded-md bg-studio-paper px-3 py-2 font-mono text-cap leading-relaxed text-text">
          <code>
            {isPush
              ? linkedOrder === "safe"
                ? "s->next = top;   // 1. 新节点先接住旧栈顶\ntop = s;         // 2. 再挪动 top，整条旧链完整保留"
                : "top = s;         // 1. top 立刻指向 s（别名覆盖！）\ns->next = top;   // 2. s->next 指向自己形成自环，旧链永久泄漏"
              : linkedOrder === "safe"
                ? "if (top == NULL) return false;\nNode *p = top; *out = p->val;\ntop = p->next;   // 先挪栈顶\nfree(p);         // 最后安全释放，零 UAF"
                : "Node *p = top;\nfree(p);         // 堆块已标记 FREED！\ntop = p->next;   // 释放后使用（Use-After-Free）未定义行为"}
          </code>
        </pre>
        <p
          className={`mt-2 text-cap font-medium ${
            linkedOrder === "safe" ? "text-verified" : "text-vermilion"
          }`}
        >
          {isPush
            ? linkedOrder === "safe"
              ? "内存图：top → [s] → [旧顶] → [底] → NULL（指针合法，零内存泄漏）"
              : "内存故障：top → [s] ↺ [s]（自环死循环）；原 [旧顶] → [底] 彻底失联！"
            : linkedOrder === "safe"
              ? "内存图：已安全取出 *out，top 指向原次顶，旧节点 p 已释放且不再被解引用。"
              : "内存故障：在 free(p) 之后读取 p->next 触发 Use-After-Free（悬空指针解引用）！"}
        </p>
      </div>
    );
  }

  // 2b. Math Derivative Definition / Product Rule / Quotient Rule Probe (NEVER leaks L'Hôpital!)
  if (node.id === "math.calc.deriv_def") {
    const h = Math.pow(10, -derivStepPow);
    const rightSlope = derivFn === "abs" ? 1 : Number(((h * h) / h).toFixed(4));
    const leftSlope = derivFn === "abs" ? -1 : Number((((-h) * (-h)) / -h).toFixed(4));
    return (
      <div
        data-testid="probe-math-deriv-def"
        data-probe-family="math_deriv_def"
        className="v19-well p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            导数定义左右差商演示 · 缩小 h 看左右斜率是否汇合
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {(
              [
                { id: "abs", label: "尖角 f(x)=|x|" },
                { id: "sq", label: "光滑 f(x)=x²" },
              ] as const
            ).map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setDerivFn(item.id)}
                className={`min-h-7 rounded-pill px-2.5 text-cap font-medium ${
                  derivFn === item.id ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:text-text"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-cap text-text-2">
          <span>步长 h：</span>
          {([1, 2, 3, 4] as const).map(p => (
            <button
              key={p}
              type="button"
              onClick={() => setDerivStepPow(p)}
              className={`min-h-7 rounded-pill px-2 font-mono text-cap tabular-nums ${
                derivStepPow === p ? "bg-studio-pine font-semibold text-studio-on-pine" : "bg-studio-paper text-text-2"
              }`}
            >
              10⁻{p}
            </button>
          ))}
        </div>
        <div className="mt-2.5 grid gap-2 font-mono text-cap tabular-nums sm:grid-cols-2">
          <div className="rounded-md bg-studio-paper px-3 py-2 text-text">
            左差商 (x₀ − h)：<strong className="text-studio-pine">{leftSlope}</strong>
          </div>
          <div className="rounded-md bg-studio-paper px-3 py-2 text-text">
            右差商 (x₀ + h)：<strong className="text-studio-pine">{rightSlope}</strong>
          </div>
        </div>
        <p className={`mt-2 text-cap font-medium ${derivFn === "abs" ? "text-vermilion" : "text-verified"}`}>
          {derivFn === "abs"
            ? "无论 h 缩到多小，左导数恒为 −1、右导数恒为 +1，左右不等 ⇒ 在 x = 0 处连续但不可导。"
            : `随 h = 10⁻${derivStepPow} → 0，左右差商均趋近 0，左右导数相等 ⇒ 在 x = 0 处可导且 f′(0) = 0。`}
        </p>
      </div>
    );
  }

  if (node.id === "math.calc.product_rule" || node.id === "math.calc.quotient_rule") {
    const isProduct = node.id === "math.calc.product_rule";
    return (
      <div
        data-testid="probe-math-deriv-rules"
        data-probe-family="math_deriv_rules"
        className="v19-well p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            {isProduct ? "乘积求导法则对照 · 为什么绝不是 u′·v′" : "商的求导法则对照 · 严禁拿洛必达求导"}
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {(
              [
                { id: "correct", label: isProduct ? "正确：u′v + uv′" : "正确：(u′v − uv′)/v²" },
                { id: "wrong", label: isProduct ? "误算：u′·v′" : "误算：u′/v′" },
              ] as const
            ).map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setRuleCompare(item.id)}
                className={`min-h-7 rounded-pill px-2.5 text-cap font-medium ${
                  ruleCompare === item.id
                    ? item.id === "wrong"
                      ? "bg-vermilion-soft font-semibold text-vermilion"
                      : "bg-studio-pine text-studio-on-pine"
                    : "text-text-2 hover:text-text"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-2 font-mono text-cap text-text">
          {isProduct
            ? "取 u(x) = x², v(x) = x³（乘积 = x⁵，真导数在 x=1 处等于 5）"
            : "取 u(x) = x, v(x) = x + 1（在 x=1 处真导数 = 1/(1+1)² = 1/4）"}
        </p>
        <p className={`mt-2 text-cap font-medium ${ruleCompare === "correct" ? "text-verified" : "text-vermilion"}`}>
          {isProduct
            ? ruleCompare === "correct"
              ? "u′v + uv′ = (2x)(x³) + (x²)(3x²) = 5x⁴ → 在 x = 1 处得 5（与 (x⁵)′ 完全一致！）"
              : "u′·v′ = (2x)(3x²) = 6x³ → 在 x = 1 处得 6 ≠ 5（直接错掉！）"
            : ruleCompare === "correct"
              ? "(u′v − uv′)/v² = [1·(x+1) − x·1]/(x+1)² = 1/(x+1)² → 在 x = 1 处得 1/4（正确！）"
              : "u′/v′ = 1 / 1 = 1 ≠ 1/4（上下各自求导只用于 0/0 极限的洛必达，求导数必错！）"}
        </p>
      </div>
    );
  }

  // 2. CS 408 Sequential Stack Pointer + 3-1-2 Sequence Probe (strictly 408.ds.stack)
  if (node.id.startsWith("408.ds.")) {
    const seq = stackPreset === "valid" ? [2, 3, 1, 4] : [3, 1, 2, 4];
    const verdict = validatePopSequence(seq);
    return (
      <div data-testid="probe-cs408-stack" data-probe-family="408_stack" className="v19-well p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            408 顺序栈互动演示 · 点按钮看栈顶指针变化
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {([-1, 0] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setStackTopInit(t)}
                className={`min-h-7 rounded-pill px-2.5 font-mono text-cap font-medium ${
                  stackTopInit === t ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:text-text"
                }`}
              >
                top={t}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-2 font-mono text-cap text-text">
          {stackTopInit === -1
            ? "压栈：S[++top] = x · 栈空：top == -1 · 栈满：top == MAX - 1"
            : "压栈：S[top++] = x · 栈空：top == 0 · 栈满：top == MAX"}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setStackPreset("bad312")}
            className={`rounded-pill px-3 py-1 font-mono text-cap ${
              stackPreset === "bad312" ? "bg-vermilion-soft font-semibold text-vermilion" : "bg-studio-paper text-text-2"
            }`}
          >
            测非法序 3,1,2,4
          </button>
          <button
            type="button"
            onClick={() => setStackPreset("valid")}
            className={`rounded-pill px-3 py-1 font-mono text-cap ${
              stackPreset === "valid" ? "bg-verified-soft font-semibold text-verified" : "bg-studio-paper text-text-2"
            }`}
          >
            测合法序 2,3,1,4
          </button>
          <span className={`text-cap font-medium ${verdict.ok ? "text-verified" : "text-vermilion"}`}>
            {verdict.reason}
          </span>
        </div>
      </div>
    );
  }

  // 3. CS 408 VM / TLB / Belady Anomaly 3⇄4 Frame Probe
  if (node.id === "408.os.belady" || node.id === "408.os.tlb_lru" || node.id === "408.os.mem" || node.linkedSubject === "cs408_pages") {
    const anomaly = beladyFrames === 4;
    const step7Fifo = fifoSim.trace[6]!;
    return (
      <div data-testid="probe-cs408-pages" data-probe-family="cs408_pages" className="v19-well p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            408 虚存页框互动演示 · 切 3 帧 / 4 帧亲眼看 Belady 异常
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {([3, 4] as const).map(n => (
              <button
                key={n}
                type="button"
                data-testid={`belady-frame-${n}`}
                onClick={() => setBeladyFrames(n)}
                className={`min-h-7 rounded-pill px-3 text-cap font-semibold transition-colors ${
                  beladyFrames === n ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:text-text"
                }`}
              >
                {n} 个物理帧
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-md bg-studio-paper/75 px-3.5 py-2.5">
            <p className="text-cap text-text-3">FIFO（不满足栈包含性质）</p>
            <p className="mt-0.5 font-mono text-read font-semibold tabular-nums text-text">
              缺页 {fifoSim.faults} 次
              {anomaly ? <span className="ml-2 text-cap font-semibold text-vermilion">↑ 增帧反多缺页</span> : null}
            </p>
            <p className="mt-1 font-mono text-cap text-text-3">
              第 7 步访页 5 后驻留集：{`{${step7Fifo.resident.join(",")}}`}
            </p>
          </div>
          <div className="rounded-md bg-studio-paper/75 px-3.5 py-2.5">
            <p className="text-cap text-text-3">LRU（严格满足 M(3) ⊆ M(4)）</p>
            <p className="mt-0.5 font-mono text-read font-semibold tabular-nums text-verified">
              缺页 {lruSim.faults} 次 {anomaly ? "↓ 稳定下降" : ""}
            </p>
            <p className="mt-1 font-mono text-cap text-text-3">
              首次访空 TLB 有效页 ⇒ walk（非 hit、非 fault）
            </p>
          </div>
        </div>
      </div>
    );
  }

  // 4. Math LF2 L'Hopital Non-0/0 Trap & Oscillatory Counterexample Probe
  if (node.id === "math.calc.lhopital" || node.linkedSubject === "math_lf2") {
    return (
      <div data-testid="probe-math-lf2" data-probe-family="math_lf2" className="v19-well p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            高数洛必达边界互动演示 · 两个最常踩坑的反例对比
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {(
              [
                { id: "trap", label: "非 0/0 误用陷阱" },
                { id: "oscillate", label: "导数比震荡反例" },
              ] as const
            ).map(item => (
              <button
                key={item.id}
                type="button"
                data-testid={`lhopital-case-${item.id}`}
                onClick={() => setLhopitalCase(item.id)}
                className={`min-h-7 rounded-pill px-2.5 text-cap font-medium transition-colors ${
                  lhopitalCase === item.id ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:text-text"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        {lhopitalCase === "trap" ? (
          <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-md bg-studio-paper/75 px-3.5 py-2.5">
              <p className="text-cap font-semibold text-verified">直接代入定型（正确）</p>
              <p className="mt-1 font-mono text-ui text-text">lim(x→0) (1+2x)/(2+x) = 1/2</p>
              <p className="mt-1 text-cap text-text-2">分子趋 1、分母趋 2 ≠ 0，根本不是未定式。</p>
            </div>
            <div className="rounded-md bg-studio-paper/75 px-3.5 py-2.5">
              <p className="text-cap font-semibold text-vermilion">盲目上下求导（错解）</p>
              <p className="mt-1 font-mono text-ui text-vermilion">(1+2x)′ / (2+x)′ = 2/1 = 2 ✗</p>
              <p className="mt-1 text-cap text-text-2">漏掉 0/0 前提核对，直接算差 4 倍。</p>
            </div>
          </div>
        ) : (
          <div className="mt-2.5 space-y-1.5 rounded-md bg-studio-paper/75 px-3.5 py-2.5">
            <p className="font-mono text-ui text-text">
              lim(x→0) [ x² · sin(1/x) ] / sin(x) = 0（夹逼法一眼立得）
            </p>
            <p className="text-cap leading-relaxed text-text-2">
              上下求导后分子出现 <span className="font-mono text-vermilion">−cos(1/x)</span> 剧烈震荡、导数比极限不存在——这说明<strong>洛必达是充分非必要条件</strong>，导数比不存在时立刻退回夹逼/等价无穷小。
            </p>
          </div>
        )}
      </div>
    );
  }

  // 5. Math LF3 Radical Conjugate Rationalization Coefficient Probe
  if (node.id === "math.calc.radical" || node.linkedSubject === "math_lf3") {
    const numLimit = `${radicalK}/4`;
    return (
      <div data-testid="probe-math-lf3" data-probe-family="math_lf3" className="v19-well p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            根式共轭化简互动演示 · 调系数 k 看分子分母怎么消掉
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-studio-paper p-0.5">
            {([1, 2, 3, 4] as const).map(k => (
              <button
                key={k}
                type="button"
                data-testid={`radical-k-${k}`}
                onClick={() => setRadicalK(k)}
                className={`min-h-7 rounded-pill px-2.5 font-mono text-cap font-semibold ${
                  radicalK === k ? "bg-studio-pine text-studio-on-pine" : "text-text-2 hover:text-text"
                }`}
              >
                k={k}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2.5 space-y-1.5 font-mono text-ui tabular-nums text-text">
          <p>
            lim(x→0) (√({radicalK}x + 4) − 2) / x = lim(x→0) ({radicalK}x) / [ x·(√({radicalK}x + 4) + 2) ]
          </p>
          <p className="text-studio-pine">
            约去零因子 x 后代入 x = 0 ⇒ {radicalK} / (2 + 2) = <strong>{numLimit}</strong>（漏掉系数 k 会错成 1/4）
          </p>
        </div>
      </div>
    );
  }

  // 6. Math LF1 Punctured Neighborhood Limit Probe (ONLY for LF1 / limits / epsilon-delta!)
  const delta = Math.pow(10, -deltaPow);
  const xVal = 3 + delta;
  const fVal = (xVal * xVal - xVal - 6) / (xVal - 3);
  return (
    <div data-testid="probe-math-lf1" data-probe-family="math_lf1" className="v19-well p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-cap font-semibold text-studio-pine">
          去心邻域互动演示 · 把 δ 调小，感受 x 无限逼近 3 但不等于 3
        </span>
        <span className="font-mono text-cap tabular-nums text-text-2">δ = 10⁻{deltaPow}</span>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="调节去心邻域逼近距离">
        <span className="mr-1 text-cap text-text-3">逼近步长：</span>
        {([1, 2, 3, 4, 5] as const).map(pow => (
          <button
            key={pow}
            type="button"
            onClick={() => setDeltaPow(pow)}
            className={`min-h-8 rounded-pill px-2.5 font-mono text-cap tabular-nums transition-colors ${
              deltaPow === pow
                ? "bg-studio-pine font-semibold text-studio-on-pine"
                : "bg-studio-paper text-text-2 hover:text-text"
            }`}
          >
            10⁻{pow}
          </button>
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-ui tabular-nums">
        <span className="text-text-2">x = {xVal.toFixed(deltaPow)} ≠ 3</span>
        <span className="font-semibold text-studio-pine">
          (x² − x − 6)/(x − 3) = {fVal.toFixed(deltaPow)} → 5
        </span>
      </div>
    </div>
  );
}
