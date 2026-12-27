// @vitest-environment jsdom
import { act, useEffect, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StudyContextAnchor, TurnRecord } from "@aistudy/contracts";
import type { AssistantEntry } from "./assistant-entry";

const api = vi.hoisted(() => ({ listConversations: vi.fn(), listTurns: vi.fn() }));
const reports = vi.hoisted(() => new Map<string, ((id: string | null) => void) | undefined>());
const readyHandlers = vi.hoisted(() => new Map<string, ((id: string) => void) | undefined>());
const startNewHandlers = vi.hoisted(() => new Map<string, (() => void) | undefined>());
const agentImportHandlers = vi.hoisted(() => new Map<string, (() => void) | undefined>());
const agentSuperHandlers = vi.hoisted(() => new Map<string, (() => void) | undefined>());
const superGuardHandlers = vi.hoisted(() => new Map<string, ((guard: { blocked: boolean; isBlocked: () => boolean; confirm: () => boolean } | null) => void) | undefined>());
const navListeners = vi.hoisted(() => new Set<() => void>());
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const search = useSyncExternalStore(
      listener => { navListeners.add(listener); return () => { navListeners.delete(listener); }; },
      () => window.location.search,
      () => "",
    );
    return new URLSearchParams(search);
  },
}));
vi.mock("../client/api", () => ({ createOpeningApi: () => api }));
vi.mock("./assistant-view", () => ({ AssistantView: ({ onConversationChange, onConversationReady, onStartNew, onAgentOpenImport, onAgentSwitchSuper, agent }: { onConversationChange?: (id: string | null) => void; onConversationReady?: (id: string) => void; onStartNew?: () => void; onAgentOpenImport?: () => void; onAgentSwitchSuper?: () => void; agent?: boolean }) => {
  reports.set("ordinary", onConversationChange);
  readyHandlers.set("ordinary", onConversationReady);
  startNewHandlers.set("ordinary", onStartNew);
  agentImportHandlers.set("ordinary", onAgentOpenImport);
  agentSuperHandlers.set("ordinary", onAgentSwitchSuper);
  return <p data-ordinary data-agent={agent ? "true" : "false"}>普通对话</p>;
} }));
const sessionMountCounts = vi.hoisted(() => new Map<string, number>());
const sessionDisabledStates = vi.hoisted(() => new Map<string, boolean>());
const sessionGuardHandlers = vi.hoisted(() => new Map<string, ((guard: { blocked: boolean; isBlocked: () => boolean; confirm: () => boolean } | null) => void) | undefined>());
const sessionGuardHandlersList = vi.hoisted(() => new Map<string, Array<((guard: { blocked: boolean; isBlocked: () => boolean; confirm: () => boolean } | null) => void) | undefined>>());
vi.mock("./assistant-session", () => ({ AssistantSession: ({ entry, agent, interactionDisabled, onConversationChange, onStartNewGuardChange }: { entry: AssistantEntry; agent?: boolean; interactionDisabled?: boolean; onConversationChange?: (id: string | null) => void; onStartNewGuardChange?: (guard: { blocked: boolean; isBlocked: () => boolean; confirm: () => boolean } | null) => void }) => {
  const key = entry.conversation ?? "new";
  reports.set(key, onConversationChange);
  sessionGuardHandlers.set(key, onStartNewGuardChange);
  sessionDisabledStates.set(key, Boolean(interactionDisabled));
  useEffect(() => {
    const existing = sessionGuardHandlersList.get(key) ?? [];
    if (!existing.includes(onStartNewGuardChange)) {
      sessionGuardHandlersList.set(key, [...existing, onStartNewGuardChange]);
    }
    return () => {
      const currentList = sessionGuardHandlersList.get(key) ?? [];
      sessionGuardHandlersList.set(
        key,
        currentList.filter(handler => handler !== onStartNewGuardChange),
      );
    };
  }, [key, onStartNewGuardChange]);
  useEffect(() => {
    if (interactionDisabled) {
      onStartNewGuardChange?.({ blocked: true, isBlocked: () => true, confirm: () => false });
      return;
    }
    onStartNewGuardChange?.({ blocked: false, isBlocked: () => false, confirm: () => true });
    return () => onStartNewGuardChange?.(null);
  }, [interactionDisabled, onStartNewGuardChange]);
  return <p data-session data-conversation={entry.conversation} data-attempt={entry.context?.attemptId} data-agent={agent} data-disabled={interactionDisabled ? "true" : "false"}>本题对话</p>;
} }));
vi.mock("./memory-panel", () => ({ MemoryPanel: () => <div data-memory-panel>记忆管理</div> }));
vi.mock("../planning/review-view", () => ({ ReviewView: () => <div data-review-panel>待确认建议</div> }));
vi.mock("../planning/assistant-proposal-inbox", () => ({ AssistantProposalInbox: () => <div data-proposal-inbox>对话建议</div> }));
vi.mock("../super-agent/super-agent-workspace", () => ({ SuperAgentWorkspace: ({ onStartNewGuardChange }: { onStartNewGuardChange?: (guard: { blocked: boolean; isBlocked: () => boolean; confirm: () => boolean } | null) => void }) => {
  superGuardHandlers.set("agent", onStartNewGuardChange);
  return <div data-super-agent="task">多步编排</div>;
} }));
vi.mock("../imports-text/external-ai-capture-card", () => ({ ExternalAiCaptureCard: () => <div data-import-panel>外部讲解</div> }));
import { assistantEntry } from "./assistant-entry";
import { AgentWorkspace } from "./agent-workspace";
import { ConversationCompanionProvider, ConversationSurface, OriginalConversationSlot } from "./conversation-companion";

const idA = "11111111-1111-4111-8111-111111111111", idB = "22222222-2222-4222-8222-222222222222";
const at = "2026-10-25T15:00:00.000Z";
const anchor = (id: string): StudyContextAnchor => ({ courseId: id, activityId: id, attemptId: id, itemVersionId: id, purpose: "learning_help" });
const turns = (id: string): TurnRecord[] => [{ id, conversationId: id, role: "user", text: "为什么", mode: "hint", status: "complete", citations: [], createdAt: at, contextAnchor: anchor(id) }];
let host: HTMLDivElement, root: Root;
let originalReplaceState: typeof window.history.replaceState;
const replaceStateSpy = vi.fn();
const notifyNav = () => { navListeners.forEach(listener => listener()); };
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks(); reports.clear(); readyHandlers.clear(); startNewHandlers.clear(); agentImportHandlers.clear(); agentSuperHandlers.clear(); superGuardHandlers.clear(); sessionMountCounts.clear(); sessionDisabledStates.clear(); sessionGuardHandlers.clear(); sessionGuardHandlersList.clear(); navListeners.clear(); replaceStateSpy.mockReset();
  originalReplaceState = window.history.replaceState.bind(window.history);
  window.history.replaceState = ((data: unknown, unused: string, url?: string | URL | null) => {
    replaceStateSpy(data, unused, url);
    originalReplaceState(data, unused, url);
    notifyNav();
  }) as typeof window.history.replaceState;
  api.listConversations.mockResolvedValue([{ id: idA, title: "题目A", courseId: idA, updatedAt: at, lastTurnPreview: null }, { id: idB, title: "题目B", courseId: idB, updatedAt: at, lastTurnPreview: null }]);
  api.listTurns.mockImplementation(async id => turns(id));
  window.history.replaceState({}, "", `/opening/agent?conversation=${idA}&attemptId=${idA}&courseId=${idA}`);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.history.replaceState = originalReplaceState;
  vi.restoreAllMocks();
});
const button = (label: string) => Array.from(host.querySelectorAll("button")).find(row => row.textContent?.trim() === label);

it("opens the exact task from history and keeps the identically named chat separate", async () => {
  const runId = "33333333-3333-4333-8333-333333333333";
  const chat = { id: idA, title: "讲讲SVD", courseId: null, updatedAt: at, lastTurnPreview: "原对话" };
  api.listConversations.mockResolvedValue([chat, { ...chat, id: idB, agentRun: { id: runId, status: "completed" } }]);
  window.history.replaceState({}, "", "/opening/agent");
  await act(async () => root.render(<AgentWorkspace />));
  expect(button("讲讲SVD任务已完成")).toBeDefined();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="快捷命令"]')!.click());
  const task = [...host.querySelectorAll<HTMLButtonElement>('[data-command-palette] button')].find(item => item.textContent === "讲讲SVD任务已完成");
  expect(task).toBeDefined();
  await act(async () => task!.click());
  expect(new URLSearchParams(window.location.search).get("run")).toBe(runId);
  expect(host.querySelector("[data-super-agent=task]")).not.toBeNull();
  expect(api.listTurns).not.toHaveBeenCalled();
  await act(async () => button("讲讲SVD原对话")!.click());
  const params = new URLSearchParams(window.location.search);
  expect(params.has("run")).toBe(false);
  expect(params.get("conversation")).toBe(idA);
  expect(host.querySelector("[data-session]")?.getAttribute("data-conversation")).toBe(idA);
  expect(host.querySelector("[data-session]")?.getAttribute("data-attempt")).toBe(idA);
  expect(host.querySelector("[data-super-agent=task]")).toBeNull();
});

it("switches the unified workspace mode and syncs the URL without a second chat composer", async () => {
  window.history.replaceState({}, "", "/opening/agent");
  await act(async () => root.render(<AgentWorkspace />));
  const superButton = button("派任务")!;
  await act(async () => superButton.click());
  expect(new URLSearchParams(window.location.search).get("mode")).toBe("super");
  expect(host.querySelectorAll("[data-super-agent=task]")).toHaveLength(1);
  expect(host.querySelectorAll("textarea")).toHaveLength(0);
  const chatButton = button("对话")!;
  await act(async () => chatButton.click());
  expect(new URLSearchParams(window.location.search).has("mode")).toBe(false);
  expect(host.querySelector("[data-ordinary]")).not.toBeNull();
});

it("preserves the Super-Agent guard across companion unmount and confirms before returning to chat", async () => {
  window.history.replaceState({}, "", "/opening/agent");
  await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace /></ConversationCompanionProvider>));
  await act(async () => button("派任务")!.click());
  const confirm = vi.fn(() => true);
  const guard = { blocked: false, isBlocked: () => false, confirm };
  await act(async () => superGuardHandlers.get("agent")?.(guard));
  await act(async () => button("对话")!.click());
  expect(confirm).toHaveBeenCalledOnce();
  expect(new URLSearchParams(window.location.search).get("mode")).toBeNull();
});

it("clears both mode and run when returning to chat", async () => {
  window.history.replaceState({}, "", `/opening/agent?mode=super&run=${idA}`);
  await act(async () => root.render(<AgentWorkspace initialMode="super" initialRunId={idA} />));
  await act(async () => button("对话")!.click());
  const params = new URLSearchParams(window.location.search);
  expect(params.has("mode")).toBe(false);
  expect(params.has("run")).toBe(false);
});

it("keeps the visible heading and new-chat context-none link in the unified top bar", async () => {
  window.history.replaceState({}, "", "/opening/agent");
  await act(async () => root.render(<AgentWorkspace />));
  expect(host.querySelector("h1")?.textContent).toBe("AI 助手");
  expect(host.querySelector<HTMLAnchorElement>('a[href="/opening/agent?context=none"]')?.textContent).toContain("新对话");
});

it("forwards live starter actions through the hosted conversation portal", async () => {
  await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace /></ConversationCompanionProvider>));
  await act(async () => agentImportHandlers.get("ordinary")?.());
  expect(new URLSearchParams(window.location.search).get("tab")).toBe("import");
  await act(async () => agentSuperHandlers.get("ordinary")?.());
  expect(new URLSearchParams(window.location.search).get("mode")).toBe("super");
});

it("forwards the latest starter callbacks after the hosted surface rerenders", async () => {
  const firstImport = vi.fn();
  const firstSuper = vi.fn();
  const latestImport = vi.fn();
  const latestSuper = vi.fn();
  function Harness({ revision }: { revision: number }) {
    return (
      <ConversationCompanionProvider>
        <ConversationSurface
          agent
          startFresh
          onAgentOpenImport={revision === 0 ? firstImport : latestImport}
          onAgentSwitchSuper={revision === 0 ? firstSuper : latestSuper}
        />
      </ConversationCompanionProvider>
    );
  }
  await act(async () => root.render(<Harness revision={0} />));
  await act(async () => root.render(<Harness revision={1} />));
  await act(async () => agentImportHandlers.get("ordinary")?.());
  await act(async () => agentSuperHandlers.get("ordinary")?.());
  expect(firstImport).not.toHaveBeenCalled();
  expect(firstSuper).not.toHaveBeenCalled();
  expect(latestImport).toHaveBeenCalledOnce();
  expect(latestSuper).toHaveBeenCalledOnce();
});

it("restores the same strict conversation from owned turns even when the URL has no context", async () => {
  await act(async () => root.render(<AgentWorkspace initialConversationId={idA} />));
  expect(host.querySelector("[data-session]")?.getAttribute("data-conversation")).toBe(idA);
  expect(host.querySelector("[data-session]")?.getAttribute("data-attempt")).toBe(idA);
  expect(host.querySelector("[data-session]")?.getAttribute("data-agent")).toBe("true");
  expect(host.querySelector("[data-ordinary]")).toBeNull();
});

it("blocks a conflicting requested question instead of opening an ordinary sendable conversation", async () => {
  await act(async () => root.render(<AgentWorkspace initialConversationId={idA} initialContext={{ attemptId: idB }} />));
  expect(host.querySelector("[data-session]")).toBeNull();
  expect(host.querySelector("[data-ordinary]")).toBeNull();
  expect(host.textContent).toContain("不一致");
});

it("opens mixed anchored and unanchored legacy history in ordinary mode without URL anchor, while still blocking explicit anchor requests", async () => {
  const mixedTurns: TurnRecord[] = [
    { id: idA, conversationId: idA, role: "user", text: "资料问题", mode: "hint", status: "complete", citations: [], createdAt: at, contextAnchor: { courseId: idA, sourceId: idA, sourceVersion: 1, purpose: "material_read" } },
    { id: idB, conversationId: idA, role: "user", text: "后续普通追问", mode: "hint", status: "complete", citations: [], createdAt: at },
  ];
  api.listTurns.mockResolvedValue(mixedTurns);
  window.history.replaceState({}, "", `/opening/agent?conversation=${idA}`);

  await act(async () => root.render(<AgentWorkspace initialConversationId={idA} />));
  const session = host.querySelector("[data-session]");
  expect(session?.getAttribute("data-conversation")).toBe(idA);
  expect(session?.getAttribute("data-attempt")).toBeNull();
  expect(host.textContent).not.toContain("不一致");

  await act(async () => root.render(<AgentWorkspace key="explicit-anchor" initialConversationId={idA} initialContext={{ courseId: idA, sourceId: idA, sourceVersion: 1 }} />));
  expect(host.querySelector("[data-session]")).toBeNull();
  expect(host.querySelector("[data-ordinary]")).toBeNull();
  expect(host.textContent).toContain("不一致");
});

it("blocks failed context reads until a successful explicit reread", async () => {
  api.listTurns.mockRejectedValueOnce(new Error("历史暂不可读"));
  await act(async () => root.render(<AgentWorkspace initialConversationId={idA} />));
  expect(host.querySelector("[data-ordinary]")).toBeNull();
  expect(host.querySelector("[data-session]")).toBeNull();
  expect(host.textContent).toContain("历史暂不可读");
  await act(async () => button("重新读取")!.click());
  expect(host.querySelector("[data-session]")?.getAttribute("data-attempt")).toBe(idA);
});

it("isolates a late context read after switching questions and clears the old context query", async () => {
  let finishA!: (value: TurnRecord[]) => void;
  api.listTurns.mockImplementationOnce(() => new Promise(resolve => { finishA = resolve; }));
  await act(async () => root.render(<AgentWorkspace initialConversationId={idA} initialContext={{ attemptId: idA }} />));
  expect(host.querySelector("[data-session]")).toBeNull();
  await act(async () => button("题目B")!.click());
  expect(host.querySelector("[data-session]")?.getAttribute("data-attempt")).toBe(idB);
  expect(new URLSearchParams(window.location.search).has("attemptId")).toBe(false);
  await act(async () => finishA(turns(idA)));
  expect(host.querySelector("[data-session]")?.getAttribute("data-attempt")).toBe(idB);
  expect(new URLSearchParams(window.location.search).get("conversation")).toBe(idB);
});

it("ignores a departed session identity callback and starts a clean new conversation", async () => {
  await act(async () => root.render(<AgentWorkspace initialConversationId={idA} initialContext={{ attemptId: idA }} />));
  const lateA = reports.get(idA);
  await act(async () => button("题目B")!.click());
  await act(async () => lateA?.(idA));
  expect(new URLSearchParams(window.location.search).get("conversation")).toBe(idB);
  await act(async () => host.querySelector<HTMLAnchorElement>('a[data-agent-topbar-new]')!.click());
  expect(window.location.search).toBe("?context=none");
  expect(host.querySelector("[data-session]")).toBeNull();
  expect(host.querySelector("[data-ordinary]")).not.toBeNull();
});

it("opens and closes the mobile conversation drawer with modal focus management", async () => {
  await act(async () => root.render(<AgentWorkspace />));
  const openTrigger = host.querySelector<HTMLButtonElement>('[aria-label="打开会话列表"]')!;
  expect(openTrigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await act(async () => openTrigger.click());
  expect(openTrigger.getAttribute("aria-expanded")).toBe("true");
  const drawer = document.querySelector<HTMLElement>('[role="dialog"]');
  expect(drawer?.getAttribute("aria-modal")).toBe("true");
  expect(drawer?.contains(document.activeElement)).toBe(true);

  await act(async () => drawer!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(openTrigger.getAttribute("aria-expanded")).toBe("false");
  await vi.waitFor(() => expect(document.activeElement).toBe(openTrigger));

  await act(async () => openTrigger.click());
  const activeDrawer = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const drawerConversation = Array.from(activeDrawer.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent?.trim() === "题目B")!;
  await act(async () => drawerConversation.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.querySelector("[data-session]")?.getAttribute("data-conversation")).toBe(idB);
});

it("derives the suggestions and memory right panel from query params including removal on navigation", async () => {
  window.history.replaceState({}, "", "/opening/agent?panel=suggestions&tab=memory");
  await act(async () => root.render(<AgentWorkspace />));
  expect(host.querySelector("#agent-suggestions-panel")).not.toBeNull();
  expect(host.querySelector("[data-memory-panel]")).not.toBeNull();
  expect(host.querySelector("[data-review-panel]")).toBeNull();

  const suggestionsTab = Array.from(host.querySelectorAll<HTMLButtonElement>('#agent-suggestions-panel [role="tab"]')).find(el => el.textContent === "AI 建议")!;
  replaceStateSpy.mockClear();
  await act(async () => suggestionsTab.click());
  expect(replaceStateSpy).toHaveBeenLastCalledWith(null, "", "/opening/agent?panel=suggestions");
  expect(host.querySelector("[data-review-panel]")).not.toBeNull();
  expect(host.querySelector("[data-proposal-inbox]")).not.toBeNull();
  expect(new URLSearchParams(window.location.search).get("panel")).toBe("suggestions");
  expect(new URLSearchParams(window.location.search).has("tab")).toBe(false);

  // Navigating back or clicking 自由探索 removes ?panel=suggestions and must close the panel.
  await act(async () => window.history.replaceState({}, "", "/opening/agent"));
  expect(host.querySelector("#agent-suggestions-panel")).toBeNull();

  const history = host.querySelector<HTMLButtonElement>('[aria-label="展开会话列表"]')!;
  expect(history.getAttribute("aria-expanded")).toBe("false");
  await act(async () => history.click());
  expect(history.getAttribute("aria-expanded")).toBe("true");
  const desktopSuggestionsTrigger = host.querySelector<HTMLButtonElement>('[aria-controls="agent-suggestions-panel"]')!;
  await act(async () => desktopSuggestionsTrigger.click());
  expect(host.querySelector("#agent-suggestions-panel")).not.toBeNull();
  expect(new URLSearchParams(window.location.search).get("panel")).toBe("suggestions");

  const closeDesktopPanel = host.querySelector<HTMLButtonElement>('[aria-label="关闭建议与记忆"]')!;
  closeDesktopPanel.focus();
  await act(async () => closeDesktopPanel.click());
  expect(host.querySelector("#agent-suggestions-panel")).toBeNull();
  expect(new URLSearchParams(window.location.search).has("panel")).toBe(false);
  expect(document.activeElement).toBe(desktopSuggestionsTrigger);

  // When the desktop left rail is collapsed (inert), closing the desktop panel restores focus to the visible expand button instead of body.
  await act(async () => desktopSuggestionsTrigger.click());
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="收起会话列表"]')!.click());
  const expandRailBtn = host.querySelector<HTMLButtonElement>('[aria-label="展开会话列表"]')!;
  const closeDesktopPanelCollapsed = host.querySelector<HTMLButtonElement>('[aria-label="关闭建议与记忆"]')!;
  closeDesktopPanelCollapsed.focus();
  await act(async () => closeDesktopPanelCollapsed.click());
  expect(host.querySelector("#agent-suggestions-panel")).toBeNull();
  expect(document.activeElement).toBe(expandRailBtn);
});

it("wires AI suggestions and memory tabs with tabpanel semantics and ArrowLeft/ArrowRight keyboard switching", async () => {
  window.history.replaceState({}, "", "/opening/agent?panel=suggestions");
  await act(async () => root.render(<AgentWorkspace />));

  const tablist = host.querySelector<HTMLElement>('#agent-suggestions-panel [role="tablist"]')!;
  const suggestionsTab = host.querySelector<HTMLButtonElement>("#agent-tab-suggestions")!;
  const memoryTab = host.querySelector<HTMLButtonElement>("#agent-tab-memory")!;
  const suggestionsPanel = host.querySelector<HTMLElement>("#agent-tabpanel-suggestions")!;
  const memoryPanel = host.querySelector<HTMLElement>("#agent-tabpanel-memory")!;

  expect(suggestionsTab.getAttribute("aria-selected")).toBe("true");
  expect(suggestionsTab.getAttribute("aria-controls")).toBe("agent-tabpanel-suggestions");
  expect(suggestionsTab.tabIndex).toBe(0);
  expect(memoryTab.getAttribute("aria-selected")).toBe("false");
  expect(memoryTab.getAttribute("aria-controls")).toBe("agent-tabpanel-memory");
  expect(memoryTab.tabIndex).toBe(-1);
  expect(suggestionsPanel.getAttribute("role")).toBe("tabpanel");
  expect(suggestionsPanel.getAttribute("aria-labelledby")).toBe("agent-tab-suggestions");
  expect(suggestionsPanel.hidden).toBe(false);
  expect(memoryPanel.getAttribute("role")).toBe("tabpanel");
  expect(memoryPanel.getAttribute("aria-labelledby")).toBe("agent-tab-memory");
  expect(memoryPanel.hidden).toBe(true);

  suggestionsTab.focus();
  await act(async () => tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  expect(document.activeElement).toBe(memoryTab);
  expect(memoryTab.getAttribute("aria-selected")).toBe("true");
  expect(memoryPanel.hidden).toBe(false);
  expect(suggestionsPanel.hidden).toBe(true);
  expect(host.querySelector("[data-memory-panel]")).not.toBeNull();

  await act(async () => tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
  expect(document.activeElement).toBe(suggestionsTab);
  expect(suggestionsTab.getAttribute("aria-selected")).toBe("true");
  expect(suggestionsPanel.hidden).toBe(false);
  expect(memoryPanel.hidden).toBe(true);
  expect(host.querySelector("[data-review-panel]")).not.toBeNull();
});

it("clears context=none once a fresh chat saves a conversation id so reload restores it", async () => {
  window.history.replaceState({}, "", "/opening/agent?context=none");
  await act(async () => root.render(<AgentWorkspace />));
  await act(async () => reports.get("ordinary")?.(idA));
  const params = new URLSearchParams(window.location.search);
  expect(params.get("conversation")).toBe(idA);
  expect(params.has("context")).toBe(false);
  expect(assistantEntry(`${window.location.pathname}${window.location.search}`).conversation).toBe(idA);
});

it("opens suggestions and memory in a modal drawer on narrow viewports with Escape close and focus restore", async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = vi.fn(() => ({
    matches: false,
    media: "(min-width: 1280px)",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  try {
    window.history.replaceState({}, "", "/opening/agent");
    await act(async () => root.render(<AgentWorkspace />));
    const trigger = host.querySelectorAll<HTMLButtonElement>('[aria-controls="agent-suggestions-panel"]')[1]!;
    await act(async () => trigger.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.contains(document.activeElement)).toBe(true);
    expect(dialog?.querySelector("#agent-suggestions-panel")).not.toBeNull();
    await act(async () => dialog!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(new URLSearchParams(window.location.search).has("panel")).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

it("closes the mobile conversation drawer when widening past lg", async () => {
  const originalMatchMedia = window.matchMedia;
  const lgListeners = new Set<() => void>();
  let lgMatches = false;
  window.matchMedia = vi.fn((query: string) => ({
    get matches() { return query.includes("1024px") ? lgMatches : false; },
    media: query,
    onchange: null,
    addEventListener: (_event: string, listener: () => void) => { if (query.includes("1024px")) lgListeners.add(listener); },
    removeEventListener: (_event: string, listener: () => void) => { lgListeners.delete(listener); },
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  try {
    await act(async () => root.render(<AgentWorkspace />));
    const openTrigger = host.querySelector<HTMLButtonElement>('[aria-label="打开会话列表"]')!;
    await act(async () => openTrigger.click());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    lgMatches = true;
    await act(async () => { lgListeners.forEach(listener => listener()); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

it("ignores parked session URL updates and syncs agent presentation in both directions between Agent and companion slots", async () => {
  const onLateChange = vi.fn();
  function HostedHarness({ mode }: { mode: "companion" | "agent" | "parked" }) {
    return (
      <ConversationCompanionProvider>
        {mode === "companion" ? <OriginalConversationSlot conversationId={idA} /> : null}
        {mode === "agent" ? <ConversationSurface agent initialConversationId={idA} onConversationChange={onLateChange} /> : null}
      </ConversationCompanionProvider>
    );
  }
  await act(async () => root.render(<HostedHarness mode="companion" />));
  expect(host.querySelector("[data-ordinary]")?.getAttribute("data-agent")).toBe("false");
  await act(async () => root.render(<HostedHarness mode="agent" />));
  expect(host.querySelector("[data-ordinary]")?.getAttribute("data-agent")).toBe("true");
  await act(async () => root.render(<HostedHarness mode="companion" />));
  expect(host.querySelector("[data-ordinary]")?.getAttribute("data-agent")).toBe("false");
  await act(async () => root.render(<HostedHarness mode="parked" />));
  await act(async () => reports.get("ordinary")?.(idA));
  expect(onLateChange).not.toHaveBeenCalled();

  // Also verify Agent-first -> companion clears agent presentation.
  function AgentFirstHarness({ mode }: { mode: "agent" | "companion" }) {
    return (
      <ConversationCompanionProvider>
        {mode === "agent" ? <ConversationSurface agent initialConversationId={idB} /> : <OriginalConversationSlot conversationId={idB} />}
      </ConversationCompanionProvider>
    );
  }
  await act(async () => root.render(<AgentFirstHarness mode="agent" />));
  expect(host.querySelector("[data-ordinary]")?.getAttribute("data-agent")).toBe("true");
  await act(async () => root.render(<AgentFirstHarness mode="companion" />));
  expect(host.querySelector("[data-ordinary]")?.getAttribute("data-agent")).toBe("false");
});

it("resets to a fresh session via the topbar 新对话 callback after saving an initial conversation id while preserving panel params", async () => {
  window.history.replaceState({}, "", "/opening/agent?panel=suggestions&tab=memory");
  await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace /></ConversationCompanionProvider>));
  // Fire both production callbacks so ConversationCompanionProvider records session.conversationId = idA.
  await act(async () => {
    readyHandlers.get("ordinary")?.(idA);
    reports.get("ordinary")?.(idA);
  });
  expect(new URLSearchParams(window.location.search).get("conversation")).toBe(idA);
  // Topbar 新对话 stays wired even after session.conversationId is persisted, resets selection, and keeps panel/tab open.
  const topbarNew = startNewHandlers.get("ordinary");
  expect(topbarNew).toBeTypeOf("function");
  await act(async () => topbarNew?.());
  const afterReset = new URLSearchParams(window.location.search);
  expect(afterReset.has("conversation")).toBe(false);
  expect(afterReset.get("context")).toBe("none");
  expect(afterReset.get("panel")).toBe("suggestions");
  expect(afterReset.get("tab")).toBe("memory");
  await act(async () => {
    readyHandlers.get("ordinary")?.(idB);
    reports.get("ordinary")?.(idB);
  });
  const afterNextSave = new URLSearchParams(window.location.search);
  expect(afterNextSave.get("conversation")).toBe(idB);
  expect(afterNextSave.has("context")).toBe(false);
  expect(afterNextSave.get("panel")).toBe("suggestions");
  expect(afterNextSave.get("tab")).toBe("memory");
});

it("drops out-of-order stale listConversations responses and never remounts an active new conversation", async () => {
  const idNew = "33333333-3333-4333-8333-333333333333";
  let resolveInitialList!: (rows: { id: string; title: string; courseId: string | null; updatedAt: string; lastTurnPreview: string | null }[]) => void;
  api.listConversations
    .mockImplementationOnce(() => new Promise(resolve => { resolveInitialList = resolve; }))
    .mockResolvedValueOnce([
      { id: idNew, title: "新建流式提问", courseId: null, updatedAt: "2026-10-25T16:00:00.000Z", lastTurnPreview: "正在回答" },
      { id: idA, title: "题目A", courseId: idA, updatedAt: at, lastTurnPreview: null },
    ]);

  window.history.replaceState({}, "", "/opening/agent");
  await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace /></ConversationCompanionProvider>));

  const initialOrdinary = host.querySelector("[data-ordinary]");
  expect(initialOrdinary).not.toBeNull();

  // User starts/submits a new conversation before the initial mount listConversations finishes.
  await act(async () => {
    readyHandlers.get("ordinary")?.(idNew);
    reports.get("ordinary")?.(idNew);
  });
  expect(new URLSearchParams(window.location.search).get("conversation")).toBe(idNew);
  // Active streaming surface must NOT be unmounted/remounted into OwnedAgentSession.
  expect(host.querySelector("[data-ordinary]")).toBe(initialOrdinary);
  expect(host.querySelector("[data-session]")).toBeNull();
  expect(host.textContent).toContain("新建流式提问");

  // Stale initial mount listConversations resolves late without idNew; monotonic seq must drop it.
  await act(async () => {
    resolveInitialList([{ id: idA, title: "旧列表快照", courseId: idA, updatedAt: at, lastTurnPreview: null }]);
  });
  expect(new URLSearchParams(window.location.search).get("conversation")).toBe(idNew);
  expect(host.querySelector("[data-ordinary]")).toBe(initialOrdinary);
  expect(host.textContent).toContain("新建流式提问");
  expect(host.textContent).not.toContain("旧列表快照");
});

it("publishes SESSION_STREAM_START/DONE over BroadcastChannel, locks follower composer during stream, and reloads active transcript on completion", async () => {
  window.history.replaceState({}, "", `/opening/agent?conversation=${idA}`);
  const followerHost = document.createElement("div");
  document.body.append(followerHost);
  const followerRoot = createRoot(followerHost);

  try {
    // Mount leader (host/root) and follower (followerHost/followerRoot) on the same conversation idA.
    await act(async () => {
      root.render(<AgentWorkspace initialConversationId={idA} />);
      followerRoot.render(<AgentWorkspace initialConversationId={idA} />);
    });

    expect(host.querySelector("[data-session]")?.getAttribute("data-disabled")).toBe("false");
    expect(followerHost.querySelector("[data-session]")?.getAttribute("data-disabled")).toBe("false");
    expect(followerHost.querySelector("[data-follower-stream-banner]")).toBeNull();
    const listTurnsCallsBefore = api.listTurns.mock.calls.length;
    const listConversationsCallsBefore = api.listConversations.mock.calls.length;

    const receivedEvents: Array<{ type?: string; sessionId?: string }> = [];
    const spyChannel = new BroadcastChannel("aistudy_agent_bus");
    spyChannel.addEventListener("message", event => {
      receivedEvents.push(event.data as { type?: string; sessionId?: string });
    });

    try {
      const [activeLeaderGuard] = sessionGuardHandlersList.get(idA) ?? [];
      expect(activeLeaderGuard).toBeTypeOf("function");
      await act(async () => {
        activeLeaderGuard!({ blocked: true, isBlocked: () => true, confirm: () => false });
      });

      await vi.waitFor(() => {
        expect(receivedEvents).toContainEqual({ type: "SESSION_STREAM_START", sessionId: idA });
        expect(followerHost.querySelector("[data-follower-stream-banner]")).not.toBeNull();
        expect(followerHost.querySelector("[data-session]")?.getAttribute("data-disabled")).toBe("true");
      });

      // Follower's AssistantSession reports blocked:true via useEffect(interactionDisabled),
      // yet follower MUST stay locked and MUST NOT broadcast a second SESSION_STREAM_START.
      expect(receivedEvents.filter(event => event.type === "SESSION_STREAM_START")).toEqual([
        { type: "SESSION_STREAM_START", sessionId: idA },
      ]);
      expect(followerHost.querySelector("[data-follower-stream-banner]")).not.toBeNull();
      expect(followerHost.querySelector("[data-session]")?.getAttribute("data-disabled")).toBe("true");
      expect(host.querySelector("[data-follower-stream-banner]")).toBeNull();
      expect(host.querySelector("[data-session]")?.getAttribute("data-disabled")).toBe("false");

      // Leader finishes streaming (blocked: true -> false) -> broadcasts SESSION_STREAM_DONE.
      await act(async () => {
        activeLeaderGuard!({ blocked: false, isBlocked: () => false, confirm: () => true });
      });

      await vi.waitFor(() => {
        expect(receivedEvents).toContainEqual({ type: "SESSION_STREAM_DONE", sessionId: idA });
        expect(followerHost.querySelector("[data-follower-stream-banner]")).toBeNull();
        expect(followerHost.querySelector("[data-session]")?.getAttribute("data-disabled")).toBe("false");
        expect(api.listConversations.mock.calls.length).toBeGreaterThan(listConversationsCallsBefore);
        expect(api.listTurns.mock.calls.length).toBeGreaterThan(listTurnsCallsBefore);
      });
    } finally {
      spyChannel.close();
    }
  } finally {
    await act(async () => followerRoot.unmount());
    followerHost.remove();
  }
});
