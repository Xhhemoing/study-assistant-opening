"use client";

import { ArrowRight, BookOpen, ListTree, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isSafeOpeningNavigateHref, type AssetGraphContext, type AssetGraphLens, type AssetGraphNodeId } from "@aistudy/contracts";
import { subscribeToSessionExpiry } from "../../auth/session-expiry";
import { subscribeOpeningPrivacyChange } from "../client/privacy-change";
import { ui } from "../design/ui";
import { createAssetGraphClient, createHttpAssetGraphTransport, DEFAULT_ASSET_GRAPH_QUERY_ENDPOINT, type AssetGraphTransport } from "./asset-graph-client";
import { collectGraphWarnings, createAssetGraphStore, getVisibleEdges, getVisibleNodes, isGraphAccessDenied, isGraphPartial, LEARNER_STATE_LABELS, LENS_LABELS, NODE_KIND_LABELS, NOT_FOUND_SAFE_NOTICE, REQUIREMENT_STATUS_LABELS } from "./asset-graph-model";
import { FreeMapCanvas } from "./free-map-canvas";
import { FreeMapModes, freeMapHref } from "./free-map-navigation";
import { FreeMapReview } from "./free-map-review";

export type FreeMapEntryProps = {
  endpoint?: string;
  transport?: AssetGraphTransport;
  initialContext?: AssetGraphContext;
  initialLens?: AssetGraphLens;
  initialFocus?: AssetGraphNodeId | null;
};

export function FreeMapEntry({
  endpoint = DEFAULT_ASSET_GRAPH_QUERY_ENDPOINT,
  transport,
  initialContext = { kind: "workspace" },
  initialLens = "all",
  initialFocus = null,
}: FreeMapEntryProps) {
  const contextKey = initialContext.kind === "workspace" ? "workspace" : `${initialContext.kind}:${initialContext.id}`;
  return <ConnectedFreeMap key={`${contextKey}:${initialLens}:${initialFocus ?? ''}`} endpoint={endpoint} transport={transport}
    initialContext={initialContext} initialLens={initialLens} initialFocus={initialFocus} />;
}

function ConnectedFreeMap({ endpoint, transport, initialContext, initialLens, initialFocus }: Required<Omit<FreeMapEntryProps, "transport">> & Pick<FreeMapEntryProps, "transport">) {
  const client = useMemo(() => createAssetGraphClient(transport ?? createHttpAssetGraphTransport(endpoint)), [transport, endpoint]);
  const contextKind = initialContext.kind;
  const contextId = initialContext.kind === "workspace" ? null : initialContext.id;
  const store = useMemo(() => createAssetGraphStore(client, {
    context: contextId ? { kind: contextKind as "course" | "goal", id: contextId } : { kind: "workspace" },
    lens: initialLens, includeSummary: true, selectedNodeId: initialFocus ?? contextId,
  }), [client, contextKind, contextId, initialLens, initialFocus]);
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const operation = useRef(0);
  const lastRead = useRef<(token: number) => Promise<void>>(() => store.initialize());
  const runRead = useCallback((read: (token: number) => Promise<void>) => {
    lastRead.current = read;
    void read(++operation.current);
  }, []);
  const [mode, setMode] = useState<"exam" | "study">("exam");
  const [locateRequest, setLocateRequest] = useState<{ id: string; sequence: number }>();
  const locateSequence = useRef(0);
  const [reviewRefresh, setReviewRefresh] = useState(0);
  const [reviewDenied, setReviewDenied] = useState(false);
  const [privacySequence, setPrivacySequence] = useState(0);
  const [returnNotice, setReturnNotice] = useState("");
  const pendingReturn = useRef(false);
  const studyTabOpened = useRef(false);
  const refreshAfterRead = useRef(false);
  const anchor = initialFocus ?? contextId;

  useEffect(() => {
    let active = true;
    // A single store has a single in-flight request; detail and expansion must be sequential.
    async function hydrateAnchor(token: number) {
      if (!anchor) return;
      const generation = store.getState().requestGeneration;
      await store.loadDetail(anchor);
      const current = store.getState();
      if (!active || token !== operation.current || generation !== current.requestGeneration || current.error || !current.nodesById[anchor]) return;
      await store.expandNode(anchor, "both");
    }
    const initialRead = anchor ? hydrateAnchor : () => store.initialize();
    runRead(initialRead);

    function invalidate() {
      setLocateRequest(undefined);
      setReviewDenied(false);
      setPrivacySequence(value => value + 1);
      pendingReturn.current = false;
      studyTabOpened.current = false;
      refreshAfterRead.current = false;
      setReturnNotice("");
      // Clears private nodes synchronously, which also unmounts all visual coordinates.
      runRead(async next => {
        await store.invalidateByPrivacy();
        if (active && next === operation.current && !store.getState().error) await hydrateAnchor(next);
      });
    }
    const unsubscribe = subscribeOpeningPrivacyChange(invalidate);
    const unsubscribeExpiry = subscribeToSessionExpiry(invalidate);
    return () => { active = false; operation.current++; unsubscribe(); unsubscribeExpiry(); store.dispose(); };
  }, [store, anchor, runRead]);

  const nodes = useMemo(() => getVisibleNodes(state).map(node => state.detail?.id === node.id ? {
    ...node,
    summary: { learnerState: state.detail.learnerState, requirementStatus: state.detail.requirementStatus },
  } : node), [state]);
  const edges = useMemo(() => getVisibleEdges(state), [state]);
  const selected = state.selectedNodeId ? state.nodesById[state.selectedNodeId] : undefined;
  const detail = selected && state.detail?.id === selected.id ? state.detail : null;
  const busy = state.loadingRoots || state.loadingMoreRoots || Boolean(state.expandingNodeId || state.loadingDetailNodeId);
  const warnings = collectGraphWarnings(state);
  const workbenchHref = freeMapHref({ context: state.context, lens: state.lens, focus: state.selectedNodeId, view: "workbench" });
  const mapOptions = { context: state.context, lens: state.lens, focus: state.selectedNodeId };
  // No durable geometry for real data: the API does not expose a privacy revision for safe restoration.
  const layoutKey = `${JSON.stringify(state.context)}:${state.lens}:${state.requestGeneration}:${state.notice === NOT_FOUND_SAFE_NOTICE ? "unavailable" : "visible"}`;
  const learnerState = detail ? detail.learnerState : selected?.summary?.learnerState;
  const requirementStatus = detail ? detail.requirementStatus : selected?.summary?.requirementStatus;

  function canRead() {
    const current = store.getState();
    return !current.loadingRoots && !current.loadingMoreRoots && !current.expandingNodeId && !current.loadingDetailNodeId;
  }
  const refreshReturned = useCallback(() => {
    const before = store.getState();
    if (before.loadingRoots || before.loadingMoreRoots || before.expandingNodeId || before.loadingDetailNodeId) {
      refreshAfterRead.current = true;
      return;
    }
    refreshAfterRead.current = false;
    pendingReturn.current = false;
    setReturnNotice("正在重新读取当前要求及已展开关联，分页从首批重新读取…");
    setReviewDenied(false);
    setReviewRefresh(value => value + 1);
    runRead(async token => {
      await store.refreshVisible();
      if (token !== operation.current) return;
      if (store.getState().error) { setReturnNotice("重新读取尚未完成，当前结果未确认；请重试读取。"); return; }
      setReturnNotice("已重新读取当前记录；是否完成作答及复测以服务器记录为准。");
    });
  }, [store, runRead]);
  useEffect(() => {
    const left = () => { pendingReturn.current = studyTabOpened.current; };
    const returned = () => { if (pendingReturn.current && document.visibilityState !== "hidden") refreshReturned(); };
    const visibilityChanged = () => { if (document.visibilityState === "hidden") left(); else returned(); };
    window.addEventListener("blur", left);
    window.addEventListener("focus", returned);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      window.removeEventListener("blur", left);
      window.removeEventListener("focus", returned);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [refreshReturned]);
  useEffect(() => {
    if (!busy && refreshAfterRead.current && document.visibilityState !== "hidden") refreshReturned();
  }, [busy, refreshReturned]);

  function select(id: AssetGraphNodeId, locate = false) {
    if (!canRead()) return;
    runRead(async token => {
      await store.loadDetail(id);
      const current = store.getState();
      if (locate && token === operation.current && !current.error && current.nodesById[id] && current.detail?.id === id) {
        setLocateRequest({ id, sequence: ++locateSequence.current });
      }
    });
  }
  function expand(id: AssetGraphNodeId) {
    if (!canRead()) return;
    runRead(() => store.expandNode(id, "both"));
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col bg-bg text-text" aria-label="学习导图">
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-3 sm:px-6">
        <h1 className="mr-auto flex items-center gap-2 text-lg font-semibold"><BookOpen size={20} aria-hidden="true" />学习导图</h1>
        <FreeMapModes mode={mode} onChange={setMode} />
        <a className={ui.secondary} href={workbenchHref}><ListTree size={16} aria-hidden="true" />原工作台</a>
      </header>
      <div data-scroll-root className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm sm:px-6">
          <span className="text-text-2">{state.context.kind === "workspace" ? "个人资产起点" : state.context.kind === "course" ? "当前课程的局部关联" : "当前目标的局部关联"}</span>
          <label className="flex items-center gap-2 text-text-2">查看
            <select className={ui.input} aria-label="关联范围" value={state.lens} disabled={busy}
              onChange={event => { const lens = event.target.value as AssetGraphLens; runRead(() => store.selectLens(lens)); }}>
              {(Object.keys(LENS_LABELS) as AssetGraphLens[]).map(lens => <option key={lens} value={lens}>{LENS_LABELS[lens]}</option>)}
            </select>
          </label>
          <a className="ml-auto text-accent underline underline-offset-4" href={freeMapHref({ ...mapOptions, example: "series" })}>数项级数示例</a>
        </div>
        {state.context.kind === "course" && !reviewDenied && !isGraphAccessDenied(state.error?.code) && state.notice !== NOT_FOUND_SAFE_NOTICE ? <FreeMapReview client={client} courseId={state.context.id} lens={state.lens}
          visible={mode === "exam" && !state.error && state.notice !== NOT_FOUND_SAFE_NOTICE} disabled={busy}
          refreshToken={reviewRefresh} privacySequence={privacySequence} onChoose={id => select(id, true)} selectedRequirement={nodes.find(node => node.id === state.selectedNodeId && node.kind === "requirement") ?? null}
          onDenied={() => {
            setLocateRequest(undefined);
            setReviewDenied(true);
            pendingReturn.current = false;
            studyTabOpened.current = false;
            refreshAfterRead.current = false;
            setReturnNotice("复习范围已变化或暂不可访问，已清除旧要求；可重新读取以核对当前范围。");
            runRead(() => store.invalidateByPrivacy());
          }} /> : null}
        {returnNotice ? <div role="status" className="mx-4 mb-3 space-y-2 text-sm text-text-2 sm:mx-6"><p>{returnNotice}</p><button type="button" className={ui.secondary} disabled={busy} onClick={refreshReturned}>重新读取学习后的状态</button></div> : null}
        {state.notice ? <p role="status" className="px-4 pb-3 text-sm text-text-2 sm:px-6">{state.notice}</p> : null}
        {state.error ? <div role="alert" className="mx-4 mb-3 flex flex-wrap items-center gap-3 rounded-ctl border border-line bg-surface p-3 sm:mx-6">
          <p className="flex-1 text-sm">{state.error.message}</p>
          <button type="button" className={ui.secondary} disabled={busy} onClick={() => runRead(lastRead.current)}><RefreshCw size={14} aria-hidden="true" />重试读取</button>
        </div> : null}
        {busy ? <p role="status" className="px-4 pb-3 text-sm text-text-2 sm:px-6">正在读取真实关联…</p> : null}
        {isGraphPartial(state) || warnings.length ? <div role="status" className="px-4 pb-3 text-sm text-text-2 sm:px-6">
          {isGraphPartial(state) ? <div className="flex flex-wrap items-center gap-2"><p>当前为部分关联，未显示的内容不代表不存在。</p><button type="button" className={ui.secondary} disabled={busy} onClick={() => runRead(store.retryCurrentView)}>重新读取关联</button></div> : null}
          {warnings.map(warning => <p key={warning}>{warning}</p>)}
        </div> : null}
        {nodes.length ? <div className="grid min-w-0 gap-4 px-4 pb-4 sm:px-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="min-w-0 space-y-3">
            <FreeMapCanvas key={layoutKey} nodes={nodes} edges={edges} selectedId={selected?.id ?? null} mode={mode}
              onSelect={select} onExpand={expand} layoutKey={layoutKey} locateRequest={locateRequest} />
            {!edges.length ? <p className="text-sm text-text-2">{state.context.kind === "workspace" ? "这里是可见资产起点。选择节点并展开，查看已记录的关联。" : "当前尚未读到连接。可展开其他方向或在工作台查看；不会自动补画关系。"}</p> : null}
            <div className="flex flex-wrap gap-2">
              {state.rootsCursor ? <button type="button" className={ui.secondary} disabled={busy} onClick={() => runRead(() => store.getState().rootsCursor ? store.loadMoreRoots() : store.initialize())}>加载更多起点</button> : null}
              {Object.entries(state.expandedCenters).filter(([, center]) => center.nextCursor).map(([id]) => <button key={id} type="button" className={ui.secondary} disabled={busy}
                onClick={() => runRead(() => store.getState().expandedCenters[id]?.nextCursor ? store.loadMoreNeighbors(id) : store.expandNode(id, "both"))}>继续展开 {state.nodesById[id]?.label ?? "当前节点"}</button>)}
            </div>
          </div>
          <aside className="min-w-0 space-y-4 rounded-tile border border-line bg-surface p-4" aria-label="节点详情">
            {selected ? <>
              <div><p className="text-xs text-text-3">{NODE_KIND_LABELS[selected.kind]}</p><h2 className="mt-1 break-words text-lg font-semibold">{selected.label}</h2></div>
              {mode === "exam" ? <div className="space-y-2 text-sm text-text-2">
                <p>练习表现：{learnerState ? LEARNER_STATE_LABELS[learnerState] : "暂无足够记录"}</p>
                <p>课程要求：{requirementStatus ? REQUIREMENT_STATUS_LABELS[requirementStatus] : "暂无达成记录"}</p>
              </div> : <p className="text-sm text-text-2">连线仅表示当前范围返回的关系，选择展开可继续查看。</p>}
              {detail?.notes.map((note, index) => <p key={index} className="break-words text-sm leading-6 text-text-2">{note}</p>)}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={ui.secondary} disabled={busy} onClick={() => expand(selected.id)}>展开真实关联</button>
                {!detail ? <button type="button" className={ui.secondary} disabled={busy} onClick={() => select(selected.id)}>查看详情与行动</button> : null}
              </div>
              {selected.kind === "course" || selected.kind === "goal" ? <a className="block text-sm text-accent underline underline-offset-4"
                href={freeMapHref({ context: { kind: selected.kind, id: selected.id }, lens: state.lens, focus: selected.id })}>进入{selected.kind === "course" ? "课程" : "目标"}范围</a> : null}
              {!busy && !state.error ? detail?.actions.map((action, index) => {
                if (action.kind === "navigate" && !isSafeOpeningNavigateHref(action.href)) return null;
                const href = action.kind === "navigate" ? action.href : freeMapHref({ ...mapOptions, focus: `requirement/${action.requirementId}`, view: "workbench", ...(mode === "exam" && state.context.kind === "course" ? { minutes: 15 as const } : {}) });
                return <a key={index} className={`${ui.primary} w-full justify-between`} href={href}
                  {...(action.kind === "startCourseRequirement" ? {
                    target: "_blank", rel: "noopener noreferrer", onClick: () => {
                      pendingReturn.current = true;
                      studyTabOpened.current = true;
                      setReturnNotice("学习工作台已在新标签页打开。回到此页时会更新作答记录。");
                    },
                  } : {})}>{action.label}{action.kind === "startCourseRequirement" ? "（新标签页）" : ""}<ArrowRight size={14} aria-hidden="true" /></a>;
              }) : null}
              {detail?.actions.some(action => action.kind === "startCourseRequirement") ? <p className="text-xs leading-5 text-text-3">{mode === "exam" && state.context.kind === "course" ? "工作台预选 15 分钟，你可以调整后开始学习。" : "在工作台确认用时后开始学习。"}</p> : null}
            </> : <p className="text-sm text-text-2">选择一个节点，查看真实记录与可用行动。</p>}
          </aside>
        </div> : !busy && !state.error ? <div className="px-6 py-12 text-center">
          <h2 className="text-lg font-semibold">当前范围暂无可显示内容</h2>
          <p className="mt-2 text-sm text-text-2">从已有课程、目标或资料进入，或先用数项级数示例体验操作。</p>
          <a className={`${ui.secondary} mt-4`} href="/opening/courses">前往课程</a>
        </div> : null}
      </div>
    </section>
  );
}
