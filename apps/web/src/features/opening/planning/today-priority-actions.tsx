"use client";

import { useEffect, useMemo, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { openingAdaptivePrefsResponseSchema, type TeachingActivity } from "@aistudy/contracts";
import { createSessionFetch } from "../../auth/session-expiry";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { getTodaySnoozedCardIds, snoozeTodayCard } from "../assistant/agent-intake";
import { dueBlindSlots, retestDiscipline, workbenchHeaders } from "../practice/workbench-identity";
import { deriveTodayActionCards, type DueBlindRetestInput } from "../super-agent/action-cards";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ui } from "../v3/ui/controls";
import type { TodayResumeState } from "./today-read";
import { localDateKey } from "./today-view";

type Props = {
  todayState: TodayResumeState;
  activities?: readonly TeachingActivity[];
  dueCardCount: number;
  timeZone: string;
  initialSnoozedCardsByDate?: Readonly<Record<string, readonly string[]>>;
};

/** The main card owns lesson continuation. Only show distinct, optional actions alongside it. */
export function TodayPriorityActions({ todayState, activities, dueCardCount, timeZone, initialSnoozedCardsByDate }: Props) {
  const date = localDateKey(new Date(), timeZone);
  const [snoozed, setSnoozed] = useState<string[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [failure, setFailure] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [retests, setRetests] = useState<DueBlindRetestInput[]>([]);
  const sessionFetch = useMemo(() => createSessionFetch(fetch), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void sessionFetch("/api/opening/practice/workbench/ledger", { cache: "no-store", signal, headers: workbenchHeaders() })
      .then(async response => {
        if (!response.ok) return;
        const slots = dueBlindSlots(await response.json());
        if (!signal.aborted) setRetests(slots.map(slot => {
          const cs = retestDiscipline(slot.family) === "cs408";
          return { id: slot.family + ":" + slot.problemId, title: cs ? "408 变式" : "高数变式",
            href: cs ? "/opening/practice?discipline=cs408" : "/opening/practice", dueAtMs: slot.dueAt };
        }));
      })
      .catch(() => undefined); // Practice remains accessible when the optional ledger is unavailable.
    return () => controller.abort();
  }, [sessionFetch]);

  useEffect(() => {
    const local = getTodaySnoozedCardIds(date);
    setSnoozed([...local, ...(initialSnoozedCardsByDate?.[date] ?? [])]);
    if (initialSnoozedCardsByDate) return;
    const controller = new AbortController();
    void sessionFetch("/api/opening/adaptive-planning", { method: "GET", cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const stored = openingAdaptivePrefsResponseSchema.safeParse(await response.json());
        if (!controller.signal.aborted && stored.success) {
          const ids = stored.data.prefs.todaySnoozedCards?.[date] ?? [];
          setSnoozed(previous => [...new Set([...previous, ...ids])]);
        }
      })
      .catch(() => undefined); // Keep confirmed local choices during an offline read.
    return () => controller.abort();
  }, [date, initialSnoozedCardsByDate, sessionFetch]);

  async function postpone(cardId: string) {
    const owner = getVerifiedSessionNamespace();
    setFailure(false);
    setMenu(null);
    setPending(previous => [...previous, cardId]);
    try {
      const response = await sessionFetch("/api/opening/adaptive-planning", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ todaySnooze: { date, cardId, snoozed: true } }),
      });
      if (!response.ok) throw new Error("snooze_failed");
      const result = openingAdaptivePrefsResponseSchema.parse(await response.json());
      const ids = result.prefs.todaySnoozedCards?.[date];
      if (!result.saved || !ids?.includes(cardId)) throw new Error("snooze_not_confirmed");
      if (getVerifiedSessionNamespace() !== owner) return;
      snoozeTodayCard(date, cardId);
      setSnoozed(previous => [...new Set([...previous, ...ids])]);
    } catch {
      setFailure(true);
    } finally {
      setPending(previous => previous.filter(id => id !== cardId));
    }
  }

  const actions = deriveTodayActionCards(todayState, dueCardCount, { activities, timeZone, dueRetests: retests, maxCards: 6 })
    .filter(card => card.kind !== "course" && card.kind !== "conversation" && !snoozed.includes(card.id) && !pending.includes(card.id))
    .slice(0, 3);
  if (!actions.length && !failure) return null;
  return <nav aria-label="今日其他安排" className="flex flex-wrap items-center gap-2.5 group-data-[focus=true]/workspace:hidden">
    {failure ? <p data-today-snooze-error="true" role="alert" className="w-full text-xs text-warn">推迟未保存，已恢复显示，请稍后重试。</p> : null}
    {actions.map(card => {
      const backlog = card.id === "due-reviews" && dueCardCount >= 40;
      return <div key={card.id} data-today-action-card={card.id} className="relative flex items-center gap-0.5">
        <Link className="inline-flex min-h-9 items-center rounded-[12px] border border-line bg-surface px-3.5 text-xs font-medium text-text transition-colors hover:border-studio-pine/45 hover:bg-studio-pine-soft/45 hover:text-studio-pine" href={backlog ? "/opening/review" : card.href}>
          {card.id === "pending-suggestions" ? "待审核建议" : backlog ? "调整复习节奏" : card.id === "due-reviews" ? card.meta : card.title}
          {card.kind === "sprint" ? " · 考前冲刺" : null}
        </Link>
        <button type="button" className="inline-flex size-8 items-center justify-center rounded-[9px] text-text-3 transition-colors hover:bg-studio-well hover:text-studio-pine" aria-label={"更多操作：" + card.title}
          aria-expanded={menu === card.id} onClick={() => setMenu(menu === card.id ? null : card.id)}>
          <MoreHorizontal size={15} aria-hidden="true" />
        </button>
        {menu === card.id ? <div role="menu" className="absolute right-0 top-full z-10 mt-1 rounded-[11px] border border-line bg-surface p-1 shadow-float">
          <button type="button" role="menuitem" className={ui.quiet + " whitespace-nowrap"} onClick={() => void postpone(card.id)}>今天先不显示</button>
        </div> : null}
      </div>;
    })}
  </nav>;
}
