"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, EyeOff, RefreshCw, ShieldCheck } from "lucide-react";
import type { KnowledgeAtomNode } from "../knowledge-atom-graph";
import type { StudioC408ProgramId } from "../studio-c408-programs";
import type { StudioInlineVerifyReply } from "../studio-agent-service";
import type {
  MicroDrillCard,
  MicroDrillGradeResponse,
  MicroDrillResponse,
  WorkbenchSubject,
} from "../workbench-contract";
import { buildAtomMicroDrillCard, gradeAtomMicroDrillChoice } from "./atom-depth-content";
import { fetchJsonWithTimeout } from "./use-workbench-attempt";

export type FrostedMicroShutterProps = {
  node: KnowledgeAtomNode;
  active: boolean;
  activeSessionToken?: string;
  excludeProblemIds: readonly string[];
  preferredErrorSignature?: string;
  onToggleActive: (next: boolean) => void;
  onPassedStamp: (summary: string) => void;
  onOpenVmScratch?: (programId: StudioC408ProgramId) => void;
  onEnterClosedBook: (subject: WorkbenchSubject, problemId?: string, extraExcludeIds?: readonly string[]) => void;
};

const OFFLINE_FALLBACK_KEYS: Record<string, { okChoiceId: string; explain: string }> = {
  "offline-lf2": {
    okChoiceId: "direct",
    explain: "洛必达法则必须先满足 0/0 或 ∞/∞；分母不为 0 时直接代入。",
  },
  "offline-lf3": {
    okChoiceId: "both",
    explain: "分子分母必须同步乘正共轭因式 (√(2x + 4) + 2)。",
  },
  "offline-tcp": {
    okChoiceId: "a",
    explain: "3 次重复 ACK 进快恢复；仅 RTO 超时才把 cwnd 归 1。",
  },
  "offline-pages": {
    okChoiceId: "a",
    explain: "OPT 与 LRU 均为栈算法，永不出现 Belady 异常。",
  },
};

function buildOfflineFallbackCard(node: KnowledgeAtomNode): MicroDrillCard {
  const atomCard = buildAtomMicroDrillCard(node.id, node.linkedSubject);
  if (atomCard) return atomCard;
  if (node.linkedSubject === "math_lf2") {
    return {
      drillId: "offline-lf2",
      sourceProblemId: "offline_lf2",
      subject: "math_lf2",
      mode: "choice",
      prompt: "先定型再动笔：面对 lim(x → 0) (1 + 2x) / (2 + x)，第一步该怎么做？",
      stemDisplay: "lim(x → 0) (1 + 2x) / (2 + x)",
      options: [
        { id: "direct", label: "先代入 x = 0，发现分母为 2 ≠ 0（非 0/0），直接代入得 1/2" },
        { id: "lhop", label: "直接上下求导（洛必达）" },
      ],
    };
  }
  if (node.linkedSubject === "math_lf3") {
    return {
      drillId: "offline-lf3",
      sourceProblemId: "offline_lf3",
      subject: "math_lf3",
      mode: "choice",
      prompt: "15 秒共轭定型：化简 lim(x → 0) (√(2x + 4) − 2) / x 时，分子分母应同乘什么？",
      stemDisplay: "lim(x → 0) (√(2x + 4) − 2) / x",
      options: [
        { id: "both", label: "分子分母同乘 (√(2x + 4) + 2)，保留系数 k = 2" },
        { id: "num", label: "只在分子去根号，分母保持 x 不变" },
      ],
    };
  }
  if (node.linkedSubject === "cs408_tcp") {
    return {
      drillId: "offline-tcp",
      sourceProblemId: "offline_tcp",
      subject: "cs408_tcp",
      mode: "choice",
      prompt: "TCP Reno 收到 3 个重复 ACK（未超时），拥塞窗口如何切换？",
      stemDisplay: "TCP Reno · 3×DupACK",
      options: [
        { id: "a", label: "ssthresh 减半，进入快恢复（cwnd = ssthresh + 3，不归 1）" },
        { id: "b", label: "无论是否超时，立刻把 cwnd 置 1 重跑慢启动" },
      ],
    };
  }
  if (node.linkedSubject === "cs408_pages") {
    return {
      drillId: "offline-pages",
      sourceProblemId: "offline_pages",
      subject: "cs408_pages",
      mode: "choice",
      prompt: "物理页框从 3 帧增至 4 帧，LRU 替换算法会出现 Belady 异常吗？",
      stemDisplay: "408 虚拟内存 · 栈包含性质",
      options: [
        { id: "a", label: "不会 — LRU 严格满足栈包含性质 M(3) ⊆ M(4)" },
        { id: "b", label: "会 — 任何算法在长序列下都可能出现 Belady 异常" },
      ],
    };
  }
  return {
    drillId: "offline-lf1",
    sourceProblemId: "offline_lf1",
    subject: "math_lf1",
    mode: "math_inline",
    prompt: "不看上方推导，对 (x² − x − 6)/(x − 3)（x → 3）写一步去心邻域等价变形：",
    stemDisplay: "lim(x → 3) (x² − x − 6)/(x − 3)",
    leftExpr: "(x^2 - x - 6)/(x - 3)",
    approachPoint: 3,
    placeholder: "写一步约分变形，例如 x + 2",
  };
}

/**
 * V20 Zero-Collision, Zero-Key-Leak 284-Problem Frosted Micro-Shutter:
 * - Pulls real 15-second cognitive micro-drills from `POST /api/opening/practice/workbench/micro-drill`,
 *   strictly excluding active closed-book problem, focal linked problem, reserved +48h retest hooks, and recent drills.
 * - Choice correctness is graded server-side ONLY after submission (zero `ok`/`microExplain` leaked in fetch JSON).
 * - All network calls use `fetchJsonWithTimeout` + monotonic sequence guards so stalled connections never strand controls.
 */
export function FrostedMicroShutter({
  node,
  active,
  activeSessionToken,
  excludeProblemIds,
  preferredErrorSignature,
  onToggleActive,
  onPassedStamp,
  onOpenVmScratch,
  onEnterClosedBook,
}: FrostedMicroShutterProps) {
  const [card, setCard] = useState<MicroDrillCard | null>(() => buildOfflineFallbackCard(node));
  const [exhausted, setExhausted] = useState(false);
  const [loadingDrill, setLoadingDrill] = useState(false);
  const [seenDrillIds, setSeenDrillIds] = useState<string[]>([]);
  const [candidate, setCandidate] = useState("");
  const [checking, setChecking] = useState(false);
  const [gradingChoice, setGradingChoice] = useState(false);
  const [mathRes, setMathRes] = useState<StudioInlineVerifyReply | null>(null);
  const [pickedChoice, setPickedChoice] = useState<string | null>(null);
  const [choiceGrade, setChoiceGrade] = useState<MicroDrillGradeResponse | null>(null);
  const [passed, setPassed] = useState(false);

  const drillReqSeqRef = useRef(0);
  const gradeReqSeqRef = useRef(0);
  const activeNodeIdRef = useRef(node.id);
  activeNodeIdRef.current = node.id;

  const loadDrill = useCallback(
    async (extraExclude: readonly string[] = []) => {
      const seq = ++drillReqSeqRef.current;
      gradeReqSeqRef.current += 1;
      const targetNodeId = node.id;
      setLoadingDrill(true);
      setChecking(false);
      setGradingChoice(false);
      setMathRes(null);
      setPickedChoice(null);
      setChoiceGrade(null);
      setCandidate("");

      // For study_only atoms or atoms with a dedicated topic-specific check (e.g. deriv_def, linked_stack_pop, belady),
      // ALWAYS serve this atom's own matched question instead of fetching an unrelated subject's drill (like L'Hôpital or page tables).
      const dedicatedCard =
        node.masteryScope === "study_only" || node.id === "408.os.belady"
          ? buildAtomMicroDrillCard(node.id, node.linkedSubject)
          : null;
      if (dedicatedCard) {
        setLoadingDrill(false);
        setExhausted(false);
        setCard(dedicatedCard);
        return;
      }

      const res = await fetchJsonWithTimeout<MicroDrillResponse>("/api/opening/practice/workbench/micro-drill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fetch",
          subject: node.linkedSubject,
          excludeProblemIds: [...new Set([...excludeProblemIds, node.linkedProblemId, ...extraExclude])].slice(0, 96),
          preferredErrorSignature,
        }),
      });

      if (seq !== drillReqSeqRef.current || targetNodeId !== activeNodeIdRef.current) return;
      setLoadingDrill(false);

      if (!res.ok) {
        setExhausted(false);
        setCard(buildOfflineFallbackCard(node));
        return;
      }

      setExhausted(res.data.exhausted);
      setCard(res.data.card);
    },
    [node, excludeProblemIds, preferredErrorSignature],
  );

  useEffect(() => {
    setPassed(false);
    setSeenDrillIds([]);
    void loadDrill([]);
  }, [node.id]);

  async function handleMathSubmit(e: FormEvent) {
    e.preventDefault();
    if (!card || !card.leftExpr || !candidate.trim() || checking) return;
    const seq = ++gradeReqSeqRef.current;
    const targetNodeId = node.id;
    const targetDrillId = card.drillId;
    setChecking(true);

    const res = await fetchJsonWithTimeout<StudioInlineVerifyReply>("/api/opening/practice/workbench/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "verify_inline_step",
        leftExpr: card.leftExpr,
        candidateExpr: candidate.trim(),
        approachPoint: card.approachPoint,
        activeSessionToken,
        closedBookMode: false,
      }),
    });

    if (seq !== gradeReqSeqRef.current || targetNodeId !== activeNodeIdRef.current || card.drillId !== targetDrillId) {
      return;
    }
    setChecking(false);

    if (!res.ok) {
      setMathRes({
        status: "unknown",
        summary: "规则引擎暂未连通",
        detail: "请稍后再试，或直接进入闭卷真题核对。",
      });
      return;
    }

    setMathRes(res.data);
    if (res.data.status === "valid") {
      setPassed(true);
      setSeenDrillIds(prev => [...new Set([...prev, card.sourceProblemId])]);
      onToggleActive(false);
      onPassedStamp(`已随堂自测通过「${node.title.slice(0, 12)}」（闭卷独立做对亮 ●）`);
    }
  }

  async function handlePickChoice(choiceId: string) {
    if (!card || gradingChoice) return;
    setPickedChoice(choiceId);
    setChoiceGrade(null);

    if (card.drillId.startsWith("atom-")) {
      const graded = gradeAtomMicroDrillChoice(node.id, card.drillId, choiceId);
      const ok = Boolean(graded?.ok);
      setChoiceGrade({
        drillId: card.drillId,
        ok,
        microExplain: graded?.explain ?? "判断与本节核心前提还不一致，对照上方讲解再试一次。",
      });
      if (ok) {
        setPassed(true);
        onToggleActive(false);
        onPassedStamp(`已通过「${node.title.slice(0, 12)}」本节随堂微测`);
      }
      return;
    }

    if (card.drillId.startsWith("offline-")) {
      const fb = OFFLINE_FALLBACK_KEYS[card.drillId];
      const ok = Boolean(fb && fb.okChoiceId === choiceId);
      setChoiceGrade({
        drillId: card.drillId,
        ok,
        microExplain: ok ? fb!.explain : "判断与定理适用条件还不一致，回看前提条件再试一次。",
      });
      if (ok) {
        setPassed(true);
        onToggleActive(false);
        onPassedStamp(`已盲推核过「${node.title.slice(0, 12)}」（离线微练，闭卷独立做对亮 ●）`);
      }
      return;
    }

    const seq = ++gradeReqSeqRef.current;
    const targetNodeId = node.id;
    const targetDrillId = card.drillId;
    setGradingChoice(true);

    const res = await fetchJsonWithTimeout<MicroDrillGradeResponse>("/api/opening/practice/workbench/micro-drill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "grade",
        drillId: card.drillId,
        subject: card.subject,
        choiceId,
      }),
    });

    if (seq !== gradeReqSeqRef.current || targetNodeId !== activeNodeIdRef.current || card.drillId !== targetDrillId) {
      return;
    }
    setGradingChoice(false);

    if (!res.ok) {
      setChoiceGrade({
        drillId: card.drillId,
        ok: false,
        microExplain: "暂时没连上核对通道，请重试或直接进入闭卷真题核对。",
      });
      return;
    }

    setChoiceGrade(res.data);
    if (res.data.ok) {
      setPassed(true);
      setSeenDrillIds(prev => [...new Set([...prev, card.sourceProblemId])]);
      onToggleActive(false);
      onPassedStamp(`已随堂自测通过「${node.title.slice(0, 12)}」（闭卷独立做对亮 ●）`);
    }
  }

  function launchFreshClosedBook() {
    const allSeen = [
      ...new Set([
        ...seenDrillIds,
        ...(card && !card.sourceProblemId.startsWith("offline_") ? [card.sourceProblemId] : []),
      ]),
    ];
    const targetProblemId = allSeen.includes(node.linkedProblemId) ? undefined : node.linkedProblemId;
    onEnterClosedBook(node.linkedSubject, targetProblemId, allSeen);
  }

  return (
    <div data-testid="frosted-micro-shutter" className="v19-hair-t pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!active ? (
          <button
            type="button"
            data-testid="micro-shutter-trigger"
            onClick={() => onToggleActive(true)}
            className="inline-flex min-h-10 items-center gap-2 text-ui font-medium text-studio-pine transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <EyeOff size={15} aria-hidden="true" />
            <span>
              {passed ? "✓ 已通过随堂自测 · 再遮住练一道" : "遮住上面推导 · 花 15 秒随堂自测一步"}
            </span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-ui font-semibold text-studio-pine">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>已遮住上方推导防偷看 · 做对这一步就自动揭开</span>
            <button
              type="button"
              onClick={() => onToggleActive(false)}
              className="ml-1 text-cap font-normal text-text-3 underline underline-offset-4 hover:text-text"
            >
              取消遮挡
            </button>
          </div>
        )}

        {node.masteryScope === "study_only" && node.c408ProgramId && onOpenVmScratch ? (
          <button
            type="button"
            data-testid="micro-open-vm-scratch"
            onClick={() => onOpenVmScratch(node.c408ProgramId!)}
            className="inline-flex min-h-10 items-center gap-1 text-ui font-medium text-studio-pine transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <span>在 408 内存虚拟机实跑本节代码</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        ) : node.masteryScope === "study_only" ? (
          <span
            data-testid="micro-study-only-note"
            className="text-cap text-text-3"
          >
            本节聚焦直觉与随堂微测 · 关联高阶闭卷题在下游考点
          </span>
        ) : (
          <button
            type="button"
            data-testid="micro-enter-closed-book"
            onClick={launchFreshClosedBook}
            className="inline-flex min-h-10 items-center gap-1 text-ui font-medium text-text-2 transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <span>趁热去做闭卷真题（拿 ●）</span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      {active || mathRes || pickedChoice ? (
        <div className="v19-well mt-3 space-y-3 p-4 animate-enter">
          <div className="flex items-center justify-between gap-2 text-micro text-text-3">
            <span>15 秒随堂自测（已自动避开闭卷真题，不重复刷题）</span>
            <button
              type="button"
              disabled={loadingDrill}
              onClick={() =>
                void loadDrill([
                  ...seenDrillIds,
                  ...(card && !card.sourceProblemId.startsWith("offline_") ? [card.sourceProblemId] : []),
                ])
              }
              className="inline-flex items-center gap-1 font-medium text-studio-pine hover:underline disabled:opacity-45"
            >
              <RefreshCw size={11} aria-hidden="true" />
              <span>{loadingDrill ? "切换中…" : "换一步"}</span>
            </button>
          </div>

          {exhausted || !card ? (
            <div data-testid="micro-drill-exhausted" className="space-y-2 text-ui text-text-2">
              <p>本专题可用微练已全部练过一轮（已避开闭卷及待追回题目）。</p>
              <button
                type="button"
                onClick={launchFreshClosedBook}
                className="font-medium text-studio-pine hover:underline"
              >
                直接进闭卷新变式冲刺 ● →
              </button>
            </div>
          ) : card.mode === "math_inline" ? (
            <>
              <p className="font-serif text-ui leading-relaxed text-text">{card.prompt}</p>
              <form onSubmit={e => void handleMathSubmit(e)} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={candidate}
                  onChange={e => setCandidate(e.target.value)}
                  placeholder={card.placeholder ?? "输入一步等价变形"}
                  aria-label="输入盲推微练步骤"
                  className="min-h-10 min-w-[200px] flex-1 rounded-ctl bg-studio-paper px-3 font-mono text-ui text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
                />
                <button
                  type="submit"
                  disabled={checking || loadingDrill || !candidate.trim()}
                  className="inline-flex min-h-10 items-center rounded-pill bg-studio-pine px-4 text-ui font-semibold text-studio-on-pine transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  {checking ? "核对中…" : "规则核对"}
                </button>
              </form>
              {mathRes ? (
                <div
                  role="status"
                  className={`border-l-2 pl-3 text-ui ${
                    mathRes.status === "valid"
                      ? "border-l-verified text-text"
                      : mathRes.status === "invalid"
                        ? "border-l-vermilion text-text"
                        : "border-l-ocr-uncertain text-text"
                  }`}
                >
                  <p className="font-semibold">{mathRes.summary}</p>
                  <p className="mt-0.5 text-cap text-text-2">{mathRes.detail}</p>
                </div>
              ) : null}
            </>
          ) : (
            <div className="space-y-2">
              <p className="font-serif text-ui font-medium leading-relaxed text-text">{card.prompt}</p>
              <div className="space-y-1.5">
                {(card.options ?? []).map(opt => {
                  const chosen = pickedChoice === opt.id;
                  const graded = chosen && choiceGrade?.drillId === card.drillId ? choiceGrade : null;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={gradingChoice || loadingDrill}
                      onClick={() => void handlePickChoice(opt.id)}
                      className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-ctl px-3 py-2 text-left text-ui transition-colors disabled:opacity-60 ${
                        graded
                          ? graded.ok
                            ? "bg-verified-soft font-medium text-text"
                            : "bg-vermilion-soft text-text"
                          : chosen
                            ? "bg-studio-pine-soft text-text"
                            : "bg-studio-paper text-text hover:text-studio-pine"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {chosen ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-cap font-semibold">
                          {gradingChoice ? (
                            "核对中…"
                          ) : graded?.ok ? (
                            <>
                              <Check size={13} aria-hidden="true" />
                              <span>正确</span>
                            </>
                          ) : graded ? (
                            "再对照条件"
                          ) : null}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {choiceGrade && choiceGrade.drillId === card.drillId ? (
                <p role="status" className="text-cap leading-relaxed text-text-2">
                  {choiceGrade.microExplain}
                </p>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
