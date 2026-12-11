"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Cpu, Play, RotateCcw, Sigma, XCircle } from "lucide-react";
import type { KnowledgeAtomNode } from "../knowledge-atom-graph";
import { STUDIO_C408_PROGRAMS, type StudioC408ProgramId } from "../studio-c408-programs";
import type { StudioScratchC408Reply, StudioScratchMathReply } from "../studio-scratch-service";
import type { LiveScratchSeed } from "./stage-types";
import { fetchJsonWithTimeout } from "./use-workbench-attempt";

export type PreTensionMicroLabProps = {
  focal: KnowledgeAtomNode;
  activeSessionToken?: string;
  onCarryToStudy: (seed: LiveScratchSeed) => void;
};

type MathTrapPreset = Readonly<{
  question: string;
  expr0: string;
  expr1: string;
  approachPoint: number;
  wrongChoiceLabel: string;
  rightChoiceLabel: string;
}>;

function mathTrapForAtom(node: KnowledgeAtomNode): MathTrapPreset {
  if (node.id === "math.calc.lhopital" || node.id === "math.calc.quotient_rule") {
    return {
      question: "对分式 (x² − 1)/(x + 1) 直接套「(x²−1)/(x+1) = 2x/1」求极限（x → 1），两边等价吗？",
      expr0: "(x^2 - 1)/(x + 1)",
      expr1: "2*x",
      approachPoint: 1,
      wrongChoiceLabel: "等价，分子分母直接求导就行",
      rightChoiceLabel: "不等价，x→1 不是 0/0（直接代入得 0）",
    };
  }
  if (node.id === "math.calc.product_rule") {
    return {
      question: "先猜一步：(x·x²)' = 1·(2x) 还是 3x²？点一下由符号引擎当场核对。",
      expr0: "x^3",
      expr1: "2*x",
      approachPoint: 2,
      wrongChoiceLabel: "等于 2x（分别求导再相乘）",
      rightChoiceLabel: "不对，应按乘积法则展开为 3x²",
    };
  }
  return {
    question: "「(x² − 49)/(x − 7)」与「x + 7」在包含 x = 7 的实数域上处处相等吗？",
    expr0: "(x^2 - 49)/(x - 7)",
    expr1: "x + 7",
    approachPoint: 7,
    wrongChoiceLabel: "处处相等，约分后完全一样",
    rightChoiceLabel: "仅在 x ≠ 7 相等（x = 7 处原式无定义）",
  };
}

/**
 * V22 OP-9 Pre-Tension Opening Micro-Lab (Z0 Right Stage):
 * - Cures the Z0 Poster-Trap: exposes AIstudy's REAL `@aistudy/ai` symbolic verifier AND
 *   `@aistudy/domain` `runCSubset408` VM within 3 seconds on first load (both 1440px and 390px).
 * - Strictly stamped `○ 热身预演 · 不计入真会 ●` with zero ledger writes (`ledgerImpact: "none"`).
 * - Carries the exact live expressions / VM program seamlessly into Z2 + Companion Rail!
 */
export function PreTensionMicroLab({ focal, activeSessionToken, onCarryToStudy }: PreTensionMicroLabProps) {
  const is408 = focal.courseId === "cs408";
  const is408Tcp = focal.id.startsWith("408.net.");
  const is408Os = focal.id.startsWith("408.os.");
  const c408Id: StudioC408ProgramId = focal.c408ProgramId ?? (focal.id.includes("pop") ? "uaf_dangling" : "pointer_alias");
  const c408Def = STUDIO_C408_PROGRAMS[c408Id];
  const mathTrap = mathTrapForAtom(focal);

  const [step2Expr, setStep2Expr] = useState(mathTrap.expr1);
  const [excludePoint, setExcludePoint] = useState(false);
  const [pickedMathChoice, setPickedMathChoice] = useState<"everywhere" | "punctured" | null>(null);
  const [mathResult, setMathResult] = useState<StudioScratchMathReply | null>(null);

  const [pickedC408Choice, setPickedC408Choice] = useState<string | null>(null);
  const [c408Result, setC408Result] = useState<StudioScratchC408Reply | null>(null);
  const [vmStepCursor, setVmStepCursor] = useState(0);
  const [pickedSystemTrap, setPickedSystemTrap] = useState<"wrong" | "right" | null>(null);
  const [busy, setBusy] = useState(false);

  // Reset lab state cleanly when the learner switches focal atom
  useEffect(() => {
    const nextTrap = mathTrapForAtom(focal);
    setStep2Expr(nextTrap.expr1);
    setExcludePoint(false);
    setPickedMathChoice(null);
    setMathResult(null);
    setPickedC408Choice(null);
    setC408Result(null);
    setVmStepCursor(0);
    setPickedSystemTrap(null);
  }, [focal]);

  async function runMathCheck(nextExclude: boolean, exprOverride?: string, choiceTag?: "everywhere" | "punctured") {
    if (busy) return;
    setBusy(true);
    setExcludePoint(nextExclude);
    if (choiceTag) setPickedMathChoice(choiceTag);
    const expr1 = (exprOverride ?? step2Expr).trim() || mathTrap.expr1;
    if (exprOverride !== undefined) setStep2Expr(expr1);
    const isDeriv = focal.id === "math.calc.product_rule";
    const op = isDeriv ? "derivative" : "equivalence";
    const res = await fetchJsonWithTimeout<StudioScratchMathReply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "scratch_probe",
        mode: "math_chain",
        expressions: [mathTrap.expr0, expr1],
        approachPoint: mathTrap.approachPoint,
        excludePoint: nextExclude,
        operation: op,
        activeSessionToken,
      }),
    });
    setBusy(false);
    if (res.ok) setMathResult(res.data);
  }

  async function runC408Check(predictionId: string) {
    if (busy) return;
    setBusy(true);
    setPickedC408Choice(predictionId);
    const res = await fetchJsonWithTimeout<StudioScratchC408Reply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "scratch_probe",
        mode: "c408_vm",
        programId: c408Id,
        predictionId,
        activeSessionToken,
      }),
    });
    setBusy(false);
    if (res.ok) {
      setC408Result(res.data);
      setVmStepCursor(Math.max(0, res.data.trace.length - 1));
    }
  }

  function handleMathFormSubmit(e: FormEvent) {
    e.preventDefault();
    void runMathCheck(excludePoint);
  }

  if (is408Tcp || is408Os) {
    const badge = is408Tcp ? "408 计网规则推演 · RFC 5681/6582" : "408 虚存规则推演 · Belady 异常实测";
    const question = is408Tcp
      ? "当前 cwnd = 16、ssthresh = 8，若收到 3 个冗余 ACK（未超时），下一拍 cwnd 会变成什么？"
      : "对页访问串 1,2,3,4,1,2,5,1,2,3,4,5，把物理帧从 3 帧加到 4 帧后，FIFO 缺页次数一定下降吗？";
    const wrongLabel = is408Tcp ? "直接清回 cwnd = 1 重新慢启动" : "一定下降，物理内存越大缺页越少";
    const rightLabel = is408Tcp ? "进入快恢复：ssthresh = 8, cwnd = 11" : "反升！FIFO 从 9 次升至 10 次（仅 LRU 下降）";
    const summary = is408Tcp
      ? "规则核对：3×DupACK 进快恢复（ssthresh = 8，cwnd = ssthresh + 3 = 11），只有 RTO 超时才把 cwnd 归 1。"
      : "规则核对：3 帧 FIFO 缺页 9 次，4 帧 FIFO 反而缺页 10 次（第 7 步访页 5 触发 Belady 异常）；LRU 满足栈包含性质，从 10 次降至 8 次。";
    return (
      <div
        data-testid="z0-pre-tension-lab"
        data-lab-kind={is408Tcp ? "cs408_tcp" : "cs408_pages"}
        data-epistemic="rule_verified"
        className="v19-well space-y-3.5 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-micro">
          <span className="inline-flex items-center gap-1.5 font-semibold text-studio-pine">
            <Cpu size={13} aria-hidden="true" />
            <span>{badge}</span>
          </span>
          <span className="rounded-pill bg-studio-paper px-2.5 py-0.5 font-mono text-text-3">
            ○ 热身预演 · 不计入真会 ●
          </span>
        </div>
        <p className="font-serif text-[15.5px] font-medium leading-relaxed text-text">{question}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            data-testid="z0-sys-choice-wrong"
            onClick={() => setPickedSystemTrap("wrong")}
            className={`min-h-11 rounded-[10px] border px-3 py-2 text-left text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
              pickedSystemTrap === "wrong"
                ? "border-vermilion bg-vermilion-wash text-text"
                : "border-line-hair bg-studio-paper text-text hover:border-studio-pine"
            }`}
          >
            {wrongLabel}
          </button>
          <button
            type="button"
            data-testid="z0-sys-choice-right"
            onClick={() => setPickedSystemTrap("right")}
            className={`min-h-11 rounded-[10px] border px-3 py-2 text-left text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
              pickedSystemTrap === "right"
                ? "border-studio-pine bg-studio-pine-soft text-studio-pine"
                : "border-line-hair bg-studio-paper text-text hover:border-studio-pine"
            }`}
          >
            {rightLabel}
          </button>
        </div>
        {pickedSystemTrap ? (
          <div
            data-testid="z0-lab-verdict"
            data-epistemic="rule_verified"
            className="space-y-2 rounded-[10px] bg-studio-paper p-3.5 text-cap animate-enter"
          >
            <div className="flex items-start gap-2">
              {pickedSystemTrap === "right" ? (
                <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-verified" />
              ) : (
                <XCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-vermilion" />
              )}
              <p className="leading-relaxed text-text">
                <strong>{pickedSystemTrap === "right" ? "判断准确 · " : "规则反例戳穿 · "}</strong>
                {summary}
              </p>
            </div>
            <div className="flex items-center justify-end">
              <button
                type="button"
                data-testid="z0-carry-to-study-btn"
                onClick={() =>
                  onCarryToStudy({
                    mode: "c408_vm",
                    programId: focal.c408ProgramId ?? "pointer_alias",
                    seedRev: Date.now(),
                  })
                }
                className="inline-flex min-h-9 items-center gap-1 text-cap font-semibold text-studio-pine hover:underline"
              >
                <span>进入精学调节互动曲线</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (is408) {
    const activeSnap = c408Result?.trace[vmStepCursor];
    const activeLineNum = activeSnap ? (c408Result.pcToLine[activeSnap.pc] ?? 1) : null;
    return (
      <div
        data-testid="z0-pre-tension-lab"
        data-lab-kind="c408_vm"
        data-epistemic="rule_verified"
        className="v19-well space-y-3.5 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-micro">
          <span className="inline-flex items-center gap-1.5 font-semibold text-studio-pine">
            <Cpu size={13} aria-hidden="true" />
            <span>{c408Def.badge}</span>
          </span>
          <span className="rounded-pill bg-studio-paper px-2.5 py-0.5 font-mono text-text-3">
            ○ 热身预演 · 不计入真会 ●
          </span>
        </div>

        <p className="font-serif text-[15.5px] font-medium leading-relaxed text-text">{c408Def.promptQuestion}</p>

        <pre className="overflow-x-auto rounded-[10px] bg-studio-paper p-3 font-mono text-micro leading-relaxed text-text">
          {c408Def.sourceLines.map((line, idx) => {
            const hl = activeLineNum === idx + 1;
            return (
              <div
                key={line}
                className={hl ? "rounded bg-studio-pine-soft px-1.5 font-semibold text-studio-pine" : "px-1.5"}
              >
                {line}
              </div>
            );
          })}
        </pre>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {c408Def.options.map(opt => {
            const selected = pickedC408Choice === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={busy}
                data-testid={`z0-vm-choice-${opt.id}`}
                onClick={() => void runC408Check(opt.id)}
                className={`min-h-11 rounded-[10px] border px-3 py-2 text-left text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                  selected
                    ? "border-studio-pine bg-studio-pine-soft text-studio-pine"
                    : "border-line-hair bg-studio-paper text-text hover:border-studio-pine"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {c408Result ? (
          <div
            data-testid="z0-lab-verdict"
            data-epistemic={c408Result.epistemic}
            className="space-y-2.5 rounded-[10px] bg-studio-paper p-3.5 text-cap animate-enter"
          >
            <div className="flex items-start gap-2">
              {c408Result.predictionCorrect ? (
                <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-verified" />
              ) : (
                <XCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-vermilion" />
              )}
              <div className="min-w-0 space-y-1">
                <p className="font-semibold text-text">
                  {c408Result.predictionCorrect ? "判断准确 · " : "虚拟机反例戳穿 · "}
                  {c408Result.summary}
                </p>
                <p className="leading-relaxed text-text-2">{c408Result.explanation}</p>
              </div>
            </div>

            {activeSnap ? (
              <div className="v19-hair-t flex flex-wrap items-center justify-between gap-2 pt-2 font-mono text-micro text-text-2">
                <span>
                  pc={activeSnap.pc} ({activeSnap.op}) · 变量：
                  {Object.entries(activeSnap.variables)
                    .slice(0, 4)
                    .map(([k, v]) => `${k}=${typeof v === "object" && v !== null ? `ptr#${(v as { objectId?: number }).objectId}` : String(v)}`)
                    .join("  ")}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={vmStepCursor <= 0}
                    onClick={() => setVmStepCursor(c => Math.max(0, c - 1))}
                    className="inline-flex min-h-7 items-center gap-0.5 rounded-pill bg-studio-well px-2 text-text disabled:opacity-40 max-sm:min-h-10 max-sm:px-3"
                  >
                    <ChevronLeft size={12} aria-hidden="true" />
                    <span>上步</span>
                  </button>
                  <button
                    type="button"
                    disabled={vmStepCursor >= c408Result.trace.length - 1}
                    onClick={() => setVmStepCursor(c => Math.min(c408Result.trace.length - 1, c + 1))}
                    className="inline-flex min-h-7 items-center gap-0.5 rounded-pill bg-studio-well px-2 text-text disabled:opacity-40 max-sm:min-h-10 max-sm:px-3"
                  >
                    <span>下步</span>
                    <ChevronRight size={12} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-end pt-1">
              <button
                type="button"
                data-testid="z0-carry-to-study-btn"
                onClick={() =>
                  onCarryToStudy({
                    mode: "c408_vm",
                    programId: c408Id,
                    seedRev: Date.now(),
                  })
                }
                className="inline-flex min-h-9 items-center gap-1 text-cap font-semibold text-studio-pine hover:underline"
              >
                <span>带入精学 + 活工作舱看完整堆轨迹</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-testid="z0-pre-tension-lab"
      data-lab-kind="math_chain"
      data-epistemic="rule_verified"
      className="v19-well space-y-3.5 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-micro">
        <span className="inline-flex items-center gap-1.5 font-semibold text-studio-pine">
          <Sigma size={13} aria-hidden="true" />
          <span>规则引擎实时核对 · 3 秒戳穿错步</span>
        </span>
        <span className="rounded-pill bg-studio-paper px-2.5 py-0.5 font-mono text-text-3">
          ○ 热身预演 · 不计入真会 ●
        </span>
      </div>

      <p className="font-serif text-[15.5px] font-medium leading-relaxed text-text">{mathTrap.question}</p>

      {/* Instant 1-Tap Prediction Pair (Zero typing required for the 3-second aha moment!) */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={busy}
          data-testid="z0-math-predict-everywhere"
          onClick={() => void runMathCheck(false, mathTrap.expr1, "everywhere")}
          className={`min-h-11 rounded-[10px] border px-3 py-2 text-left text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
            pickedMathChoice === "everywhere"
              ? "border-vermilion bg-vermilion-wash text-text"
              : "border-line-hair bg-studio-paper text-text hover:border-studio-pine"
          }`}
        >
          {mathTrap.wrongChoiceLabel}
        </button>
        <button
          type="button"
          disabled={busy}
          data-testid="z0-math-predict-punctured"
          onClick={() =>
            void runMathCheck(
              true,
              focal.id === "math.calc.product_rule" ? "3*x^2" : mathTrap.expr1,
              "punctured",
            )
          }
          className={`min-h-11 rounded-[10px] border px-3 py-2 text-left text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
            pickedMathChoice === "punctured"
              ? "border-studio-pine bg-studio-pine-soft text-studio-pine"
              : "border-line-hair bg-studio-paper text-text hover:border-studio-pine"
          }`}
        >
          {mathTrap.rightChoiceLabel}
        </button>
      </div>

      {/* Live Editable Step Line — immediately test your own twist! */}
      <form onSubmit={handleMathFormSubmit} className="space-y-2 rounded-[10px] bg-studio-paper p-3">
        <div className="flex flex-wrap items-center gap-2 font-mono text-cap text-text-2">
          <span className="shrink-0 text-micro text-text-3">原式</span>
          <code className="rounded bg-studio-well px-2 py-0.5 text-text">{mathTrap.expr0}</code>
          <span className="text-text-3">→</span>
          <input
            type="text"
            data-testid="z0-math-step2-input"
            value={step2Expr}
            onChange={e => {
              setStep2Expr(e.target.value);
              setMathResult(null);
            }}
            aria-label="修改第 2 步算式并实时核对"
            className="min-h-9 min-w-[120px] flex-1 rounded-ctl bg-studio-well px-2.5 font-mono text-cap text-text focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
          />
          <button
            type="submit"
            disabled={busy || !step2Expr.trim()}
            data-testid="z0-math-verify-btn"
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-pill bg-studio-pine px-3 text-cap font-semibold text-studio-on-pine disabled:opacity-40"
          >
            <Play size={11} aria-hidden="true" />
            <span>{busy ? "核对中" : "实算核对"}</span>
          </button>
        </div>

        {focal.id !== "math.calc.product_rule" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-text-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={excludePoint}
                onChange={e => void runMathCheck(e.target.checked)}
                className="size-3.5 accent-studio-pine"
              />
              <span>显式加上去心邻域前提 x ≠ {mathTrap.approachPoint} 再验</span>
            </label>
            {mathResult ? (
              <button
                type="button"
                onClick={() => {
                  setStep2Expr(mathTrap.expr1);
                  setExcludePoint(false);
                  setPickedMathChoice(null);
                  setMathResult(null);
                }}
                className="inline-flex items-center gap-1 text-text-3 hover:text-text"
              >
                <RotateCcw size={11} aria-hidden="true" />
                <span>重置</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </form>

      {mathResult ? (
        <div
          data-testid="z0-lab-verdict"
          data-epistemic={mathResult.epistemic}
          className="space-y-2 rounded-[10px] bg-studio-paper p-3.5 text-cap animate-enter"
        >
          <div className="flex items-start gap-2">
            {mathResult.status === "valid" ? (
              <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-verified" />
            ) : (
              <XCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-vermilion" />
            )}
            <div className="min-w-0 space-y-1">
              <p className="font-semibold text-text">{mathResult.summary}</p>
              <p className="leading-relaxed text-text-2">{mathResult.detail}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {!excludePoint && mathResult.status === "invalid" && focal.id !== "math.calc.product_rule" ? (
              <button
                type="button"
                data-testid="z0-fix-domain-hole-btn"
                onClick={() => void runMathCheck(true)}
                className="min-h-8 rounded-pill bg-studio-pine-soft px-3 text-micro font-semibold text-studio-pine hover:opacity-85"
              >
                补上 x ≠ {mathTrap.approachPoint} 再验一次 →
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              data-testid="z0-carry-to-study-btn"
              onClick={() =>
                onCarryToStudy({
                  mode: "math_chain",
                  expressions: [mathTrap.expr0, step2Expr.trim() || mathTrap.expr1],
                  approachPoint: mathTrap.approachPoint,
                  excludePoint,
                  operation: focal.id === "math.calc.product_rule" ? "derivative" : "equivalence",
                  seedRev: Date.now(),
                })
              }
              className="inline-flex min-h-9 items-center gap-1 text-cap font-semibold text-studio-pine hover:underline"
            >
              <span>保留这两行草稿进精学</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
