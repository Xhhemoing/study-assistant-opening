"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Columns2,
  Compass,
  Eye,
  EyeOff,
  History,
  Layers,
  Network,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { MasteryDot } from "@aistudy/ui";
import {
  DAILY_FOCUS_QUEUE,
  type CourseScope,
  type FocusedCourseId,
} from "./studio-course-scope";
import type {
  StudioAgentActionItem,
  StudioDeconstructReply,
  StudioInlineVerifyCard,
  StudioInlineVerifyReply,
  StudioSuperPlanReply,
} from "./studio-agent-service";
import type { StudioAgentMessage, StudioAgentThread, StudioDogearPin } from "./studio-local-store";
import type { PersistedReviewCard } from "./workbench-local-store";
import type { WorkbenchSubject } from "./workbench-contract";

type AgentDeskMode = "chat" | "super" | "deconstruct";

const QUICK_MENTIONS: readonly { id: string; label: string; prompt: string }[] = [
  { id: "sym_check", label: "@符号实时核算", prompt: "验证 (x-3)(x+2) = x^2-x-6" },
  { id: "lhopital_precondition", label: "@洛必达陷阱", prompt: "洛必达法则什么情况会用错？给我一个考场反例。" },
  { id: "tlb_walk_vs_hit", label: "@408 快表与 TCP", prompt: "快表初始为空时，页表里有映射为什么第一次还是 walk 不是 hit？" },
];

const SUPER_GOALS: readonly string[] = [
  "今晚 25 分钟攻克 0/0 极限与洛必达陷阱",
  "系统理清 408 快表与 LRU 淘汰顺序",
  "根式有理化与去心约分查漏补缺",
];

const SUPER_PREVIEW_STEPS: readonly { num: string; title: string; hint: string }[] = [
  { num: "01", title: "脉络定位", hint: "先在因果脉络图里锁定前置条件与高频翻车点" },
  { num: "02", title: "精读与探针", hint: "打开对应书页精读与可拖拽动态探针，打通第一性原理" },
  { num: "03", title: "无提示真题实测", hint: "从 284 题规则库抽 1 道新变式独立作答，点亮 ●" },
  { num: "04", title: "双墨沉淀收尾", hint: "把错因与关键前提收进自由笔记并排入明日回温" },
];

function DeterministicStepVerifierCard({ card }: { card: StudioInlineVerifyCard }) {
  const [candidate, setCandidate] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<StudioInlineVerifyReply | null>(null);

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    if (!candidate.trim() || checking) return;
    setChecking(true);
    try {
      const res = await fetch("/api/opening/practice/workbench/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_inline_step",
          leftExpr: card.leftExpr,
          candidateExpr: candidate.trim(),
          approachPoint: card.approachPoint,
        }),
      });
      if (!res.ok) throw new Error("VERIFY_FAIL");
      const data = (await res.json()) as StudioInlineVerifyReply;
      setResult(data);
    } catch {
      setResult({
        status: "unknown",
        summary: "规则服务暂未响应",
        detail: "请稍后再点一次规则核对。",
      });
    } finally {
      setChecking(false);
    }
  }

  return (
    <div
      data-testid="agent-inline-verifier"
      className="studio-v16-fold mt-3 space-y-2 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-cap">
        <span className="font-semibold text-studio-pine">{card.promptLabel}</span>
        <span className="font-mono text-text-2">原式：{card.leftExpr}</span>
      </div>
      <form onSubmit={e => void handleVerify(e)} className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={candidate}
          onChange={e => setCandidate(e.target.value)}
          placeholder={card.placeholderExpr}
          aria-label="输入待核对的代数变形步骤"
          className="min-h-9 min-w-[180px] flex-1 rounded-pill border border-line bg-surface px-3.5 font-mono text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
        />
        <button
          type="submit"
          disabled={checking || !candidate.trim()}
          className="keycap-ink inline-flex min-h-9 items-center gap-1 rounded-pill px-3.5 text-cap font-medium disabled:opacity-45"
        >
          <ShieldCheck size={13} aria-hidden="true" />
          <span>{checking ? "核对中…" : "规则核对"}</span>
        </button>
      </form>
      {result ? (
        <div
          role="status"
          className={`rounded-ctl border-l-[3px] px-3 py-2 text-ui ${
            result.status === "valid"
              ? "border-l-verified bg-verified-soft text-text"
              : result.status === "invalid"
                ? "border-l-vermilion bg-vermilion-soft/75 text-text"
                : "border-l-ocr-uncertain bg-ocr-uncertain-soft text-text"
          }`}
        >
          <p className="font-semibold">{result.summary}</p>
          <p className="mt-0.5 text-cap text-text-2">{result.detail}</p>
          {result.witnessText ? (
            <p className="mt-1 font-mono text-cap font-medium text-vermilion">{result.witnessText}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export type StudioAgentPanelProps = {
  isSideMode?: boolean;
  peerViewLabel?: string;
  peerContextHint?: string;
  activeProblemLocked?: boolean;
  courseScope?: CourseScope;
  onChangeCourseScope?: (scope: CourseScope) => void;
  reviewDueCount?: number;
  solidTotal?: number;
  practicedTotal?: number;
  onStartDailyReview?: () => void;
  onEnterFocusedStudy?: (course: FocusedCourseId, target: "workbench" | "explore", subject?: WorkbenchSubject, problemId?: string, moduleId?: string) => void;
  threads?: readonly StudioAgentThread[];
  activeThreadId?: string;
  onCreateThread?: () => void;
  onSelectThread?: (threadId: string) => void;
  onDeleteThread?: (threadId: string) => void;
  messages: readonly StudioAgentMessage[];
  pendingMistakeCards?: readonly PersistedReviewCard[];
  pins?: readonly StudioDogearPin[];
  busy?: boolean;
  initialDraft?: string;
  onConsumeInitialDraft?: () => void;
  onSendPrompt: (prompt: string, mentionTopicId?: string) => void;
  onRunAction: (action: StudioAgentActionItem) => void;
  onSaveNote?: (cue: string, body: string, sourceLabel: string) => void;
  onClearHistory?: () => void;
};

/**
 * First-Class Daily Learning Sequence Agent Desk ⇄ Isomorphic Peer-Aware Side Agent (V12):
 * - Organized in the chronological order of how a real student studies every day:
 *   Beat 1 (3-min Warmup Review) -> Beat 2 (Today's #1 Next Step into Focused Study) -> Beat 3 (Ask/Verify/Deconstruct + Honest ●/○ Closure).
 * - Automatically collapses the Daily Rhythm ribbon once active conversation deepens (>2 messages).
 * - Ironclad server anti-spoiler guard when paired with a locked practice problem.
 */
export function StudioAgentPanel({
  isSideMode = false,
  peerViewLabel,
  peerContextHint,
  activeProblemLocked = false,
  courseScope = "all",
  onChangeCourseScope: _onChangeCourseScope,
  reviewDueCount = 0,
  solidTotal = 2,
  practicedTotal = 2,
  onStartDailyReview,
  onEnterFocusedStudy,
  threads = [],
  activeThreadId,
  onCreateThread,
  onSelectThread,
  onDeleteThread,
  messages,
  pendingMistakeCards = [],
  pins: _pins = [],
  busy = false,
  initialDraft,
  onConsumeInitialDraft,
  onSendPrompt,
  onRunAction,
  onSaveNote,
  onClearHistory,
}: StudioAgentPanelProps) {
  const [deskMode, setDeskMode] = useState<AgentDeskMode>("chat");
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState("");
  const [rhythmExpandedOverride, setRhythmExpandedOverride] = useState<boolean | null>(null);
  const [focusIdx, setFocusIdx] = useState(0);

  const [draft, setDraft] = useState("");
  const [selectedMention, setSelectedMention] = useState<string | undefined>(undefined);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef(messages.length);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imeGuardUntilRef = useRef(0);

  // Super-Agent orchestration state
  const [superGoal, setSuperGoal] = useState("");
  const [superBusy, setSuperBusy] = useState(false);
  const [superPlan, setSuperPlan] = useState<StudioSuperPlanReply | null>(null);

  // External AI Deconstruction (Blind-Recall) state
  const [extText, setExtText] = useState("");
  const [extBusy, setExtBusy] = useState(false);
  const [extResult, setExtResult] = useState<StudioDeconstructReply | null>(null);
  const [extClozeOpen, setExtClozeOpen] = useState(false);

  const filteredFocusQueue = useMemo(() => {
    if (courseScope === "all") return DAILY_FOCUS_QUEUE;
    return DAILY_FOCUS_QUEUE.filter(item => item.course === courseScope);
  }, [courseScope]);

  const currentFocus = filteredFocusQueue[focusIdx % Math.max(1, filteredFocusQueue.length)] ?? DAILY_FOCUS_QUEUE[0]!;
  const showFullRhythm = rhythmExpandedOverride !== null ? rhythmExpandedOverride : messages.length <= 2;

  useEffect(() => {
    setFocusIdx(0);
  }, [courseScope]);

  useEffect(() => {
    if (initialDraft && initialDraft.trim()) {
      setDeskMode("chat");
      setDraft(initialDraft);
      onConsumeInitialDraft?.();
      window.requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, [initialDraft, onConsumeInitialDraft]);

  useEffect(() => {
    if (messages.length > prevMsgCountRef.current) {
      feedEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    }
    prevMsgCountRef.current = messages.length;
  }, [messages.length]);

  function submitCurrent() {
    const clean = draft.trim();
    if (!clean || busy) return;
    setDraft("");
    const mention = selectedMention;
    setSelectedMention(undefined);
    onSendPrompt(clean, mention);
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    submitCurrent();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || Date.now() < imeGuardUntilRef.current) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitCurrent();
    }
  }

  async function runSuperPlan(goalText: string) {
    const clean = goalText.trim();
    if (!clean || superBusy) return;
    setSuperGoal(clean);
    setSuperBusy(true);
    try {
      const res = await fetch("/api/opening/practice/workbench/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "super_agent_plan", goal: clean }),
      });
      if (!res.ok) throw new Error("PLAN_FAIL");
      const data = (await res.json()) as StudioSuperPlanReply;
      setSuperPlan(data);
    } catch {
      setSuperPlan(null);
    } finally {
      setSuperBusy(false);
    }
  }

  async function runExternalDeconstruct(e: FormEvent) {
    e.preventDefault();
    const clean = extText.trim();
    if (!clean || extBusy) return;
    setExtBusy(true);
    setExtClozeOpen(false);
    try {
      const res = await fetch("/api/opening/practice/workbench/studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deconstruct_external_ai", pastedText: clean }),
      });
      if (!res.ok) throw new Error("DECONSTRUCT_FAIL");
      const data = (await res.json()) as StudioDeconstructReply;
      setExtResult(data);
    } catch {
      setExtResult(null);
    } finally {
      setExtBusy(false);
    }
  }

  const mistakeHandoffs = pendingMistakeCards.filter(c => c.fromWorkbenchMistake).slice(0, 2);
  const visibleThreads = threads.filter(t => {
    const q = threadSearch.trim().toLowerCase();
    return !q || t.title.toLowerCase().includes(q);
  });

  return (
    <section
      data-testid="studio-agent-panel"
      data-studio-selectable="agent"
      aria-label="AI 研学助手"
      className={
        isSideMode
          ? "studio-v11-sheet flex h-full min-h-[520px] flex-col gap-3 rounded-panel p-4"
          : `mx-auto flex min-h-[calc(100dvh-132px)] w-full max-w-[900px] flex-col gap-3.5 pb-4 pt-1 md:min-h-[calc(100dvh-96px)] md:gap-4 ${
              deskMode === "chat" ? "justify-between" : "justify-start"
            }`
      }
    >
      {/* Header or Peer Context Radar */}
      {isSideMode ? (
        <div className="space-y-2 border-b border-line pb-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-read font-semibold text-text">
              <Sparkles size={15} aria-hidden="true" className="text-studio-pine" />
              <span>伴学 Agent</span>
            </span>
            <span className="rounded-pill bg-studio-well px-2.5 py-0.5 text-cap font-medium text-text-2">
              符号引擎已连接
            </span>
          </div>
          {peerViewLabel ? (
            <div className="studio-v16-fold flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-studio-pine px-3 py-2 text-ui text-studio-pine">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                <Compass size={14} aria-hidden="true" className="shrink-0" />
                <span className="truncate">
                  正协同左侧「{peerViewLabel}」{activeProblemLocked ? " · 防剧透保护中" : ""}
                </span>
              </span>
              {peerContextHint ? (
                <button
                  type="button"
                  onClick={() => onSendPrompt(peerContextHint)}
                  disabled={busy}
                  className="studio-v11-keycap shrink-0 rounded-pill px-2.5 py-0.5 text-cap font-medium text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  结合左侧拆解
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <header className="space-y-3 border-b border-line pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <h1 className="font-serif text-[22px] font-semibold leading-tight tracking-[-0.02em] text-text sm:text-[26px]">
                日常研学 · Agent
              </h1>
              <p className="text-ui-lg text-text-2 sm:text-read">
                按「① 回温热身 → ② 主攻进入专门学 → ③ 随手问验与收尾」顺序统筹跨课推进。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {threads.length > 0 && onSelectThread ? (
                <button
                  type="button"
                  data-testid="agent-threads-toggle"
                  aria-expanded={threadsOpen}
                  onClick={() => setThreadsOpen(v => !v)}
                  className={`inline-flex min-h-9 items-center gap-1 rounded-sm border px-2.5 text-ui font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${
                    threadsOpen
                      ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                      : "border-line bg-surface text-text-2 hover:bg-studio-well hover:text-text"
                  }`}
                >
                  <History size={13} aria-hidden="true" />
                  <span>历史 ({threads.length})</span>
                </button>
              ) : null}
              {onCreateThread ? (
                <button
                  type="button"
                  data-testid="agent-new-thread-btn"
                  onClick={() => {
                    onCreateThread();
                    setDeskMode("chat");
                  }}
                  className="inline-flex min-h-9 items-center gap-1 rounded-sm border border-line bg-surface px-2.5 text-ui font-medium text-text hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>新对话</span>
                </button>
              ) : onClearHistory && messages.length > 1 ? (
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="inline-flex min-h-9 items-center gap-1 rounded-sm border border-line bg-surface px-2.5 text-ui font-medium text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>新对话</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Chronological 3-Beat Daily Learning Sequence Track (Cross-Course Orchestration) */}
          {deskMode === "chat" && (onEnterFocusedStudy || onStartDailyReview) ? (
            <section
              data-testid="agent-daily-rhythm"
              aria-label="今日日常学习顺序"
              className="rounded-card border border-line bg-studio-panel p-3.5 shadow-studio-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-cap font-semibold text-studio-pine">今日推进顺序</span>
                  <span className="rounded-pill border border-line bg-surface px-2 py-0.5 text-[11.5px] font-medium text-text-2">
                    {courseScope === "all" ? "跨课全部 · 可在左上切换单课" : courseScope === "math" ? "当前仅看高等数学" : "当前仅看计算机 408"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRhythmExpandedOverride(!showFullRhythm)}
                  className="inline-flex min-h-7 items-center gap-1 rounded-md px-2 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text"
                >
                  <span>{showFullRhythm ? "收起顺序" : "展开顺序"}</span>
                  <ChevronDown
                    size={13}
                    aria-hidden="true"
                    className={`transition-transform duration-150 ${showFullRhythm ? "rotate-180" : ""}`}
                  />
                </button>
              </div>

              {showFullRhythm ? (
                <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-3">
                  {/* Beat 1: Warmup Review */}
                  <div className="flex flex-col justify-between gap-2 rounded-ctl border border-line bg-surface p-3">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1 text-cap">
                        <span className="font-mono font-semibold text-studio-pine">01 · 回温热身</span>
                        <span className="rounded-pill bg-studio-well px-2 py-0.5 font-mono text-[11px] tabular-nums text-text-2">
                          {reviewDueCount > 0 ? `待温 ${reviewDueCount} 张` : "已完成"}
                        </span>
                      </div>
                      <p className="text-ui font-semibold text-text">
                        {reviewDueCount > 0 ? "先花 3 分钟过跨课轻辨卡" : "今日 3 张温和回温已完成"}
                      </p>
                      <p className="text-cap leading-relaxed text-text-2">
                        轻辨只记 ○，帮你找回手感再进桌前硬核做题。
                      </p>
                    </div>
                    {onStartDailyReview ? (
                      <button
                        type="button"
                        onClick={onStartDailyReview}
                        className="inline-flex min-h-8 items-center justify-between rounded-md border border-line-strong bg-studio-panel px-2.5 text-cap font-medium text-text hover:border-studio-pine-border hover:text-studio-pine"
                      >
                        <span>{reviewDueCount > 0 ? "开始 3 分钟回温" : "回顾轻辨卡"}</span>
                        <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  {/* Beat 2: Today's #1 Main Action -> Enter Focused Study Plane */}
                  <div className="flex flex-col justify-between gap-2 rounded-ctl border border-studio-pine-border bg-surface p-3">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1 text-cap">
                        <span className="font-mono font-semibold text-studio-pine">
                          02 · 主攻专学 · {currentFocus.courseShort}
                        </span>
                        <button
                          type="button"
                          onClick={() => setFocusIdx(i => i + 1)}
                          aria-label="换一条今日主攻"
                          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-text-2 hover:bg-studio-well hover:text-text"
                        >
                          <RefreshCw size={10} aria-hidden="true" />
                          <span>换一件</span>
                        </button>
                      </div>
                      <p className="text-ui font-semibold text-text">{currentFocus.title}</p>
                      <p className="line-clamp-2 text-cap leading-relaxed text-text-2">{currentFocus.reason}</p>
                    </div>
                    {onEnterFocusedStudy ? (
                      <button
                        type="button"
                        data-testid="daily-enter-workbench"
                        onClick={() =>
                          onEnterFocusedStudy(
                            currentFocus.course,
                            "workbench",
                            currentFocus.subject,
                            currentFocus.problemId,
                            currentFocus.moduleId,
                          )
                        }
                        className="inline-flex min-h-8 w-full items-center justify-center gap-1 rounded-md border border-studio-pine bg-studio-pine px-2.5 text-cap font-medium text-studio-on-pine"
                      >
                        <span>进入专门学习做这道</span>
                        <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  {/* Beat 3: Honest Ledger Closure & Mistake Handoff */}
                  <div className="flex flex-col justify-between gap-2 rounded-ctl border border-line bg-surface p-3">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1 text-cap">
                        <span className="font-mono font-semibold text-studio-pine">03 · 问答与收尾</span>
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-text">
                          <span className="inline-flex items-center gap-0.5 text-verified">
                            <MasteryDot solid /> {solidTotal}
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-text-2">
                            <MasteryDot solid={false} /> {practicedTotal}
                          </span>
                        </span>
                      </div>
                      {mistakeHandoffs.length > 0 ? (
                        <>
                          <p className="text-ui font-semibold text-text">带回 {mistakeHandoffs.length} 道刚出错的题</p>
                          <p className="line-clamp-1 font-mono text-cap text-text-2">{mistakeHandoffs[0]!.math}</p>
                        </>
                      ) : (
                        <>
                          <p className="text-ui font-semibold text-text">随时核对公式或排计划</p>
                          <p className="text-cap leading-relaxed text-text-2">
                            在下方直接问概念、验算步骤，或切「多步编排」统筹今晚。
                          </p>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (mistakeHandoffs.length > 0) {
                          onSendPrompt(
                            `帮我拆解刚才做错的这道题为什么容易卡壳（先讲思路和边界反例，不要只背结论）：${mistakeHandoffs[0]!.math}`,
                          );
                        } else {
                          onSendPrompt("帮我安排今晚 25 分钟的高数与 408 联合复习节奏");
                        }
                      }}
                      className="inline-flex min-h-8 items-center justify-between rounded-md border border-line-strong bg-studio-panel px-2.5 text-cap font-medium text-text hover:border-studio-pine-border hover:text-studio-pine"
                    >
                      <span>{mistakeHandoffs.length > 0 ? "带入下方拆解错因" : "生成今晚跨课安排"}</span>
                      <Sparkles size={12} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-cap text-text-2">
                  <span>① 回温 {reviewDueCount} 张</span>
                  <span>·</span>
                  <span>② 主攻：{currentFocus.courseShort} {currentFocus.title}</span>
                  <span>·</span>
                  <span className="font-mono tabular-nums text-text">
                    ● {solidTotal} / ○ {practicedTotal}
                  </span>
                </div>
              )}
            </section>
          ) : null}

          {/* Agent 3 Power Modes Switcher — single-row zero-wrap at 390px */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Agent 工作模式"
              className="studio-v11-lens grid w-full grid-cols-3 gap-1 rounded-[10px] p-0.5 sm:inline-flex sm:w-auto"
            >
              {(
                [
                  { id: "chat", label: "研学对话", icon: Sparkles },
                  { id: "super", label: "多步编排", icon: Layers },
                  { id: "deconstruct", label: "验外部 AI 讲解", shortLabel: "外部验懂", icon: ClipboardCheck },
                ] as const
              ).map(m => {
                const Icon = m.icon;
                const active = deskMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    data-testid={`agent-mode-${m.id}`}
                    aria-selected={active}
                    onClick={() => setDeskMode(m.id)}
                    className={`inline-flex min-h-9 items-center justify-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring sm:min-h-8 sm:gap-1.5 sm:px-3 sm:text-ui ${
                      active ? "studio-v11-lens-active text-studio-pine" : "text-text-2 hover:text-text"
                    }`}
                  >
                    <Icon size={13} aria-hidden="true" className="shrink-0" />
                    {"shortLabel" in m ? (
                      <>
                        <span className="sm:hidden">{m.shortLabel}</span>
                        <span className="hidden sm:inline">{m.label}</span>
                      </>
                    ) : (
                      <span>{m.label}</span>
                    )}
                  </button>
                );
              })}
            </div>
            <span className="hidden items-center gap-1 text-ui font-medium text-text-2 sm:inline-flex">
              <ShieldCheck size={13} aria-hidden="true" className="text-studio-pine" />
              <span>符号规则双轨 · 跨课防剧透</span>
            </span>
          </div>

          {/* Collapsible Multi-Thread History Tray */}
          {threadsOpen && onSelectThread ? (
            <div
              data-testid="agent-thread-tray"
              className="space-y-2 rounded-ctl border border-line bg-studio-panel p-3"
            >
              <div className="flex items-center gap-2">
                <input
                  type="search"
                  value={threadSearch}
                  onChange={e => setThreadSearch(e.target.value)}
                  placeholder="搜索历史研学对话…"
                  aria-label="搜索历史研学对话"
                  className="min-h-8 flex-1 rounded-md border border-line bg-surface px-2.5 text-cap text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                />
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {visibleThreads.map(th => {
                  const active = th.id === activeThreadId;
                  return (
                    <div
                      key={th.id}
                      className={`flex items-center justify-between gap-1.5 rounded-md border px-2.5 py-1.5 ${
                        active
                          ? "border-studio-pine-border bg-studio-pine-soft/65 text-studio-pine"
                          : "border-line bg-surface text-text"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(th.id);
                          setDeskMode("chat");
                        }}
                        className="min-w-0 flex-1 truncate text-left text-ui font-medium"
                      >
                        {th.title}
                      </button>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-3">
                        {th.messages.length}
                      </span>
                      {onDeleteThread && threads.length > 1 ? (
                        <button
                          type="button"
                          aria-label={`删除对话：${th.title}`}
                          onClick={() => onDeleteThread(th.id)}
                          className="rounded p-1 text-text-3 hover:bg-studio-well hover:text-text"
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </header>
      )}

      {/* Mode B: Super-Agent Multi-Step Orchestration */}
      {!isSideMode && deskMode === "super" ? (
        <div data-testid="agent-super-panel" className="space-y-4">
          <div className="space-y-3 rounded-card border border-line bg-surface p-5 shadow-studio-card">
            <h2 className="font-serif text-[19px] font-semibold text-text">多步研学自动编排</h2>
            <p className="text-ui-lg text-text-2">
              输入你今晚的学习目标，Agent 一次拆成「脉络定位 → 精读讲义 → 分栏无提示真题 → 双墨提纲」4 步直达链路。
            </p>
            <form
              onSubmit={e => {
                e.preventDefault();
                void runSuperPlan(superGoal || SUPER_GOALS[0]!);
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="text"
                value={superGoal}
                onChange={e => setSuperGoal(e.target.value)}
                placeholder="输入今晚目标，如：攻克洛必达与根式共轭"
                aria-label="多步编排学习目标"
                className="min-h-11 min-w-0 flex-1 rounded-md border border-line-strong bg-studio-paper px-3.5 text-read text-text placeholder:text-text-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
              />
              <button
                type="submit"
                disabled={superBusy}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border border-studio-pine bg-studio-pine px-4 text-ui-lg font-medium text-studio-on-pine transition-transform duration-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:border-line-strong disabled:bg-studio-well disabled:text-text-2 sm:w-auto"
              >
                <Layers size={14} aria-hidden="true" />
                <span>{superBusy ? "编排中…" : "生成 4 步研学链路"}</span>
              </button>
            </form>
            <div className="space-y-1.5">
              <p className="text-ui font-medium text-text">点选下方快捷目标，直接运行 4 步编排：</p>
              <div className="flex flex-wrap gap-1.5">
                {SUPER_GOALS.map(g => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => void runSuperPlan(g)}
                    className="min-h-9 rounded-pill border border-line-strong bg-studio-well px-3 text-cap font-medium text-text hover:border-studio-pine-border hover:bg-studio-pine-soft hover:text-studio-pine"
                  >
                    {g} →
                  </button>
                ))}
              </div>
            </div>
          </div>

          {superPlan ? (
            <div data-testid="agent-super-result" className="space-y-3 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card">
              <div className="border-b border-line pb-2.5">
                <h3 className="font-serif text-[18px] font-semibold text-text">{superPlan.goalTitle}</h3>
                <p className="mt-1 text-ui-lg text-text-2">{superPlan.summary}</p>
              </div>
              <ol className="space-y-2.5">
                {superPlan.steps.map(st => (
                  <li key={st.id} className="rounded-ctl border border-line bg-surface p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-ui-lg font-semibold text-text">
                        <CheckCircle2 size={15} aria-hidden="true" className="text-verified" />
                        <span>{st.label}</span>
                      </span>
                      {st.action ? (
                        <button
                          type="button"
                          onClick={() => onRunAction(st.action!)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-md border border-studio-pine-border bg-studio-pine-soft px-2.5 text-cap font-medium text-studio-pine hover:opacity-90"
                        >
                          <span>{st.action.label}</span>
                          <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    <p className="mt-1.5 font-serif text-ui-lg leading-relaxed text-text-2">{st.output}</p>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="rounded-card border border-line bg-studio-panel p-5">
              <p className="text-ui font-semibold text-text">每次编排固定生成 4 步可执行闭环</p>
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {SUPER_PREVIEW_STEPS.map(s => (
                  <div key={s.num} className="rounded-ctl border border-line bg-surface p-3.5">
                    <span className="font-mono text-cap font-semibold text-studio-pine">步骤 {s.num} · {s.title}</span>
                    <p className="mt-1 text-ui text-text-2">{s.hint}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Mode C: Paste External AI Explanation -> Blind Recall Verification */}
      {!isSideMode && deskMode === "deconstruct" ? (
        <div data-testid="agent-deconstruct-panel" className="space-y-4">
          <form
            onSubmit={e => void runExternalDeconstruct(e)}
            className="space-y-3 rounded-card border border-line bg-surface p-5 shadow-studio-card"
          >
            <div>
              <h2 className="font-serif text-[19px] font-semibold text-text">贴入豆包 / ChatGPT 讲解 · 闭卷验真懂</h2>
              <p className="mt-1 text-ui-lg text-text-2">
                看别人生成的长答案最容易产生“看懂幻觉”。把那段讲解粘贴进来，拆出核心前提、生成一条闭卷挖空与一个边界反例追问。
              </p>
            </div>
            <textarea
              rows={4}
              value={extText}
              onChange={e => setExtText(e.target.value)}
              placeholder="把你在外部 AI 看到的解题讲解或概念段落粘贴到这里，例如：使用洛必达法则直接对分子分母分别求导，即可快速得到极限值…"
              aria-label="粘贴外部 AI 讲解内容"
              className="w-full resize-y rounded-md border border-line-strong bg-studio-paper p-3 font-serif text-read leading-relaxed text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  setExtText("使用洛必达法则时，遇到分式直接对分子分母分别求导就能快速求出极限结果。")
                }
                className="min-h-8 rounded-pill border border-line-strong bg-studio-well px-3 text-cap font-medium text-text hover:border-studio-pine-border"
              >
                填入示例外部讲解
              </button>
              <button
                type="submit"
                disabled={extBusy || !extText.trim()}
                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-md border border-studio-pine bg-studio-pine px-4 text-ui font-medium text-studio-on-pine disabled:cursor-not-allowed disabled:border-line-strong disabled:bg-studio-well disabled:text-text-2 sm:w-auto"
              >
                <ClipboardCheck size={14} aria-hidden="true" />
                <span>{extBusy ? "拆解中…" : "生成闭卷挖空与反例"}</span>
              </button>
            </div>
          </form>

          {extResult ? (
            <article
              data-testid="agent-deconstruct-result"
              className="space-y-3 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card"
            >
              <h3 className="font-serif text-[18px] font-semibold text-text">{extResult.topicTitle}</h3>
              <p className="font-serif text-read leading-relaxed text-text-2">{extResult.corePremise}</p>

              <div className="rounded-ctl border border-dashed border-studio-pine-border bg-surface p-4 font-serif text-read leading-[1.8] text-text">
                <span>{extResult.clozeBefore}</span>
                <button
                  type="button"
                  onClick={() => setExtClozeOpen(v => !v)}
                  className="mx-1 inline-flex items-center gap-1 rounded-sm border border-studio-pine-border bg-studio-pine-soft px-2.5 py-0.5 font-sans text-ui font-semibold text-studio-pine"
                >
                  {extClozeOpen ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
                  <span>{extClozeOpen ? extResult.clozeBlank : "点击揭开关键前提"}</span>
                </button>
                <span>{extResult.clozeAfter}</span>
              </div>

              <div className="rounded-md border border-line bg-ocr-uncertain-soft/80 p-3 text-ui-lg text-text">
                {extResult.counterQuestion}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setDeskMode("chat");
                    onSendPrompt(`我刚核对完这段外部讲解，请就这个反例追问我：${extResult.counterQuestion}`);
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-studio-pine-border bg-studio-pine-soft px-3 text-ui font-medium text-studio-pine"
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>带进对话继续追问</span>
                </button>
                {onSaveNote ? (
                  <button
                    type="button"
                    onClick={() => onSaveNote(extResult.topicTitle, extResult.noteExcerpt, "外部讲解闭卷复述")}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-ui font-medium text-text hover:bg-studio-well"
                  >
                    <BookmarkPlus size={13} aria-hidden="true" />
                    <span>收进自由笔记</span>
                  </button>
                ) : null}
              </div>
            </article>
          ) : null}
        </div>
      ) : null}

      {/* Mode A: Conversation Stream + Live Symbolic Verifier + Composer */}
      {isSideMode || deskMode === "chat" ? (
        <>
          <div
            aria-live="polite"
            className={
              isSideMode
                ? "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5"
                : "flex flex-col gap-4"
            }
          >
            {messages.map(msg =>
              msg.role === "user" ? (
                <div
                  key={msg.id}
                  className="ml-auto max-w-[88%] rounded-[18px] bg-studio-pine-soft px-4 py-2.5 text-read text-text"
                >
                  {msg.body}
                </div>
              ) : (
                <article
                  key={msg.id}
                  data-testid="agent-reply-card"
                  className="studio-v11-sheet rounded-[17px] p-4 sm:p-5"
                >
                  {msg.traces && msg.traces.length > 0 ? (
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      {msg.traces.map((tr, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center rounded-pill bg-studio-well px-2.5 py-0.5 text-cap text-text-2"
                        >
                          {tr}
                        </span>
                      ))}
                      {msg.blockedSpoiler ? (
                        <span className="inline-flex items-center rounded-pill bg-ocr-uncertain-soft px-2.5 py-0.5 text-cap font-medium text-ocr-uncertain">
                          已防剧透
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {msg.title ? (
                    <h2 className="text-balance font-serif text-[17px] font-semibold leading-snug text-text sm:text-[18px]">
                      {msg.title}
                    </h2>
                  ) : null}
                  <div className="mt-1.5 space-y-1.5 whitespace-pre-line font-serif text-ui-lg leading-[1.72] text-text sm:text-read sm:leading-[1.78]">
                    {msg.body}
                  </div>
                  {msg.inlineVerifyCard ? (
                    <DeterministicStepVerifierCard card={msg.inlineVerifyCard} />
                  ) : null}
                  {msg.actions && msg.actions.length > 0 ? (
                    <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                      {msg.actions.map(act => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => onRunAction(act)}
                          className="studio-v11-keycap inline-flex min-h-9 items-center gap-1.5 rounded-pill px-3.5 py-1.5 text-ui font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                        >
                          {act.kind === "open_explore" ? (
                            <BookOpen size={14} aria-hidden="true" />
                          ) : act.kind === "open_explore_subview" ? (
                            <Network size={14} aria-hidden="true" />
                          ) : act.kind === "open_split_practice" ? (
                            <Columns2 size={14} aria-hidden="true" />
                          ) : act.kind === "save_note" ? (
                            <BookmarkPlus size={14} aria-hidden="true" />
                          ) : (
                            <ArrowRight size={14} aria-hidden="true" />
                          )}
                          <span>{act.label}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </article>
              ),
            )}
            {busy ? (
              <div className="studio-v16-fold px-4 py-3 text-ui-lg text-text-2">
                正在对照规则库、符号引擎与讲义整理回答…
              </div>
            ) : null}
            <div ref={feedEndRef} />
          </div>

          {/* Quick @Mention Chips + Composer */}
          <div className="studio-v11-sheet mt-auto space-y-2.5 rounded-sheet p-3.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="快捷引用概念或验算">
              {QUICK_MENTIONS.map(m => {
                const active = selectedMention === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setSelectedMention(m.id === "sym_check" ? undefined : m.id);
                      setDraft(m.prompt);
                      textareaRef.current?.focus();
                    }}
                    className={`min-h-8 rounded-pill px-3 text-cap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
                      active
                        ? "bg-studio-pine-soft text-studio-pine font-semibold"
                        : "studio-v11-keycap text-text-2 hover:text-text"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleFormSubmit} className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                rows={2}
                value={draft}
                onChange={e => setDraft(e.target.value)}
                onCompositionEnd={() => {
                  imeGuardUntilRef.current = Date.now() + 100;
                }}
                onKeyDown={handleKeyDown}
                placeholder={
                  activeProblemLocked
                    ? "问概念、查边界，或质疑判错（提示到第 4 级前不会直接剧透本题答案）…"
                    : "直接发「验证 (x-3)(x+2)=x^2-x-6」「求导 x^3-3x」、问概念反例或粘贴真题…"
                }
                aria-label="向 AI 研学助手提问"
                className="min-h-11 flex-1 resize-none rounded-ctl border border-line bg-studio-paper px-3.5 py-2 text-read leading-relaxed text-text placeholder:text-text-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
              />
              <button
                type="submit"
                data-testid="agent-send-btn"
                disabled={busy || !draft.trim()}
                className="keycap-ink inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-pill px-4 text-ui-lg font-medium transition-transform duration-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <Send size={14} aria-hidden="true" />
                <span>发送</span>
              </button>
            </form>
          </div>
        </>
      ) : null}
    </section>
  );
}
