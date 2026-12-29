"use client";

import { safeRandomUUID } from "../../../lib/client-crypto";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  learningCardSessionCommandSchema,
  learningCardSessionSchema,
  learningLifecycleCommitmentsResultSchema,
  learningLifecycleResultSchema,
  learningLifecycleWriteCommandSchema,
} from "@aistudy/contracts";
import {
  admitStagingCardsResponseSchema,
  stagingInboxSummarySchema,
  type StagingInboxSummary,
} from "@aistudy/domain/srs/offline-lease-bridge";
import { createSessionFetch } from "../../auth/session-expiry";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { useConversationObjectHref } from "../assistant/conversation-object-context";
import { useOpeningLocale } from "../opening-copy";
import { handoutStorageKey, type HandoutCounts } from "../practice/math1/handout-client";
import { Math1ImportedRetests } from "../practice/math1/math1-compiled-pack-panel";
import { loadWorkbenchLoopState, WORKBENCH_LOOP_STORAGE_KEY } from "../practice/workbench-local-store";
import { saveRetestEvent } from "../practice/workbench-identity";
import { CardReviewView } from "../cards/card-review-view";
import { createOpeningCardsClient } from "../cards/cards-client";
import { createOpeningApi } from "../client/api";
import { EmptyState, LoadError, LoadingRows, PageHeader, ContentGrid, ui } from "../design/ui";
import { groupReviewTasks, loadReviewSources, type ReviewSources, type ReviewTask } from "./review-queue";
import { MixedReviewView } from "./mixed-review-view";
import { BudgetCardSession, type OfflineSyncBatch } from "./budget-card-session";
import { WeakPoints } from "./weak-points";
import { OfflineLeaseBar } from "./offline-lease-bar";
import { ChevronDown } from "lucide-react";
import { readReviewTab, reviewTabHref, reviewTabs, type ReviewTab } from "./review-route";

const PRIMARY_REVIEW_TAB_IDS = new Set<ReviewTab>(["all", "session", "retests"]);

/** 一键学习会话的下一站：只接受站内课程学习路径，防止开放跳转。 */
export function sessionNext(search: string): { href: string; label: string } | undefined {
  const params = new URLSearchParams(search);
  const href = params.get("next") ?? undefined, label = params.get("nextLabel");
  if (!href || !/^\/opening\/courses\/[0-9a-f-]{36}\/study(?:[?#].*)?$/.test(href)) return undefined;
  return { href, label: label && label.trim() ? label.trim().slice(0, 60) : "继续学习" };
}

function ReviewTaskList({ items, upcoming = false }: { items: ReviewTask[]; upcoming?: boolean }) {
  const objectHref = useConversationObjectHref();
  return <ul className="divide-y divide-line border-t border-line">{items.map(({ task, kind, href, availableAt }) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5 transition-colors duration-150 hover:bg-studio-well/50">
    <div className="min-w-0 flex-1 space-y-1"><p className="text-xs tabular-nums text-text-2">{kind === "retest" ? "已安排复测" : "补强练习"} · 约 {task.minutes} 分钟</p><h3 className="break-words text-[15px] font-medium text-text">{task.title}</h3>{task.skillLabel || task.retest?.skillLabel ? <p className="text-xs text-text-2">{task.retest?.skillLabel ?? task.skillLabel}</p> : null}{upcoming && availableAt ? <p className="text-xs tabular-nums text-text-3">最早开始：{new Date(availableAt).toLocaleString("zh-CN")}</p> : null}</div>
    {!href ? <span className="text-xs text-text-2">课程关联不可用，请到今天查看任务</span> : upcoming ? <span className="rounded-[6px] bg-studio-well px-2.5 py-1 text-xs text-text-2">尚未到时间</span> : <Link className="inline-flex min-h-9 items-center rounded-[10px] bg-studio-pine px-3.5 text-xs font-medium text-studio-on-pine transition-opacity hover:opacity-90" href={objectHref(href)}>{kind === "retest" ? "开始复测" : "开始补强"}</Link>}
  </li>)}</ul>;
}

export function ReviewHub({ initialTab = "all" }: { initialTab?: ReviewTab }) {
  const api = useMemo(() => createOpeningApi(), []);
  const cardsClient = useMemo(() => createOpeningCardsClient(), []);
  const { locale } = useOpeningLocale();
  const owner = getVerifiedSessionNamespace();
  const [handouts, setHandouts] = useState<HandoutCounts | null>(null);
  const [tab, setTab] = useState(initialTab);
  const [moreTabsOpen, setMoreTabsOpen] = useState(() => !PRIMARY_REVIEW_TAB_IDS.has(initialTab));
  const [search, setSearch] = useState("");
  const [cardsVisited, setCardsVisited] = useState(initialTab === "cards");
  const [remainingCards, setRemainingCards] = useState<number | null>(null);
  const [sources, setSources] = useState<ReviewSources | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [revision, setRevision] = useState(0);
  // Keep device-only practice separate from account evidence and never expose saved text here.
  const [papers, setPapers] = useState<{ dueAt: number; path: string; ready: boolean }[]>([]);
  useEffect(() => {
    let timer: number | undefined;
    function update() {
      window.clearTimeout(timer);
      const now = Date.now();
      const rows = (loadWorkbenchLoopState().retestHooks ?? []).filter(row => !row.completedAt)
        .map(({ dueAt, subject }) => ({ dueAt, ready: dueAt <= now,
          path: "/opening/practice?view=studio&discipline=" + (subject.startsWith("cs408") ? "cs408" : "math") }))
        .sort((a, b) => a.dueAt - b.dueAt);
      setPapers(rows);
      const next = rows.find(row => !row.ready);
      if (next) timer = window.setTimeout(update, Math.min(next.dueAt - now, 2_147_483_647));
    }
    function changed(e: StorageEvent) { if (!e.key || e.key === handoutStorageKey(WORKBENCH_LOOP_STORAGE_KEY)) update(); }
    update();
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", update);
    };
  }, [revision, owner]);
  const offlineSyncRevisionRef = useRef(0);
  const offlineSyncBatchesRef = useRef<OfflineSyncBatch[]>([]);
  const activityExcludedRef = useRef<Map<string, string[]>>(new Map());
  const activityBaselineRevisionRef = useRef<Map<string, number>>(new Map());
  const readOfflineSyncBatches = useCallback(() => offlineSyncBatchesRef.current, []);
  const [offlineSyncRevision, setOfflineSyncRevision] = useState(0);
  const [cardsSyncRevision, setCardsSyncRevision] = useState(0);
  const [mixedSyncRevision, setMixedSyncRevision] = useState(0);
  const [cardsGradeBusy, setCardsGradeBusy] = useState(false);
  const [mixedGradeBusy, setMixedGradeBusy] = useState(false);
  const [offlineSyncBatches, setOfflineSyncBatches] = useState<OfflineSyncBatch[]>([]);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const sessionFetch = useMemo(() => createSessionFetch(fetch), []);
  const [stagingSummary, setStagingSummary] = useState<StagingInboxSummary | null>(null);
  const [admitBusy, setAdmitBusy] = useState(false);
  const [admitNotice, setAdmitNotice] = useState<string | null>(null);
  const admitKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const [reentryBusy, setReentryBusy] = useState(false);
  const [reentryNotice, setReentryNotice] = useState<string | null>(null);
  const [reentryError, setReentryError] = useState<string | null>(null);
  const [reentryDismissed, setReentryDismissed] = useState(false);
  useEffect(() => {
    setMixedGradeBusy(false);
  }, [tab, mixedSyncRevision]);
  useEffect(() => {
    if (!cardsGradeBusy && cardsSyncRevision !== offlineSyncRevision) setCardsSyncRevision(offlineSyncRevision);
  }, [cardsGradeBusy, cardsSyncRevision, offlineSyncRevision]);
  useEffect(() => {
    if (!mixedGradeBusy && mixedSyncRevision !== offlineSyncRevision) setMixedSyncRevision(offlineSyncRevision);
  }, [mixedGradeBusy, mixedSyncRevision, offlineSyncRevision]);
  useEffect(() => {
    const sync = () => {
      const next = readReviewTab(new URLSearchParams(window.location.search).get("tab") ?? undefined);
      setTab(next); setSearch(window.location.search);
      if (next === "cards") setCardsVisited(true);
      if (!PRIMARY_REVIEW_TAB_IDS.has(next)) setMoreTabsOpen(true);
    };
    sync(); window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  useEffect(() => {
    let active = true;
    setSources(null);
    void loadReviewSources({ listCards: () => cardsClient.listDue("auto"), listTasks: () => api.listTasks() }).then(result => {
      if (active) { setSources(result); setLoadedAt(Date.now()); }
    });
    return () => { active = false; };
  }, [api, cardsClient, revision]);
  const dueCardsCleared = remainingCards === 0;
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await sessionFetch("/api/cards", { method: "GET" });
        if (!res.ok) return;
        const parsed = stagingInboxSummarySchema.safeParse(await res.json());
        if (active && parsed.success) setStagingSummary(parsed.data);
      } catch {
        // Ignore network/relative-URL failures when staging endpoint is offline or unmocked.
      }
    })();
    return () => { active = false; };
  }, [sessionFetch, revision, dueCardsCleared]);

  async function admitTodayCards() {
    if (!stagingSummary || admitBusy || !stagingSummary.canAdmitNewCards || stagingSummary.stagingCount === 0) return;
    const fingerprint = `${stagingSummary.localDate}:${stagingSummary.admittedTodayCount}:${stagingSummary.stagingCount}`;
    if (!admitKeyRef.current || admitKeyRef.current.fingerprint !== fingerprint) {
      const randomPart = safeRandomUUID();
      admitKeyRef.current = { fingerprint, key: `admit-${stagingSummary.localDate}-${randomPart}` };
    }
    setAdmitBusy(true);
    setAdmitNotice(null);
    try {
      const res = await sessionFetch("/api/cards", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "admit_staging",
          clientKey: admitKeyRef.current.key,
          discipline: stagingSummary.discipline,
        }),
      });
      if (!res.ok) throw new Error("admit_failed");
      const result = admitStagingCardsResponseSchema.parse(await res.json());
      admitKeyRef.current = null;
      setStagingSummary(result.summary);
      setAdmitNotice(result.admittedCount > 0 ? `已将 ${result.admittedCount} 张新卡片加入今日复习。` : "当前没有可加入的新卡片。");
      setRemainingCards(null);
      setRevision(value => value + 1);
      if (typeof window !== "undefined") window.dispatchEvent(new Event("opening:reviews-changed"));
    } catch {
      setAdmitNotice("暂时无法加入新卡片，请稍后重试。");
    } finally {
      setAdmitBusy(false);
    }
  }

  function navigate(event: MouseEvent<HTMLAnchorElement>, next: ReviewTab) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, "", reviewTabHref(next, window.location.search));
    setSearch(window.location.search); setTab(next);
    if (next === "cards") setCardsVisited(true);
    if (!PRIMARY_REVIEW_TAB_IDS.has(next)) setMoreTabsOpen(true);
  }
  const groups = sources?.tasks.kind === "ready" ? groupReviewTasks(sources.tasks.value, loadedAt) : null;
  const show = (item: ReviewTask) => tab === "all" || (tab === "retests" ? item.kind === "retest" : item.kind === "reinforcement");
  const ready = groups?.ready.filter(show) ?? [], upcoming = groups?.upcoming.filter(show) ?? [], unavailable = groups?.unavailable.filter(show) ?? [];
  const cardCount = cardsVisited ? remainingCards : sources?.cards.kind === "ready" ? sources.cards.value.length : null;
  const searchParams = new URLSearchParams(search);
  const cardSessionId = searchParams.get("cardSession") ?? undefined;
  const reentryStrategyParam = searchParams.get("strategy");
  const showBacklogTriage = !reentryDismissed && (
    (cardCount !== null && cardCount >= 40)
    || reentryStrategyParam === "gentle_7d"
    || reentryStrategyParam === "sprint_3d"
    || reentryStrategyParam === "trim"
    || reentryBusy
    || Boolean(reentryError)
    || Boolean(reentryNotice)
  );
  const dueDisplayCount = cardCount ?? stagingSummary?.dueBacklogCount ?? 0;
  const dailyAllowance = stagingSummary?.remainingDailyAllowance ?? 0;
  const rhythmDueFlex = dueDisplayCount === 0 && dailyAllowance > 0
    ? "w-0"
    : dailyAllowance === 0
      ? "w-full"
      : dueDisplayCount >= dailyAllowance * 3
        ? "w-4/5"
        : dueDisplayCount >= dailyAllowance
          ? "w-3/5"
          : "w-2/5";

  async function applyReentryStrategy(mode: "gentle_7d" | "sprint_3d" | "trim") {
    if (reentryBusy) return;
    setReentryBusy(true);
    setReentryNotice(null);
    setReentryError(null);
    const writeDownLabel = mode === "gentle_7d"
      ? "已切换为温和重启：今日先处理 15 项，其余顺延。"
      : mode === "sprint_3d"
        ? "已切换为 3 天冲刺：今日先处理 35 项，其余分批安排。"
        : "已整理待复习队列：今日先保留最多 10 项，其余顺延分摊至 14 天。";
    const spreadDays = mode === "gentle_7d" ? 7 : mode === "sprint_3d" ? 3 : 14;
    const dailyCapCards = mode === "gentle_7d" ? 15 : mode === "sprint_3d" ? 35 : 10;
    let appliedGoals = 0;
    let totalGoals = 0;
    try {
      const lifecycleGet = await sessionFetch("/api/opening/planning/long-term/lifecycle", {
        method: "GET",
        cache: "no-store",
      });
      if (!lifecycleGet.ok) throw new Error("lifecycle_get_failed");
      const { commitments } = learningLifecycleCommitmentsResultSchema.parse(await lifecycleGet.json());
      const eligible = commitments.filter(c =>
        ["active", "maintenance", "reduced"].includes(c.lifecycle),
      );
      totalGoals = eligible.length;
      let successNotice = writeDownLabel;
      if (eligible.length > 0) {
        for (const c of eligible) {
          const body = learningLifecycleWriteCommandSchema.parse({
            goalId: c.goalId,
            expectedRevision: c.revision,
            lifecycle: c.lifecycle,
            ...(c.maintenanceIntervalDays !== null && ["maintenance", "reduced"].includes(c.lifecycle)
              ? { maintenanceIntervalDays: c.maintenanceIntervalDays }
              : {}),
            acceptedPolicy: "keep",
            debtWriteDown: { enabled: true, spreadDays, dailyCapCards },
            clientKey: `review-reentry:${mode}:${c.goalId}:${c.revision}`,
          });
          const postRes = await sessionFetch("/api/opening/planning/long-term/lifecycle", {
            method: "POST",
            cache: "no-store",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!postRes.ok) throw new Error("lifecycle_post_failed");
          learningLifecycleResultSchema.parse(await postRes.json());
          appliedGoals += 1;
        }
      } else {
        const cardIds =
          sources?.cards.kind === "ready"
            ? sources.cards.value.slice(0, dailyCapCards).map(card => card.card.id)
            : [];
        if (cardIds.length === 0) {
          throw new Error("no_due_cards_for_reentry");
        }
        const sessionCommand = learningCardSessionCommandSchema.parse({
          action: "start",
          budgetMinutes: mode === "gentle_7d" ? 12 : mode === "sprint_3d" ? 28 : 10,
          cardIds,
          goalIds: [],
          clientKey: `review-reentry-session:${mode}:${safeRandomUUID()}`,
        });
        const sessionRes = await sessionFetch("/api/opening/planning/long-term/card-session", {
          method: "POST",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(sessionCommand),
        });
        if (!sessionRes.ok) throw new Error("card_session_start_failed");
        const session = learningCardSessionSchema.parse(await sessionRes.json());
        if (!session.href.startsWith("/opening/") || /[\\\s]/.test(session.href)) {
          throw new Error("invalid_card_session_href");
        }
        window.history.pushState(null, "", session.href);
        setSearch(window.location.search);
        successNotice = `已开启今日 ${cardIds.length} 张卡片的专注复习会话（未绑定正式目标的其余到期卡保持原到期时间）。`;
      }
      setReentryError(null);
      setReentryNotice(successNotice);
      setRevision(value => value + 1);
      if (typeof window !== "undefined") window.dispatchEvent(new Event("opening:reviews-changed"));
    } catch {
      setReentryNotice(null);
      if (appliedGoals > 0) {
        setRevision(value => value + 1);
        if (typeof window !== "undefined") window.dispatchEvent(new Event("opening:reviews-changed"));
        setReentryError(
          `已完成 ${appliedGoals}/${totalGoals} 个目标的逾期卡片分摊，其余目标保存未完成，已刷新最新进度，请稍后重试剩余项。`,
        );
      } else {
        setReentryError("复习分诊节奏保存失败，当前计划未变更，请稍后重试。");
      }
    } finally {
      setReentryBusy(false);
    }
  }

  function activityExcludedKey(activityId: string) {
    const namespace = getVerifiedSessionNamespace();
    return namespace ? `${namespace}:${activityId}` : null;
  }

  function recordActivityExcluded(activityId: string, cardIds: readonly string[]) {
    const key = activityExcludedKey(activityId);
    if (!key || !cardIds.length) return;
    const prev = activityExcludedRef.current.get(key) ?? [];
    activityExcludedRef.current.set(key, [...new Set([...prev, ...cardIds])]);
  }

  function recordActivityStarted(activityId: string, baselineRevision: number) {
    const key = activityExcludedKey(activityId);
    if (!key) return;
    const prev = activityBaselineRevisionRef.current.get(key);
    activityBaselineRevisionRef.current.set(
      key,
      prev === undefined ? baselineRevision : Math.min(prev, baselineRevision),
    );
  }

  function refreshAfterOfflineSync(settledCardIds: readonly string[]) {
    const nextRevision = offlineSyncRevisionRef.current + 1;
    offlineSyncRevisionRef.current = nextRevision;
    if (settledCardIds.length) {
      const unique = [...new Set(settledCardIds)];
      offlineSyncBatchesRef.current = [...offlineSyncBatchesRef.current, { revision: nextRevision, cardIds: unique }];
      setOfflineSyncBatches(offlineSyncBatchesRef.current);
    }
    setRemainingCards(null);
    setRevision(value => value + 1);
    setOfflineSyncRevision(nextRevision);
  }

  const activeSessionExcludedKey = cardSessionId ? activityExcludedKey(cardSessionId) : null;
  const activeSessionInitialExcluded = activeSessionExcludedKey ? activityExcludedRef.current.get(activeSessionExcludedKey) : undefined;
  const activeSessionBaselineRevision = activeSessionExcludedKey ? activityBaselineRevisionRef.current.get(activeSessionExcludedKey) : undefined;
  const showHandouts = tab === "all" || tab === "retests";
  const hasHandouts = Boolean(handouts?.ready || handouts?.upcoming || handouts?.unavailable || papers.length);
  const paperReady = papers.filter(row => row.ready).length;
  const retestReadyCount = (groups?.ready.filter(i => i.kind === "retest").length ?? 0) + (handouts?.ready ?? 0) + paperReady;
  const retestUpcomingCount = (groups?.upcoming.filter(i => i.kind === "retest").length ?? 0) + (handouts?.upcoming ?? 0) + papers.length - paperReady;

  const pinePrimary = "inline-flex min-h-10 items-center justify-center rounded-[10px] bg-studio-pine px-4 text-sm font-medium text-studio-on-pine transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45";
  const cleanSecondary = "inline-flex min-h-10 items-center justify-center rounded-[10px] border border-line bg-surface px-4 text-sm font-medium text-text transition-colors hover:border-studio-pine/45 hover:bg-studio-pine-soft/45 hover:text-studio-pine disabled:pointer-events-none disabled:opacity-45";

  return <section className="flex h-full min-h-0 flex-col bg-bg text-text">
    <PageHeader title="复习" action={<Link className={cleanSecondary} href="/opening/practice?import=1">
      {locale === "en" ? "My questions" : "我的讲义练习"}
    </Link>} />
    <div className="min-h-0 flex-1 overflow-y-auto"><ContentGrid className="mx-auto max-w-[1040px] px-4 pb-12 pt-2 sm:px-6">
      <OfflineLeaseBar onSynced={refreshAfterOfflineSync} />
      {cardSessionId ? <div className="space-y-3">{reentryNotice ? <p role="status" className="rounded-[10px] border border-line bg-surface px-3.5 py-2 text-xs text-text-2">{reentryNotice}</p> : null}<BudgetCardSession key={cardSessionId} initialActivityId={cardSessionId} cardsClient={cardsClient} refreshRevision={offlineSyncRevision} offlineSyncBatches={offlineSyncBatches} readOfflineSyncBatches={readOfflineSyncBatches} initialBaselineRevision={activeSessionBaselineRevision} initialExcludedCardIds={activeSessionInitialExcluded} onActivityExcluded={recordActivityExcluded} onActivityStarted={recordActivityStarted} /></div> : <>
      <nav aria-label="复习分类" className="flex flex-wrap items-center gap-4 border-b border-line">
        {reviewTabs.filter(item => PRIMARY_REVIEW_TAB_IDS.has(item.id)).map(item => (
          <Link key={item.id} className={`min-h-11 shrink-0 whitespace-nowrap border-b-2 px-1 py-2.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-pine ${tab === item.id ? "border-studio-pine font-semibold text-studio-pine" : "border-transparent text-text-2 hover:text-text"}`} href={reviewTabHref(item.id, search)} onFocus={event => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })} onClick={event => navigate(event, item.id)} aria-current={tab === item.id ? "page" : undefined}>{item.label}</Link>
        ))}
        <details
          open={moreTabsOpen}
          onToggle={event => setMoreTabsOpen(event.currentTarget.open)}
          className="group inline-flex flex-wrap items-center"
        >
          <summary className="flex min-h-11 shrink-0 cursor-pointer list-none items-center gap-1 whitespace-nowrap border-b-2 border-transparent px-1 py-2.5 text-sm text-text-2 transition-colors duration-150 hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-pine [&::-webkit-details-marker]:hidden">
            <span>更多分类</span>
            <ChevronDown size={14} aria-hidden="true" className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
          </summary>
          <div className="ml-3 flex flex-wrap items-center gap-4">
            {reviewTabs.filter(item => !PRIMARY_REVIEW_TAB_IDS.has(item.id)).map(item => (
              <Link key={item.id} className={`min-h-11 shrink-0 whitespace-nowrap border-b-2 px-1 py-2.5 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-pine ${tab === item.id ? "border-studio-pine font-semibold text-studio-pine" : "border-transparent text-text-2 hover:text-text"}`} href={reviewTabHref(item.id, search)} onFocus={event => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })} onClick={event => navigate(event, item.id)} aria-current={tab === item.id ? "page" : undefined}>{item.label}</Link>
            ))}
          </div>
        </details>
      </nav>
      {tab !== "session" ? (
        <section
          aria-label="今日复习节奏"
          data-testid="review-rhythm-bar"
          className="rounded-[14px] bg-studio-well/65 px-5 py-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-2">
            <span className="font-medium tabular-nums text-text">
              今日节奏：到期巩固 {dueDisplayCount} 项
              {stagingSummary ? ` · 新卡名额 ${dailyAllowance} 张` : ""}
            </span>
            <span className="tabular-nums text-text-2">
              {dueDisplayCount > 0 ? "先清到期，再按名额加入新卡" : "卡片巩固后可加入新卡"}
            </span>
          </div>
          <div className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-surface" aria-hidden="true">
            <div className={`h-full bg-studio-pine transition-opacity duration-200 ${rhythmDueFlex}`} />
            {dailyAllowance > 0 ? <div className="h-full flex-1 bg-studio-pine/30" /> : null}
          </div>
          <div
            data-testid="mastery-ladder-strip"
            className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-text-2"
          >
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className="rounded-[6px] bg-studio-pine-soft px-2 py-0.5 font-medium text-studio-pine tabular-nums">
                复测 · 现在可做 {retestReadyCount} 道 · 稍后开放 {retestUpcomingCount} 道
              </span>
            </span>
            {handouts && !handouts.unavailable && cardCount === 0 && dueDisplayCount === 0 && groups && !groups.ready.length && !groups.unavailable.length && retestReadyCount === 0 ? (
              <span className="font-medium text-studio-pine">今天到期的复习已完成</span>
            ) : (
              <span className="text-text-2">先自己试。有提示的作答会单独标明。</span>
            )}
          </div>
        </section>
      ) : null}
      {showBacklogTriage ? (
        <section
          aria-labelledby="review-backlog-triage-heading"
          data-testid="review-backlog-triage"
          className="space-y-3 rounded-[14px] border border-warn/35 bg-warn-soft/55 p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <h2 id="review-backlog-triage-heading" className="font-serif text-base font-semibold text-text">
                欢迎回来 · 选一个舒服的重启节奏
              </h2>
              <p className="text-xs leading-6 text-text-2">
                {cardCount !== null && cardCount >= 40
                  ? `当前待复习队列有 ${cardCount} 项。不必一次清完，今日可先按 15 项分片推进，其余自动顺延。`
                  : "已进入断联重启分流，先从小份量恢复手感，其余内容会自动平滑顺延。"}
              </p>
            </div>
            <button
              type="button"
              className="rounded-[8px] px-2.5 py-1 text-xs text-text-2 hover:bg-surface hover:text-text"
              onClick={() => setReentryDismissed(true)}
            >
              收起
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={pinePrimary}
              disabled={reentryBusy}
              onClick={() => void applyReentryStrategy("gentle_7d")}
            >
              温和重启（今日 15 项）
            </button>
            <button
              type="button"
              className={cleanSecondary}
              disabled={reentryBusy}
              onClick={() => void applyReentryStrategy("sprint_3d")}
            >
              3 天冲刺（今日 35 项）
            </button>
            <button
              type="button"
              className={ui.quiet}
              disabled={reentryBusy}
              onClick={() => void applyReentryStrategy("trim")}
            >
              整理低优先级队列
            </button>
          </div>
          {reentryNotice ? (
            <p className="text-xs text-text-2" role="status" aria-live="polite">{reentryNotice}</p>
          ) : null}
          {reentryError ? (
            <p className="text-xs text-danger" role="alert">{reentryError}</p>
          ) : null}
        </section>
      ) : null}
      {tab === "all" ? <section className="flex flex-wrap items-center justify-between gap-4 rounded-[17px] border border-line bg-surface px-6 py-5 sm:px-7 sm:py-6" aria-labelledby="review-cards-heading"><div><h2 id="review-cards-heading" className="font-serif text-[20px] font-semibold tabular-nums text-text">记忆卡片{cardCount !== null ? ` · ${cardCount} 张待复习` : ""}</h2>{cardCount === 0 ? <p className="mt-1 text-sm text-text-2">今天没有到期卡片</p> : null}{!cardsVisited && sources?.cards.kind === "error" ? <p role="alert" className="mt-2 text-sm text-danger">卡片读取失败：{sources.cards.message}</p> : null}</div><div className="flex flex-wrap gap-2.5"><a className={pinePrimary} href={reviewTabHref("session", search)} onClick={event => navigate(event, "session")}>开始连续复习</a><a className={cleanSecondary} href={reviewTabHref("cards", search)} onClick={event => navigate(event, "cards")}>复习卡片</a></div></section> : null}
      {(tab === "all" || tab === "cards") && stagingSummary ? <section className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5" aria-labelledby="review-staging-inbox-heading"><div className="min-w-0 flex-1 space-y-1"><h2 id="review-staging-inbox-heading" className="font-serif text-[18px] font-semibold tabular-nums text-text">暂存新卡箱 · {stagingSummary.stagingCount} 张待加入</h2><p className="text-sm tabular-nums text-text-2">{stagingSummary.blockedReason === "due_backlog_must_clear_first" ? `当前还有 ${stagingSummary.dueBacklogCount} 张到期卡片待复习。为避免复习积压，请先完成今日到期复习后再纳新卡片。` : stagingSummary.blockedReason === "daily_new_cap_reached" ? `今日已纳新 ${stagingSummary.admittedTodayCount} / ${stagingSummary.dailyNewCap} 张新卡片，已达今日上限，明天可继续纳新。` : stagingSummary.stagingCount > 0 ? `今日到期复习已完成，还可纳新 ${stagingSummary.remainingDailyAllowance} 张（每日上限 ${stagingSummary.dailyNewCap} 张）。` : `暂存新卡箱已清空（今日已纳新 ${stagingSummary.admittedTodayCount} / ${stagingSummary.dailyNewCap} 张，先完成到期复习再纳新）。`}</p>{admitNotice ? <p className="text-xs text-text-2" aria-live="polite">{admitNotice}</p> : null}</div><div className="flex flex-wrap gap-2"><button type="button" className={cleanSecondary} disabled={admitBusy || !stagingSummary.canAdmitNewCards || stagingSummary.stagingCount === 0} onClick={() => void admitTodayCards()}>{admitBusy ? "正在纳新…" : "纳新今日卡片"}</button></div></section> : null}
      {tab === "staging" ? (
        <section
          aria-labelledby="review-staging-tab-heading"
          data-testid="review-staging-panel"
          className="space-y-4 rounded-[17px] border border-line bg-surface p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 id="review-staging-tab-heading" className="font-serif text-[20px] font-semibold tabular-nums text-text">
                待激活箱（冷暂存）{stagingSummary ? ` · ${stagingSummary.stagingCount} 张待激活` : ""}
              </h2>
              <p className="text-sm leading-6 text-text-2">
                新生成的学习卡片会先停留在待激活箱，不直接涌入今日到期队列，帮你稳住每天的复习负荷。
              </p>
            </div>
            <Link className="text-sm font-medium text-studio-pine hover:underline" href="/opening/library?tab=materials">前往资料库</Link>
          </div>
          {stagingSummary ? (
            <div className="space-y-3 rounded-[12px] bg-studio-well/65 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-2 tabular-nums">
                <span>今日已激活：{stagingSummary.admittedTodayCount} / {stagingSummary.dailyNewCap} 张</span>
                <span>剩余今日名额：{stagingSummary.remainingDailyAllowance} 张</span>
              </div>
              <p className="text-xs leading-6 text-text-2">
                {stagingSummary.blockedReason === "due_backlog_must_clear_first"
                  ? `今日还有 ${stagingSummary.dueBacklogCount} 张到期卡片待巩固。按「先清到期再纳新」原则，完成到期复习后即可解锁今日新卡。`
                  : stagingSummary.blockedReason === "daily_new_cap_reached"
                    ? `今日新卡名额（${stagingSummary.dailyNewCap} 张）已用完，其余卡片安心留在箱中，明天继续激活。`
                    : stagingSummary.stagingCount > 0
                      ? `到期复习已清零，点击下方按钮即可按今日名额激活最多 ${stagingSummary.remainingDailyAllowance} 张新卡片。`
                      : "待激活箱目前为空。你在对话或资料中新建的闪卡会先汇总到这里。"}
              </p>
              {admitNotice ? <p className="text-xs text-studio-pine" role="status" aria-live="polite">{admitNotice}</p> : null}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={pinePrimary}
                  disabled={admitBusy || !stagingSummary.canAdmitNewCards || stagingSummary.stagingCount === 0}
                  onClick={() => void admitTodayCards()}
                >
                  {admitBusy ? "正在激活…" : "按今日名额激活新卡"}
                </button>
                {stagingSummary.blockedReason === "due_backlog_must_clear_first" ? (
                  <a
                    className={cleanSecondary}
                    href={reviewTabHref("session", search)}
                    onClick={event => navigate(event, "session")}
                  >
                    先去完成到期复习
                  </a>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="text-sm text-text-2">正在读取待激活箱状态，或当前暂未积累待激活卡片。</p>
          )}
        </section>
      ) : null}
      {tab === "all" ? <div className="space-y-3"><button className="text-sm font-medium text-studio-pine hover:underline" type="button" onClick={() => setBudgetOpen(value => !value)} aria-expanded={budgetOpen}>按本次时长复习卡片</button>{budgetOpen ? <BudgetCardSession cardsClient={cardsClient} refreshRevision={offlineSyncRevision} offlineSyncBatches={offlineSyncBatches} readOfflineSyncBatches={readOfflineSyncBatches} onActivityExcluded={recordActivityExcluded} onActivityStarted={recordActivityStarted} /> : null}</div> : null}
      {tab === "session" ? <MixedReviewView key={mixedSyncRevision} cardsClient={cardsClient} taskClient={api} next={sessionNext(search)} onBusyChange={setMixedGradeBusy} /> : null}
      <div hidden={tab !== "cards"}>{cardsVisited ? <CardReviewView key={cardsSyncRevision} embedded client={cardsClient} onRemainingChange={setRemainingCards} onBusyChange={setCardsGradeBusy} /> : null}</div>
      {tab === "weak" ? <WeakPoints /> : null}
      {showHandouts && papers.length > 0 && <section aria-label="本机闭卷复测" className="mx-auto w-full max-w-[68ch] px-4 text-sm">
        <h2 className="font-semibold">{locale === "en" ? "Retests on this browser" : "本机闭卷复测"} · {papers.length}</h2>
        <p className="mt-1 text-xs text-text-2">{locale === "en" ? "Separate from course records." : "按这台设备的练习记录安排，和课程成绩分开。"}</p>
        {papers.map(({ dueAt, path, ready }, i) => <div key={dueAt + ":" + i} className="flex flex-wrap items-center justify-between gap-x-3 border-b border-line py-1">
          <time dateTime={new Date(dueAt).toISOString()} className="tabular-nums">{new Date(dueAt).toLocaleString(locale === "en" ? "en" : "zh-CN", { dateStyle: "short", timeStyle: "short" })}</time>
          {ready ? <Link className="inline-flex min-h-11 items-center text-studio-pine underline" href={path + "&retestAt=" + dueAt}>
            {locale === "en" ? "Open practice" : "回到闭卷练习"}</Link> :
            <button type="button" className="min-h-11 text-studio-pine underline" onClick={() => saveRetestEvent(dueAt, path, locale === "en")}>
              {locale === "en" ? "Add to calendar" : "加入日历"}</button>}
        </div>)}
      </section>}
      {owner && <div hidden={!showHandouts || !hasHandouts}>
        <Math1ImportedRetests key={owner} locale={locale} onQueueChange={setHandouts}
          backLabel={locale === "en" ? "Back to handout retests" : "返回讲义复测"} />
      </div>}
      {(showHandouts || tab === "reinforcement") && !(showHandouts && hasHandouts && groups && !ready.length && !upcoming.length && !unavailable.length) ? <section className="space-y-4" aria-labelledby="review-tasks-heading">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="review-tasks-heading" className="font-serif text-[20px] font-semibold text-text">{tab === "retests" ? "待复测" : tab === "reinforcement" ? "补强练习" : "复测与补强"}</h2><button type="button" className="text-xs font-medium text-studio-pine hover:underline disabled:opacity-45" onClick={() => setRevision(value => value + 1)} disabled={!sources}>刷新队列</button></div>
        {!sources ? <LoadingRows label="正在读取复习任务…" /> : sources.tasks.kind === "error" ? <LoadError message={`复习任务读取失败：${sources.tasks.message}`} onRetry={() => setRevision(value => value + 1)} /> : <>
          {ready.length ? <ReviewTaskList items={ready} /> : showHandouts && hasHandouts ? null : tab === "all" ? <p className="text-sm text-text-2">{upcoming.length ? "复测与补强到时间后出现在这里。" : "暂时没有复测或补强。"}</p> : <EmptyState title="当前没有可开始的任务" description={upcoming.length ? "接下来的任务到时间后出现在这里。" : undefined} />}
          {upcoming.length ? <section className="space-y-3"><h3 className="text-sm font-semibold tabular-nums text-text">接下来 · {upcoming.length}</h3><ReviewTaskList items={upcoming} upcoming /></section> : null}
          {unavailable.length ? <section className="space-y-3"><h3 className="text-sm font-semibold text-text">暂不可开始</h3><ReviewTaskList items={unavailable} /><Link className="text-xs font-medium text-studio-pine hover:underline" href="/opening/today">到今天查看任务</Link></section> : null}
        </>}
      </section> : null}
      </>}
      <p className="border-t border-line pt-4 text-xs text-text-2"><Link className="font-medium text-studio-pine underline underline-offset-4" href="/opening/agent?panel=suggestions">查看学习建议</Link></p>
    </ContentGrid></div>
  </section>;
}
