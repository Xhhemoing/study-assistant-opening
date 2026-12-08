"use client";

import type { ConversationSummary } from "@aistudy/contracts";
import { PanelLeftClose, PanelLeftOpen, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createOpeningApi, type OpeningApi } from "../client/api";
import { ui } from "../v3/ui/controls";
import { AssistantView } from "./assistant-view";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { LoadError, LoadingRows, Skeleton } from "../design/ui";
import { AssistantSession } from "./assistant-session";
import { resolveBoundConversationContext } from "./bound-conversation";
import type { StudyConversationContext } from "./study-conversation-context";

/** 会话列表按最近更新排序，可按标题和最后一句过滤 */
export function filterConversations(rows: readonly ConversationSummary[], query: string): ConversationSummary[] {
  const needle = query.trim().toLocaleLowerCase();
  return [...rows]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .filter(row => !needle || row.title.toLocaleLowerCase().includes(needle) || (row.lastTurnPreview ?? "").toLocaleLowerCase().includes(needle));
}

/**
 * The full agent page resumes the latest conversation when available unless the user
 * explicitly requests a new conversation; only falls back to fresh when no history exists.
 */
export function agentStartsFresh(selectedId: string | null, latestId: string | null = null): boolean {
  return selectedId === null && latestId === null;
}

/** 地址里的 ?conversation= 与当前会话同步（不新增历史记录、不触发路由刷新） */
function syncConversationUrl(id: string | null, clearContext = false) {
  const url = new URL(window.location.href);
  if (clearContext) url.search = "";
  if (id) url.searchParams.set("conversation", id); else url.searchParams.delete("conversation");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/**
 * Agent 全页（导航「助理」）：左 会话列表，中 对话（回答前查了哪些记录以步骤行显示），右 待确认的产出与 AI 记忆。
 * 不新增后台能力：对话、只读查询工具、需确认的写入提案都沿用既有接口；页面里的「问 AI」仍是右侧抽屉快问。
 */
type Selection = { id: string | null; key: number; context?: StudyConversationContext; error?: string };

export function AgentWorkspace({ initialConversationId = null, initialContext, initialContextError }: { initialConversationId?: string | null; initialContext?: StudyConversationContext; initialContextError?: string }) {
  const api = useMemo(() => createOpeningApi(), []);
  const [rows, setRows] = useState<ConversationSummary[] | null>(null);
  const [listError, setListError] = useState("");
  const [query, setQuery] = useState("");
  const [railOpen, setRailOpen] = useState(true);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const autoResumedRef = useRef(Boolean(initialConversationId || initialContext || initialContextError));
  // key 变化才重挂对话：选择会话 / 新建对话。对话内部新建出的会话只同步列表与地址，不重挂。
  const [selection, setSelection] = useState<Selection>({ id: initialConversationId, key: 0, context: initialContext, error: initialContextError });
  const selectionRef = useRef(selection);
  const [current, setCurrent] = useState<string | null>(initialConversationId);

  const select = useCallback((id: string | null) => {
    autoResumedRef.current = true;
    const next = { id, key: selectionRef.current.key + 1 };
    selectionRef.current = next;
    setSelection(next);
    setCurrent(id);
    setMobileRailOpen(false);
    syncConversationUrl(id, true);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const list = await api.listConversations();
      setRows(list);
      setListError("");
      if (!autoResumedRef.current && list.length > 0) {
        const latest = filterConversations(list, "")[0];
        if (latest) {
          autoResumedRef.current = true;
          const next = { id: latest.id, key: selectionRef.current.key + 1 };
          selectionRef.current = next;
          setSelection(next);
          setCurrent(latest.id);
          syncConversationUrl(latest.id);
        }
      }
    }
    catch (reason) { setListError(userFacingMessage(reason, "会话列表暂时无法读取")); setRows(value => value ?? []); }
  }, [api]);
  useEffect(() => { void refresh(); }, [refresh]);

  const onConversationChange = (id: string | null) => {
    if (selectionRef.current.key !== selection.key) return;
    setCurrent(id);
    syncConversationUrl(id);
    if (id) void refresh();
  };

  const visible = filterConversations(rows ?? [], query);

  const railContent = (isMobile: boolean) => (
    <>
      <div className="flex h-(--topbar-h) shrink-0 items-center gap-1 px-3">
        <button type="button" className={`${ui.toolbarButton} flex-1 justify-start`} onClick={() => select(null)}><Plus size={14} aria-hidden="true" />新对话</button>
        <button type="button" className={ui.iconSm} aria-label="收起会话列表" onClick={() => (isMobile ? setMobileRailOpen(false) : setRailOpen(false))}><PanelLeftClose size={15} aria-hidden="true" /></button>
      </div>
      <label className="relative mx-3 mb-2 block">
        <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-3" />
        <input aria-label="搜索会话" placeholder="搜索会话" value={query} onChange={event => setQuery(event.target.value)}
          className="h-(--control-h-sm) w-full rounded-pill bg-text/5 pl-8 pr-3 text-meta text-text outline-none placeholder:text-text-3 focus-visible:ring-2 focus-visible:ring-accent" />
      </label>
      <nav aria-label="最近会话" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {rows === null ? <div role="status" className="space-y-2 px-2 py-2"><span className="sr-only">正在读取会话列表…</span>{[0, 1, 2, 3].map(index => <div key={index} className="space-y-1.5 rounded-ctl px-2 py-1.5"><Skeleton className={`h-3 rounded-sm ${index % 2 === 0 ? "w-3/4" : "w-2/3"}`} /><Skeleton className="h-2.5 w-1/2 rounded-sm" /></div>)}</div>
          : listError && !rows.length ? <p role="status" className="px-2 py-1 text-meta text-warn">{listError}<button type="button" className="ml-1 underline" onClick={() => void refresh()}>重试</button></p>
            : !visible.length ? <p className="px-2 py-1 text-meta text-text-3">{query.trim() ? "没有匹配的会话" : "还没有会话"}</p>
              : <ul className="space-y-0.5 stagger">{visible.map(row => (
                <li key={row.id}>
                  <button type="button" aria-current={row.id === current ? "true" : undefined} onClick={() => select(row.id)}
                    className="group relative block w-full rounded-ctl px-3 py-2 text-left transition-colors duration-(--duration-micro) hover:bg-text/5 aria-[current=true]:bg-surface aria-[current=true]:shadow-card">
                    <span className="block truncate text-ui text-text">{row.title}</span>
                    {row.lastTurnPreview ? <span className="block truncate text-meta text-text-3">{row.lastTurnPreview}</span> : null}
                  </button>
                </li>
              ))}</ul>}
      </nav>
    </>
  );

  return (
    <div className="relative flex h-full min-h-0" data-agent-workspace>
      <section aria-label="会话" data-open={railOpen}
        className="hidden w-64 shrink-0 flex-col border-r border-line bg-bg/60 transition-[width,opacity] duration-(--duration-panel) ease-out-expo data-[open=false]:w-0 data-[open=false]:opacity-0 lg:flex"
        inert={!railOpen}>
        {railContent(false)}
      </section>
      {mobileRailOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <button type="button" aria-label="关闭会话列表" className="flex-1 bg-ink/25" onClick={() => setMobileRailOpen(false)} />
          <section aria-label="移动端会话列表" className="order-first flex w-72 max-w-[82vw] flex-col border-r border-line bg-surface shadow-overlay">
            {railContent(true)}
          </section>
        </div>
      ) : null}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {!railOpen ? <button type="button" className={`${ui.iconSm} absolute left-2 top-2 z-30 hidden lg:inline-grid`} aria-label="展开会话列表" onClick={() => setRailOpen(true)}><PanelLeftOpen size={15} aria-hidden="true" /></button> : null}
        <button type="button" className={`${ui.iconSm} absolute left-2 top-2 z-30 inline-grid lg:hidden`} aria-label="打开历史会话" aria-expanded={mobileRailOpen} onClick={() => setMobileRailOpen(value => !value)}><PanelLeftOpen size={15} aria-hidden="true" /></button>
        {selection.id || selection.context || selection.error ? <OwnedAgentSession key={selection.key} selection={selection} api={api} onConversationChange={onConversationChange} />
          : <AssistantView key={selection.key} agent startFresh initialTitle="助理" onConversationChange={onConversationChange} />}
      </div>
    </div>
  );
}

/** Resolve the owned history before mounting a composer; AssistantView rechecks its own snapshot. */
function OwnedAgentSession({ selection, api, onConversationChange }: { selection: Selection; api: OpeningApi; onConversationChange: (id: string | null) => void }) {
  const [result, setResult] = useState<ReturnType<typeof resolveBoundConversationContext> | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!selection.id || selection.error) return;
    const controller = new AbortController();
    setResult(null);
    void api.listTurns(selection.id, controller.signal).then(turns => {
      if (controller.signal.aborted) return;
      setResult(turns.some(turn => turn.conversationId !== selection.id)
        ? { error: "读取到的对话与所选历史不一致，请重新读取。" }
        : resolveBoundConversationContext(turns, selection.context));
    }).catch(reason => {
      if (!controller.signal.aborted) setResult({ error: userFacingMessage(reason, "对话背景暂时无法读取，请重试。") });
    });
    return () => controller.abort();
  }, [api, selection.id, selection.context, selection.error, revision]);
  const error = selection.error ?? result?.error;
  if (error) return <div className="p-5"><LoadError message={error} onRetry={() => setRevision(value => value + 1)} /></div>;
  if (selection.id && !result) return <div className="p-5"><LoadingRows label="正在恢复对话背景…" /></div>;
  return <AssistantSession agent embedded={false} entry={{ key: selection.id ?? "new", label: "助理", conversation: selection.id, context: result?.context ?? selection.context, fresh: !selection.id }} onConversationChange={onConversationChange} />;
}
