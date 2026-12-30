"use client";

import type { ConversationSummary } from "@aistudy/contracts";
import { Drawer } from "@aistudy/ui";
import { Command, Inbox, Layers, Link2, PanelLeftClose, PanelLeftOpen, Plus, Search, Upload, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createOpeningApi, type OpeningApi } from "../client/api";
import { isValidContextUuid, useWorkspaceLayout } from "../shell/workspace-layout-context";
import { ui } from "../v3/ui/controls";
import { consumeAgentIntake } from "./agent-intake";
import { CommandPalette } from "./free-explore/command-palette";
import { ConversationSurface, useHostedConversationSubmission } from "./conversation-companion";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { LoadError, LoadingRows } from "../design/ui";
import { AssistantSession } from "./assistant-session";
import type { StartNewGuard } from "./assistant-view";
import { resolveBoundConversationContext } from "./bound-conversation";
import type { StudyConversationContext } from "./study-conversation-context";
import { MemoryPanel } from "./memory-panel";
import { ReviewView } from "../planning/review-view";
import { AssistantProposalInbox } from "../planning/assistant-proposal-inbox";
import { ExternalAiCaptureCard } from "../imports-text/external-ai-capture-card";
import { ProtocolBridgePanel } from "../protocol-bridge/protocol-bridge-panel";
import { SuperAgentWorkspace, type AutoAnalyzeRequest } from "../super-agent/super-agent-workspace";
import { RUN_STATUS_LABELS } from "../super-agent/run-stream";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { syncPanelUrl, validConversationId, type SuggestionsTab } from "./conversation-links";

/** 会话列表按最近更新排序，可按标题和最后一句过滤 */
export function filterConversations(rows: readonly ConversationSummary[], query: string): ConversationSummary[] {
  const needle = query.trim().toLocaleLowerCase();
  return [...rows]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .filter(row => !needle || row.title.toLocaleLowerCase().includes(needle) || (row.lastTurnPreview ?? "").toLocaleLowerCase().includes(needle));
}

/**
 * The full agent page opens a new conversation unless ?conversation= names one; it never
 * silently resumes the most recent (possibly failed) conversation. The rail keeps history.
 */
export function agentStartsFresh(selectedId: string | null): boolean {
  return selectedId === null;
}


export type AgentWorkspaceMode = "chat" | "super";

/** 地址里的 ?conversation= 与当前会话同步（不新增历史记录、不触发路由刷新） */
function syncConversationUrl(id: string | null, clearContext = false, contextNone = false, runId?: string) {
  const url = new URL(window.location.href);
  const panel = url.searchParams.get("panel");
  const tab = url.searchParams.get("tab");
  if (clearContext) {
    url.search = "";
    if (contextNone) url.searchParams.set("context", "none");
    if (panel === "suggestions") {
      url.searchParams.set("panel", panel);
      if (tab === "memory" || tab === "import") url.searchParams.set("tab", tab);
    }
  }
  if (runId) {
    url.searchParams.set("mode", "super");
    url.searchParams.set("run", runId);
  }
  if (id) {
    url.searchParams.set("conversation", id);
    if (url.searchParams.get("context") === "none") url.searchParams.delete("context");
  } else {
    url.searchParams.delete("conversation");
  }
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

/**
 * Agent 全页（导航「自由探索」）：主区为原题和材料，右侧为学习对话，历史与记忆按需展开。
 * 不新增后台能力：对话、只读查询工具、需确认的写入提案都沿用既有接口；页面里的「问 AI」仍是右侧抽屉快问。
 */
type Selection = { id: string | null; key: number; context?: StudyConversationContext; error?: string };

export function AgentWorkspace({ initialMode = "chat", initialRunId = null, initialAutoAnalyze = null, initialConversationId = null, initialContext, initialContextError }: { initialMode?: AgentWorkspaceMode; initialRunId?: string | null; initialAutoAnalyze?: AutoAnalyzeRequest | null; initialConversationId?: string | null; initialContext?: StudyConversationContext; initialContextError?: string }) {
  const api = useMemo(() => createOpeningApi(), []);
  const { setWorkbenchOpen, activeContext, clearActiveContext } = useWorkspaceLayout();
  const searchParams = useSearchParams();
  const explicitContextNone = searchParams?.get("context") === "none";
  const paramCourseId = isValidContextUuid(searchParams?.get("courseId"))
    ? searchParams!.get("courseId")!
    : undefined;
  const paramSourceId = isValidContextUuid(searchParams?.get("source"))
    ? searchParams!.get("source")!
    : isValidContextUuid(searchParams?.get("sourceId"))
      ? searchParams!.get("sourceId")!
      : undefined;
  const urlLinkKey = `${paramCourseId ?? ""}|${paramSourceId ?? ""}`;
  const [sessionUnlinked, setSessionUnlinked] = useState<boolean>(explicitContextNone);
  const prevUrlLinkKeyRef = useRef(urlLinkKey);
  const prevExplicitContextNoneRef = useRef(explicitContextNone);
  const suggestionsOpen = searchParams?.get("panel") === "suggestions";
  const suggestionsTab: SuggestionsTab = searchParams?.get("tab") === "memory" ? "memory" : searchParams?.get("tab") === "import" ? "import" : "suggestions";
  const [mode, setMode] = useState<AgentWorkspaceMode>(initialMode);
  const [activeRunId, setActiveRunId] = useState<string | null>(initialRunId);
  const [pendingAutoAnalyze, setPendingAutoAnalyze] = useState<AutoAnalyzeRequest | null>(initialAutoAnalyze ?? null);
  const [rows, setRows] = useState<ConversationSummary[] | null>(null);
  const [listError, setListError] = useState("");
  const [query, setQuery] = useState("");
  const [railOpen, setRailOpen] = useState(false);
  const [desktopLg, setDesktopLg] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [narrowPanelViewport, setNarrowPanelViewport] = useState(false);
  const [compactViewport, setCompactViewport] = useState(false);
  const [question, setQuestion] = useState<{ id: string; text: string }>();
  const [intakeDraft, setIntakeDraft] = useState<string | undefined>(undefined);
  const [otherTabStreaming, setOtherTabStreaming] = useState(false);
  const otherTabStreamingRef = useRef(false);
  otherTabStreamingRef.current = otherTabStreaming;
  const userInteractedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const xlMedia = window.matchMedia("(min-width: 1280px)");
    const wideMedia = window.matchMedia("(min-width: 1440px)");
    const lgMedia = window.matchMedia("(min-width: 1024px)");
    const syncXl = () => {
      setNarrowPanelViewport(!xlMedia.matches);
    };
    const syncWide = () => {
      setCompactViewport(!wideMedia.matches);
      if (!wideMedia.matches) setRailOpen(false);
    };
    const syncLg = () => {
      setDesktopLg(lgMedia.matches);
      if (lgMedia.matches) setMobileRailOpen(false);
    };
    syncXl();
    syncWide();
    syncLg();
    if (xlMedia.matches && !suggestionsOpen) {
      setRailOpen(true);
    }
    xlMedia.addEventListener?.("change", syncXl);
    wideMedia.addEventListener?.("change", syncWide);
    lgMedia.addEventListener?.("change", syncLg);
    return () => {
      xlMedia.removeEventListener?.("change", syncXl);
      wideMedia.removeEventListener?.("change", syncWide);
      lgMedia.removeEventListener?.("change", syncLg);
    };
  }, []);
  useEffect(() => {
    setWorkbenchOpen?.(suggestionsOpen && !narrowPanelViewport);
    return () => setWorkbenchOpen?.(false);
  }, [narrowPanelViewport, setWorkbenchOpen, suggestionsOpen]);
  useEffect(() => {
    const intakeId = searchParams?.get("intake");
    if (!intakeId) return;
    const payload = consumeAgentIntake(intakeId);
    if (payload?.text) {
      userInteractedRef.current = true;
      setQuestion({ id: intakeId, text: payload.text });
    }
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("intake");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, [searchParams]);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "k") {
        const otherModal = document.querySelector('[role="dialog"][aria-modal="true"]:not([data-command-palette="true"]), dialog[open]:not([data-study-companion])');
        if (otherModal) return;
        event.preventDefault();
        setCmdOpen(open => !open);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);
  // key 变化才重挂对话：选择会话 / 新建对话。对话内部新建出的会话只同步列表与地址，不重挂。
  const [selection, setSelection] = useState<Selection>({ id: initialConversationId, key: 0, context: initialContext, error: initialContextError });
  const selectionRef = useRef(selection);
  const [current, setCurrent] = useState<string | null>(initialConversationId);
  const currentRef = useRef(current);
  currentRef.current = current;
  const [startNewGuard, setStartNewGuard] = useState<StartNewGuard | null>(null);
  const startNewGuardRef = useRef<StartNewGuard | null>(startNewGuard);
  startNewGuardRef.current = startNewGuard;
  const [localStreamState, setLocalStreamState] = useState<{ active: boolean; sessionId: string | null }>({ active: false, sessionId: null });
  const localStreamStateRef = useRef(localStreamState);
  localStreamStateRef.current = localStreamState;
  const [guardStreamActive, setGuardStreamActive] = useState(false);
  const prevGuardBlockedRef = useRef<boolean | null>(null);
  const busRef = useRef<BroadcastChannel | null>(null);
  const publishedStreamIdRef = useRef<string | null>(null);
  const handleLocalStreamChange = useCallback((streaming: boolean, convId: string | null) => {
    const next = { active: streaming, sessionId: convId };
    localStreamStateRef.current = next;
    setLocalStreamState(prev =>
      prev.active === streaming && prev.sessionId === convId ? prev : next,
    );
  }, []);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const startNewBlocked = Boolean(startNewGuard?.blocked);
  useEffect(() => {
    if (otherTabStreaming && !localStreamStateRef.current.active && !publishedStreamIdRef.current) {
      setGuardStreamActive(false);
    } else if (!otherTabStreamingRef.current && prevGuardBlockedRef.current === false && startNewBlocked) {
      setGuardStreamActive(true);
    } else if (!startNewBlocked) {
      setGuardStreamActive(false);
    }
    prevGuardBlockedRef.current = startNewBlocked;
  }, [otherTabStreaming, startNewBlocked]);
  const searchParamsKey = searchParams?.toString() ?? "";
  const initialParamConv = searchParams?.get("conversation");
  const prevParamConvRef = useRef<string | null>(
    initialParamConv && validConversationId(initialParamConv) ? initialParamConv : null,
  );
  useEffect(() => {
    const urlLinkChanged = urlLinkKey !== prevUrlLinkKeyRef.current;
    prevUrlLinkKeyRef.current = urlLinkKey;
    const contextNoneEntered = explicitContextNone && !prevExplicitContextNoneRef.current;
    prevExplicitContextNoneRef.current = explicitContextNone;
    if (contextNoneEntered) {
      setSessionUnlinked(true);
    } else if (urlLinkChanged && (paramCourseId || paramSourceId)) {
      setSessionUnlinked(false);
    }
    const run = searchParams?.get("run");
    const nextRunId = run && validConversationId(run) ? run : null;
    const analyzeSource = searchParams?.get("analyze") === "1" ? searchParams?.get("sourceId") : null;
    const hasAutoAnalyze = Boolean(analyzeSource && validConversationId(analyzeSource));
    const nextMode: AgentWorkspaceMode =
      searchParams?.get("mode") === "super" || Boolean(nextRunId) || hasAutoAnalyze ? "super" : "chat";
    if (modeRef.current !== nextMode) setStartNewGuard(null);
    modeRef.current = nextMode;
    setActiveRunId(nextRunId);
    setMode(nextMode);
    const paramConv = searchParams?.get("conversation");
    const nextConvId = paramConv && validConversationId(paramConv) ? paramConv : null;
    const convChanged = nextConvId !== prevParamConvRef.current;
    prevParamConvRef.current = nextConvId;
    const activeLocalGuard = Boolean(startNewGuardRef.current?.blocked || startNewGuardRef.current?.isBlocked());
    if (convChanged && nextMode === "chat" && nextConvId && nextConvId !== currentRef.current && !activeLocalGuard) {
      const nextSelection: Selection = { id: nextConvId, key: selectionRef.current.key + 1, context: undefined, error: undefined };
      selectionRef.current = nextSelection;
      currentRef.current = nextConvId;
      setSelection(nextSelection);
      setCurrent(nextConvId);
    }
  }, [searchParamsKey, explicitContextNone, paramCourseId, paramSourceId, urlLinkKey]);
  useEffect(() => {
    if (suggestionsOpen && compactViewport) setRailOpen(false);
  }, [compactViewport, suggestionsOpen]);
  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    try {
      const nextRows = await api.listConversations({ includeAgentRuns: true });
      if (seq !== refreshSeqRef.current) return;
      setRows(nextRows);
      setListError("");
    } catch (reason) {
      if (seq !== refreshSeqRef.current) return;
      setListError(userFacingMessage(reason, "会话列表暂时无法读取"));
      setRows(value => value ?? []);
    }
  }, [api]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    void refresh();
    const refreshTasks = () => { if (modeRef.current === "super") void refresh(); };
    window.addEventListener("opening:conversations-changed", refreshTasks);
    return () => {
      window.removeEventListener("opening:conversations-changed", refreshTasks);
      refreshSeqRef.current += 1;
    };
  }, [refresh]);

  useEffect(() => {
    otherTabStreamingRef.current = false;
    setOtherTabStreaming(false);
  }, [current]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("aistudy_agent_bus");
    (channel as unknown as { unref?: () => void }).unref?.();
    busRef.current = channel;
    const onMessage = (event: MessageEvent<{ type?: string; sessionId?: string }>) => {
      const activeId = currentRef.current;
      if (!activeId || event.data?.sessionId !== activeId) return;
      const isLocalActive = Boolean(
        publishedStreamIdRef.current === activeId ||
          (localStreamStateRef.current.active &&
            (localStreamStateRef.current.sessionId ?? activeId) === activeId),
      );
      if (event.data?.type === "SESSION_STREAM_START") {
        if (!isLocalActive) {
          otherTabStreamingRef.current = true;
          setOtherTabStreaming(true);
        }
      }
      if (event.data?.type === "SESSION_STREAM_DONE") {
        otherTabStreamingRef.current = false;
        setOtherTabStreaming(false);
        if (!isLocalActive) {
          if (modeRef.current === "chat") {
            prevGuardBlockedRef.current = null;
            setGuardStreamActive(false);
            startNewGuardRef.current = null;
            setStartNewGuard(null);
          }
          void refreshRef.current();
          setSelection(prev => {
            const targetId = currentRef.current;
            if (!targetId) return prev;
            const next: Selection = prev.id === targetId
              ? { ...prev, key: prev.key + 1 }
              : { id: targetId, key: prev.key + 1 };
            selectionRef.current = next;
            return next;
          });
        }
      }
    };
    channel.addEventListener("message", onMessage);
    return () => {
      if (publishedStreamIdRef.current) {
        channel.postMessage({ type: "SESSION_STREAM_DONE", sessionId: publishedStreamIdRef.current });
        publishedStreamIdRef.current = null;
      }
      channel.removeEventListener("message", onMessage);
      channel.close();
      if (busRef.current === channel) busRef.current = null;
    };
  }, []);

  const localStreamingSessionId = useMemo(() => {
    if (mode !== "chat") return null;
    const candidate = localStreamState.active
      ? (localStreamState.sessionId ?? current)
      : guardStreamActive
        ? current
        : null;
    return candidate && validConversationId(candidate) ? candidate : null;
  }, [current, guardStreamActive, localStreamState.active, localStreamState.sessionId, mode]);

  useEffect(() => {
    const channel = busRef.current;
    const prevId = publishedStreamIdRef.current;
    const nextId = localStreamingSessionId;
    if (prevId === nextId) return;
    publishedStreamIdRef.current = nextId;
    if (!channel) return;
    if (prevId) {
      channel.postMessage({ type: "SESSION_STREAM_DONE", sessionId: prevId });
    }
    if (nextId) {
      otherTabStreamingRef.current = false;
      setOtherTabStreaming(false);
      channel.postMessage({ type: "SESSION_STREAM_START", sessionId: nextId });
    }
  }, [localStreamingSessionId]);

  const updateStartNewGuard = useCallback((key: number, guard: StartNewGuard | null) => {
    if (modeRef.current !== "chat" || selectionRef.current.key !== key) return;
    if (!otherTabStreamingRef.current && (guard?.blocked || guard?.isBlocked())) {
      userInteractedRef.current = true;
    }
    startNewGuardRef.current = guard;
    setStartNewGuard(guard);
  }, []);
  const updateSuperStartNewGuard = useCallback((guard: StartNewGuard | null) => {
    if (modeRef.current !== "super") return;
    if (guard?.blocked || guard?.isBlocked()) userInteractedRef.current = true;
    startNewGuardRef.current = guard;
    setStartNewGuard(guard);
  }, []);
  const handleOrdinaryGuardChange = useCallback(
    (guard: StartNewGuard | null) => updateStartNewGuard(selection.key, guard),
    [updateStartNewGuard, selection.key],
  );

  const select = (id: string | null, options?: { contextNone?: boolean }) => {
    userInteractedRef.current = true;
    if (options?.contextNone) setSessionUnlinked(true);
    const next = { id, key: selectionRef.current.key + 1 };
    selectionRef.current = next;
    currentRef.current = id;
    prevParamConvRef.current = id;
    prevGuardBlockedRef.current = null;
    setGuardStreamActive(false);
    setLocalStreamState({ active: false, sessionId: null });
    startNewGuardRef.current = null;
    setStartNewGuard(null);
    setSelection(next);
    setCurrent(id);
    setMobileRailOpen(false);
    setIntakeDraft(undefined);
    setQuestion(undefined);
    const runId = id ? rows?.find(row => row.id === id)?.agentRun?.id : undefined;
    modeRef.current = runId ? "super" : "chat";
    setMode(modeRef.current);
    setActiveRunId(runId ?? null);
    setPendingAutoAnalyze(null);
    syncConversationUrl(id, true, Boolean(options?.contextNone), runId);
  };
  const requestNewChat = (contextNone = true) => {
    if (startNewGuard && (startNewGuard.blocked || startNewGuard.isBlocked() || !startNewGuard.confirm())) return;
    select(null, { contextNone });
    return true;
  };
  const requestSelectConversation = (id: string) => {
    if (startNewGuard && (startNewGuard.blocked || startNewGuard.isBlocked() || !startNewGuard.confirm())) return;
    select(id);
  };
  const startFreshFromHeader = () => select(null, { contextNone: true });
  const onConversationChange = (id: string | null) => {
    if (selectionRef.current.key !== selection.key) return;
    userInteractedRef.current = true;
    currentRef.current = id;
    prevParamConvRef.current = id;
    setCurrent(id);
    syncConversationUrl(id);
    if (id) void refresh();
  };

  const setPanelState = (open: boolean, tab: SuggestionsTab = suggestionsTab) => {
    if (open && compactViewport) setRailOpen(false);
    syncPanelUrl(open, tab);
  };
  const desktopSuggestionsTriggerRef = useRef<HTMLButtonElement>(null);
  const topbarSuggestionsTriggerRef = useRef<HTMLButtonElement>(null);
  const expandRailTriggerRef = useRef<HTMLButtonElement>(null);
  const lastPanelTriggerRef = useRef<HTMLElement | null>(null);
  const rememberPanelTrigger = (element: HTMLElement) => { lastPanelTriggerRef.current = element; };
  const visiblePanelTrigger = (element: HTMLElement | null) => Boolean(element?.isConnected && !element.closest("[hidden],[inert]"));
  const closeDesktopSuggestionsPanel = () => {
    setPanelState(false);
    const target = visiblePanelTrigger(lastPanelTriggerRef.current)
      ? lastPanelTriggerRef.current
      : (!railOpen ? expandRailTriggerRef.current : topbarSuggestionsTriggerRef.current);
    target?.focus({ preventScroll: true });
  };
  const suggestionsTabRef = useRef<HTMLButtonElement>(null);
  const memoryTabRef = useRef<HTMLButtonElement>(null);
  const handleSuggestionsTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let nextTab: SuggestionsTab | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const tabs: SuggestionsTab[] = ["suggestions", "memory", "import"];
      const index = tabs.indexOf(suggestionsTab);
      nextTab = tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length]!;
    } else if (event.key === "Home") {
      nextTab = "suggestions";
    } else if (event.key === "End") {
      nextTab = "import";
    }
    if (!nextTab) return;
    event.preventDefault();
    setPanelState(true, nextTab);
    (nextTab === "memory" ? memoryTabRef : nextTab === "import" ? importTabRef : suggestionsTabRef).current?.focus();
  };
  const importTabRef = useRef<HTMLButtonElement>(null);
  const renderSuggestionsTablist = () => (
    <div role="tablist" aria-label="AI 建议与记忆" onKeyDown={handleSuggestionsTabKeyDown} className="flex items-center gap-0.5 rounded-pill bg-surface-2 p-0.5">
      <button ref={suggestionsTabRef} id="agent-tab-suggestions" type="button" role="tab" aria-selected={suggestionsTab === "suggestions"} aria-controls="agent-tabpanel-suggestions" tabIndex={suggestionsTab === "suggestions" ? 0 : -1} onClick={() => setPanelState(true, "suggestions")}
        className={`rounded-pill px-3 py-1 text-ui ${suggestionsTab === "suggestions" ? "bg-surface font-medium text-text shadow-card" : "text-text-2"}`}>AI 建议</button>
      <button ref={memoryTabRef} id="agent-tab-memory" type="button" role="tab" aria-selected={suggestionsTab === "memory"} aria-controls="agent-tabpanel-memory" tabIndex={suggestionsTab === "memory" ? 0 : -1} onClick={() => setPanelState(true, "memory")}
        className={`rounded-pill px-3 py-1 text-ui ${suggestionsTab === "memory" ? "bg-surface font-medium text-text shadow-card" : "text-text-2"}`}>AI 记忆</button>
      <button ref={importTabRef} id="agent-tab-import" type="button" role="tab" aria-selected={suggestionsTab === "import"} aria-controls="agent-tabpanel-import" tabIndex={suggestionsTab === "import" ? 0 : -1} onClick={() => setPanelState(true, "import")}
        className={`rounded-pill px-3 py-1 text-ui ${suggestionsTab === "import" ? "bg-surface font-medium text-text shadow-card" : "text-text-2"}`}>外部资料与讲解</button>
    </div>
  );
  const renderSuggestionsTabpanels = () => (
    <>
      <div id="agent-tabpanel-suggestions" role="tabpanel" aria-labelledby="agent-tab-suggestions" hidden={suggestionsTab !== "suggestions"} className="min-h-0 flex-1 overflow-y-auto">
        {suggestionsTab === "suggestions" ? <><ReviewView api={api} embedded /><AssistantProposalInbox api={api} /></> : null}
      </div>
      <div id="agent-tabpanel-memory" role="tabpanel" aria-labelledby="agent-tab-memory" hidden={suggestionsTab !== "memory"} className="min-h-0 flex-1 overflow-y-auto">
        {suggestionsTab === "memory" ? <div className="px-4 pb-6"><MemoryPanel api={api} conversationId={current} /></div> : null}
      </div>
      <div id="agent-tabpanel-import" role="tabpanel" aria-labelledby="agent-tab-import" hidden={suggestionsTab !== "import"} className="min-h-0 flex-1 overflow-y-auto">
        {suggestionsTab === "import" ? (
          <div className="px-4 pb-6">
            <ExternalAiCaptureCard />
            <div className="mt-6 border-t border-line pt-5">
              <ProtocolBridgePanel />
            </div>
          </div>
        ) : null}
      </div>
    </>
  );

  const hasBoundLockedContext = Boolean(selection.id && selection.context);
  const unlinked = explicitContextNone || sessionUnlinked;
  const linkedCourseId = hasBoundLockedContext
    ? selection.context?.courseId
    : unlinked
      ? undefined
      : selection.context?.courseId ?? paramCourseId ?? activeContext?.courseId;
  const linkedSourceId = hasBoundLockedContext
    ? selection.context?.sourceId
    : unlinked
      ? undefined
      : selection.context?.sourceId ?? paramSourceId ?? activeContext?.sourceId;
  const hasLinkedContext = Boolean(linkedCourseId || linkedSourceId);
  const canUnlinkContext = Boolean(
    !hasBoundLockedContext || activeContext?.courseId || activeContext?.sourceId,
  );
  const handleUnlinkContext = () => {
    const guard = startNewGuardRef.current;
    if (guard && (guard.blocked || guard.isBlocked())) return;
    clearActiveContext?.();
    setSessionUnlinked(true);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const panel = url.searchParams.get("panel");
      const tab = url.searchParams.get("tab");
      const modeParam = url.searchParams.get("mode");
      const runParam = modeRef.current === "super" ? url.searchParams.get("run") : null;
      url.search = "";
      if (modeParam === "super") {
        url.searchParams.set("mode", "super");
        if (runParam && validConversationId(runParam)) {
          url.searchParams.set("run", runParam);
        }
      }
      url.searchParams.set("context", "none");
      if (panel === "suggestions") {
        url.searchParams.set("panel", panel);
        if (tab === "memory" || tab === "import") url.searchParams.set("tab", tab);
      }
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
    const shouldResetChatSession = Boolean(
      currentRef.current || selectionRef.current.id || selectionRef.current.context,
    );
    if (shouldResetChatSession) {
      const isChat = modeRef.current === "chat";
      const draft = isChat
        ? document.querySelector<HTMLTextAreaElement>("[data-agent-workspace] textarea")?.value ?? ""
        : "";
      setQuestion(undefined);
      setIntakeDraft(draft || undefined);
      const nextSelection: Selection = {
        id: null,
        key: selectionRef.current.key + 1,
        context: undefined,
        error: undefined,
      };
      selectionRef.current = nextSelection;
      currentRef.current = null;
      prevParamConvRef.current = null;
      if (isChat) {
        prevGuardBlockedRef.current = null;
        setGuardStreamActive(false);
        setLocalStreamState({ active: false, sessionId: null });
        startNewGuardRef.current = null;
        setStartNewGuard(null);
      }
      setSelection(nextSelection);
      setCurrent(null);
    }
  };

  const visible = filterConversations(rows ?? [], query);
  const taskCount = useMemo(() => (rows ?? []).filter(row => Boolean(row.agentRun)).length, [rows]);

  const renderConversationNav = () => (
    <>
      <div className="mb-2 flex items-center justify-between px-2 pt-1">
        <span className="text-xs font-medium text-text-3">最近对话</span>
      </div>
      <label className="relative mx-1 mb-2 block">
        <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-3" />
        <input aria-label="搜索会话" placeholder="搜索会话" value={query} onChange={event => setQuery(event.target.value)}
          className="h-9 w-full rounded-[10px] border border-line/80 bg-surface pl-8 pr-3 text-meta text-text outline-none placeholder:text-text-3 focus-visible:border-studio-pine focus-visible:ring-2 focus-visible:ring-studio-pine-soft" />
      </label>
      <nav aria-label="最近会话" className="min-h-0 flex-1 overflow-y-auto px-0.5 pb-3">
        {rows === null ? <p className="px-2.5 py-1.5 text-meta text-text-3">正在读取…</p>
          : listError && !rows.length ? <p role="status" className="px-2.5 py-1.5 text-meta text-warn">{listError}<button type="button" className="ml-1 underline" onClick={() => void refresh()}>重试</button></p>
            : !visible.length ? <p className="px-2.5 py-1.5 text-meta text-text-3">{query.trim() ? "没有匹配的会话" : "还没有会话"}</p>
              : <ul className="space-y-0.5 stagger">{visible.map(row => (
                <li key={row.id}>
                  <button type="button" aria-current={(mode === "super" ? row.agentRun?.id === activeRunId : row.id === current) ? "true" : undefined}
                    disabled={startNewBlocked} onClick={() => requestSelectConversation(row.id)}
                    className="group relative block w-full rounded-[9px] px-3 py-2 text-left transition-colors duration-(--duration-micro) hover:bg-studio-well disabled:cursor-not-allowed disabled:opacity-50 aria-[current=true]:bg-studio-pine-soft aria-[current=true]:text-studio-pine">
                    <span className="block truncate text-[13px] font-medium text-text group-aria-[current=true]:text-studio-pine">{row.title}</span>
                    {row.agentRun || row.lastTurnPreview ? <span className="mt-0.5 block truncate text-cap text-text-3">
                      {row.agentRun ? RUN_STATUS_LABELS[row.agentRun.status] : row.lastTurnPreview}
                    </span> : null}
                  </button>
                </li>
              ))}</ul>}
      </nav>
    </>
  );

  const switchMode = (next: AgentWorkspaceMode) => {
    if (next === mode) return;
    if (startNewGuard && (startNewGuard.blocked || startNewGuard.isBlocked() || !startNewGuard.confirm())) return;
    modeRef.current = next;
    setStartNewGuard(null);
    setMode(next);
    if (next === "chat") {
      setActiveRunId(null);
      setPendingAutoAnalyze(null);
    }
    const url = new URL(window.location.href);
    if (next === "super") url.searchParams.set("mode", "super");
    else { url.searchParams.delete("mode"); url.searchParams.delete("run"); }
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };

  const triggerAnalyzeSources = useCallback((payload: AutoAnalyzeRequest) => {
    if (!payload.sourceIds.length) return;
    const guard = startNewGuardRef.current;
    if (guard && (guard.blocked || guard.isBlocked())) return;
    modeRef.current = "super";
    setStartNewGuard(null);
    setPendingAutoAnalyze(payload);
    setActiveRunId(null);
    setMode("super");
    const url = new URL(window.location.href);
    url.searchParams.set("mode", "super");
    url.searchParams.delete("run");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const handleAutoAnalyzeConsumed = useCallback((runId: string) => {
    setPendingAutoAnalyze(null);
    setActiveRunId(runId);
  }, []);

  const openImportDrawer = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) rememberPanelTrigger(active);
    setPanelState(true, "import");
  };
  const switchToSuperMode = () => switchMode("super");

  const showRailPrimaryNew = railOpen && desktopLg;
  const newChatLink = (solid: boolean) => (
    <Link
      href="/opening/agent?context=none"
      data-agent-topbar-new="true"
      aria-label="新对话"
      className={
        solid
          ? "inline-flex min-h-10 flex-1 items-center gap-2 rounded-[11px] bg-studio-pine px-3.5 text-sm font-medium text-studio-on-pine transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine aria-[disabled=true]:pointer-events-none aria-[disabled=true]:opacity-45"
          : "inline-flex min-h-9 items-center gap-1.5 rounded-[10px] bg-studio-pine-soft px-3 text-xs font-semibold text-studio-pine transition-colors hover:bg-studio-pine hover:text-studio-on-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine aria-[disabled=true]:pointer-events-none aria-[disabled=true]:opacity-45"
      }
      aria-disabled={startNewBlocked}
      onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        requestNewChat(true);
      }}
    >
      <Plus size={15} aria-hidden="true" />
      <span>新对话</span>
    </Link>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-bg" data-agent-workspace>
      <section aria-label="会话" data-open={railOpen}
        className="hidden w-[244px] xl:w-[254px] shrink-0 flex-col border-r border-line bg-surface-2/45 px-3 py-4 overflow-hidden data-[open=false]:hidden lg:flex"
        inert={!railOpen}>
        <div className="mb-3 flex shrink-0 items-center justify-between gap-1.5 px-1">
          {showRailPrimaryNew ? newChatLink(true) : <span className="truncate text-cap font-medium text-text-3">历史会话</span>}
          <button type="button" className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine" aria-label="收起会话列表" onClick={() => setRailOpen(false)}><PanelLeftClose size={16} aria-hidden="true" /></button>
        </div>
        {renderConversationNav()}
        <div className="mt-auto shrink-0 space-y-0.5 border-t border-line pt-3">
          <button type="button" className="flex min-h-10 w-full items-center gap-2.5 rounded-[9px] px-3 text-left text-[13px] font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine" onClick={event => { rememberPanelTrigger(event.currentTarget); event.currentTarget.focus({ preventScroll: true }); openImportDrawer(); }}>
            <Upload size={15} aria-hidden="true" className="text-text-3" /><span>导入外部资料</span>
          </button>
          <button ref={desktopSuggestionsTriggerRef} type="button" className={`flex min-h-10 w-full items-center gap-2.5 rounded-[9px] px-3 text-left text-[13px] font-medium transition-colors ${suggestionsOpen ? "bg-studio-pine-soft text-studio-pine" : "text-text-2 hover:bg-studio-well hover:text-studio-pine"}`} aria-haspopup={narrowPanelViewport ? "dialog" : undefined} aria-expanded={suggestionsOpen} aria-controls="agent-suggestions-panel" onClick={event => { rememberPanelTrigger(event.currentTarget); event.currentTarget.focus({ preventScroll: true }); setPanelState(!suggestionsOpen); }}>
            <Inbox size={15} aria-hidden="true" className={suggestionsOpen ? "text-studio-pine" : "text-text-3"} /><span>建议与记忆</span>
          </button>
        </div>
      </section>

      <Drawer
        open={mobileRailOpen}
        onClose={() => setMobileRailOpen(false)}
        title="会话列表"
        className="lg:hidden"
        contentClassName="flex min-h-0 flex-1 flex-col pt-2"
      >
        <div className="mb-3 px-3">
          <button type="button" className="inline-flex min-h-10 w-full items-center justify-start gap-2 rounded-[11px] bg-studio-pine px-3.5 text-sm font-medium text-studio-on-pine disabled:opacity-45" disabled={startNewBlocked} onClick={() => requestNewChat()}><Plus size={15} aria-hidden="true" />新对话</button>
        </div>
        {renderConversationNav()}
      </Drawer>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          data-agent-topbar="true"
          className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 bg-bg px-3 pt-2 pb-1 sm:px-6"
        >
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" className="inline-flex size-10 items-center justify-center rounded-[9px] text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine lg:hidden" aria-label="打开会话列表" aria-haspopup="dialog" aria-expanded={mobileRailOpen} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setMobileRailOpen(true); }}><PanelLeftOpen size={16} aria-hidden="true" /></button>
            <button ref={expandRailTriggerRef} type="button" className={`inline-flex size-9 items-center justify-center rounded-[9px] text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine max-lg:hidden ${railOpen ? "opacity-55 hover:opacity-100" : ""}`} aria-label={railOpen ? "收起会话列表" : "展开会话列表"} aria-expanded={railOpen} onClick={() => { if (railOpen) setRailOpen(false); else { if (compactViewport && suggestionsOpen) setPanelState(false); setRailOpen(true); expandRailTriggerRef.current?.focus({ preventScroll: true }); } }}>
              {railOpen ? <PanelLeftClose size={16} aria-hidden="true" /> : <PanelLeftOpen size={16} aria-hidden="true" />}
            </button>
            {mode === "super" ? (
              <button
                type="button"
                data-agent-mode-action="chat"
                onClick={() => switchMode("chat")}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-text transition-colors hover:border-studio-pine/40 hover:bg-studio-pine-soft/45 hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine"
              >
                对话
              </button>
            ) : (
              <button
                type="button"
                data-agent-mode-action="super"
                onClick={() => switchMode("super")}
                title="整理笔记、复习卡与组合任务"
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-text-2 transition-colors hover:border-studio-pine/40 hover:bg-studio-pine-soft/45 hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine"
              >
                <Layers size={13} aria-hidden="true" />
                <span>派任务</span>
                {taskCount > 0 ? (
                  <span className="inline-flex min-w-4 items-center justify-center rounded-pill bg-studio-well px-1 text-micro tabular-nums text-text-3">
                    {taskCount}
                  </span>
                ) : null}
              </button>
            )}
            <h1 className="sr-only">AI 助手</h1>
            {!showRailPrimaryNew ? newChatLink(false) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" className="inline-flex size-9 items-center justify-center rounded-[9px] text-text-3 transition-colors hover:bg-studio-well hover:text-studio-pine" aria-label="快捷命令" title="快捷命令 (⌘K)" onClick={() => setCmdOpen(true)}>
              <Command size={15} aria-hidden="true" />
            </button>
            <button type="button" className={`inline-flex size-9 items-center justify-center rounded-[9px] transition-colors ${suggestionsOpen && suggestionsTab === "import" ? "bg-studio-pine-soft text-studio-pine" : "text-text-3 hover:bg-studio-well hover:text-studio-pine"}`} title="导入外部资料" aria-haspopup={narrowPanelViewport ? "dialog" : undefined} aria-expanded={suggestionsOpen && suggestionsTab === "import"} aria-controls="agent-suggestions-panel" onClick={event => { rememberPanelTrigger(event.currentTarget); event.currentTarget.focus({ preventScroll: true }); openImportDrawer(); }}>
              <Upload size={15} aria-hidden="true" /><span className="sr-only">导入外部资料</span>
            </button>
            <button ref={topbarSuggestionsTriggerRef} type="button" className={`inline-flex size-9 items-center justify-center rounded-[9px] transition-colors ${suggestionsOpen && suggestionsTab !== "import" ? "bg-studio-pine-soft text-studio-pine" : "text-text-3 hover:bg-studio-well hover:text-studio-pine"}`} title="建议与记忆" aria-haspopup={narrowPanelViewport ? "dialog" : undefined} aria-expanded={suggestionsOpen} aria-controls="agent-suggestions-panel" onClick={event => { rememberPanelTrigger(event.currentTarget); event.currentTarget.focus({ preventScroll: true }); setPanelState(!suggestionsOpen, suggestionsTab === "import" ? "suggestions" : suggestionsTab); }}>
              <Inbox size={15} aria-hidden="true" /><span className="sr-only">建议与记忆</span>
            </button>
          </div>
        </div>
        {hasLinkedContext ? (
          <div
            data-testid="agent-linked-context-bar"
            aria-label="当前关联课程与讲义"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/60 bg-surface/60 px-3.5 py-1.5 text-cap"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-text-2">
              <Link2 size={13} aria-hidden="true" className="shrink-0 text-accent" />
              <span className="shrink-0 font-medium">已关联：</span>
              {linkedCourseId ? (
                <Link
                  href={`/opening/courses/${linkedCourseId}`}
                  data-testid="agent-linked-course-pill"
                  className="inline-flex min-h-6 items-center rounded-pill bg-studio-pine-soft px-2.5 text-cap font-medium text-studio-pine transition-opacity hover:opacity-85"
                >
                  回到课程
                </Link>
              ) : null}
              {linkedSourceId ? (
                <Link
                  href={`/opening/library/${linkedSourceId}`}
                  data-testid="agent-linked-source-pill"
                  className="inline-flex min-h-6 items-center rounded-pill bg-studio-well px-2.5 text-cap font-medium text-text transition-colors hover:text-studio-pine"
                >
                  回到讲义
                </Link>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="agent-linked-mode-toggle"
                onClick={() => switchMode(mode === "super" ? "chat" : "super")}
                className="inline-flex min-h-6 items-center rounded-pill border border-line/80 bg-bg px-2.5 text-cap font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text"
              >
                {mode === "super" ? "回到对话" : "带入任务"}
              </button>
              {canUnlinkContext ? (
                <button
                  type="button"
                  aria-label="解除关联"
                  disabled={startNewBlocked}
                  onClick={handleUnlinkContext}
                  className="inline-flex size-6 items-center justify-center rounded-pill text-text-3 transition-colors hover:bg-studio-well hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        {otherTabStreaming && !localStreamingSessionId ? (
          <div role="status" data-follower-stream-banner="true" className="flex items-center justify-between gap-2 border-b border-line bg-surface-2/60 px-4 py-1.5 text-xs text-text-2">
            <span>另一窗口正在接收本轮回复，完成后将自动同步。</span>
            <button
              type="button"
              onClick={() => {
                otherTabStreamingRef.current = false;
                setOtherTabStreaming(false);
                if (modeRef.current === "chat") {
                  prevGuardBlockedRef.current = null;
                  setGuardStreamActive(false);
                  startNewGuardRef.current = null;
                  setStartNewGuard(null);
                }
                void refresh();
                setSelection(prev => {
                  const targetId = currentRef.current;
                  if (!targetId) return prev;
                  const next: Selection = prev.id === targetId
                    ? { ...prev, key: prev.key + 1 }
                    : { id: targetId, key: prev.key + 1 };
                  selectionRef.current = next;
                  return next;
                });
              }}
              className="font-medium text-text underline underline-offset-2"
            >
              在此刷新查看
            </button>
          </div>
        ) : null}
        {mode === "super" ? <SuperAgentWorkspace initialRunId={activeRunId} initialCourseId={linkedCourseId ?? null} initialSourceId={linkedSourceId} initialAutoAnalyze={pendingAutoAnalyze} onAutoAnalyzeConsumed={handleAutoAnalyzeConsumed} onStartNewGuardChange={updateSuperStartNewGuard} /> : selection.id || selection.context || selection.error ? <OwnedAgentSession key={selection.key} selection={selection} api={api} interactionDisabled={Boolean(otherTabStreaming && !localStreamingSessionId)} onConversationChange={onConversationChange} onStartNew={startFreshFromHeader} onStartNewGuardChange={updateStartNewGuard} onLocalStreamChange={handleLocalStreamChange} onOpenImport={openImportDrawer} onSwitchToSuper={switchToSuperMode} onAnalyzeSources={triggerAnalyzeSources} />
          : <div className="flex min-h-0 flex-1 flex-col"><ConversationSurface key={`${selection.key}:${question?.id ?? ""}`} agent startFresh interactionDisabled={Boolean(otherTabStreaming && !localStreamingSessionId)} promptRequest={question} initialDraft={intakeDraft} initialTitle="自由探索" onConversationChange={onConversationChange} onStartNew={startFreshFromHeader} onStartNewGuardChange={handleOrdinaryGuardChange} onLocalStreamChange={handleLocalStreamChange} onAgentOpenImport={openImportDrawer} onAgentSwitchSuper={switchToSuperMode} onAgentAnalyzeSources={triggerAnalyzeSources} /></div>}
      </div>

      {narrowPanelViewport ? (
        <Drawer
          open={suggestionsOpen}
          onClose={() => setPanelState(false)}
          title={suggestionsTab === "import" ? "外部资料与讲解" : "AI 建议与记忆"}
          contentClassName="flex min-h-0 flex-1 flex-col"
        >
          <div id="agent-suggestions-panel" className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              {renderSuggestionsTablist()}
            </div>
            {renderSuggestionsTabpanels()}
          </div>
        </Drawer>
      ) : suggestionsOpen ? (
          <aside id="agent-suggestions-panel" aria-label="AI 建议与记忆" onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); closeDesktopSuggestionsPanel(); } }}
          className="hidden xl:flex xl:w-[400px] xl:shrink-0 xl:flex-col xl:border-l xl:border-line xl:bg-bg">
          <div className="flex h-(--topbar-h) shrink-0 items-center justify-between gap-2 border-b border-line px-3">
            {renderSuggestionsTablist()}
            <button type="button" className={ui.iconSm} aria-label="关闭建议与记忆" onClick={closeDesktopSuggestionsPanel}><X size={15} aria-hidden="true" /></button>
          </div>
          {renderSuggestionsTabpanels()}
        </aside>
      ) : null}
      <CommandPalette
        open={cmdOpen}
        conversations={rows ?? []}
        disabled={startNewBlocked}
        onClose={() => setCmdOpen(false)}
        onNewChat={() => { requestNewChat(true); }}
        onSelectConversation={requestSelectConversation}
        onSwitchMode={switchMode}
        onOpenSuggestions={() => setPanelState(true, "suggestions")}
        onOpenImport={openImportDrawer}
      />
    </div>
  );
}

/** Resolve the owned history before mounting a composer; AssistantView rechecks its own snapshot. */
function OwnedAgentSession({ selection, api, interactionDisabled = false, onConversationChange, onStartNew, onStartNewGuardChange, onLocalStreamChange, onOpenImport, onSwitchToSuper, onAnalyzeSources }: { selection: Selection; api: OpeningApi; interactionDisabled?: boolean; onConversationChange: (id: string | null) => void; onStartNew: () => void; onStartNewGuardChange: (key: number, guard: StartNewGuard | null) => void; onLocalStreamChange?: (streaming: boolean, conversationId: string | null) => void; onOpenImport?: () => void; onSwitchToSuper?: () => void; onAnalyzeSources?: (payload: AutoAnalyzeRequest) => void }) {
  const hostedSubmission = useHostedConversationSubmission(selection.id);
  const [result, setResult] = useState<{ settlementVersion: number; value: ReturnType<typeof resolveBoundConversationContext> } | null>(null);
  const [revision, setRevision] = useState(0);
  const initialSettlementRef = useRef(hostedSubmission.settlementVersion);
  const blockedAtSettlementRef = useRef<number | null>(null);
  const waitedForHostedSubmissionRef = useRef(false);
  const hostedSubmissionRef = useRef(hostedSubmission);
  hostedSubmissionRef.current = hostedSubmission;
  const handleStartNewGuardChange = useCallback(
    (guard: StartNewGuard | null) => onStartNewGuardChange(selection.key, guard),
    [onStartNewGuardChange, selection.key],
  );

  const hasBoundCandidate = Boolean(result?.value.context ?? selection.context);
  const waitingForHostedActive = Boolean(selection.id && hasBoundCandidate && hostedSubmission.active);
  if (waitingForHostedActive) {
    waitedForHostedSubmissionRef.current = true;
    blockedAtSettlementRef.current = hostedSubmission.settlementVersion;
  } else if (!result && hostedSubmission.settlementVersion > initialSettlementRef.current) {
    waitedForHostedSubmissionRef.current = true;
    initialSettlementRef.current = hostedSubmission.settlementVersion;
  }
  const resultStaleForSettlement = blockedAtSettlementRef.current !== null
    && (!result || result.settlementVersion <= blockedAtSettlementRef.current);
  const currentResult = resultStaleForSettlement ? null : result?.value ?? null;
  const postSettlementReadKey = waitingForHostedActive
    ? -1
    : blockedAtSettlementRef.current !== null
      ? hostedSubmission.settlementVersion
      : initialSettlementRef.current;

  useEffect(() => {
    if (!selection.id || selection.error || postSettlementReadKey < 0) return;
    const controller = new AbortController();
    const readVersion = hostedSubmissionRef.current.settlementVersion;
    setResult(null);
    void (async () => {
      try {
        const unresolvedSubmissions = hostedSubmissionRef.current.unresolvedSubmissions;
        const turns = await api.listTurns(selection.id!, controller.signal);
        if (controller.signal.aborted) return;
        if (turns.some(turn => turn.conversationId !== selection.id)) {
          setResult({ settlementVersion: readVersion, value: { error: "读取到的对话与所选历史不一致，请重新读取。" } });
          return;
        }
        const resolved = resolveBoundConversationContext(turns, selection.context, {
          allowMixedHistoryAsOrdinary: !selection.context && !waitedForHostedSubmissionRef.current && unresolvedSubmissions.length === 0,
        });
        if (resolved.error) {
          setResult({ settlementVersion: readVersion, value: resolved });
          return;
        }
        const wouldMountSeparateBoundView = Boolean(resolved.context ?? selection.context);
        if (wouldMountSeparateBoundView && hostedSubmissionRef.current.active) {
          waitedForHostedSubmissionRef.current = true;
          blockedAtSettlementRef.current = hostedSubmissionRef.current.settlementVersion;
          setResult({ settlementVersion: readVersion, value: resolved });
          return;
        }
        if (wouldMountSeparateBoundView && unresolvedSubmissions.length > 0) {
          waitedForHostedSubmissionRef.current = true;
          let needsTurnRecheck = false;
          for (const entry of unresolvedSubmissions) {
            const scopedJob = await api.getPendingJob(selection.id!, controller.signal, { clientKey: entry.clientKey });
            if (controller.signal.aborted) return;
            const matches = scopedJob && (typeof scopedJob.clientKey === "string"
              ? scopedJob.clientKey === entry.clientKey
              : entry.jobId !== undefined && scopedJob.id === entry.jobId);
            if (matches && (scopedJob.status === "queued" || scopedJob.status === "running")) {
              if (entry.reason === "stop") {
                await api.cancelJob(scopedJob.id);
                if (controller.signal.aborted) return;
                hostedSubmissionRef.current.clearUnresolvedSubmission(entry.clientKey);
                needsTurnRecheck = true;
              } else {
                setResult({ settlementVersion: readVersion, value: { error: "原对话之前的提问仍在处理中，请等待处理完成并重新读取后再继续。" } });
                return;
              }
            } else if (matches && (scopedJob.status === "succeeded" || scopedJob.status === "failed" || scopedJob.status === "cancelled")) {
              hostedSubmissionRef.current.clearUnresolvedSubmission(entry.clientKey);
              needsTurnRecheck = true;
            } else {
              setResult({
                settlementVersion: readVersion,
                value: {
                  error: entry.reason === "stop"
                    ? "尚未确认之前停止的发送结果，请重新读取后再继续。"
                    : "原对话之前发送的请求结果尚未确认，为避免混入历史已暂缓继续提问，请重新读取后再试。",
                },
              });
              return;
            }
          }
          if (needsTurnRecheck) {
            const afterResolveTurns = await api.listTurns(selection.id!, controller.signal);
            if (controller.signal.aborted) return;
            setResult({
              settlementVersion: readVersion,
              value: afterResolveTurns.some(turn => turn.conversationId !== selection.id)
                ? { error: "读取到的对话与所选历史不一致，请重新读取。" }
                : resolveBoundConversationContext(afterResolveTurns, selection.context, {
                    allowMixedHistoryAsOrdinary: !selection.context && !waitedForHostedSubmissionRef.current,
                  }),
            });
            return;
          }
        }
        setResult({ settlementVersion: readVersion, value: resolved });
      } catch (reason) {
        if (!controller.signal.aborted) {
          setResult({ settlementVersion: readVersion, value: { error: userFacingMessage(reason, "对话背景暂时无法读取，请重试。") } });
        }
      }
    })();
    return () => controller.abort();
  }, [api, selection.id, selection.context, selection.error, revision, postSettlementReadKey]);

  if (waitingForHostedActive && hostedSubmission.active) {
    return (
      <div className="space-y-3 p-5" data-hosted-submission-wait="true">
        <p role="status" className="text-sm text-text-2">
          {hostedSubmission.active.stopping
            ? "原对话的提问正在等待确认后停止，确认后将重新核对对话背景。"
            : "原对话中还有一条提问正在发送，等待结算并重新核对对话背景后再继续。"}
        </p>
        <button
          type="button"
          className={ui.toolbarButton}
          aria-label="停止回答"
          disabled={hostedSubmission.active.stopping}
          onClick={hostedSubmission.active.stop}
        >
          停止回答
        </button>
      </div>
    );
  }
  const error = selection.error ?? currentResult?.error;
  if (error) return <div className="p-5"><LoadError message={error} onRetry={() => setRevision(value => value + 1)} /></div>;
  if (selection.id && !currentResult) return <div className="p-5"><LoadingRows label="正在恢复对话背景…" /></div>;
  return <AssistantSession agent embedded={false} interactionDisabled={interactionDisabled} entry={{ key: selection.id ?? "new", label: "助理", conversation: selection.id, context: currentResult?.context ?? selection.context, fresh: !selection.id }} onConversationChange={onConversationChange} onStartNew={onStartNew} onStartNewGuardChange={handleStartNewGuardChange} onLocalStreamChange={onLocalStreamChange} onAgentOpenImport={onOpenImport} onAgentSwitchSuper={onSwitchToSuper} onAgentAnalyzeSources={onAnalyzeSources} />;
}
