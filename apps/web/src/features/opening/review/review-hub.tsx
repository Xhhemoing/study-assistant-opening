"use client";

import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { useConversationObjectHref } from "../assistant/conversation-object-context";
import { CardReviewView } from "../cards/card-review-view";
import { createOpeningCardsClient } from "../cards/cards-client";
import { createOpeningApi } from "../client/api";
import { EmptyState, LoadError, LoadingRows, PageHeader, ContentGrid, ui } from "../design/ui";
import { groupReviewTasks, loadReviewSources, type ReviewSources, type ReviewTask } from "./review-queue";
import { MixedReviewView } from "./mixed-review-view";
import { BudgetCardSession, type OfflineSyncBatch } from "./budget-card-session";
import { WeakPoints } from "./weak-points";
import { OfflineLeaseBar } from "./offline-lease-bar";
import { readReviewTab, reviewTabHref, reviewTabs, type ReviewTab } from "./review-route";

/** 一键学习会话的下一站：只接受站内课程学习路径，防止开放跳转。 */
export function sessionNext(search: string): { href: string; label: string } | undefined {
  const params = new URLSearchParams(search);
  const href = params.get("next") ?? undefined, label = params.get("nextLabel");
  if (!href || !/^\/opening\/courses\/[0-9a-f-]{36}\/study(?:[?#].*)?$/.test(href)) return undefined;
  return { href, label: label && label.trim() ? label.trim().slice(0, 60) : "继续学习" };
}

function ReviewTaskList({ items, upcoming = false }: { items: ReviewTask[]; upcoming?: boolean }) {
  const objectHref = useConversationObjectHref();
  return <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">{items.map(({ task, kind, href, availableAt }) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition-colors duration-150 hover:bg-surface-2/60 sm:px-5">
    <div className="min-w-0 flex-1 space-y-1"><p className="text-xs tabular-nums text-text-2">{kind === "retest" ? "已安排复测" : "补强练习"} · 约 {task.minutes} 分钟</p><h3 className="break-words text-sm font-medium text-text">{task.title}</h3>{task.skillLabel || task.retest?.skillLabel ? <p className="text-xs text-text-2">{task.retest?.skillLabel ?? task.skillLabel}</p> : null}{upcoming && availableAt ? <p className="text-xs tabular-nums text-text-3">最早开始：{new Date(availableAt).toLocaleString("zh-CN")}</p> : null}</div>
    {!href ? <span className="text-xs text-text-2">课程关联不可用，请到今天查看任务</span> : upcoming ? <span className="rounded-pill bg-surface-2 px-2.5 py-1 text-xs text-text-2">尚未到时间</span> : <Link className={ui.primary} href={objectHref(href)}>{kind === "retest" ? "开始复测" : "开始补强"}</Link>}
  </li>)}</ul>;
}

export function ReviewHub({ initialTab = "all" }: { initialTab?: ReviewTab }) {
  const api = useMemo(() => createOpeningApi(), []);
  const cardsClient = useMemo(() => createOpeningCardsClient(), []);
  const [tab, setTab] = useState(initialTab);
  const [search, setSearch] = useState("");
  const [cardsVisited, setCardsVisited] = useState(initialTab === "cards");
  const [remainingCards, setRemainingCards] = useState<number | null>(null);
  const [sources, setSources] = useState<ReviewSources | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [revision, setRevision] = useState(0);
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

  function navigate(event: MouseEvent<HTMLAnchorElement>, next: ReviewTab) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, "", reviewTabHref(next, window.location.search));
    setSearch(window.location.search); setTab(next);
    if (next === "cards") setCardsVisited(true);
  }
  const groups = sources?.tasks.kind === "ready" ? groupReviewTasks(sources.tasks.value, loadedAt) : null;
  const show = (item: ReviewTask) => tab === "all" || (tab === "retests" ? item.kind === "retest" : item.kind === "reinforcement");
  const ready = groups?.ready.filter(show) ?? [], upcoming = groups?.upcoming.filter(show) ?? [], unavailable = groups?.unavailable.filter(show) ?? [];
  const cardCount = cardsVisited ? remainingCards : sources?.cards.kind === "ready" ? sources.cards.value.length : null;
  const cardSessionId = new URLSearchParams(search).get("cardSession") ?? undefined;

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

  return <section className="flex h-full min-h-0 flex-col bg-bg text-text">
    <PageHeader title="复习" />
    <div className="min-h-0 flex-1 overflow-y-auto"><ContentGrid className="mx-auto max-w-[1040px] px-4 py-5 sm:px-6">
      <OfflineLeaseBar onSynced={refreshAfterOfflineSync} />
      {cardSessionId ? <BudgetCardSession key={cardSessionId} initialActivityId={cardSessionId} cardsClient={cardsClient} refreshRevision={offlineSyncRevision} offlineSyncBatches={offlineSyncBatches} readOfflineSyncBatches={readOfflineSyncBatches} initialBaselineRevision={activeSessionBaselineRevision} initialExcludedCardIds={activeSessionInitialExcluded} onActivityExcluded={recordActivityExcluded} onActivityStarted={recordActivityStarted} /> : <>
      <nav aria-label="复习分类" className="no-scrollbar flex gap-1 overflow-x-auto border-b border-line">{reviewTabs.map(item => <a key={item.id} className={`min-h-11 shrink-0 whitespace-nowrap border-b-2 px-2.5 py-3 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${tab === item.id ? "border-text font-medium text-text" : "border-transparent text-text-2 hover:text-text"}`} href={reviewTabHref(item.id, search)} onFocus={event => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })} onClick={event => navigate(event, item.id)} aria-current={tab === item.id ? "page" : undefined}>{item.label}</a>)}</nav>
      {tab === "all" ? <section className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5" aria-labelledby="review-cards-heading"><div><h2 id="review-cards-heading" className="font-semibold tabular-nums text-text">记忆卡片{cardCount !== null ? ` · ${cardCount} 张待复习` : ""}</h2>{cardCount === 0 ? <p className="mt-1 text-meta text-text-2">今天没有到期卡片</p> : null}{!cardsVisited && sources?.cards.kind === "error" ? <p role="alert" className="mt-2 text-sm text-danger">卡片读取失败：{sources.cards.message}</p> : null}</div><div className="flex flex-wrap gap-2"><a className={ui.primary} href={reviewTabHref("session", search)} onClick={event => navigate(event, "session")}>开始连续复习</a><a className={ui.secondary} href={reviewTabHref("cards", search)} onClick={event => navigate(event, "cards")}>复习卡片</a></div></section> : null}
      {tab === "all" ? <div className="space-y-3"><button className={ui.quiet} type="button" onClick={() => setBudgetOpen(value => !value)} aria-expanded={budgetOpen}>按本次时长复习卡片</button>{budgetOpen ? <BudgetCardSession cardsClient={cardsClient} refreshRevision={offlineSyncRevision} offlineSyncBatches={offlineSyncBatches} readOfflineSyncBatches={readOfflineSyncBatches} onActivityExcluded={recordActivityExcluded} onActivityStarted={recordActivityStarted} /> : null}</div> : null}
      {tab === "session" ? <MixedReviewView key={mixedSyncRevision} cardsClient={cardsClient} taskClient={api} next={sessionNext(search)} onBusyChange={setMixedGradeBusy} /> : null}
      <div hidden={tab !== "cards"}>{cardsVisited ? <CardReviewView key={cardsSyncRevision} embedded client={cardsClient} onRemainingChange={setRemainingCards} onBusyChange={setCardsGradeBusy} /> : null}</div>
      {tab === "weak" ? <WeakPoints /> : null}
      {tab !== "cards" && tab !== "session" && tab !== "weak" ? <section className="space-y-4" aria-labelledby="review-tasks-heading">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="review-tasks-heading" className="font-semibold text-text">{tab === "retests" ? "待复测" : tab === "reinforcement" ? "补强练习" : "复测与补强"}</h2><button type="button" className={ui.quiet} onClick={() => setRevision(value => value + 1)} disabled={!sources}>刷新队列</button></div>
        {!sources ? <LoadingRows label="正在读取复习任务…" /> : sources.tasks.kind === "error" ? <LoadError message={`复习任务读取失败：${sources.tasks.message}`} onRetry={() => setRevision(value => value + 1)} /> : <>
          {ready.length ? <ReviewTaskList items={ready} /> : tab === "all" ? <p className="text-meta text-text-2">{upcoming.length ? "复测与补强到时间后出现在这里。" : "暂时没有复测或补强。"}</p> : <EmptyState title="当前没有可开始的任务" description={upcoming.length ? "接下来的任务到时间后出现在这里。" : undefined} />}
          {upcoming.length ? <section className="space-y-3"><h3 className="text-sm font-semibold tabular-nums text-text">接下来 · {upcoming.length}</h3><ReviewTaskList items={upcoming} upcoming /></section> : null}
          {unavailable.length ? <section className="space-y-3"><h3 className="text-sm font-semibold text-text">暂不可开始</h3><ReviewTaskList items={unavailable} /><Link className={ui.quiet} href="/opening/today">到今天查看任务</Link></section> : null}
        </>}
      </section> : null}
      </>}
      <p className="border-t border-line pt-3 text-xs text-text-2"><Link className="font-medium text-accent underline underline-offset-4" href="/opening/settings/planning#suggestions">查看学习建议</Link></p>
    </ContentGrid></div>
  </section>;
}
