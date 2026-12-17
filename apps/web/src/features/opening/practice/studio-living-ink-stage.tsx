"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Compass,
  HelpCircle,
  Layers,
  Minimize2,
  Network,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { MasteryDot, PrimaryActionButton, PrimaryActionLayer } from "@aistudy/ui";
import { LearningProse } from "../assistant/learning-prose";
import { GentleReviewSurface } from "./gentle-surfaces";
import {
  clampZoom,
  OPTICAL_LENSES,
  projectLensForFocal,
  type KnowledgeAtomGraph,
  type KnowledgeAtomNode,
  type OpticalLensId,
} from "./knowledge-atom-graph";
import { COURSE_CATALOG, DAILY_FOCUS_QUEUE, type CourseScope, type FocusedCourseId } from "./studio-course-scope";
import type {
  StudioAgentActionItem,
  StudioCitationItem,
  StudioDirectorOp,
  StudioInlineVerifyCard,
  StudioInlineVerifyReply,
} from "./studio-agent-service";
import type { StudioAgentMessage, StudioNoteBlock, StudioParkedQuestion } from "./studio-local-store";
import type { PersistedRetestHook, PersistedReviewCard } from "./workbench-local-store";
import type { WorkbenchSubject } from "./workbench-contract";

/**
 * Living Ink Growth Block (`StageBlock[]`):
 * In A+C hybrid architecture, the top optical focal ruler prevents disorientation (Option A),
 * while inside the warm Kyoto Vellum paper, every intent/zoom/micro-check sprouts cleanly
 * downward as a collapsible block that folds into a quiet 1-line `✓ / ○ / ●` margin pill (Option C).
 */
export type LivingInkBlock =
  | Readonly<{
      id: string;
      kind: "network_1hop";
      nodeId: string;
      collapsed: boolean;
      statusTag: string;
    }>
  | Readonly<{
      id: string;
      kind: "study_living";
      nodeId: string;
      collapsed: boolean;
      statusTag: string;
    }>
  | Readonly<{
      id: string;
      kind: "micro_check";
      nodeId: string;
      subject: WorkbenchSubject;
      problemId: string;
      promptLabel: string;
      leftExpr?: string;
      approachPoint?: number;
      collapsed: boolean;
      passed?: boolean;
    }>
  | Readonly<{
      id: string;
      kind: "source_excerpt";
      nodeId: string;
      highlightRefId?: string;
      collapsed: boolean;
      statusTag: string;
    }>
  | Readonly<{
      id: string;
      kind: "director_reply";
      nodeId: string;
      title: string;
      body: string;
      citations?: readonly StudioCitationItem[];
      blockedSpoiler?: boolean;
      verifiedByRules?: boolean;
      actions?: readonly StudioAgentActionItem[];
      inlineVerifyCard?: StudioInlineVerifyCard;
      collapsed: boolean;
    }>;

export type StudioLivingInkStageProps = {
  graph: KnowledgeAtomGraph;
  courseScope: CourseScope;
  focalNodeId: string;
  zoom: number;
  stageRev: number;
  directorSubtitle: string;
  highlightedRefId: string | null;
  syncedRailOpen: boolean;
  syncedRailTab: "source" | "network" | "notes";
  onUserSetFocal: (nodeId: string, nextZoom?: number) => void;
  onUserSetZoom: (nextZoom: number) => void;
  onToggleSyncedRail: (open?: boolean, tab?: "source" | "network" | "notes") => void;
  // Daily compass & review continuity (preserves all Plane A test contracts!)
  initialReviewExpanded?: boolean;
  pendingReviewCards: readonly PersistedReviewCard[];
  retestHooks: readonly PersistedRetestHook[];
  dailyCap: number;
  reviewedTodayCount: number;
  mathSolidDelta: number;
  mathPracticeDelta: number;
  cs408SolidDelta: number;
  cs408PracticeDelta: number;
  subjectMasteryMap: Partial<Record<WorkbenchSubject, "solid" | "practiced">>;
  onCompleteReviewCard: (cardId: string) => void;
  onResetReview: () => void;
  onApplyDailyCap: (cap: number) => void;
  onEnterFocusedStudy: (
    course: FocusedCourseId,
    need: "mindmap" | "learn" | "practice" | "sources",
    options?: { subject?: WorkbenchSubject; problemId?: string; moduleId?: string },
  ) => void;
  // Living Ink Agent Director & Notes continuity
  messages: readonly StudioAgentMessage[];
  lastDirectorOps: readonly StudioDirectorOp[];
  notes: readonly StudioNoteBlock[];
  parkedQuestions: readonly StudioParkedQuestion[];
  groundedMaterialCount: number;
  busy: boolean;
  initialDraft?: string;
  onConsumeInitialDraft?: () => void;
  onSendPrompt: (prompt: string) => void;
  onRunAction: (action: StudioAgentActionItem) => void;
  onSaveNote: (cue: string, body: string, sourceLabel: string) => void;
  onResolveParkedQuestion?: (id: string) => void;
  onOpenCapture: () => void;
};

/** Interactive Bret Victor probe embedded directly inside Living Ink study blocks. */
function LivingBretVictorProbe({ node }: { node: KnowledgeAtomNode }) {
  const [frames, setFrames] = useState<3 | 4>(3);
  const [deltaPow, setDeltaPow] = useState<number>(2); // 10^-2 = 0.01

  if (node.id === "408.os.belady" || node.id === "408.os.tlb_lru") {
    const fifoFaults = frames === 3 ? 9 : 10;
    const lruFaults = frames === 3 ? 10 : 8;
    const anomaly = frames === 4;
    return (
      <div
        data-testid="living-probe-belady"
        className="mt-3 rounded-ctl bg-studio-well/85 p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-semibold text-studio-pine">
            活板探针 · 物理页框 3 ⇄ 4 实时推演（序列 1,2,3,4,1,2,5,1,2,3,4,5）
          </span>
          <div className="inline-flex items-center gap-1 rounded-pill bg-surface p-0.5">
            {([3, 4] as const).map(n => (
              <button
                key={n}
                type="button"
                data-testid={`belady-frame-${n}`}
                onClick={() => setFrames(n)}
                className={`min-h-7 rounded-pill px-3 text-cap font-semibold transition-colors ${
                  frames === n
                    ? "bg-studio-pine text-studio-on-pine"
                    : "text-text-2 hover:text-text"
                }`}
              >
                {n} 个物理帧
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div
            className={`rounded-md border px-3 py-2 ${
              anomaly
                ? "border-vermilion bg-vermilion-soft/75"
                : "border-line bg-surface"
            }`}
          >
            <p className="text-cap text-text-3">FIFO 替换（不满足栈包含性质）</p>
            <p className="mt-0.5 font-mono text-read font-semibold tabular-nums text-text">
              缺页 {fifoFaults} 次
              {anomaly ? (
                <span className="ml-2 text-cap font-semibold text-vermilion">
                  ↑ 触发 Belady 异常！
                </span>
              ) : null}
            </p>
          </div>
          <div className="rounded-md border border-line bg-surface px-3 py-2">
            <p className="text-cap text-text-3">LRU 替换（满足栈包含性质）</p>
            <p className="mt-0.5 font-mono text-read font-semibold tabular-nums text-verified">
              缺页 {lruFaults} 次 {frames === 4 ? "↓ 稳定减少" : ""}
            </p>
          </div>
        </div>
        <p className="mt-2 text-cap leading-relaxed text-text-2">
          {anomaly
            ? "第 7 步访问页 5 时，4 帧驻留集 {2,3,4,5} 不包含 3 帧驻留集 {1,2,5}，导致后续 1,2,3,4,5 连环缺页。"
            : "3 帧在访问 5 后恰好保住了后续会用到的页面；切到 4 帧亲眼看内存变大反而多缺页！"}
        </p>
      </div>
    );
  }

  // Math punctured-neighborhood numeric limit probe
  const delta = Math.pow(10, -deltaPow);
  const xVal = 3 + delta;
  const fVal = (xVal * xVal - xVal - 6) / (xVal - 3);
  return (
    <div
      data-testid="living-probe-limit"
      className="mt-3 rounded-ctl bg-studio-well/85 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-cap font-semibold text-studio-pine">
          活板探针 · 拖近去心邻域感受 x → 3（绝不等于 3）
        </span>
        <span className="font-mono text-cap tabular-nums text-text-2">
          δ = 10⁻{deltaPow}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <span className="text-cap text-text-3">远</span>
        <input
          type="range"
          min={1}
          max={5}
          step={1}
          value={deltaPow}
          aria-label="调节去心邻域逼近距离"
          onChange={e => setDeltaPow(Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-studio-pine"
        />
        <span className="text-cap text-text-3">极近</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 font-mono text-ui tabular-nums">
        <span className="text-text-2">x = {xVal.toFixed(deltaPow)}</span>
        <span className="font-semibold text-studio-pine">
          (x² − x − 6)/(x − 3) = {fVal.toFixed(deltaPow)} → 5
        </span>
      </div>
    </div>
  );
}

/** Inline Micro-Check with 280ms Frosted Anti-Spoiler Veil integration. */
function LivingMicroCheckCard({
  block,
  activeVeil,
  onToggleVeil,
  onMarkPassed,
  onLaunchFormalDrill,
}: {
  block: Extract<LivingInkBlock, { kind: "micro_check" }>;
  activeVeil: boolean;
  onToggleVeil: (on: boolean) => void;
  onMarkPassed: () => void;
  onLaunchFormalDrill: () => void;
}) {
  const isMath = block.subject.startsWith("math_");
  const [candidate, setCandidate] = useState("");
  const [checking, setChecking] = useState(false);
  const [mathRes, setMathRes] = useState<StudioInlineVerifyReply | null>(null);
  const [picked408, setPicked408] = useState<string | null>(null);

  const leftExpr =
    block.leftExpr ??
    (block.subject === "math_lf2"
      ? "(x^2 - 1)/(x - 1)"
      : block.subject === "math_lf3"
        ? "(sqrt(x + 4) - 2)/x"
        : "(x^2 - x - 6)/(x - 3)");
  const approachPoint = block.approachPoint ?? (block.subject === "math_lf3" ? 0 : block.subject === "math_lf2" ? 1 : 3);

  async function submitMathStep(e: FormEvent) {
    e.preventDefault();
    if (!candidate.trim() || checking) return;
    setChecking(true);
    try {
      const res = await fetch("/api/opening/practice/workbench/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_inline_step",
          leftExpr,
          candidateExpr: candidate.trim(),
          approachPoint,
        }),
      });
      if (!res.ok) throw new Error("VERIFY_ERR");
      const data = (await res.json()) as StudioInlineVerifyReply;
      setMathRes(data);
      if (data.status === "valid") {
        onToggleVeil(false);
        onMarkPassed();
      }
    } catch {
      setMathRes({
        status: "unknown",
        summary: "规则引擎暂未响应",
        detail: "请稍后再试一次规则核对。",
      });
    } finally {
      setChecking(false);
    }
  }

  const cs408Prompt =
    block.subject === "cs408_tcp"
      ? {
          q: "TCP Reno 收到 3 个重复 ACK（未超时），ssthresh 与拥塞阶段如何变化？",
          opts: [
            { id: "a", label: "ssthresh = max(⌊cwnd/2⌋, 2)，直接进入快恢复（不回退 cwnd=1）", ok: true },
            { id: "b", label: "无论是否超时，一律把 cwnd 重置为 1 重新慢启动", ok: false },
          ],
          explain: "3 个重复 ACK 表示轻度丢包，RFC 5681 规定减半阈值并进入快恢复；只有 RTO 超时才回退 cwnd=1。",
        }
      : {
          q: "把物理页框从 3 帧增至 4 帧，改用 LRU 替换算法是否还可能出现 Belady 异常？",
          opts: [
            { id: "a", label: "不可能 — LRU 严格满足栈包含性质 M(n) ⊆ M(n+1)", ok: true },
            { id: "b", label: "可能 — 只要访问序列足够长，任何算法都可能增帧多缺页", ok: false },
          ],
          explain: "OPT 与 LRU 均为栈算法，满足驻留集包含性质，永不出现 Belady 异常；FIFO 不满足才会异常。",
        };

  return (
    <div
      data-testid="living-micro-check-block"
      className="rounded-tile border border-studio-pine-border bg-studio-panel p-4 shadow-studio-card animate-enter"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck size={15} aria-hidden="true" className="text-studio-pine" />
          <span className="text-ui font-semibold text-text">学中微练 · {block.promptLabel}</span>
        </div>
        {!activeVeil && !block.passed ? (
          <button
            type="button"
            data-testid="micro-veil-start-btn"
            onClick={() => onToggleVeil(true)}
            className="inline-flex min-h-8 items-center gap-1 rounded-pill border border-studio-pine bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <span>试做（拉下磨砂帘防剧透）</span>
          </button>
        ) : activeVeil ? (
          <button
            type="button"
            onClick={() => onToggleVeil(false)}
            className="inline-flex min-h-7 items-center gap-1 rounded-pill bg-studio-well px-2.5 text-cap font-medium text-text-2 hover:text-text"
          >
            <span>收起遮光帘</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-pill bg-verified-soft px-2.5 py-0.5 text-cap font-semibold text-verified">
            <Check size={12} aria-hidden="true" />
            <span>微练过关</span>
          </span>
        )}
      </div>

      {activeVeil || block.passed || mathRes || picked408 ? (
        <div className="mt-3 space-y-2.5">
          {isMath ? (
            <>
              <p className="text-cap text-text-2">
                原式：<span className="font-mono text-text">{leftExpr}</span>（x → {approachPoint}）· 写一步等价变形让规则引擎当场核对：
              </p>
              <form onSubmit={e => void submitMathStep(e)} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={candidate}
                  onChange={e => setCandidate(e.target.value)}
                  placeholder={block.subject === "math_lf2" ? "例如输入 x + 1" : "例如输入 x + 2 或 (x - 3)*(x + 2)/(x - 3)"}
                  aria-label="输入学中微练变形步骤"
                  className="min-h-9 min-w-[180px] flex-1 rounded-ctl border border-line-strong bg-surface px-3 font-mono text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                />
                <button
                  type="submit"
                  disabled={checking || !candidate.trim()}
                  className="inline-flex min-h-9 items-center gap-1 rounded-ctl border border-studio-pine bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine disabled:opacity-50"
                >
                  <span>{checking ? "核对中…" : "规则核对"}</span>
                </button>
              </form>
              {mathRes ? (
                <div
                  role="status"
                  className={`rounded-md border-l-[3px] px-3 py-2 text-ui ${
                    mathRes.status === "valid"
                      ? "border-l-verified bg-verified-soft text-text"
                      : mathRes.status === "invalid"
                        ? "border-l-vermilion bg-vermilion-soft/75 text-text"
                        : "border-l-ocr-uncertain bg-ocr-uncertain-soft text-text"
                  }`}
                >
                  <p className="font-semibold">{mathRes.summary}</p>
                  <p className="mt-0.5 text-cap text-text-2">{mathRes.detail}</p>
                </div>
              ) : null}
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-ui font-medium text-text">{cs408Prompt.q}</p>
              <div className="space-y-1.5">
                {cs408Prompt.opts.map(opt => {
                  const chosen = picked408 === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setPicked408(opt.id);
                        if (opt.ok) {
                          onToggleVeil(false);
                          onMarkPassed();
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-ctl border px-3 py-2 text-left text-ui transition-colors ${
                        chosen
                          ? opt.ok
                            ? "border-verified bg-verified-soft font-medium text-text"
                            : "border-vermilion bg-vermilion-soft/75 text-text"
                          : "border-line bg-surface text-text hover:border-studio-pine-border"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {chosen ? (
                        <span className="shrink-0 text-cap font-semibold">
                          {opt.ok ? "✓ 正确" : "再对照栈性质"}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {picked408 ? (
                <p role="status" className="text-cap leading-relaxed text-text-2">
                  {cs408Prompt.explain}
                </p>
              ) : null}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onLaunchFormalDrill}
              className="inline-flex min-h-8 items-center gap-1 rounded-pill bg-studio-well px-3 text-cap font-medium text-text hover:text-studio-pine"
            >
              <span>趁热去闭卷真题拿 ●</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-cap text-text-2">
          点「试做」会在上方推导落下一层半透明磨砂遮光帘（防剧透且不跳页），过关后自动卷回原焦点。
        </p>
      )}
    </div>
  );
}

/**
 * V18 A+C Hybrid: 全能 Agent 导演台 × 弹性 4 焦距坐标 × 纸内活墨水生长块 (`StageBlock[]`)
 * - Top Optical Coordinate Bar anchors a single `focalNodeId` across all 4 optical scales (态势/脉络/骨架⇄精学/原材).
 * - Inside the paper, thoughts/zooms/micro-checks grow downward as collapsible Living Ink blocks that fold cleanly into 1-line pills.
 * - Desktop (1440px) strictly caps at <=2 planes (60% Living Ink Scroll + 40% Synced Source/1-Hop/Notes Rail).
 * - Mobile (390px) forbids horizontal splits, using a clean single paper + bottom drawer sheet.
 */
export function StudioLivingInkStage({
  graph,
  courseScope,
  focalNodeId,
  zoom,
  stageRev,
  directorSubtitle,
  highlightedRefId,
  syncedRailOpen,
  syncedRailTab,
  onUserSetFocal,
  onUserSetZoom,
  onToggleSyncedRail,
  initialReviewExpanded = false,
  pendingReviewCards,
  retestHooks,
  dailyCap,
  reviewedTodayCount,
  mathSolidDelta,
  mathPracticeDelta,
  cs408SolidDelta,
  cs408PracticeDelta,
  subjectMasteryMap,
  onCompleteReviewCard,
  onResetReview,
  onApplyDailyCap,
  onEnterFocusedStudy,
  messages,
  lastDirectorOps,
  notes,
  parkedQuestions,
  groundedMaterialCount,
  busy,
  initialDraft,
  onConsumeInitialDraft,
  onSendPrompt,
  onRunAction,
  onSaveNote,
  onResolveParkedQuestion,
  onOpenCapture,
}: StudioLivingInkStageProps) {
  const [reviewOpen, setReviewOpen] = useState(initialReviewExpanded);
  const [focusIdx, setFocusIdx] = useState(0);
  const [draft, setDraft] = useState("");
  const [microVeilActive, setMicroVeilActive] = useState(false);
  const [fractalConceptId, setFractalConceptId] = useState<string | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [blocks, setBlocks] = useState<LivingInkBlock[]>([]);
  const lastAppliedMsgIdRef = useRef<string | null>(null);
  const seenOpIdsRef = useRef<Set<string>>(new Set());

  const projected = useMemo(
    () => projectLensForFocal(graph, focalNodeId, zoom, courseScope),
    [graph, focalNodeId, zoom, courseScope],
  );
  const { focal, lens, upstreamOneHop, downstreamOneHop, concepts } = projected;

  useEffect(() => {
    if (initialReviewExpanded) setReviewOpen(true);
  }, [initialReviewExpanded]);

  // Pick initial draft handed off from selection/dogear
  useEffect(() => {
    if (initialDraft && initialDraft.trim()) {
      setDraft(initialDraft);
      onConsumeInitialDraft?.();
    }
  }, [initialDraft, onConsumeInitialDraft]);

  // Helper: sprout a new Living Ink block while gently auto-collapsing older read blocks to 1-line pills
  const sproutBlock = (nextBlock: LivingInkBlock, collapseOlder = true) => {
    setBlocks(prev => {
      const existsIdx = prev.findIndex(b => b.id === nextBlock.id);
      if (existsIdx >= 0) {
        return prev.map((b, i) => (i === existsIdx ? { ...nextBlock, collapsed: false } : b));
      }
      const trimmed = collapseOlder
        ? prev.map((b, idx) => (idx < prev.length - 1 ? { ...b, collapsed: true } : b))
        : prev;
      return [...trimmed.slice(-5), nextBlock];
    });
  };

  // Sync new Agent reply + validated Director Ops into Living Ink blocks automatically!
  useEffect(() => {
    const latestAi = [...messages].reverse().find(m => m.role === "assistant" && m.id !== "seed-agent-welcome");
    if (!latestAi || latestAi.id === lastAppliedMsgIdRef.current) return;
    lastAppliedMsgIdRef.current = latestAi.id;

    // Sprout the concise director reply block (strictly collapsible to 1-line pill)
    sproutBlock(
      {
        id: `dir-${latestAi.id}`,
        kind: "director_reply",
        nodeId: focalNodeId,
        title: latestAi.title ?? "导演拆解",
        body: latestAi.body,
        citations: latestAi.citations,
        blockedSpoiler: latestAi.blockedSpoiler,
        verifiedByRules: latestAi.verifiedByRules,
        actions: latestAi.actions,
        inlineVerifyCard: latestAi.inlineVerifyCard,
        collapsed: false,
      },
      true,
    );

    // Apply validated Director Ops directly into the Living Ink scroll (deduplicated by actionId)
    for (const op of lastDirectorOps) {
      if (seenOpIdsRef.current.has(op.actionId)) continue;
      seenOpIdsRef.current.add(op.actionId);
      if (op.op === "focus_node" && op.zoom >= 0.55) {
        const targetNode = graph.nodes.find(n => n.id === op.nodeId);
        if (targetNode) {
          sproutBlock(
            {
              id: `study-${targetNode.id}`,
              kind: "study_living",
              nodeId: targetNode.id,
              collapsed: false,
              statusTag: `精学 · ${targetNode.title.slice(0, 14)}`,
            },
            false,
          );
        }
      }
      if (op.op === "spawn_micro_check") {
        sproutBlock(
          {
            id: `micro-${op.problemId}`,
            kind: "micro_check",
            nodeId: focalNodeId,
            subject: op.subject,
            problemId: op.problemId,
            promptLabel: op.promptLabel,
            leftExpr: op.leftExpr,
            approachPoint: op.approachPoint,
            collapsed: false,
          },
          false,
        );
      }
    }
  }, [messages, lastDirectorOps, focalNodeId, graph.nodes]);

  // When user shifts optical lens explicitly beyond 态势 (overview), sprout the matching block in the Living Ink scroll!
  const handleSelectLens = (targetLens: OpticalLensId) => {
    const meta = OPTICAL_LENSES.find(l => l.id === targetLens) ?? OPTICAL_LENSES[0]!;
    onUserSetZoom(meta.defaultZoom);
    if (targetLens === "network") {
      sproutBlock({
        id: `net-${focal.id}`,
        kind: "network_1hop",
        nodeId: focal.id,
        collapsed: false,
        statusTag: `脉络 · ${focal.title.slice(0, 14)}`,
      });
    } else if (targetLens === "study") {
      sproutBlock({
        id: `study-${focal.id}`,
        kind: "study_living",
        nodeId: focal.id,
        collapsed: false,
        statusTag: `精学 · ${focal.title.slice(0, 14)}`,
      });
    } else if (targetLens === "source") {
      sproutBlock({
        id: `src-${focal.id}`,
        kind: "source_excerpt",
        nodeId: focal.id,
        highlightRefId: highlightedRefId ?? focal.refs[0]?.id,
        collapsed: false,
        statusTag: `原材 · ${focal.refs[0]?.sourceTitle ?? focal.title.slice(0, 12)}`,
      });
    }
  };

  // Daily focus candidates filtered by active courseScope
  const visibleFocusQueue = useMemo(
    () =>
      courseScope === "all"
        ? DAILY_FOCUS_QUEUE
        : DAILY_FOCUS_QUEUE.filter(item => item.course === courseScope),
    [courseScope],
  );
  const currentFocus = visibleFocusQueue[focusIdx % Math.max(1, visibleFocusQueue.length)] ?? DAILY_FOCUS_QUEUE[0]!;

  const scopedPendingCards = useMemo(() => {
    if (courseScope === "all") return pendingReviewCards;
    return pendingReviewCards.filter(c =>
      courseScope === "cs408"
        ? c.sourceSubject === "cs408_pages" || c.sourceSubject === "cs408_tcp"
        : c.sourceSubject === "math_lf1" || c.sourceSubject === "math_lf2" || c.sourceSubject === "math_lf3",
    );
  }, [pendingReviewCards, courseScope]);

  const scopedRetestHooks = useMemo(() => {
    if (courseScope === "all") return retestHooks;
    return retestHooks.filter(h =>
      courseScope === "cs408"
        ? h.subject === "cs408_pages" || h.subject === "cs408_tcp"
        : h.subject === "math_lf1" || h.subject === "math_lf2" || h.subject === "math_lf3",
    );
  }, [retestHooks, courseScope]);

  const openDoubts = useMemo(() => parkedQuestions.filter(q => !q.resolved), [parkedQuestions]);
  const totalSolid = 2 + mathSolidDelta + cs408SolidDelta;
  const totalPractice = 2 + mathPracticeDelta + cs408PracticeDelta;
  const focalMastery = subjectMasteryMap[focal.linkedSubject];

  function submitDirectorPrompt(textOverride?: string) {
    const clean = (textOverride ?? draft).trim();
    if (!clean || busy) return;
    setDraft("");
    onSendPrompt(clean);
  }

  function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitDirectorPrompt();
    }
  }

  const renderSyncedRailBody = () => (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
        <div className="inline-flex items-center gap-1 rounded-pill bg-studio-well p-0.5">
          {(
            [
              { id: "source", label: "原版教材" },
              { id: "network", label: "1 跳脉络" },
              { id: "notes", label: `手记 (${notes.length})` },
            ] as const
          ).map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => onToggleSyncedRail(true, t.id)}
              className={`min-h-7 rounded-pill px-2.5 text-cap font-medium transition-colors ${
                syncedRailTab === t.id
                  ? "bg-surface font-semibold text-studio-pine shadow-studio-pill"
                  : "text-text-2 hover:text-text"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="收起联动副栏"
          onClick={() => {
            onToggleSyncedRail(false);
            setMobileDrawerOpen(false);
          }}
          className="inline-flex size-7 items-center justify-center rounded-pill text-text-3 hover:bg-studio-well hover:text-text"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      {syncedRailTab === "source" ? (
        <div data-testid="synced-source-rail" className="space-y-2.5">
          <p className="text-cap font-medium text-text-3">
            已与当前焦点「{focal.title.slice(0, 14)}」同步定位
          </p>
          {focal.refs.map(ref => {
            const isHighlighted = highlightedRefId === ref.id;
            return (
              <div
                key={ref.id}
                data-ref-id={ref.id}
                className={`rounded-ctl border p-3 transition-colors ${
                  isHighlighted
                    ? "border-studio-pine-border bg-studio-pine-soft/55"
                    : "border-line bg-surface"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-cap">
                  <span className="font-semibold text-studio-pine">{ref.sourceTitle}</span>
                  <span className="font-mono text-text-3">{ref.locator}</span>
                </div>
                <p className="mt-1.5 text-ui leading-relaxed text-text">{ref.excerpt}</p>
              </div>
            );
          })}
          {focal.generalFormula ? (
            <div className="rounded-ctl bg-studio-well/80 px-3 py-2 font-[family-name:var(--font-math)] text-ui text-text">
              {focal.generalFormula}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() =>
              onEnterFocusedStudy(focal.courseId, "learn", {
                moduleId: focal.moduleId,
                subject: focal.linkedSubject,
                problemId: focal.linkedProblemId,
              })
            }
            className="inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded-ctl border border-line bg-surface px-3 text-cap font-medium text-text hover:border-studio-pine-border hover:text-studio-pine"
          >
            <BookOpen size={13} aria-hidden="true" />
            <span>打开整章精读讲义与互动板书</span>
          </button>
        </div>
      ) : syncedRailTab === "network" ? (
        <div data-testid="synced-network-rail" className="space-y-2.5">
          <p className="text-cap text-text-3">仅展当前焦点上下游 1 跳依赖（点任意节点丝滑切换焦点）</p>
          {upstreamOneHop.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-cap font-semibold text-text-2">前置依赖（先懂它）</p>
              {upstreamOneHop.map(({ edge, node }) => (
                <button
                  key={edge.id}
                  type="button"
                  onClick={() => {
                    onUserSetFocal(node.id, Math.max(zoom, 0.65));
                    sproutBlock({
                      id: `study-${node.id}`,
                      kind: "study_living",
                      nodeId: node.id,
                      collapsed: false,
                      statusTag: `精学 · ${node.title.slice(0, 14)}`,
                    });
                  }}
                  className="flex w-full items-start justify-between gap-2 rounded-ctl border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-studio-pine-border"
                >
                  <div className="min-w-0">
                    <p className="text-ui font-medium text-text">{node.title}</p>
                    <p className="truncate text-cap text-text-3">{edge.label}</p>
                  </div>
                  <ChevronRight size={14} aria-hidden="true" className="mt-1 shrink-0 text-text-3" />
                </button>
              ))}
            </div>
          ) : null}
          <div className="rounded-ctl border border-studio-pine-border bg-studio-pine-soft/45 px-3 py-2">
            <p className="text-cap font-semibold text-studio-pine">◎ 当前焦点</p>
            <p className="text-ui font-semibold text-text">{focal.title}</p>
          </div>
          {downstreamOneHop.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-cap font-semibold text-text-2">延伸与应用（接下来考什么）</p>
              {downstreamOneHop.map(({ edge, node }) => (
                <button
                  key={edge.id}
                  type="button"
                  onClick={() => {
                    onUserSetFocal(node.id, Math.max(zoom, 0.65));
                    sproutBlock({
                      id: `study-${node.id}`,
                      kind: "study_living",
                      nodeId: node.id,
                      collapsed: false,
                      statusTag: `精学 · ${node.title.slice(0, 14)}`,
                    });
                  }}
                  className="flex w-full items-start justify-between gap-2 rounded-ctl border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-studio-pine-border"
                >
                  <div className="min-w-0">
                    <p className="text-ui font-medium text-text">{node.title}</p>
                    <p className="truncate text-cap text-text-3">{edge.label}</p>
                  </div>
                  <ChevronRight size={14} aria-hidden="true" className="mt-1 shrink-0 text-text-3" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2">
          {notes.length === 0 ? (
            <p className="rounded-ctl bg-studio-well/70 p-3 text-cap text-text-2">
              暂无本课手记；精读时划词或点「收进笔记」会自动关联到当前知识点。
            </p>
          ) : (
            notes.slice(0, 5).map(n => (
              <div key={n.id} className="rounded-ctl border border-line bg-surface p-2.5">
                <p className="text-cap font-semibold text-text">{n.cue}</p>
                <p className="mt-0.5 line-clamp-3 text-cap leading-relaxed text-text-2">{n.body}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );

  return (
      <div
        data-testid="studio-agent-panel"
        data-stage-rev={stageRev}
        data-focal-node={focal.id}
        data-optical-lens={lens}
        className="mx-auto w-full max-w-[1180px] space-y-4 pb-28 pt-1 sm:pb-24"
      >
        {/* 1. Option A Permanent Anti-Disorientation Top Optical Coordinate Bar */}
        <section
          aria-label="全局焦点与光学变焦坐标尺"
          data-testid="optical-focal-ruler"
          className="studio-v11-sheet flex flex-wrap items-center justify-between gap-2.5 rounded-panel px-4 py-2.5"
        >
          {/* Shared Single Anchor Identity */}
          <div className="flex min-w-0 items-center gap-2">
            <MasteryDot solid={focalMastery === "solid"} />
            <span className="truncate text-ui font-semibold text-text" title={focal.title}>
              {focal.title}
            </span>
            {groundedMaterialCount > 0 ? (
              <span className="hidden rounded-pill bg-studio-pine-soft px-2 py-0.5 text-cap font-medium text-studio-pine sm:inline-flex">
                已挂载 {groundedMaterialCount} 份自传资料
              </span>
            ) : null}
          </div>

          {/* 4-Lens Optical Scale + Smooth Continuous Zoom Slider */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 rounded-pill bg-studio-well p-0.5">
              {OPTICAL_LENSES.map(item => {
                const active = lens === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`optical-lens-${item.id}`}
                    aria-pressed={active}
                    onClick={() => handleSelectLens(item.id)}
                    className={`min-h-7 rounded-pill px-2.5 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                      active
                        ? "bg-surface font-semibold text-studio-pine shadow-studio-pill"
                        : "text-text-2 hover:text-text"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="hidden items-center gap-1.5 md:flex">
              <SlidersHorizontal size={12} aria-hidden="true" className="text-text-3" />
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={zoom}
                data-testid="optical-zoom-slider"
                aria-label="连续调节知识变焦尺度"
                onChange={e => onUserSetZoom(clampZoom(parseFloat(e.target.value)))}
                className="h-1.5 w-24 cursor-pointer accent-studio-pine"
              />
            </div>

            <button
              type="button"
              data-testid="toggle-synced-rail-btn"
              onClick={() => {
                if (typeof window !== "undefined" && window.innerWidth < 1024) {
                  setMobileDrawerOpen(v => !v);
                } else {
                  onToggleSyncedRail(!syncedRailOpen);
                }
              }}
              className={`studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium transition-colors ${
                syncedRailOpen ? "text-studio-pine" : "text-text-2 hover:text-text"
              }`}
            >
              <Columns2 size={13} aria-hidden="true" />
              <span>{syncedRailOpen ? "收起副栏" : "原典·脉络"}</span>
            </button>
          </div>
        </section>

        {/* 2. Strictly <= 2 Planes on 1440px Desktop (60% Living Ink Scroll + 40% Synced Rail); Single Paper on 390px */}
        <div
          className={
            syncedRailOpen
              ? "grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.42fr)_minmax(0,0.92fr)]"
              : "mx-auto max-w-[820px]"
          }
        >
          {/* LEFT 60%: Living Ink Warm-Paper Scroll (Option C inside Option A's anti-disorientation frame) */}
          <div data-testid="living-ink-scroll" className="space-y-4">
            {/* 0s Compass Section: Always gives 3-second clarity when lost */}
            <section
              aria-label="今日态势与最优下一步"
              className="desk-mat rounded-[20px]"
            >
              <div className="studio-v11-sheet space-y-4 rounded-[17px] p-5 sm:px-7 sm:py-6">
                {/* Quiet status bar + inline 3-min Warmup Review (preserves daily-step-warmup!) */}
                <div
                  data-testid="daily-step-warmup"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3"
                >
                  <div className="flex flex-wrap items-center gap-2 text-ui">
                    <Compass size={15} aria-hidden="true" className="text-studio-pine" />
                    <span className="font-semibold text-text">态势罗盘</span>
                    <span className="inline-flex items-center gap-1.5 rounded-pill bg-studio-well px-2.5 py-0.5 font-mono text-cap tabular-nums text-text-2">
                      <span>● 已证 {totalSolid}</span>
                      <span aria-hidden="true">·</span>
                      <span>○ 待封口 {totalPractice}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="daily-toggle-review-btn"
                      onClick={() => setReviewOpen(v => !v)}
                      className="studio-v11-keycap inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3 text-cap font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      <span>
                        {reviewOpen
                          ? "收起温故轻辨"
                          : scopedPendingCards.length > 0
                            ? `3 分钟温故 (${scopedPendingCards.length})`
                            : "今日温故已清"}
                      </span>
                      <ChevronDown
                        size={13}
                        aria-hidden="true"
                        className={`transition-transform duration-150 ${reviewOpen ? "rotate-180" : ""}`}
                      />
                    </button>
                  </div>
                </div>

                {reviewOpen ? (
                  <div className="animate-enter">
                    <GentleReviewSurface
                      embedded
                      pendingCards={scopedPendingCards}
                      dailyCap={dailyCap}
                      reviewedTodayCount={reviewedTodayCount}
                      onCompleteCard={onCompleteReviewCard}
                      onResetReview={onResetReview}
                      onApplyDailyCap={onApplyDailyCap}
                      onReturnToday={() => setReviewOpen(false)}
                      onLaunchDesktopVariant={subj =>
                        onEnterFocusedStudy(
                          subj === "cs408_pages" || subj === "cs408_tcp" ? "cs408" : "math",
                          "practice",
                          { subject: subj },
                        )
                      }
                    />
                  </div>
                ) : null}

                {/* Cross-Day Reunion Hook: Surfaces ○-Lookup 90s Closed-Book Closing Variant! */}
                {scopedRetestHooks.length > 0 ? (
                  <div
                    data-testid="retest-hook-card"
                    className="rounded-tile border border-studio-pine-border bg-studio-pine-soft/45 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-cap font-semibold text-studio-pine">
                          ○ → ● 90 秒闭卷封口 · 上次掀角查过「{scopedRetestHooks[0]!.conceptTitle}」
                        </p>
                        <p className="mt-0.5 text-cap text-text-2">
                          已为你备好 1 道全新换数等价变式，不翻公式一次做对立刻点亮 ●。
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="retest-hook-launch-btn"
                        onClick={() =>
                          onEnterFocusedStudy(
                            scopedRetestHooks[0]!.subject.startsWith("cs408") ? "cs408" : "math",
                            "practice",
                            {
                              subject: scopedRetestHooks[0]!.subject,
                              problemId: scopedRetestHooks[0]!.followUpProblemId,
                            },
                          )
                        }
                        className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-pill border border-studio-pine bg-studio-pine px-3.5 text-cap font-semibold text-studio-on-pine transition-opacity hover:opacity-90"
                      >
                        <span>90 秒闭卷封口</span>
                        <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Best Single Next-Step Card (preserves daily-step-focus & single PrimaryActionButton!) */}
                <PrimaryActionLayer suppressed={reviewOpen}>
                  <div data-testid="daily-step-focus" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-cap font-semibold text-studio-pine">
                        最优下一步 · {COURSE_CATALOG[currentFocus.course].title} · 约 3 分钟
                      </span>
                      <button
                        type="button"
                        onClick={() => setFocusIdx(i => i + 1)}
                        className="text-cap font-medium text-text-3 hover:text-text"
                      >
                        换一个建议 →
                      </button>
                    </div>
                    <h1 className="font-serif text-[20px] font-semibold leading-snug text-text sm:text-[22px]">
                      {currentFocus.title}
                    </h1>
                    <p className="text-ui leading-relaxed text-text-2">{currentFocus.reason}</p>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <PrimaryActionButton
                        data-testid="daily-enter-workbench"
                        onClick={() =>
                          onEnterFocusedStudy(currentFocus.course, "practice", {
                            subject: currentFocus.subject,
                            problemId: currentFocus.problemId,
                            moduleId: currentFocus.moduleId,
                          })
                        }
                      >
                        进入闭卷做题（拿 ●）
                      </PrimaryActionButton>

                      <button
                        type="button"
                        data-testid="sprout-study-block-btn"
                        onClick={() => {
                          const targetNodeId =
                            currentFocus.course === "cs408" ? "408.os.belady" : "math.calc.punctured";
                          onUserSetFocal(targetNodeId, 0.72);
                          sproutBlock({
                            id: `study-${targetNodeId}`,
                            kind: "study_living",
                            nodeId: targetNodeId,
                            collapsed: false,
                            statusTag: `精学 · ${currentFocus.title.slice(0, 14)}`,
                          });
                          onToggleSyncedRail(true, "source");
                        }}
                        className="studio-v11-keycap inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-ui font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                      >
                        <Layers size={14} aria-hidden="true" />
                        <span>在纸内展开活板精学 + 原典</span>
                      </button>

                      <button
                        type="button"
                        onClick={onOpenCapture}
                        className="inline-flex min-h-10 items-center gap-1 rounded-pill px-3 text-ui font-medium text-text-2 hover:bg-studio-well hover:text-text"
                      >
                        <span>拍一道自己的题</span>
                      </button>
                    </div>
                  </div>
                </PrimaryActionLayer>

                {/* Parked Doubts handoff from Focused Study (preserves daily-parked-questions!) */}
                {openDoubts.length > 0 ? (
                  <div
                    data-testid="daily-parked-questions"
                    className="rounded-ctl border border-line bg-studio-well/55 p-3"
                  >
                    <div className="mb-1.5 flex items-center gap-1.5 text-cap font-semibold text-text-2">
                      <HelpCircle size={13} aria-hidden="true" className="text-studio-pine" />
                      <span>你刚才顺手记下的疑问 ({openDoubts.length})</span>
                    </div>
                    <div className="space-y-1.5">
                      {openDoubts.slice(0, 3).map(q => (
                        <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 text-cap">
                          <span className="text-text">{q.text}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => submitDirectorPrompt(`围绕我记下的疑问「${q.text}」，帮我拆透前提、摆出原典并配一道微练`)}
                              className="rounded-pill bg-studio-pine-soft px-2.5 py-0.5 font-medium text-studio-pine"
                            >
                              让导演拆解
                            </button>
                            {onResolveParkedQuestion ? (
                              <button
                                type="button"
                                onClick={() => onResolveParkedQuestion(q.id)}
                                className="rounded-pill px-2 py-0.5 text-text-3 hover:text-text"
                              >
                                已懂
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>

            {/* 3. Option C Living Ink Growing Blocks (`StageBlock[]`) — Sprout smoothly along the student's stream of consciousness */}
            {blocks.length === 0 && lens !== "overview" ? (
              <div
                data-testid="living-zoom-projection-card"
                className="studio-v11-sheet rounded-[17px] p-5 animate-enter"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                  <span className="text-cap font-semibold text-studio-pine">
                    当前焦距 · {OPTICAL_LENSES.find(l => l.id === lens)?.label}（{OPTICAL_LENSES.find(l => l.id === lens)?.scaleLabel}）
                  </span>
                  <span className="text-cap text-text-3">
                    同焦点自动显隐 {projected.visibleNodes.length} 个知识卡片
                  </span>
                </div>
                <div className="mt-3 space-y-2.5">
                  <h2 className="font-serif text-[18px] font-semibold text-text">{focal.title}</h2>
                  <p className="text-ui leading-relaxed text-text-2">
                    {zoom >= 0.65 ? focal.body : focal.skeleton}
                  </p>
                  {focal.pitfall ? (
                    <p className="rounded-md border-l-[3px] border-l-warn bg-warn-soft/70 px-3 py-2 text-cap text-text">
                      <strong>易错红线：</strong>
                      {focal.pitfall}
                    </p>
                  ) : null}
                  {zoom >= 0.65 ? <LivingBretVictorProbe node={focal} /> : null}
                </div>
              </div>
            ) : null}

            {blocks.map(block => {
              const blockNode = graph.nodes.find(n => n.id === block.nodeId) ?? focal;

              // Collapsed 1-line Kyoto Vellum margin pill!
              if (block.collapsed) {
                const pillTitle =
                  block.kind === "director_reply"
                    ? block.title
                    : block.kind === "micro_check"
                      ? `${block.passed ? "● 微练已过" : "○ 学中微练"} · ${block.promptLabel}`
                      : block.statusTag;
                return (
                  <button
                    key={block.id}
                    type="button"
                    data-testid={`living-pill-${block.id}`}
                    onClick={() =>
                      setBlocks(prev => prev.map(b => (b.id === block.id ? { ...b, collapsed: false } : b)))
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-pill border border-dashed border-line-strong bg-studio-panel/85 px-4 py-2 text-left text-cap transition-colors hover:border-studio-pine-border hover:text-studio-pine"
                  >
                    <span className="truncate font-medium text-text-2">✓ {pillTitle}</span>
                    <span className="shrink-0 text-studio-pine">展开重看</span>
                  </button>
                );
              }

              if (block.kind === "network_1hop") {
                const proj = projectLensForFocal(graph, blockNode.id, 0.4, courseScope);
                return (
                  <article
                    key={block.id}
                    data-testid="living-network-block"
                    className="studio-v11-sheet rounded-[17px] p-5 animate-enter"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                      <span className="inline-flex items-center gap-1.5 text-cap font-semibold text-studio-pine">
                        <Network size={14} aria-hidden="true" />
                        <span>1km 脉络 · 仅展「{blockNode.title.slice(0, 14)}」上下游 1 跳</span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setBlocks(prev => prev.map(b => (b.id === block.id ? { ...b, collapsed: true } : b)))
                        }
                        className="inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-cap text-text-3 hover:bg-studio-well hover:text-text"
                      >
                        <Minimize2 size={12} aria-hidden="true" />
                        <span>收成 1 行</span>
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <div className="rounded-ctl bg-studio-well/65 p-3">
                        <p className="text-cap font-semibold text-text-3">前置依赖</p>
                        {proj.upstreamOneHop.length === 0 ? (
                          <p className="mt-1 text-cap text-text-2">已是本章根基概念</p>
                        ) : (
                          proj.upstreamOneHop.map(({ node, edge }) => (
                            <button
                              key={edge.id}
                              type="button"
                              onClick={() => {
                                onUserSetFocal(node.id, 0.72);
                                sproutBlock({
                                  id: `study-${node.id}`,
                                  kind: "study_living",
                                  nodeId: node.id,
                                  collapsed: false,
                                  statusTag: `精学 · ${node.title.slice(0, 14)}`,
                                });
                              }}
                              className="mt-1.5 block w-full rounded-md bg-surface px-2.5 py-1.5 text-left text-cap font-medium text-text hover:text-studio-pine"
                            >
                              {node.title}
                            </button>
                          ))
                        )}
                      </div>
                      <div className="rounded-ctl border border-studio-pine-border bg-studio-pine-soft/45 p-3">
                        <p className="text-cap font-semibold text-studio-pine">◎ 当前焦点</p>
                        <p className="mt-1 text-ui font-semibold text-text">{blockNode.title}</p>
                        <p className="mt-1 text-cap text-text-2">{blockNode.skeleton}</p>
                      </div>
                      <div className="rounded-ctl bg-studio-well/65 p-3">
                        <p className="text-cap font-semibold text-text-3">下游考法</p>
                        {proj.downstreamOneHop.length === 0 ? (
                          <p className="mt-1 text-cap text-text-2">直通真题闭卷验算</p>
                        ) : (
                          proj.downstreamOneHop.map(({ node, edge }) => (
                            <button
                              key={edge.id}
                              type="button"
                              onClick={() => {
                                onUserSetFocal(node.id, 0.72);
                                sproutBlock({
                                  id: `study-${node.id}`,
                                  kind: "study_living",
                                  nodeId: node.id,
                                  collapsed: false,
                                  statusTag: `精学 · ${node.title.slice(0, 14)}`,
                                });
                              }}
                              className="mt-1.5 block w-full rounded-md bg-surface px-2.5 py-1.5 text-left text-cap font-medium text-text hover:text-studio-pine"
                            >
                              {node.title}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  </article>
                );
              }

              if (block.kind === "study_living") {
                const showDeep = zoom >= 0.62;
                return (
                  <article
                    key={block.id}
                    data-testid="living-study-block"
                    className="studio-v11-sheet relative rounded-[17px] p-5 animate-enter"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                      <span className="text-cap font-semibold text-studio-pine">
                        {showDeep ? "骨架 ⇄ 精学（已推近展开推导与探针）" : "骨架视图（推近焦距自动展开推导）"}
                      </span>
                      <div className="flex items-center gap-2">
                        {!showDeep ? (
                          <button
                            type="button"
                            onClick={() => onUserSetZoom(0.75)}
                            className="rounded-pill bg-studio-pine-soft px-2.5 py-0.5 text-cap font-semibold text-studio-pine"
                          >
                            推近看推导
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            setBlocks(prev => prev.map(b => (b.id === block.id ? { ...b, collapsed: true } : b)))
                          }
                          className="inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-cap text-text-3 hover:bg-studio-well hover:text-text"
                        >
                          <Minimize2 size={12} aria-hidden="true" />
                          <span>收成 1 行</span>
                        </button>
                      </div>
                    </div>

                    {/* 280ms Frosted Anti-Spoiler Veil when inline Micro-Check is active */}
                    <div className="relative mt-3">
                      <div
                        className={`space-y-2.5 transition-[opacity,filter] duration-300 ${
                          microVeilActive ? "pointer-events-none select-none opacity-35 blur-[3px]" : ""
                        }`}
                      >
                        <h2 className="font-serif text-[18px] font-semibold text-text">{blockNode.title}</h2>
                        <p className="text-ui font-medium text-text">{blockNode.skeleton}</p>
                        {showDeep ? (
                          <>
                            <p className="text-ui leading-relaxed text-text-2">{blockNode.body}</p>
                            {blockNode.generalFormula ? (
                              <div className="rounded-ctl bg-studio-well/80 px-3.5 py-2.5 font-[family-name:var(--font-math)] text-read text-text">
                                {blockNode.generalFormula}
                              </div>
                            ) : null}
                            {blockNode.pitfall ? (
                              <p className="rounded-md border-l-[3px] border-l-warn bg-warn-soft/75 px-3 py-2 text-cap text-text">
                                <strong>高频红线：</strong>
                                {blockNode.pitfall}
                              </p>
                            ) : null}
                            <LivingBretVictorProbe node={blockNode} />
                          </>
                        ) : null}

                        {/* In-page fractal concept foldout (infinite sub-concept drilldown without leaving page!) */}
                        {concepts.length > 0 ? (
                          <div className="pt-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-cap text-text-3">页内概念折页：</span>
                              {concepts.map(c => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => setFractalConceptId(prev => (prev === c.id ? null : c.id))}
                                  className={`rounded-pill border px-2.5 py-0.5 text-cap font-medium transition-colors ${
                                    fractalConceptId === c.id
                                      ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                                      : "border-line bg-surface text-text-2 hover:text-text"
                                  }`}
                                >
                                  {c.term}
                                </button>
                              ))}
                            </div>
                            {fractalConceptId
                              ? (() => {
                                  const hit = concepts.find(c => c.id === fractalConceptId);
                                  if (!hit) return null;
                                  return (
                                    <div
                                      data-testid="fractal-concept-foldout"
                                      className="mt-2 rounded-ctl border border-studio-pine-border bg-studio-panel p-3 text-cap leading-relaxed animate-enter"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <strong className="text-ui text-studio-pine">{hit.term}</strong>
                                        <button
                                          type="button"
                                          onClick={() => setFractalConceptId(null)}
                                          className="text-text-3 hover:text-text"
                                        >
                                          弹回原句
                                        </button>
                                      </div>
                                      <p className="mt-1 text-text">{hit.perspectives.plain}</p>
                                      <p className="mt-1 text-text-2">
                                        <strong>反例：</strong>
                                        {hit.perspectives.counter}
                                      </p>
                                    </div>
                                  );
                                })()
                              : null}
                          </div>
                        ) : null}
                      </div>

                      {microVeilActive ? (
                        <div
                          data-testid="micro-check-frosted-veil"
                          className="absolute inset-0 flex items-center justify-center rounded-ctl bg-studio-paper/55 backdrop-blur-[2px]"
                        >
                          <span className="rounded-pill border border-studio-pine-border bg-surface px-3.5 py-1.5 text-cap font-semibold text-studio-pine shadow-studio-pill">
                            磨砂遮光帘已合上 · 下方微练防剧透中
                          </span>
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                      <button
                        type="button"
                        data-testid="spawn-inline-micro-btn"
                        onClick={() =>
                          sproutBlock(
                            {
                              id: `micro-${blockNode.linkedProblemId}`,
                              kind: "micro_check",
                              nodeId: blockNode.id,
                              subject: blockNode.linkedSubject,
                              problemId: blockNode.linkedProblemId,
                              promptLabel: `1 步巩固「${blockNode.title.slice(0, 12)}」`,
                              collapsed: false,
                            },
                            false,
                          )
                        }
                        className="studio-v11-keycap inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3.5 text-cap font-semibold text-studio-pine"
                      >
                        <ShieldCheck size={13} aria-hidden="true" />
                        <span>顺手做 1 步学中微练</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onSaveNote(
                            blockNode.title.slice(0, 16),
                            `${blockNode.skeleton}${blockNode.pitfall ? ` 易错：${blockNode.pitfall}` : ""}`,
                            "活板精学",
                          )
                        }
                        className="text-cap font-medium text-text-2 hover:text-studio-pine"
                      >
                        收进本课手记
                      </button>
                    </div>
                  </article>
                );
              }

              if (block.kind === "micro_check") {
                return (
                  <LivingMicroCheckCard
                    key={block.id}
                    block={block}
                    activeVeil={microVeilActive}
                    onToggleVeil={setMicroVeilActive}
                    onMarkPassed={() =>
                      setBlocks(prev =>
                        prev.map(b =>
                          b.id === block.id && b.kind === "micro_check" ? { ...b, passed: true } : b,
                        ),
                      )
                    }
                    onLaunchFormalDrill={() =>
                      onEnterFocusedStudy(block.subject.startsWith("cs408") ? "cs408" : "math", "practice", {
                        subject: block.subject,
                        problemId: block.problemId,
                      })
                    }
                  />
                );
              }

              if (block.kind === "source_excerpt") {
                return (
                  <article
                    key={block.id}
                    data-testid="living-source-block"
                    className="studio-v11-sheet rounded-[17px] p-5 animate-enter"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                      <span className="text-cap font-semibold text-studio-pine">
                        0.1m 原材切片 · {blockNode.refs[0]?.sourceTitle ?? "公开教材原典"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setBlocks(prev => prev.map(b => (b.id === block.id ? { ...b, collapsed: true } : b)))
                        }
                        className="inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-cap text-text-3 hover:bg-studio-well hover:text-text"
                      >
                        <Minimize2 size={12} aria-hidden="true" />
                        <span>收成 1 行</span>
                      </button>
                    </div>
                    <div className="mt-3 space-y-2.5">
                      {blockNode.refs.map(ref => (
                        <blockquote
                          key={ref.id}
                          className="rounded-ctl border-l-[3px] border-l-studio-pine bg-studio-well/65 px-3.5 py-2.5 text-ui leading-relaxed text-text"
                        >
                          <p>“{ref.excerpt}”</p>
                          <footer className="mt-1 font-mono text-cap text-text-3">
                            — {ref.sourceTitle} · {ref.locator}
                          </footer>
                        </blockquote>
                      ))}
                    </div>
                  </article>
                );
              }

              // Director reply block (concise, grounded, collapsible!)
              return (
                <article
                  key={block.id}
                  data-testid="living-director-reply"
                  className="studio-v11-sheet rounded-[17px] p-5 animate-enter"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                    <div className="flex items-center gap-2">
                      <Sparkles size={14} aria-hidden="true" className="text-studio-pine" />
                      <span className="text-ui font-semibold text-text">{block.title}</span>
                      {block.verifiedByRules ? (
                        <span className="rounded-pill bg-verified-soft px-2 py-0.5 text-cap font-medium text-verified">
                          规则已核
                        </span>
                      ) : null}
                      {block.blockedSpoiler ? (
                        <span className="rounded-pill bg-warn-soft px-2 py-0.5 text-cap font-medium text-warn">
                          防剧透保护
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setBlocks(prev => prev.map(b => (b.id === block.id ? { ...b, collapsed: true } : b)))
                      }
                      className="inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-cap text-text-3 hover:bg-studio-well hover:text-text"
                    >
                      <Minimize2 size={12} aria-hidden="true" />
                      <span>收成 1 行</span>
                    </button>
                  </div>
                  <div className="mt-2.5 text-ui leading-relaxed text-text-2">
                    <LearningProse text={block.body} />
                  </div>
                  {block.citations && block.citations.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {block.citations.map((c, idx) => (
                        <span
                          key={`${c.sourceTitle}-${idx}`}
                          className="rounded-pill bg-studio-pine-soft px-2.5 py-0.5 text-cap text-studio-pine"
                        >
                          引自《{c.sourceTitle} · {c.heading}》
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {block.actions && block.actions.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-2.5">
                      {block.actions.map(act => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => onRunAction(act)}
                          className="studio-v11-keycap inline-flex min-h-8 items-center rounded-pill px-3 text-cap font-medium text-text hover:text-studio-pine"
                        >
                          {act.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>

          {/* RIGHT 40% (Desktop >=1024px ONLY): Synced Focal Source / 1-Hop / Notes Rail */}
          {syncedRailOpen ? (
            <aside
              aria-label="同焦点联动副栏"
              className="studio-v11-sheet sticky top-[68px] hidden rounded-[17px] p-4 lg:block"
            >
              {renderSyncedRailBody()}
            </aside>
          ) : null}
        </div>

        {/* Mobile 390px Z-Axis Bottom Drawer (forbids horizontal split!) */}
        {mobileDrawerOpen ? (
          <div className="fixed inset-0 z-40 flex items-end bg-ink/30 lg:hidden">
            <div className="studio-v11-float max-h-[82dvh] w-full overflow-y-auto rounded-t-[22px] p-4 animate-sheet-in">
              {renderSyncedRailBody()}
            </div>
          </div>
        ) : null}

        {/* 4. Bottom Floating Frost Agent Director Bar (Quiet 1-Line Subtitle + Spoken/Typed Staging!) */}
        <section
          aria-label="全能研学导演栏"
          data-testid="director-bar"
          className="studio-v11-float fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+64px)] z-30 mx-auto max-w-[820px] rounded-panel border border-line-strong/80 px-3.5 py-2.5 md:bottom-4"
        >
          {/* ≤36 char Calm Director Subtitle */}
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-cap">
            <span
              data-testid="director-subtitle"
              className="inline-flex min-w-0 items-center gap-1.5 font-medium text-studio-pine"
            >
              <Sparkles size={12} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{directorSubtitle}</span>
            </span>
            <div className="hidden items-center gap-1 sm:flex">
              {(
                [
                  { label: "讲透 Belady 摆原书", prompt: "把 Belady 异常讲透，并把 OSTEP 原文和微练摆出来" },
                  { label: "洛必达反例", prompt: "讲清洛必达非 0/0 陷阱并对比去心约分" },
                  { label: "展 1 跳脉络", prompt: "展开当前知识点的前后脉络关系" },
                ] as const
              ).map(chip => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={busy}
                  onClick={() => submitDirectorPrompt(chip.prompt)}
                  className="rounded-pill bg-studio-well px-2.5 py-0.5 text-cap text-text-2 transition-colors hover:bg-studio-pine-soft hover:text-studio-pine"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={e => {
              e.preventDefault();
              submitDirectorPrompt();
            }}
            className="flex items-end gap-2"
          >
            <textarea
              rows={1}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              aria-label="向 AI 研学助手提问"
              placeholder="直接说你想学什么、对比什么，或输入算式核对（回车即由导演布景）…"
              className="max-h-24 min-h-9 flex-1 resize-none rounded-ctl border border-line bg-surface px-3 py-1.5 text-ui text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            <button
              type="submit"
              data-testid="agent-send-btn"
              disabled={busy || !draft.trim()}
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-ctl border border-studio-pine bg-studio-pine px-3.5 text-ui font-semibold text-studio-on-pine transition-opacity hover:opacity-90 disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <Send size={13} aria-hidden="true" />
              <span>{busy ? "布景中…" : "布景"}</span>
            </button>
          </form>
        </section>
      </div>
  );
}
