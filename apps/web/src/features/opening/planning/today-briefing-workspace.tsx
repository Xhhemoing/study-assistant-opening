"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import {
  openingAdaptivePrefsResponseSchema,
  type TeachingActivity,
} from "@aistudy/contracts";
import { createSessionFetch } from "../../auth/session-expiry";
import {
  COLD_START_SAMPLES,
  getTodayCompletedCardIds,
  getTodaySnoozedCardIds,
  saveAgentIntake,
  snoozeTodayCard,
  unsnoozeTodayCard,
} from "../assistant/agent-intake";
import { openAssistantDrawer } from "../assistant/assistant-entry";
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { CourseStudyContextTools } from "../courses/course-study-context-tools";
import { useOpeningLocale, type OpeningLocale } from "../opening-copy";
import { hasNoTodayCourses, type TodayResumeState } from "../planning/today-read";
import { localDateKey, resolveTodayTimeZone } from "../planning/today-view";
import { useDueReviewCount } from "../shell/review-count";
import {
  deriveTodayActionCards,
  type DueBlindRetestInput,
  type TodayActionCard,
} from "../super-agent/action-cards";
import { getSuperAgentHeaderCopy } from "../super-agent/intent-chips";
import { TeachingLoopTrialEmpty } from "../teaching/teaching-loop-trial-empty";
import { TeachingContinueEntry } from "../teaching/teaching-workspace";
import { useImeSafeComposition } from "../v3/input/keyboard-system";
import { TransitionLink as Link, useTransitionRouter } from "../v3/motion/view-transition";
import { ui } from "../v3/ui/controls";

export type TodayBriefingWorkspaceProps = {
  todayState?: TodayResumeState;
  todayActivities?: readonly TeachingActivity[];
  initialSnoozedCardsByDate?: Readonly<Record<string, readonly string[]>>;
  timeZone?: string;
  teachingCompileEnabled?: boolean;
  initialDueCardCount?: number;
  onNavigate?: (href: string) => void;
  quickInputValue?: string;
  onQuickInputChange?: (value: string) => void;
  quickInputRef?: RefObject<HTMLTextAreaElement | null>;
  onDispatchTask?: (text: string) => void | Promise<unknown>;
  dispatching?: boolean;
  dispatchError?: string;
  initialRunUnavailable?: boolean;
  onDismissInitialRunUnavailable?: () => void;
  intentChipsSlot?: ReactNode;
};

const BACKLOG_TRIAGE_THRESHOLD = 40;
const EMPTY_TODAY_ACTIVITIES: readonly TeachingActivity[] = [];
const DEFAULT_EMPTY_STATE: TodayResumeState = {
  kind: "empty",
  courses: { status: "ready", items: [] },
};

function mergeUniqueIds(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  for (const list of lists) {
    if (!list) continue;
    for (const id of list) {
      if (id) seen.add(id);
    }
  }
  return [...seen];
}

function formatBriefingDate(date: Date, timeZone: string, locale: OpeningLocale = "zh"): string {
  try {
    return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
      month: locale === "en" ? "short" : "long",
      day: "numeric",
      weekday: "short",
      timeZone,
    })
      .format(date)
      .replace(/\s+/g, " ");
  } catch {
    return localDateKey(date, timeZone);
  }
}

function buildEvidenceReason(card: TodayActionCard): string {
  if (card.kind === "review") {
    return card.meta
      ? `${card.meta}，先清到期项可稳住既有记忆强度。`
      : "优先巩固到期内容，防止记忆自然回落。";
  }
  if (card.kind === "suggestions") {
    return card.meta
      ? `${card.meta}，确认后才会加入正式学习安排。`
      : "待确认整理建议，确认前不影响你的学习队列。";
  }
  if (card.kind === "sprint") {
    return card.meta
      ? `${card.meta}，按薄弱考点集中推进效率更高。`
      : "临近目标节点，建议优先补齐关键缺口。";
  }
  if (card.kind === "conversation") {
    return card.meta
      ? `已保留记录（${card.meta}），可直接接着推进。`
      : "保留了先前学习上下文，点此无缝续接。";
  }
  return card.meta
    ? `${card.meta} · 保持节奏即可，无需额外加练。`
    : "延续当前课程主线，完成 1 小步即可闭环。";
}

function cardEyebrow(card: TodayActionCard): string {
  switch (card.kind) {
    case "review":
      return "到期复习";
    case "suggestions":
      return "待确认提案";
    case "sprint":
      return "阶段冲刺";
    case "conversation":
      return "续接对话";
    default:
      return "课程主线";
  }
}

function buildBriefingLine(options: {
  coldStart: boolean;
  backlogTriage: boolean;
  dueCardCount: number;
  visibleCount: number;
  totalMinutes: number;
}): string {
  if (options.coldStart) {
    return "当前还没有学习记录，从一道题、一份课件或下面任意一个样本开始。";
  }
  if (options.backlogTriage) {
    return `待巩固内容已积压 ${options.dueCardCount} 项；今天先捡回最易稳住的 15 项（约 12 分钟），其余自动平摊排队。`;
  }
  if (options.visibleCount === 0 && options.dueCardCount === 0) {
    return "今天的到期复习与待续任务已全部处理完毕。保持节奏即可，无需额外加练。";
  }
  if (options.dueCardCount > 0) {
    return `今天有 ${options.dueCardCount} 项到期复习与 ${Math.max(1, options.visibleCount)} 项主线任务，集中处理约需 ${Math.max(10, options.totalMinutes)} 分钟。`;
  }
  return `今天有 ${options.visibleCount} 项值得优先推进的内容，预计共需 ${Math.max(10, options.totalMinutes)} 分钟。`;
}

/**
 * Pure Today Briefing Workspace (v4.6 FRONTEND_UX_STANDARD_V46.md §5.3):
 * - Single centered column (max-w-[760px]): 1 calm briefing line + <= 3 action cards
 *   + 1 lightweight 48px Quick Launch strip that hands off to /opening/agent?intake= or assistant drawer.
 * - Strictly ZERO embedded heavy multi-turn chat stream, ZERO streaks/XP/guilt banners.
 */
export function TodayBriefingWorkspace({
  todayState = DEFAULT_EMPTY_STATE,
  todayActivities = EMPTY_TODAY_ACTIVITIES,
  initialSnoozedCardsByDate,
  timeZone: workspaceTimeZone,
  teachingCompileEnabled = true,
  initialDueCardCount,
  onNavigate,
  quickInputValue,
  onQuickInputChange,
  quickInputRef,
  onDispatchTask,
  dispatching = false,
  dispatchError = "",
  initialRunUnavailable = false,
  onDismissInitialRunUnavailable,
  intentChipsSlot,
}: TodayBriefingWorkspaceProps) {
  const capabilities = useOpeningCapabilities();
  const { locale } = useOpeningLocale();
  const headerCopy = useMemo(() => getSuperAgentHeaderCopy("today", locale), [locale]);
  const timeZone = useMemo(() => resolveTodayTimeZone(workspaceTimeZone), [workspaceTimeZone]);
  const transitionRouter = useTransitionRouter();
  const navigate = useCallback(
    (href: string) => {
      if (onNavigate) {
        onNavigate(href);
        return;
      }
      if (transitionRouter) {
        transitionRouter.push(href);
        return;
      }
      if (typeof window !== "undefined") {
        window.location.assign(href);
      }
    },
    [onNavigate, transitionRouter],
  );
  const dateKey = useMemo(() => localDateKey(new Date(), timeZone), [timeZone]);
  const dateLabel = useMemo(() => formatBriefingDate(new Date(), timeZone, locale), [locale, timeZone]);
  const liveDueCount = useDueReviewCount("/opening/today");
  const dueCardCount = initialDueCardCount ?? liveDueCount ?? 0;

  const [localQuickInput, setLocalQuickInput] = useState("");
  const quickInput = quickInputValue !== undefined ? quickInputValue : localQuickInput;
  const setQuickInput = useCallback(
    (next: string) => {
      if (onQuickInputChange) onQuickInputChange(next);
      else setLocalQuickInput(next);
    },
    [onQuickInputChange],
  );
  const fallbackTextareaRef = useRef<HTMLTextAreaElement>(null);
  const resolvedTextareaRef = quickInputRef ?? fallbackTextareaRef;

  const [localActivities, setLocalActivities] = useState<TeachingActivity[]>(() => [...todayActivities]);
  useEffect(() => {
    setLocalActivities([...todayActivities]);
  }, [todayActivities]);
  const [activeStandaloneId, setActiveStandaloneId] = useState<string | null>(null);
  const [standaloneCtaNonce, setStandaloneCtaNonce] = useState(0);

  const [snoozedIds, setSnoozedIds] = useState<string[]>(() =>
    mergeUniqueIds(initialSnoozedCardsByDate?.[dateKey], getTodaySnoozedCardIds(dateKey)),
  );
  const [snoozeError, setSnoozeError] = useState<string | null>(null);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [openMenuCardId, setOpenMenuCardId] = useState<string | null>(null);
  const [showRemainder, setShowRemainder] = useState(false);
  const [reentryStrategy, setReentryStrategy] = useState<"gentle" | "sprint" | "trim">("gentle");
  const [ledgerDueRetests, setLedgerDueRetests] = useState<readonly DueBlindRetestInput[]>([]);
  const [ledgerVerifiedCount, setLedgerVerifiedCount] = useState(0);
  const sessionFetch = useMemo(() => createSessionFetch(fetch), []);
  const { onCompositionStart, onCompositionEnd, isImeBusy } = useImeSafeComposition();

  useEffect(() => {
    setSnoozedIds(
      mergeUniqueIds(initialSnoozedCardsByDate?.[dateKey], getTodaySnoozedCardIds(dateKey)),
    );
    setCompletedIds(getTodayCompletedCardIds(dateKey));
  }, [dateKey, initialSnoozedCardsByDate]);

  useEffect(() => {
    if (initialSnoozedCardsByDate !== undefined || todayState.kind !== "ready") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await sessionFetch("/api/opening/adaptive-planning", {
          method: "GET",
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const parsed = openingAdaptivePrefsResponseSchema.safeParse(await res.json());
        if (!parsed.success || cancelled) return;
        const remoteIds = parsed.data.prefs.todaySnoozedCards?.[dateKey] ?? [];
        if (remoteIds.length > 0) {
          setSnoozedIds(prev => mergeUniqueIds(prev, remoteIds));
        }
      } catch {
        // Ignore network/relative-URL failures when offline or unmocked.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dateKey, initialSnoozedCardsByDate, sessionFetch, todayState.kind]);

  useEffect(() => {
    if (todayState.kind !== "ready" && todayState.kind !== "empty") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await sessionFetch("/api/opening/practice/workbench/ledger", {
          method: "GET",
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          dueRetests?: Array<{ problemId: string; subject: string; dueAt: number }>;
          masteryByProblem?: Record<string, { mark?: string }>;
        };
        if (cancelled) return;
        const due: DueBlindRetestInput[] = (data.dueRetests ?? []).map((item) => {
          const isCs408 = item.subject === "cs408_pages" || item.problemId.startsWith("page_bits:")
            || item.problemId.startsWith("list_unlink:") || item.problemId.startsWith("pv:");
          return {
            id: item.problemId,
            title: isCs408 ? "408 快表与页表" : "高数冲刺变式",
            href: isCs408 ? "/opening/practice?discipline=cs408" : "/opening/practice",
            dueAtMs: item.dueAt,
          };
        });
        const solidCount = Object.values(data.masteryByProblem ?? {}).filter((r) => r?.mark === "●").length;
        setLedgerDueRetests(due);
        setLedgerVerifiedCount(solidCount);
      } catch {
        // Ignore network/relative-URL failures when offline or unmocked.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionFetch, todayState.kind]);

  const backlogTriage =
    (todayState.kind === "ready" || todayState.kind === "empty") &&
    dueCardCount >= BACKLOG_TRIAGE_THRESHOLD;

  const allCards = useMemo(
    () =>
      deriveTodayActionCards(todayState, dueCardCount, {
        activities: localActivities,
        timeZone,
        maxCards: 12,
        dueRetests: ledgerDueRetests,
        redundantVerifiedCount: ledgerVerifiedCount,
      }),
    [dueCardCount, ledgerDueRetests, ledgerVerifiedCount, localActivities, timeZone, todayState],
  );

  const coldStart = hasNoTodayCourses(todayState) && allCards.length === 0 && !backlogTriage;

  const activeCards = useMemo(() => {
    return allCards.filter(card => {
      if (snoozedIds.includes(card.id)) return false;
      // When backlog triage card is active, it replaces the regular due-review card (RT-11).
      if (backlogTriage && card.kind === "review") return false;
      return true;
    });
  }, [allCards, backlogTriage, snoozedIds]);

  const maxCards = backlogTriage ? 1 : 3;
  const visibleCards = activeCards.slice(0, maxCards);
  const remainderCards = activeCards.slice(maxCards);

  const totalMinutes = useMemo(
    () => visibleCards.reduce((sum, card) => sum + (card.minutes ?? 15), 0),
    [visibleCards],
  );

  const standaloneCardId =
    allCards.find(card => Boolean(card.standaloneActivityId))?.standaloneActivityId ?? null;
  const resolvedStandaloneId = activeStandaloneId ?? standaloneCardId;
  const standaloneActivity = resolvedStandaloneId
    ? localActivities.find(row => row.id === resolvedStandaloneId && !row.courseId) ?? null
    : null;
  const assistantHref = todayState.continueItem
    ? `/opening/assistant?conversation=${encodeURIComponent(todayState.continueItem.conversationId)}`
    : "/opening/assistant";

  const launchAgentWithIntake = useCallback(
    (text: string, sampleId?: "stem-limit" | "os-pv" | "ielts-task2") => {
      const trimmed = text.trim();
      if (!trimmed) {
        navigate("/opening/agent");
        return;
      }
      const intakeId = saveAgentIntake({ text: trimmed, sampleId });
      navigate(`/opening/agent?intake=${encodeURIComponent(intakeId)}`);
    },
    [navigate],
  );

  const handleQuickSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      const trimmed = quickInput.trim();
      if (onDispatchTask) {
        if (!trimmed || dispatching) return;
        void Promise.resolve(onDispatchTask(trimmed)).catch(() => undefined);
        return;
      }
      launchAgentWithIntake(quickInput);
      setQuickInput("");
    },
    [dispatching, launchAgentWithIntake, onDispatchTask, quickInput, setQuickInput],
  );

  const handleContinueInDrawer = useCallback(() => {
    const trimmed = quickInput.trim();
    if (!trimmed) return;
    openAssistantDrawer("/opening/assistant", trimmed);
    setQuickInput("");
  }, [quickInput, setQuickInput]);

  const handleSnooze = useCallback(
    (cardId: string) => {
      const hadServerInitial = Boolean(initialSnoozedCardsByDate?.[dateKey]?.includes(cardId));
      setSnoozeError(null);
      setSnoozedIds(prev => mergeUniqueIds(prev, snoozeTodayCard(dateKey, cardId)));
      setOpenMenuCardId(null);
      void (async () => {
        try {
          const res = await sessionFetch("/api/opening/adaptive-planning", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ todaySnooze: { date: dateKey, cardId, snoozed: true } }),
          });
          if (!res.ok) throw new Error(`snooze_failed_${res.status}`);
          const parsed = openingAdaptivePrefsResponseSchema.safeParse(
            await res.json().catch(() => null),
          );
          if (parsed.success) {
            const remoteIds = parsed.data.prefs.todaySnoozedCards?.[dateKey] ?? [];
            setSnoozedIds(prev => mergeUniqueIds(prev, remoteIds));
          }
        } catch {
          const restoredLocal = unsnoozeTodayCard(dateKey, cardId);
          setSnoozedIds(prev =>
            hadServerInitial
              ? prev
              : mergeUniqueIds(
                  initialSnoozedCardsByDate?.[dateKey]?.filter(id => id !== cardId),
                  restoredLocal,
                  prev.filter(id => id !== cardId),
                ),
          );
          setSnoozeError("推迟卡片尚未同步保存，已恢复显示，请稍后重试。");
        }
      })();
    },
    [dateKey, initialSnoozedCardsByDate, sessionFetch],
  );

  if (todayState.kind === "loggedOut") {
    return (
      <section
        data-today-briefing="logged-out"
        className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-4 py-12 sm:px-6"
      >
        <div className="rounded-panel border border-line bg-surface p-6 shadow-card">
          <h1 className="text-xl font-semibold tracking-tight text-text">尚未登录</h1>
          <p className="mt-2 text-sm leading-6 text-text-2">
            登录后即可查看你的今日学习简报、到期复习节奏与历史学习空间。
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Link href="/login" className={ui.primary}>
              前往登录
            </Link>
            <Link href="/try" className={ui.secondary}>
              先免登录试用
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (todayState.kind === "error") {
    return (
      <section
        data-today-briefing="error"
        className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-4 py-12 sm:px-6"
      >
        <div className="rounded-panel border border-line bg-surface p-6 shadow-card">
          <h1 className="text-xl font-semibold tracking-tight text-text">学习记录暂时无法读取</h1>
          <p className="mt-2 text-sm leading-6 text-text-2">
            你的笔记与学习记录未受影响。请稍后重试，或先前往学习台继续提问。
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== "undefined") window.location.reload();
              }}
              className={ui.primary}
            >
              <RotateCcw size={14} aria-hidden="true" />
              重新读取
            </button>
            <Link href="/opening/agent" className={ui.secondary}>
              前往学习台
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const briefingLine = buildBriefingLine({
    coldStart,
    backlogTriage,
    dueCardCount,
    visibleCount: visibleCards.length,
    totalMinutes,
  });

  const reentryHref =
    reentryStrategy === "gentle"
      ? "/opening/review?strategy=gentle_7d&slice=15"
      : reentryStrategy === "sprint"
        ? "/opening/review?strategy=sprint_3d&slice=35"
        : "/opening/review?tab=staging";

  return (
    <div
      data-today-briefing="ready"
      className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8"
    >
      {/* 1. Calm Briefing Header */}
      <header className="space-y-1.5">
        <p className="text-xs text-text-3" data-super-agent-subtitle="today">
          <time className="tabular-nums" dateTime={dateKey}>
            {dateLabel}
          </time>
          <span> · {headerCopy.subtitle}</span>
          {dueCardCount > 0 && !backlogTriage ? (
            <>
              <span aria-hidden="true"> · </span>
              <span className="tabular-nums">待复习 {dueCardCount} 项</span>
            </>
          ) : null}
        </p>
        <h1 className="text-xl font-semibold leading-7 tracking-tight text-text">
          {headerCopy.title}
        </h1>
        <p className="text-sm leading-6 text-text-2" data-today-briefing-line="true">
          {briefingLine}
        </p>
      </header>

      {/* Initial ?run=<uuid> deep link unavailable notice */}
      {initialRunUnavailable ? (
        <div
          role="alert"
          data-super-agent-initial-run-unavailable="true"
          className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-warn/30 bg-warn-soft px-4 py-3.5 text-meta text-warn"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>该学习任务记录已不存在或无权查看，你可以关闭提示后重新发起新任务。</span>
          </div>
          {onDismissInitialRunUnavailable ? (
            <button
              type="button"
              onClick={onDismissInitialRunUnavailable}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-warn/40 bg-surface px-3 text-cap font-medium text-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>我知道了</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 2. Action Cards Area (Strict <= 3 cards; <= 2 when backlog triage active) */}
      {coldStart ? (
        <section aria-label="开始第一门课程" className="space-y-4">
          <div className="rounded-tile border border-line bg-surface p-5 shadow-card">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-xs font-medium text-text-3">零门槛起步</p>
                <h2 className="text-base font-semibold text-text">从第一门课程开始</h2>
                <p className="text-sm text-text-2">
                  放进课件、教材或目标，后续复习与独立验证会自动归集到这里。
                </p>
              </div>
              <Link
                href="/opening/courses/new"
                data-today-primary-cta="true"
                className={`${ui.primary} min-h-[44px] shrink-0`}
              >
                <Plus size={15} aria-hidden="true" />
                <span>添加第一门课</span>
              </Link>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-text-3">或直接点击一个真实样本，60 秒内体验学习台</p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {COLD_START_SAMPLES.map(sample => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => launchAgentWithIntake(sample.prompt, sample.id)}
                  className="flex min-h-[76px] flex-col items-start justify-between rounded-tile border border-line bg-surface p-3.5 text-left transition-colors duration-(--duration-micro) hover:border-line-strong hover:bg-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
                >
                  <span className="text-[11px] font-medium text-text-3">{sample.domain}</span>
                  <span className="mt-1 text-sm font-medium leading-5 text-text">
                    {sample.title}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : (
        <section aria-label="今日优先行动" className="space-y-3">
          {snoozeError ? (
            <p
              role="alert"
              data-today-snooze-error="true"
              className="rounded-ctl border border-warn/40 bg-warn-soft px-3.5 py-2 text-xs text-warn"
            >
              {snoozeError}
            </p>
          ) : null}
          {backlogTriage ? (
            <article
              data-today-action-card="reentry-triage"
              className="rounded-tile border border-line-strong bg-surface p-5 shadow-card"
            >
              <div className="space-y-1">
                <p className="text-xs font-medium text-text-3">无压力重启分诊</p>
                <h2 className="text-base font-semibold text-text">选一个适合今天的消化节奏</h2>
              </div>
              <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="重启节奏选择">
                {[
                  {
                    id: "gentle" as const,
                    title: "温和重启（推荐）",
                    desc: "先稳住最易捡回的 15 项（约 12 分钟），其余自动平摊 7 天。",
                  },
                  {
                    id: "sprint" as const,
                    title: "3 天考前冲刺",
                    desc: "按高频薄弱优先拉取，今日集中处理 35 项（约 28 分钟）。",
                  },
                  {
                    id: "trim" as const,
                    title: "先减负再开始",
                    desc: "暂停当前不关注的主题，把复习队列瘦身后再继续。",
                  },
                ].map(option => {
                  const selected = reentryStrategy === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setReentryStrategy(option.id)}
                      className={`flex flex-col items-start rounded-ctl border p-3 text-left transition-colors duration-(--duration-micro) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none ${
                        selected
                          ? "border-text bg-bg text-text"
                          : "border-line bg-surface text-text-2 hover:border-line-strong"
                      }`}
                    >
                      <span className="text-xs font-semibold text-text">{option.title}</span>
                      <span className="mt-1 line-clamp-2 text-xs leading-5 text-text-2">
                        {option.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 flex items-center justify-end">
                <Link
                  href={reentryHref}
                  data-today-primary-cta="true"
                  className={`${ui.primary} min-h-[44px]`}
                >
                  {reentryStrategy === "gentle"
                    ? "按此节奏开始（15 项）"
                    : reentryStrategy === "sprint"
                      ? "进入 3 天冲刺（35 项）"
                      : "前往队列减负"}
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </article>
          ) : null}

          {visibleCards.length > 0 ? (
            visibleCards.map((card, index) => {
              const isPrimary = !backlogTriage && index === 0;
              const completed = completedIds.includes(card.id);
              const menuOpen = openMenuCardId === card.id;

              return (
                <article
                  key={card.id}
                  data-today-action-card={card.id}
                  aria-label={card.articleLabel ?? card.title}
                  className={`rounded-tile border p-4 transition-colors duration-(--duration-micro) motion-reduce:transition-none sm:p-5 ${
                    completed
                      ? "border-accent/30 bg-accent-soft/50"
                      : isPrimary
                        ? "border-line-strong bg-surface shadow-card"
                        : "border-line bg-surface"
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-text-3">
                        <span>{cardEyebrow(card)}</span>
                        {card.minutes ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Clock size={11} aria-hidden="true" />约 {card.minutes} 分钟
                            </span>
                          </>
                        ) : null}
                      </div>
                      <h2 className="truncate text-base font-semibold leading-6 text-text">
                        {card.title}
                      </h2>
                      <p className="text-xs leading-5 text-text-2">{buildEvidenceReason(card)}</p>
                    </div>

                    <div className="relative flex shrink-0 items-center gap-1.5">
                      {completed ? (
                        <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-pill border border-accent/35 bg-accent-soft px-3.5 text-xs font-medium text-accent">
                          <Check size={14} aria-hidden="true" />
                          今日已完成
                        </span>
                      ) : card.standaloneActivityId ? (
                        <button
                          type="button"
                          data-today-primary-cta={isPrimary ? "true" : undefined}
                          onClick={() => {
                            setActiveStandaloneId(card.standaloneActivityId!);
                            setStandaloneCtaNonce(n => n + 1);
                          }}
                          className={`${isPrimary ? ui.primary : ui.secondary} min-h-[44px]`}
                        >
                          <span>{card.ctaLabel}</span>
                          <ArrowRight size={14} aria-hidden="true" />
                        </button>
                      ) : (
                        <Link
                          href={card.href}
                          data-today-primary-cta={isPrimary ? "true" : undefined}
                          data-today-session={card.isSession ? "true" : undefined}
                          className={`${isPrimary ? ui.primary : ui.secondary} min-h-[44px]`}
                        >
                          <span>{card.ctaLabel}</span>
                          <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      )}

                      {!completed ? (
                        <div className="relative">
                          <button
                            type="button"
                            aria-label={`更多操作：${card.title}`}
                            aria-expanded={menuOpen}
                            aria-haspopup="menu"
                            onClick={() => setOpenMenuCardId(menuOpen ? null : card.id)}
                            className={`${ui.iconSm} min-h-[44px] min-w-[44px]`}
                          >
                            <MoreHorizontal size={16} aria-hidden="true" />
                          </button>
                          {menuOpen ? (
                            <div
                              role="menu"
                              className="absolute right-0 top-11 z-20 min-w-[128px] rounded-ctl border border-line bg-surface p-1 shadow-float"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleSnooze(card.id)}
                                className="flex min-h-[36px] w-full items-center rounded-ctl px-3 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
                              >
                                明天再做
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })
          ) : !backlogTriage ? (
            <div className="rounded-tile border border-line bg-surface p-5">
              <p className="text-sm font-medium text-text">今日主要任务已全部清零</p>
              <p className="mt-1 text-xs leading-5 text-text-2">
                保持当前学习节奏即可，如需自主查漏补缺，可浏览资料库或前往学习台。
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/opening/library" className={ui.secondary}>
                  <BookOpen size={14} aria-hidden="true" />
                  浏览资料库
                </Link>
                <Link href="/opening/agent" className={ui.quiet}>
                  <Sparkles size={14} aria-hidden="true" />
                  去学习台探索
                </Link>
              </div>
            </div>
          ) : null}

          {remainderCards.length > 0 ? (
            <div className="pt-1">
              <button
                type="button"
                aria-expanded={showRemainder}
                onClick={() => setShowRemainder(open => !open)}
                className="inline-flex items-center gap-1.5 text-xs text-text-3 transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <ChevronDown
                  size={13}
                  aria-hidden="true"
                  className={`transition-transform duration-(--duration-micro) motion-reduce:transition-none ${showRemainder ? "rotate-180" : ""}`}
                />
                <span>还有 {remainderCards.length} 项排队中 · {showRemainder ? "收起" : "查看全部"}</span>
              </button>
              {showRemainder ? (
                <ul className="mt-2 divide-y divide-line rounded-ctl border border-line bg-surface">
                  {remainderCards.map(card => (
                    <li key={card.id}>
                      <Link
                        href={card.href}
                        className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2 text-xs text-text-2 hover:bg-surface-2/60 hover:text-text"
                      >
                        <span className="truncate font-medium text-text">{card.title}</span>
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-text-3 tabular-nums">
                          {card.minutes ? `约 ${card.minutes} 分钟` : card.ctaLabel}
                          <ArrowRight size={12} aria-hidden="true" />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>
      )}

      {/* Standalone course-free teaching activity continuation pane (mounts only on click) */}
      <div
        data-today-teaching-pane="true"
        data-today-cta-focus={standaloneCtaNonce > 0 ? String(standaloneCtaNonce) : undefined}
        className={
          standaloneActivity && standaloneCtaNonce > 0
            ? "rounded-panel border border-line bg-surface shadow-card"
            : undefined
        }
      >
        {standaloneActivity && standaloneCtaNonce > 0 ? (
          capabilities.teachingLoop.api && capabilities.teachingLoop.ui ? (
            <TeachingContinueEntry
              key={`${standaloneActivity.id}:${standaloneCtaNonce}`}
              activity={standaloneActivity}
              contextualTools={ctx => <CourseStudyContextTools context={ctx} />}
              assistantHref={assistantHref}
              timeZone={timeZone}
              teachingCompileEnabled={teachingCompileEnabled}
              onActivityUpdated={next =>
                setLocalActivities(rows => rows.map(row => (row.id === next.id ? next : row)))
              }
            />
          ) : (
            <TeachingLoopTrialEmpty
              assistantHref={assistantHref}
              loopEnabled={capabilities.teachingLoop.api}
              workspaceEnabled={capabilities.teachingLoop.ui}
            />
          )
        ) : null}
      </div>

      {/* 3. Lightweight 48px Quick Launch Strip (hands off to /opening/agent or assistant drawer, never embeds a 2nd chat stream) */}
      <section aria-label="快速提问与派发" className="space-y-2.5">
        <form
          onSubmit={handleQuickSubmit}
          data-today-quick-launch="true"
          className="flex min-h-12 items-center gap-2 rounded-pill border border-line-strong bg-surface px-3.5 py-1.5 shadow-card focus-within:border-accent"
        >
          {onDispatchTask ? (
            <textarea
              ref={resolvedTextareaRef}
              rows={1}
              value={quickInput}
              disabled={dispatching}
              onChange={event => setQuickInput(event.target.value)}
              onCompositionStart={onCompositionStart}
              onCompositionEnd={onCompositionEnd}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault();
                  if (!isImeBusy(event) && quickInput.trim() && !dispatching) {
                    event.currentTarget.form?.requestSubmit();
                  }
                }
              }}
              aria-label="向 AI 提问"
              placeholder="随时记一个问题、粘贴题干，回车派发或直达学习台…"
              className="max-h-24 min-h-6 min-w-0 flex-1 resize-none bg-transparent py-1 text-base leading-5 text-text placeholder:text-text-3 focus:outline-none disabled:opacity-60 sm:text-sm"
            />
          ) : (
            <input
              type="text"
              value={quickInput}
              onChange={event => setQuickInput(event.target.value)}
              onCompositionStart={onCompositionStart}
              onCompositionEnd={onCompositionEnd}
              onKeyDown={event => {
                if (event.key === "Enter" && isImeBusy(event)) {
                  event.preventDefault();
                }
              }}
              aria-label="向 AI 提问"
              placeholder="随时记一个问题、粘贴题干，回车直达学习台…"
              className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-text-3 focus:outline-none sm:text-sm"
            />
          )}
          <button
            type="button"
            disabled={!quickInput.trim() || dispatching}
            onClick={handleContinueInDrawer}
            title="在右侧学习助手抽屉中继续提问"
            className="inline-flex h-8 shrink-0 items-center rounded-pill border border-line bg-bg px-3 text-xs font-medium text-text-2 transition-colors duration-(--duration-micro) hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none"
          >
            继续提问
          </button>
          {onDispatchTask ? (
            <>
              <button
                type="button"
                disabled={!quickInput.trim() || dispatching}
                onClick={() => {
                  launchAgentWithIntake(quickInput);
                  setQuickInput("");
                }}
                aria-label="进入学习台开始"
                title="进入学习台展开"
                className="inline-grid size-8 shrink-0 place-items-center rounded-pill border border-line bg-bg text-text-2 transition-colors duration-(--duration-micro) hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none"
              >
                <ArrowUp size={15} aria-hidden="true" />
              </button>
              <button
                type="submit"
                disabled={!quickInput.trim() || dispatching}
                className="inline-flex h-9 shrink-0 items-center justify-center rounded-pill bg-ink px-3.5 text-xs font-medium text-on-ink transition-opacity duration-(--duration-micro) hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none"
              >
                派发任务
              </button>
            </>
          ) : (
            <>
              <kbd className="hidden rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-text-3 sm:inline-block">
                ⌘K
              </kbd>
              <button
                type="submit"
                aria-label="进入学习台开始"
                className="inline-grid size-9 shrink-0 place-items-center rounded-pill bg-ink text-surface transition-opacity duration-(--duration-micro) hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring motion-reduce:transition-none"
              >
                <ArrowUp size={16} aria-hidden="true" />
              </button>
            </>
          )}
        </form>
        {intentChipsSlot}
        {dispatchError ? (
          <p role="alert" className="rounded-ctl bg-warn-soft px-3.5 py-2 text-meta text-warn">
            {dispatchError}
          </p>
        ) : null}
      </section>

      {/* 4. Quiet secondary links */}
      <nav aria-label="更多学习入口" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/70 pt-4 text-xs text-text-3">
        <Link href="/opening/courses" className="hover:text-text">
          全部课程
        </Link>
        <Link href="/opening/review" className="hover:text-text">
          复习与待激活箱
        </Link>
        <Link href="/opening/library" className="hover:text-text">
          资料库
        </Link>
        <Link href="/opening/agent" className="hover:text-text">
          进入学习台
        </Link>
      </nav>
    </div>
  );
}
