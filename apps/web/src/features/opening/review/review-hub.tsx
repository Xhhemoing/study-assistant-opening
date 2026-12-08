"use client";

import { TransitionLink as Link, runIndicatorTransition } from "../v3/motion/view-transition";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useConversationObjectHref } from "../assistant/conversation-object-context";
import { CardReviewView } from "../cards/card-review-view";
import { createOpeningCardsClient } from "../cards/cards-client";
import { createOpeningApi } from "../client/api";
import { EmptyState, LoadError, LoadingRows, PageHeader, ContentGrid, ui } from "../design/ui";
import { groupReviewTasks, loadReviewSources, type ReviewSources, type ReviewTask } from "./review-queue";
import { MixedReviewView } from "./mixed-review-view";
import { BudgetCardSession } from "./budget-card-session";
import { WeakPoints } from "./weak-points";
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
  return <div className="desk-mat"><ul className="desk-sheet divide-y divide-line/80 overflow-hidden">{items.map(({ task, kind, href, availableAt }) => <li key={task.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition-colors duration-150 hover:bg-surface-2/55 sm:px-5">
    <div className="min-w-0 flex-1 space-y-1"><p className="text-xs font-medium tabular-nums text-text-2"><span className={`mr-1.5 inline-block size-1.5 rounded-full align-middle ${kind === "retest" ? "bg-accent" : "bg-warning"}`} aria-hidden="true" />{kind === "retest" ? "已安排复测" : "补强练习"} · 约 {task.minutes} 分钟</p><h3 className="break-words text-sm font-medium text-text">{task.title}</h3>{task.skillLabel || task.retest?.skillLabel ? <p className="text-xs text-text-2">{task.retest?.skillLabel ?? task.skillLabel}</p> : null}{upcoming && availableAt ? <p className="text-xs tabular-nums text-text-3">最早开始：{new Date(availableAt).toLocaleString("zh-CN")}</p> : null}</div>
    {!href ? <span className="text-xs text-text-2">课程关联不可用，请到今天查看任务</span> : upcoming ? <span className="rounded-pill bg-surface-2 px-2.5 py-1 text-xs text-text-2">尚未到时间</span> : <Link className={ui.primary} href={objectHref(href)}>{kind === "retest" ? "开始复测" : "开始补强"}</Link>}
  </li>)}</ul></div>;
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
  const [budgetOpen, setBudgetOpen] = useState(false);
  const tabNavRef = useRef<HTMLElement>(null);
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
    const apply = () => {
      setSearch(window.location.search); setTab(next);
      if (next === "cards") setCardsVisited(true);
    };
    if (next !== tab) runIndicatorTransition(tabNavRef.current, apply);
    else apply();
  }
  const groups = sources?.tasks.kind === "ready" ? groupReviewTasks(sources.tasks.value, loadedAt) : null;
  const show = (item: ReviewTask) => tab === "all" || (tab === "retests" ? item.kind === "retest" : item.kind === "reinforcement");
  const ready = groups?.ready.filter(show) ?? [], upcoming = groups?.upcoming.filter(show) ?? [], unavailable = groups?.unavailable.filter(show) ?? [];
  const cardCount = cardsVisited ? remainingCards : sources?.cards.kind === "ready" ? sources.cards.value.length : null;
  const cardSessionId = new URLSearchParams(search).get("cardSession") ?? undefined;

  return <section className="flex h-full min-h-0 flex-col text-text">
    <PageHeader title="复习" />
    <div className="min-h-0 flex-1 overflow-y-auto"><ContentGrid className="mx-auto max-w-[1120px] px-4 pb-12 pt-5 sm:px-6 lg:px-8">
      {cardSessionId ? <BudgetCardSession key={cardSessionId} initialActivityId={cardSessionId} cardsClient={cardsClient} /> : <>
      <div className="flex items-center justify-between gap-3">
        <nav ref={tabNavRef} aria-label="复习分类" className="no-scrollbar well-recessed inline-flex max-w-full gap-1 overflow-x-auto rounded-pill p-1">{reviewTabs.map(item => <a key={item.id} data-pill={tab === item.id ? "" : undefined} className={`inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-pill px-3.5 py-1.5 text-sm transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${tab === item.id ? "keycap font-medium text-text" : "text-text-2 hover:text-text"}`} href={reviewTabHref(item.id, search)} onFocus={event => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })} onClick={event => navigate(event, item.id)} aria-current={tab === item.id ? "page" : undefined}>{item.label}</a>)}</nav>
      </div>
      {tab === "all" ? <section className="stacked-deck desk-mat" aria-labelledby="review-cards-heading"><div className="desk-sheet flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6"><div className="space-y-1"><span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-accent"><span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />间隔重复卡组</span><h2 id="review-cards-heading" className="font-serif text-lg font-semibold tabular-nums text-text">记忆卡片{cardCount !== null ? ` · ${cardCount} 张待复习` : ""}</h2>{cardCount === 0 ? <p className="text-meta text-text-2">今天没有到期卡片，保持良好节奏</p> : <p className="text-meta text-text-2">把分散的概念卡片串成连续检索练习，巩固长期记忆</p>}{!cardsVisited && sources?.cards.kind === "error" ? <p role="alert" className="mt-2 text-sm text-danger">卡片读取失败：{sources.cards.message}</p> : null}</div><div className="flex flex-wrap items-center gap-2"><button className={ui.quiet} type="button" onClick={() => setBudgetOpen(value => !value)} aria-expanded={budgetOpen}>按本次时长复习卡片</button><a className={ui.secondary} href={reviewTabHref("cards", search)} onClick={event => navigate(event, "cards")}>复习卡片</a><a className={ui.primary} href={reviewTabHref("session", search)} onClick={event => navigate(event, "session")}>开始连续复习</a></div></div></section> : null}
      {tab === "all" && budgetOpen ? <BudgetCardSession cardsClient={cardsClient} /> : null}
      {tab === "session" ? <MixedReviewView cardsClient={cardsClient} taskClient={api} next={sessionNext(search)} /> : null}
      <div hidden={tab !== "cards"}>{cardsVisited ? <CardReviewView embedded client={cardsClient} onRemainingChange={setRemainingCards} /> : null}</div>
      {tab === "weak" ? <WeakPoints /> : null}
      {tab !== "cards" && tab !== "session" && tab !== "weak" ? <section className="space-y-4" aria-labelledby="review-tasks-heading">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="review-tasks-heading" className="font-serif text-base font-semibold text-text">{tab === "retests" ? "待复测" : tab === "reinforcement" ? "补强练习" : "复测与补强"}</h2><button type="button" className={ui.quiet} onClick={() => setRevision(value => value + 1)} disabled={!sources}>刷新队列</button></div>
        {!sources ? <LoadingRows label="正在读取复习任务…" /> : sources.tasks.kind === "error" ? <LoadError message={`复习任务读取失败：${sources.tasks.message}`} onRetry={() => setRevision(value => value + 1)} /> : <>
          {ready.length ? <ReviewTaskList items={ready} /> : tab === "all" ? <p className="text-meta text-text-2">{upcoming.length ? "复测与补强到时间后出现在这里。" : "暂时没有复测或补强。"}</p> : <EmptyState title="当前没有可开始的任务" description={upcoming.length ? "接下来的任务到时间后出现在这里。" : undefined} />}
          {upcoming.length ? <section className="space-y-3"><h3 className="text-sm font-semibold tabular-nums text-text">接下来 · {upcoming.length}</h3><ReviewTaskList items={upcoming} upcoming /></section> : null}
          {unavailable.length ? <section className="space-y-3"><h3 className="text-sm font-semibold text-text">暂不可开始</h3><ReviewTaskList items={unavailable} /><Link className={ui.quiet} href="/opening/today">到今天查看任务</Link></section> : null}
        </>}
      </section> : null}
      </>}
      <p className="border-t border-line/80 pt-3 text-xs text-text-2"><Link className="font-medium text-accent underline underline-offset-4" href="/opening/settings/planning#suggestions">查看学习建议</Link></p>
    </ContentGrid></div>
  </section>;
}
