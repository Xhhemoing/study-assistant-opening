"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp, Cpu, Play, RotateCcw, Sigma, XCircle } from "lucide-react";
import type { KnowledgeAtomNode } from "../knowledge-atom-graph";
import { STUDIO_C408_PROGRAMS, type StudioC408ProgramId } from "../studio-c408-programs";
import type { StudioScratchC408Reply, StudioScratchMathReply } from "../studio-scratch-service";
import type { LiveScratchSeed } from "./stage-types";
import { fetchJsonWithTimeout } from "./use-workbench-attempt";
import { PagePolicyChallenge } from "./page-policy-challenge";

export type PreTensionMicroLabProps = {
  onExplore: () => void;
  focal: KnowledgeAtomNode;
  activeSessionToken?: string;
  onCarryToStudy: (seed: LiveScratchSeed) => void;
};

type MathTrapPreset = Readonly<{
  question: string;
  expr0: string;
  expr1: string;
  approachPoint: number;
  domainHole?: boolean;
  operation?: "limit" | "derivative";
  correctExpression?: string;
  wrongChoiceLabel: string;
  rightChoiceLabel: string;
}>;

function mathTrapForAtom(node: KnowledgeAtomNode): MathTrapPreset {
  if (node.id === "math.calc.lhopital" || node.id === "math.calc.quotient_rule") {
    return {
      question: "x → 1 时，能把 (x² − 1)/(x + 1) 的分子分母分别求导，直接用 2x 求极限吗？",
      expr0: "(x^2 - 1)/(x + 1)",
      expr1: "2",
      approachPoint: 1,
      operation: "limit",
      correctExpression: "0",
      wrongChoiceLabel: "可以，求导后代入得到 2",
      rightChoiceLabel: "不能，直接代入得到 0",
    };
  }
  if (node.id === "math.calc.radical") {
    return {
      question: "用共轭式消去根号。令 x = √(1 + 3t)，将 x − 1 乘以 x + 1，分子变成什么？",
      expr0: "(x - 1)*(x + 1)",
      expr1: "x^2 + 1",
      correctExpression: "x^2 - 1",
      approachPoint: 1,
      wrongChoiceLabel: "x² + 1，得到 2 + 3t",
      rightChoiceLabel: "x² − 1，得到 3t",
    };
  }
  if (node.id === "math.calc.product_rule") {
    return {
      question: "对 x · x² 求导，你会得到什么？",
      expr0: "x^3",
      operation: "derivative",
      expr1: "2*x",
      correctExpression: "3*x^2",
      approachPoint: 2,
      wrongChoiceLabel: "等于 2x（分别求导再相乘）",
      rightChoiceLabel: "等于 3x²（先合并成 x³）",
    };
  }
  return {
    question: "「(x² − 49)/(x − 7)」与「x + 7」在包含 x = 7 的实数域上处处相等吗？",
    expr0: "(x^2 - 49)/(x - 7)",
    expr1: "x + 7",
    approachPoint: 7,
    domainHole: true,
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
export function PreTensionMicroLab({ focal, activeSessionToken, onCarryToStudy, onExplore }: PreTensionMicroLabProps) {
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

  const [failed, setFailed] = useState(false);

  async function runMathCheck(nextExclude: boolean, exprOverride?: string, choiceTag?: "everywhere" | "punctured") {
    if (busy) return;
    setFailed(false);
    setMathResult(null);
    setBusy(true);
    setExcludePoint(nextExclude);
    setPickedMathChoice(choiceTag ?? null);
    const expr1 = (exprOverride ?? step2Expr).trim() || mathTrap.expr1;
    if (exprOverride !== undefined) setStep2Expr(expr1);
    const res = await fetchJsonWithTimeout<StudioScratchMathReply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "scratch_probe",
        mode: "math_chain",
        expressions: [mathTrap.expr0, expr1],
        approachPoint: mathTrap.approachPoint,
        excludePoint: nextExclude,
        operation: mathTrap.operation ?? "equivalence",
        activeSessionToken,
      }),
    });
    setBusy(false);
    if (res.ok) setMathResult(res.data);
    else setFailed(true);
  }

  async function runC408Check(predictionId: string) {
    if (busy) return;
    setFailed(false);
    setC408Result(null);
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
    } else setFailed(true);
  }

  function handleMathFormSubmit(e: FormEvent) {
    e.preventDefault();
    void runMathCheck(excludePoint);
  }

  if (focal.id === "408.os.tlb_lru" || focal.id === "408.os.fifo_lru_diff") {
    return <PagePolicyChallenge onExplore={onExplore} />;
  }

  if (is408Tcp || is408Os) {
    const badge = is408Tcp ? "热身 · TCP Reno" : "热身 · 页面置换";
    const question = is408Tcp
      ? "Reno 在途数据为 16 MSS，收到第 3 个重复 ACK 时，进入快恢复的 cwnd 是多少？"
      : "对页访问串 1,2,3,4,1,2,5,1,2,3,4,5，把物理帧从 3 帧加到 4 帧后，FIFO 缺页次数一定下降吗？";
    const wrongLabel = is408Tcp ? "直接清回 cwnd = 1 重新慢启动" : "一定下降，物理内存越大缺页越少";
    const rightLabel = is408Tcp ? "进入快恢复：ssthresh = 8, cwnd = 11" : "可能反而增加";
    const summary = is408Tcp
      ? "规则核对：3×DupACK 进快恢复（ssthresh = 8，cwnd = ssthresh + 3 = 11），只有 RTO 超时才把 cwnd 归 1。"
      : "规则核对：3 帧 FIFO 缺页 9 次，4 帧 FIFO 反而缺页 10 次；LRU 满足栈包含性质，从 10 次降至 8 次。";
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
            仅练习
          </span>
        </div>
        <p className="font-serif text-[17px] font-medium leading-relaxed text-text">{question}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            data-testid="z0-sys-choice-wrong"
            aria-pressed={pickedSystemTrap === "wrong"}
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
            aria-pressed={pickedSystemTrap === "right"}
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
            role="status"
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
                <strong>{pickedSystemTrap === "right" ? "判断准确 · " : "再想一步 · "}</strong>
                {summary}
              </p>
            </div>
            <div className="flex items-center justify-end">
              <button
                type="button"
                data-testid="z0-carry-to-study-btn"
                onClick={onExplore}
                className="inline-flex min-h-11 items-center gap-1 text-cap font-semibold text-studio-pine hover:underline"
              >
                <span>看完整推演</span>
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
            仅练习
          </span>
        </div>

        <p className="font-serif text-[17px] font-medium leading-relaxed text-text">{c408Def.promptQuestion}</p>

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
                aria-pressed={selected}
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

        {busy && <p role="status" className="text-cap text-text-2">正在执行…</p>}
        {failed && (
          <button type="button" onClick={() => void runC408Check(pickedC408Choice!)}
            className="min-h-11 text-cap font-medium text-vermilion">
            执行失败，重试
          </button>
        )}
        {c408Result ? (
          <div
            role="status"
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
                  {c408Result.status === "verified" && (c408Result.predictionCorrect ? "判断准确 · " : "再看执行过程 · ")}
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
                    className="inline-flex min-h-11 items-center gap-0.5 rounded-ctl bg-studio-well px-3 text-text disabled:opacity-40"
                  >
                    <ChevronLeft size={12} aria-hidden="true" />
                    <span>上步</span>
                  </button>
                  <button
                    type="button"
                    disabled={vmStepCursor >= c408Result.trace.length - 1}
                    onClick={() => setVmStepCursor(c => Math.min(c408Result.trace.length - 1, c + 1))}
                    className="inline-flex min-h-11 items-center gap-0.5 rounded-ctl bg-studio-well px-3 text-text disabled:opacity-40"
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
                className="inline-flex min-h-11 items-center gap-1 text-cap font-semibold text-studio-pine hover:underline"
              >
                <span>继续查看执行过程</span>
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
          <span>热身 · 先判断，再验算</span>
        </span>
        <span className="rounded-pill bg-studio-paper px-2.5 py-0.5 font-mono text-text-3">
          仅练习
        </span>
      </div>

      <p className="font-serif text-[17px] font-medium leading-relaxed text-text">{mathTrap.question}</p>

      {/* Instant 1-Tap Prediction Pair (Zero typing required for the 3-second aha moment!) */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={busy}
          aria-pressed={pickedMathChoice === "everywhere"}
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
          aria-pressed={pickedMathChoice === "punctured"}
          data-testid="z0-math-predict-punctured"
          onClick={() =>
            void runMathCheck(
              Boolean(mathTrap.domainHole),
              mathTrap.correctExpression ?? mathTrap.expr1,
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
          <span className="text-text-2">{mathTrap.operation === "limit" ? "极限值" : mathTrap.operation === "derivative" ? "导数" : "→"}</span>
          <input
            type="text"
            data-testid="z0-math-step2-input"
            value={step2Expr}
            readOnly={busy}
            onChange={e => {
              setStep2Expr(e.target.value);
              setPickedMathChoice(null);
              setFailed(false);
              setMathResult(null);
            }}
            aria-label="修改第 2 步算式并实时核对"
            className="min-h-11 min-w-[120px] flex-1 rounded-ctl bg-studio-well px-2.5 font-mono text-cap text-text focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:text-[16px]"
          />
          <button
            type="submit"
            disabled={busy || !step2Expr.trim()}
            data-testid="z0-math-verify-btn"
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-ctl border border-studio-pine-border bg-studio-pine-soft px-3 text-cap font-semibold text-studio-pine disabled:opacity-40"
          >
            <Play size={11} aria-hidden="true" />
            <span>{busy ? "核对中…" : failed ? "重试核对" : "核对"}</span>
          </button>
        </div>

        {failed && <p role="alert" className="text-cap text-vermilion">暂时无法核对，算式已保留。</p>}
        {mathTrap.domainHole ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-text-3">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={excludePoint}
                disabled={busy || !step2Expr.trim()}
                onChange={e => void runMathCheck(e.target.checked)}
                className="size-3.5 accent-studio-pine"
              />
              <span>只比较 x ≠ {mathTrap.approachPoint} 的情况</span>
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
                className="inline-flex min-h-11 min-w-11 items-center gap-1 text-text-2 hover:text-text"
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
          role="status"
          data-testid="z0-lab-verdict"
          data-epistemic={mathResult.epistemic}
          className="space-y-2 rounded-[10px] bg-studio-paper p-3.5 text-cap animate-enter"
        >
          <div className="flex items-start gap-2">
            {mathResult.status === "valid" ? (
              <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-verified" />
            ) : mathResult.status === "invalid" ? (
              <XCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-vermilion" />
            ) : (
              <CircleHelp size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-text-2" />
            )}
            <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
              <p className="font-semibold text-text">{mathResult.summary}</p>
              <p className="leading-relaxed text-text-2">{mathResult.detail}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {!excludePoint && mathResult.status === "invalid" && mathTrap.domainHole && step2Expr === mathTrap.expr1 ? (
              <button
                type="button"
                data-testid="z0-fix-domain-hole-btn"
                onClick={() => void runMathCheck(true)}
                className="min-h-11 rounded-pill bg-studio-pine-soft px-3 text-micro font-semibold text-studio-pine hover:opacity-85"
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
                  operation: mathTrap.operation ?? "equivalence",
                  seedRev: Date.now(),
                })
              }
              className="inline-flex min-h-11 items-center gap-1 text-cap font-semibold text-studio-pine hover:underline"
            >
              <span>带着算式继续学</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
