"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Columns2,
  Eye,
  EyeOff,
  FileText,
  HelpCircle,
  History,
  Layers,
  Network,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MasteryDot, PrimaryActionButton, PrimaryActionLayer } from "@aistudy/ui";
import { GentleReviewSurface } from "./gentle-surfaces";
import {
  COURSE_CATALOG,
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
import type { StudioAgentMessage, StudioAgentThread, StudioParkedQuestion } from "./studio-local-store";
import type { PersistedReviewCard } from "./workbench-local-store";
import type { WorkbenchSubject } from "./workbench-contract";

type InlineToolDrawer = "none" | "super" | "deconstruct";

const SUPER_GOALS: readonly string[] = [
  "今晚 25 分钟攻克 0/0 极限与洛必达陷阱",
  "系统理清 408 快表与 LRU 淘汰顺序",
  "根式有理化与去心约分查漏补缺",
];

function InlineStepVerifier({ card }: { card: StudioInlineVerifyCard }) {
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
      setResult((await res.json()) as StudioInlineVerifyReply);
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
      className="mt-3 space-y-2 rounded-ctl bg-studio-well/75 p-3"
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
          className="min-h-9 min-w-[180px] flex-1 rounded-md border border-line-strong bg-surface px-3 font-mono text-ui text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
        />
        <button
          type="submit"
          disabled={checking || !candidate.trim()}
          className="inline-flex min-h-9 items-center gap-1 rounded-md border border-studio-pine bg-studio-pine px-3 text-cap font-medium text-studio-on-pine disabled:border-line-strong disabled:bg-surface disabled:text-text-2"
        >
          <ShieldCheck size={13} aria-hidden="true" />
          <span>{checking ? "核对中…" : "规则核对"}</span>
        </button>
      </form>
      {result ? (
        <div
          role="status"
          className={`rounded-md border-l-[3px] px-3 py-2 text-ui ${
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

export type StudioDailyAgentStreamProps = {
  courseScope: CourseScope;
  initialReviewExpanded?: boolean;
  pendingReviewCards: readonly PersistedReviewCard[];
  dailyCap: number;
  reviewedTodayCount: number;
  mathSolidDelta: number;
  mathPracticeDelta: number;
  cs408SolidDelta: number;
  cs408PracticeDelta: number;
  onCompleteReviewCard: (cardId: string) => void;
  onResetReview: () => void;
  onApplyDailyCap: (cap: number) => void;
  onEnterFocusedStudy: (
    course: FocusedCourseId,
    need: "mindmap" | "learn" | "practice" | "sources",
    options?: { subject?: WorkbenchSubject; problemId?: string; moduleId?: string },
  ) => void;
  threads: readonly StudioAgentThread[];
  activeThreadId: string;
  onCreateThread: () => void;
  onSelectThread: (id: string) => void;
  onDeleteThread: (id: string) => void;
  messages: readonly StudioAgentMessage[];
  parkedQuestions?: readonly StudioParkedQuestion[];
  groundedMaterialCount?: number;
  onResolveParkedQuestion?: (id: string) => void;
  busy: boolean;
  initialDraft?: string;
  onConsumeInitialDraft?: () => void;
  onSendPrompt: (prompt: string, mentionTopicId?: string) => void;
  onRunAction: (action: StudioAgentActionItem) => void;
  onSaveNote: (cue: string, body: string, sourceLabel: string) => void;
  onOpenCapture: () => void;
};

/**
 * Plane A · 日常学习（Agent 主流 — V13 Kyoto Vellum）
 * Built strictly around the chronological order of how a real student studies every day:
 *   1) Warmup Review (inline 3-min cross-course light cards — zero separate tab jump!)
 *   2) Today's #1 Main Action (1 crisp ceramic focal card -> 1-click into Course-Focused Study)
 *   3) Seamless Q&A, Symbolic Step Verification, On-Demand Multi-Step Plan / External AI Check & Honest ●/○ Closure
 * Zero box-in-box clutter, zero 5-layer toolbar stacks, strictly <=1 solid primary CTA.
 */
export function StudioDailyAgentStream({
  courseScope,
  initialReviewExpanded = false,
  pendingReviewCards,
  dailyCap,
  reviewedTodayCount,
  mathSolidDelta,
  mathPracticeDelta,
  cs408SolidDelta,
  cs408PracticeDelta,
  onCompleteReviewCard,
  onResetReview,
  onApplyDailyCap,
  onEnterFocusedStudy,
  threads,
  activeThreadId,
  onCreateThread,
  onSelectThread,
  onDeleteThread,
  messages,
  parkedQuestions = [],
  groundedMaterialCount = 0,
  onResolveParkedQuestion,
  busy,
  initialDraft,
  onConsumeInitialDraft,
  onSendPrompt,
  onRunAction,
  onSaveNote,
  onOpenCapture,
}: StudioDailyAgentStreamProps) {
  const [reviewOpen, setReviewOpen] = useState(initialReviewExpanded);
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [focusIdx, setFocusIdx] = useState(0);

  // Composer + on-demand slash tools (hidden by default so screen 1 breathes like V10.8!)
  const [draft, setDraft] = useState("");
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [inlineTool, setInlineTool] = useState<InlineToolDrawer>("none");
  const [superGoal, setSuperGoal] = useState("");
  const [superBusy, setSuperBusy] = useState(false);
  const [superPlan, setSuperPlan] = useState<StudioSuperPlanReply | null>(null);
  const [extText, setExtText] = useState("");
  const [extBusy, setExtBusy] = useState(false);
  const [extResult, setExtResult] = useState<StudioDeconstructReply | null>(null);
  const [extClozeOpen, setExtClozeOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef(messages.length);
  const imeGuardUntilRef = useRef(0);

  useEffect(() => {
    setFocusIdx(0);
  }, [courseScope]);

  useEffect(() => {
    if (initialReviewExpanded) setReviewOpen(true);
  }, [initialReviewExpanded]);

  useEffect(() => {
    if (initialDraft && initialDraft.trim()) {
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

  const scopedQueue = useMemo(
    () => (courseScope === "all" ? DAILY_FOCUS_QUEUE : DAILY_FOCUS_QUEUE.filter(i => i.course === courseScope)),
    [courseScope],
  );
  const currentFocus = scopedQueue[focusIdx % Math.max(1, scopedQueue.length)] ?? DAILY_FOCUS_QUEUE[0]!;

  const remainingReview = Math.min(3, Math.max(0, Math.min(dailyCap - reviewedTodayCount, pendingReviewCards.length)));
  const mistakeHandoffs = pendingReviewCards.filter(c => c.fromWorkbenchMistake).slice(0, 2);
  const unresolvedDoubts = parkedQuestions
    .filter(q => !q.resolved && (courseScope === "all" || q.courseId === courseScope))
    .slice(0, 3);
  const totalSolid = 2 + mathSolidDelta + cs408SolidDelta;
  const totalPracticed = 2 + mathPracticeDelta + cs408PracticeDelta;
  // Filter out the old generic seed welcome when user hasn't chatted yet so the chronological stream breathes calmly
  const activeConversation = messages.filter(m => m.id !== "seed-agent-welcome");

  function submitCurrent() {
    const clean = draft.trim();
    if (!clean || busy) return;
    setDraft("");
    setToolsMenuOpen(false);
    onSendPrompt(clean);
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
      setSuperPlan((await res.json()) as StudioSuperPlanReply);
    } catch {
      setSuperPlan(null);
    } finally {
      setSuperBusy(false);
    }
  }

  async function runDeconstruct(e: FormEvent) {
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
      if (!res.ok) throw new Error("DEC_FAIL");
      setExtResult((await res.json()) as StudioDeconstructReply);
    } catch {
      setExtResult(null);
    } finally {
      setExtBusy(false);
    }
  }

  return (
    <section
      data-testid="studio-agent-panel"
      data-studio-selectable="agent"
      aria-label="日常学习与 AI 研学流"
      className="mx-auto flex min-h-[calc(100dvh-124px)] w-full max-w-[740px] flex-col justify-between gap-6 pb-4 pt-3 sm:pt-5 md:min-h-[calc(100dvh-92px)]"
    >
      <div className="space-y-6">
        {/* Quiet Editorial Greeting — V10.8 36px Kyoto Stationery Ink Rule, zero kicker clutter */}
        <header className="studio-v16-chapter-rule flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-serif text-[26px] font-semibold leading-tight tracking-[-0.025em] text-text sm:text-[30px]">
              {courseScope === "all" ? "今晚按顺序推进就好。" : `${COURSE_CATALOG[courseScope].title} · 按顺序推进。`}
            </h1>
          </div>

          <div className="flex items-center gap-3 text-ui text-text-2">
            <span className="inline-flex items-center gap-2 text-cap tabular-nums">
              <span className="inline-flex items-center gap-1 text-verified">
                <MasteryDot solid />
                <span>独立会 {totalSolid}</span>
              </span>
              <span className="text-line-strong">·</span>
              <span className="inline-flex items-center gap-1 text-text-2">
                <MasteryDot solid={false} />
                <span>练过 {totalPracticed}</span>
              </span>
            </span>
            <button
              type="button"
              data-testid="agent-threads-toggle"
              aria-expanded={threadsOpen}
              onClick={() => setThreadsOpen(v => !v)}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-pill px-2.5 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text"
            >
              <History size={13} aria-hidden="true" />
              <span>对话 ({threads.length})</span>
            </button>
          </div>
        </header>

        {/* Optional Collapsible Thread History (hidden by default!) */}
        {threadsOpen ? (
          <div
            data-testid="agent-thread-tray"
            className="space-y-2 rounded-ctl bg-studio-well/75 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-cap font-semibold text-text-2">历史研学对话</span>
              <button
                type="button"
                data-testid="agent-new-thread-btn"
                onClick={() => {
                  onCreateThread();
                  setThreadsOpen(false);
                }}
                className="inline-flex min-h-7 items-center gap-1 rounded-md bg-surface px-2.5 text-cap font-medium text-studio-pine shadow-card"
              >
                <Plus size={12} aria-hidden="true" />
                <span>新建对话</span>
              </button>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {threads.map(th => {
                const active = th.id === activeThreadId;
                return (
                  <div
                    key={th.id}
                    className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 ${
                      active ? "bg-surface text-studio-pine shadow-card" : "bg-surface/65 text-text"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectThread(th.id);
                        setThreadsOpen(false);
                      }}
                      className="min-w-0 flex-1 truncate text-left text-ui font-medium"
                    >
                      {th.title}
                    </button>
                    {threads.length > 1 ? (
                      <button
                        type="button"
                        aria-label={`删除对话：${th.title}`}
                        onClick={() => onDeleteThread(th.id)}
                        className="rounded p-1 text-text-2 hover:bg-studio-well hover:text-text"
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

        {/* Chronological Daily River: Step 1 -> Step 2 -> Step 3 */}
        <div className="space-y-5">
          {/* STEP 1 · 3-Minute Gentle Warmup Review (collapsed at rest so Step 1-2-3 breathe on screen 1!) */}
          <div data-testid="daily-step-warmup" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={`grid size-6 shrink-0 place-items-center rounded-pill font-mono text-cap font-semibold ${
                    remainingReview === 0
                      ? "bg-verified-soft text-verified"
                      : "bg-studio-well text-studio-pine"
                  }`}
                >
                  {remainingReview === 0 ? <Check size={13} /> : "1"}
                </span>
                <span className="truncate text-read font-medium text-text">
                  {remainingReview > 0
                    ? `温故热身 · 待温 ${remainingReview} 张轻辨卡`
                    : "今日温故已完成（已记 ○）"}
                </span>
              </div>

              <button
                type="button"
                data-testid="daily-toggle-review-btn"
                aria-expanded={reviewOpen}
                onClick={() => setReviewOpen(v => !v)}
                className="studio-v11-keycap inline-flex min-h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-pill px-3.5 text-cap font-medium text-text hover:text-studio-pine"
              >
                <span>{reviewOpen ? "收起" : remainingReview > 0 ? "刷这 3 张" : "再看一遍"}</span>
              </button>
            </div>

            {reviewOpen ? (
              <div className="pl-0 sm:pl-8">
                <GentleReviewSurface
                  embedded
                  pendingCards={pendingReviewCards}
                  dailyCap={dailyCap}
                  reviewedTodayCount={reviewedTodayCount}
                  onCompleteCard={onCompleteReviewCard}
                  onResetReview={onResetReview}
                  onReturnToday={() => setReviewOpen(false)}
                  onLaunchDesktopVariant={subject =>
                    onEnterFocusedStudy(
                      subject === "cs408_pages" || subject === "cs408_tcp" ? "cs408" : "math",
                      "practice",
                      { subject: subject ?? "math_lf1" },
                    )
                  }
                  onApplyDailyCap={cap => {
                    onApplyDailyCap(cap);
                    setReviewOpen(false);
                  }}
                />
              </div>
            ) : null}
          </div>

          {/* STEP 2 · Today's #1 Focal Action -> Seamless Entry into Course-Focused Study */}
          <div data-testid="daily-step-focus" className="space-y-2.5">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-pill bg-studio-pine-soft font-mono text-cap font-semibold text-studio-pine"
              >
                2
              </span>
              <span className="text-read font-medium text-text">今日主线 · 进入单课专门学习</span>
            </div>

            {/* Single Elevated UI v3 Desk-Mat × V10.8 Focal Sheet (concentric glass mat + pine-teal left spine) */}
            <PrimaryActionLayer suppressed={reviewOpen}>
            <div className="desk-mat sm:ml-8">
            <article className="studio-v11-sheet relative overflow-hidden rounded-[17px] p-5 pl-6 sm:p-7 sm:pl-8">
              <span
                aria-hidden="true"
                className="absolute bottom-5 left-0 top-5 w-[3px] rounded-r-pill bg-studio-pine"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-cap text-text-2">
                <span className="font-semibold text-studio-pine">
                  {COURSE_CATALOG[currentFocus.course].title}
                </span>
                <button
                  type="button"
                  onClick={() => setFocusIdx(i => i + 1)}
                  className="inline-flex min-h-7 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text"
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  <span>换一件</span>
                </button>
              </div>

              <h2 className="mt-2.5 font-serif text-[21px] font-semibold leading-[1.38] tracking-[-0.015em] text-text sm:text-[24px]">
                {currentFocus.title}
              </h2>
              <p className="mt-2 font-serif text-read leading-relaxed text-text-2">
                {currentFocus.reason}
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <PrimaryActionButton
                  data-testid="daily-enter-workbench"
                  className="w-full sm:w-auto"
                  onClick={() =>
                    onEnterFocusedStudy(currentFocus.course, "practice", {
                      subject: currentFocus.subject,
                      problemId: currentFocus.problemId,
                      moduleId: currentFocus.moduleId,
                    })
                  }
                >
                  <span>进入专门做题</span>
                  <ArrowRight size={15} aria-hidden="true" className="ml-1.5 inline" />
                </PrimaryActionButton>
                <button
                  type="button"
                  data-testid="daily-enter-learn"
                  onClick={() =>
                    onEnterFocusedStudy(currentFocus.course, "learn", {
                      subject: currentFocus.subject,
                      problemId: currentFocus.problemId,
                      moduleId: currentFocus.moduleId,
                    })
                  }
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-pill px-3.5 text-ui-lg font-medium text-studio-pine hover:bg-studio-pine-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  <BookOpen size={15} aria-hidden="true" />
                  <span>先看精学讲义</span>
                </button>
                <span className="hidden text-cap text-text-3 sm:ml-auto sm:inline">
                  独立做对点亮 ● · 切课保草稿
                </span>
              </div>
            </article>
            </div>
            </PrimaryActionLayer>
          </div>

          {/* STEP 3 · Returned Mistakes, On-Demand Tool Drawers & Clean Conversation River */}
          <div data-testid="daily-step-flow" className="space-y-3 sm:ml-8">
            {unresolvedDoubts.length > 0 ? (
              <div
                data-testid="daily-parked-questions"
                className="studio-v16-fold flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5 text-ui text-text">
                  <HelpCircle size={14} aria-hidden="true" className="shrink-0 text-studio-pine" />
                  <strong className="shrink-0 font-semibold text-studio-pine">
                    暂存疑问 ({unresolvedDoubts.length})：
                  </strong>
                  <span className="truncate">{unresolvedDoubts[0]!.text}</span>
                </span>
                <button
                  type="button"
                  data-testid="daily-ask-parked-doubt-btn"
                  onClick={() => {
                    const top = unresolvedDoubts[0]!;
                    onSendPrompt(`我在「${top.contextLabel}」暂存了一个疑问，请结合本课资料帮我讲清并给一个反例：${top.text}`);
                    onResolveParkedQuestion?.(top.id);
                  }}
                  className="studio-v11-keycap inline-flex min-h-8 shrink-0 items-center gap-1 rounded-pill px-3 text-cap font-medium text-studio-pine"
                >
                  <span>带资料拆解 →</span>
                </button>
              </div>
            ) : null}

            {mistakeHandoffs.length > 0 ? (
              <div className="studio-v16-fold flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <span className="text-ui text-text">
                  <strong className="font-semibold text-studio-pine">刚带回错步：</strong>
                  <span className="font-mono">{mistakeHandoffs[0]!.math}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onSendPrompt(
                      `帮我拆解刚才做错的这道题为什么容易卡壳（先讲思路和边界反例，不要只背结论）：${mistakeHandoffs[0]!.math}`,
                    )
                  }
                  className="studio-v11-keycap inline-flex min-h-8 items-center gap-1 rounded-pill px-3 text-cap font-medium text-studio-pine"
                >
                  <span>在下方拆错因 →</span>
                </button>
              </div>
            ) : null}

            {/* On-Demand Inline Super-Agent Drawer (zero first-fold clutter!) */}
            {inlineTool === "super" ? (
              <div data-testid="agent-super-panel" className="studio-v11-sheet space-y-3 rounded-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <strong className="font-serif text-[17px] font-semibold text-text">多步研学编排</strong>
                  <button
                    type="button"
                    aria-label="收起多步编排"
                    onClick={() => setInlineTool("none")}
                    className="rounded p-1 text-text-2 hover:bg-studio-well"
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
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
                    placeholder="输入今晚目标，一键拆成脉络→精学→真题→笔记"
                    aria-label="多步编排学习目标"
                    className="min-h-10 flex-1 rounded-md border border-line-strong bg-studio-paper px-3 text-ui-lg text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  />
                  <button
                    type="submit"
                    disabled={superBusy}
                    className="inline-flex min-h-10 items-center justify-center gap-1 rounded-md bg-studio-pine px-4 text-ui font-medium text-studio-on-pine"
                  >
                    <Layers size={13} aria-hidden="true" />
                    <span>{superBusy ? "编排中…" : "生成 4 步"}</span>
                  </button>
                </form>
                <div className="flex flex-wrap gap-1.5">
                  {SUPER_GOALS.map(g => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => void runSuperPlan(g)}
                      className="min-h-8 rounded-pill bg-studio-well px-3 text-cap font-medium text-text hover:bg-studio-pine-soft hover:text-studio-pine"
                    >
                      {g} →
                    </button>
                  ))}
                </div>
                {superPlan ? (
                  <ol data-testid="agent-super-result" className="space-y-2 border-t border-line pt-3">
                    {superPlan.steps.map(st => (
                      <li key={st.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-studio-well/65 px-3 py-2">
                        <span className="inline-flex items-center gap-1.5 text-ui font-medium text-text">
                          <CheckCircle2 size={14} aria-hidden="true" className="text-verified" />
                          <span>{st.label}</span>
                        </span>
                        {st.action ? (
                          <button
                            type="button"
                            onClick={() => onRunAction(st.action!)}
                            className="inline-flex min-h-7 items-center gap-1 rounded-md bg-surface px-2.5 text-cap font-medium text-studio-pine shadow-card"
                          >
                            <span>{st.action.label}</span>
                            <ArrowRight size={11} aria-hidden="true" />
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
            ) : null}

            {/* On-Demand Inline External AI Deconstructor */}
            {inlineTool === "deconstruct" ? (
              <div data-testid="agent-deconstruct-panel" className="studio-v11-sheet space-y-3 rounded-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <strong className="font-serif text-[17px] font-semibold text-text">贴入外部 AI 讲解 · 闭卷验真懂</strong>
                  <button
                    type="button"
                    aria-label="收起外部讲解验真懂"
                    onClick={() => setInlineTool("none")}
                    className="rounded p-1 text-text-2 hover:bg-studio-well"
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
                <form onSubmit={e => void runDeconstruct(e)} className="space-y-2.5">
                  <textarea
                    rows={3}
                    value={extText}
                    onChange={e => setExtText(e.target.value)}
                    placeholder="把豆包 / ChatGPT 的解题讲解粘贴到这里，自动生成闭卷挖空与边界反例…"
                    aria-label="粘贴外部 AI 讲解内容"
                    className="w-full resize-y rounded-md border border-line-strong bg-studio-paper p-3 font-serif text-read text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExtText("使用洛必达法则时，遇到分式直接对分子分母分别求导就能快速求出极限结果。")
                      }
                      className="min-h-8 rounded-pill bg-studio-well px-3 text-cap font-medium text-text"
                    >
                      填入示例
                    </button>
                    <button
                      type="submit"
                      disabled={extBusy || !extText.trim()}
                      className="inline-flex min-h-9 items-center gap-1 rounded-md bg-studio-pine px-3.5 text-ui font-medium text-studio-on-pine disabled:bg-studio-well disabled:text-text-2"
                    >
                      <ClipboardCheck size={13} aria-hidden="true" />
                      <span>{extBusy ? "拆解中…" : "生成闭卷验真懂"}</span>
                    </button>
                  </div>
                </form>
                {extResult ? (
                  <div data-testid="agent-deconstruct-result" className="space-y-2.5 border-t border-line pt-3">
                    <p className="font-serif text-read text-text">
                      <span>{extResult.clozeBefore}</span>
                      <button
                        type="button"
                        onClick={() => setExtClozeOpen(v => !v)}
                        className="mx-1 inline-flex items-center gap-1 rounded-sm bg-studio-pine-soft px-2 py-0.5 font-sans text-ui font-semibold text-studio-pine"
                      >
                        {extClozeOpen ? <Eye size={12} aria-hidden="true" /> : <EyeOff size={12} aria-hidden="true" />}
                        <span>{extClozeOpen ? extResult.clozeBlank : "点击揭开关键前提"}</span>
                      </button>
                      <span>{extResult.clozeAfter}</span>
                    </p>
                    <p className="rounded-md bg-ocr-uncertain-soft px-3 py-2 text-ui text-text">
                      {extResult.counterQuestion}
                    </p>
                    <button
                      type="button"
                      onClick={() => onSaveNote(extResult.topicTitle, extResult.noteExcerpt, "外部讲解闭卷复述")}
                      className="inline-flex min-h-8 items-center gap-1 rounded-md bg-studio-well px-3 text-cap font-medium text-text hover:text-studio-pine"
                    >
                      <BookmarkPlus size={12} aria-hidden="true" />
                      <span>收进自由笔记</span>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Active Conversation Stream (only renders once user asks — zero noisy welcome wall!) */}
            {activeConversation.length > 0 ? (
              <div aria-live="polite" className="space-y-3.5 pt-1">
                {activeConversation.map(msg =>
                  msg.role === "user" ? (
                    <div
                      key={msg.id}
                      className="ml-auto max-w-[85%] rounded-panel bg-studio-pine-soft px-4 py-2.5 text-read text-text"
                    >
                      {msg.body}
                    </div>
                  ) : (
                    <article
                      key={msg.id}
                      data-testid="agent-reply-card"
                      className="studio-v11-sheet relative overflow-hidden rounded-[18px] p-5 pl-6"
                    >
                      <span aria-hidden="true" className="absolute bottom-4 left-0 top-4 w-[2.5px] rounded-r-pill bg-studio-pine/75" />
                      {msg.title ? (
                        <h3 className="font-serif text-[18px] font-semibold leading-snug text-text">
                          {msg.title}
                        </h3>
                      ) : null}
                      <div className="mt-1.5 whitespace-pre-line font-serif text-read leading-[1.78] text-text">
                        {msg.body}
                      </div>
                      {msg.citations && msg.citations.length > 0 ? (
                        <div
                          data-testid="agent-reply-citations"
                          className="studio-v16-fold mt-3 space-y-1.5 px-3.5 py-2.5"
                        >
                          {msg.citations.map((cit, idx) => (
                            <div key={`${cit.sourceTitle}-${idx}`} className="text-cap leading-relaxed text-text">
                              <span className="inline-flex items-center gap-1 font-semibold text-studio-pine">
                                <FileText size={11} aria-hidden="true" />
                                <span>
                                  {cit.origin === "textbook" ? "引自课程原典" : "引自你上传的"}《{cit.sourceTitle}》· {cit.heading}
                                </span>
                              </span>
                              <p className="mt-0.5 text-text-2">{cit.excerpt}</p>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {msg.inlineVerifyCard ? <InlineStepVerifier card={msg.inlineVerifyCard} /> : null}
                      {msg.actions && msg.actions.length > 0 ? (
                        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                          {msg.actions.map(act => (
                            <button
                              key={act.id}
                              type="button"
                              onClick={() => onRunAction(act)}
                              className="studio-v11-keycap inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine"
                            >
                              {act.kind === "open_explore" ? (
                                <BookOpen size={13} aria-hidden="true" />
                              ) : act.kind === "open_explore_subview" ? (
                                <Network size={13} aria-hidden="true" />
                              ) : act.kind === "open_split_practice" ? (
                                <Columns2 size={13} aria-hidden="true" />
                              ) : act.kind === "save_note" ? (
                                <BookmarkPlus size={13} aria-hidden="true" />
                              ) : (
                                <ArrowRight size={13} aria-hidden="true" />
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
                  <p className="px-1 text-ui text-text-2">正在对照 284 题规则库与符号引擎整理回答…</p>
                ) : null}
                <div ref={feedEndRef} />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Quiet Bottom Kyoto Vellum Composer (Slash Tools tucked cleanly behind ONE `+` button!) */}
      <div className="relative mt-auto sm:ml-8">
        {groundedMaterialCount > 0 ? (
          <p className="mb-1.5 inline-flex items-center gap-1.5 px-1 text-cap text-studio-pine">
            <FileText size={11} aria-hidden="true" />
            <span>已关联你上传的 {groundedMaterialCount} 份参考资料，提问会自动对照并标出处</span>
          </p>
        ) : null}
        {toolsMenuOpen ? (
          <>
            <button
              type="button"
              aria-label="关闭专项工具菜单"
              onClick={() => setToolsMenuOpen(false)}
              className="fixed inset-0 z-30 border-0 bg-transparent"
            />
            <div
              role="menu"
              data-testid="daily-slash-menu"
              className="studio-v13-capsule absolute bottom-[calc(100%+10px)] left-0 z-40 w-[min(324px,calc(100vw-32px))] space-y-1 rounded-panel p-2"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setToolsMenuOpen(false);
                  setDraft("验证 (x-3)(x+2) = x^2 - x - 6");
                  textareaRef.current?.focus();
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-ui font-medium text-text hover:bg-studio-well"
              >
                <ShieldCheck size={14} aria-hidden="true" className="text-studio-pine" />
                <span>符号公式实时核算（等价 / 求导 / 极限）</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="agent-mode-super"
                onClick={() => {
                  setToolsMenuOpen(false);
                  setInlineTool(t => (t === "super" ? "none" : "super"));
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-ui font-medium text-text hover:bg-studio-well"
              >
                <Layers size={14} aria-hidden="true" className="text-studio-pine" />
                <span>多步研学编排（4 步直达链路）</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="agent-mode-deconstruct"
                onClick={() => {
                  setToolsMenuOpen(false);
                  setInlineTool(t => (t === "deconstruct" ? "none" : "deconstruct"));
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-ui font-medium text-text hover:bg-studio-well"
              >
                <ClipboardCheck size={14} aria-hidden="true" className="text-studio-pine" />
                <span>贴入外部 AI 讲解 · 闭卷验真懂</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setToolsMenuOpen(false);
                  onOpenCapture();
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-ui font-medium text-text hover:bg-studio-well"
              >
                <Sparkles size={14} aria-hidden="true" className="text-studio-pine" />
                <span>拍题 / 粘贴真题直接进做题台</span>
              </button>
            </div>
          </>
        ) : null}

        <form
          onSubmit={e => {
            e.preventDefault();
            submitCurrent();
          }}
          className="studio-v11-sheet relative flex items-end gap-2 rounded-sheet p-2.5 pl-3 focus-within:shadow-[0_0_0_3px_var(--color-studio-pine-soft),var(--sheet-shadow)]"
        >
          {busy ? <span aria-hidden="true" className="composer-orbit pointer-events-none" /> : null}
          <button
            type="button"
            data-testid="daily-tools-btn"
            aria-label="打开专项工具（验算、多步编排、外部讲解验懂）"
            aria-expanded={toolsMenuOpen}
            onClick={() => setToolsMenuOpen(v => !v)}
            className={`inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-pill focus-visible:outline-2 focus-visible:outline-focus-ring ${
              toolsMenuOpen || inlineTool !== "none"
                ? "bg-studio-pine-soft text-studio-pine"
                : "bg-studio-well text-text-2 hover:text-text"
            }`}
          >
            <Plus size={16} aria-hidden="true" />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onCompositionEnd={() => {
              imeGuardUntilRef.current = Date.now() + 100;
            }}
            onKeyDown={handleKeyDown}
            placeholder="随时问概念、发公式验算，或点左侧 + 唤多步编排 / 外部讲解验懂…"
            aria-label="向 AI 研学助手提问"
            className="max-h-32 min-h-10 flex-1 resize-none bg-transparent px-1.5 py-2 text-read leading-relaxed text-text placeholder:text-text-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
          />

          <button
            type="submit"
            data-testid="agent-send-btn"
            disabled={busy || !draft.trim()}
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-pill bg-studio-pine px-4 text-ui font-medium text-studio-on-pine transition-transform duration-100 active:scale-[0.97] disabled:cursor-not-allowed disabled:bg-studio-well disabled:text-text-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <Send size={13} aria-hidden="true" />
            <span>发送</span>
          </button>
        </form>
      </div>
    </section>
  );
}
