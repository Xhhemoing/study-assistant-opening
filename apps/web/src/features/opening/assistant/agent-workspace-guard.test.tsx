// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UploadTicket } from "@aistudy/contracts";
import { OpeningApiError, type OpeningApi } from "../client/api";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { saveAgentIntake, consumeAgentIntake } from "./agent-intake";

const mockedApi = vi.hoisted(() => ({ current: null as OpeningApi | null }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {} }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("next/link", () => ({
  default: ({ href, onClick, ...props }: ComponentProps<"a">) => (
    <a
      {...props}
      href={href}
      onClick={event => {
        onClick?.(event);
        if (!event.defaultPrevented && href && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          window.history.pushState(window.history.state, "", href);
        }
        event.preventDefault();
      }}
    />
  ),
}));
vi.mock("../client/api", async importOriginal => ({
  ...await importOriginal<typeof import("../client/api")>(),
  createOpeningApi: () => mockedApi.current!,
}));
vi.mock("../capabilities/capabilities-provider", async () => {
  const { CLOSED_CAPABILITIES } = await import("@aistudy/config/public");
  return { useOpeningCapabilities: () => ({ ...CLOSED_CAPABILITIES, systemQuery: true }) };
});
vi.mock("../library/material-organization-client", () => ({
  createMaterialOrganizationClient: () => ({
    read: async () => ({ courses: [], memberships: [] }),
    addToCourse: async () => ({ failed: [] }),
  }),
}));
vi.mock("../inbox/put-private", () => ({
  putPrivateBytes: vi.fn(async () => undefined),
}));
vi.mock("../teaching/learner-state-card", () => ({ LearnerStateCard: () => null }));
vi.mock("../assistant/ai-readiness", async () => {
  const { useEffect } = await import("react");
  return {
    AiReadinessChecklist: ({ onBlockedChange }: { onBlockedChange?: (value: boolean) => void }) => {
      useEffect(() => onBlockedChange?.(false), [onBlockedChange]);
      return null;
    },
  };
});
vi.mock("./proposal-panel", () => ({ ProposalPanel: () => null }));
vi.mock("./use-job-stream", () => ({ useJobStream: () => ({ reply: null, cancel() {} }) }));
vi.mock("./memory-panel", () => ({ MemoryPanel: () => null }));
vi.mock("../planning/review-view", () => ({ ReviewView: () => null }));
vi.mock("../planning/assistant-proposal-inbox", () => ({ AssistantProposalInbox: () => null }));

import { AgentWorkspace } from "./agent-workspace";
import { assistantEntry } from "./assistant-entry";
import { AssistantView } from "./assistant-view";
import { ConversationCompanionProvider, ConversationSurface, OriginalConversationSlot } from "./conversation-companion";
import { WorkspaceLayoutContext } from "../shell/workspace-layout-context";

const conversationId = "11111111-1111-4111-8111-111111111111";
const courseId = "55555555-5555-4555-8555-555555555555";
const jobId = "22222222-2222-4222-8222-222222222222";

let host: HTMLDivElement, root: Root, clearIdentity: () => void;
let seq = 0;
let currentIdentity = { id: "student-guard-1", workspaceId: "workspace" };

function makeApi(submitTurnImpl?: () => Promise<{ jobId: string; turnId: string }>) {
  return {
    listConversations: vi.fn(async () => [{ id: conversationId, title: "线性代数", courseId, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null }]),
    listTeachingActivities: vi.fn(async () => []),
    listTasks: vi.fn(async () => ({ tasks: [] })),
    listSources: vi.fn(async () => []),
    createConversation: vi.fn(async () => ({ id: conversationId, title: "课程对话", courseId })),
    submitTurn: vi.fn(submitTurnImpl ?? (async () => ({ jobId, turnId: jobId }))),
    replyEphemeral: vi.fn(() => new Promise(() => {})),
    beginUpload: vi.fn(() => new Promise(() => {})),
    completeUpload: vi.fn(async (id: string) => ({
      id,
      workspaceId: "workspace",
      name: "lecture.txt",
      mime: "text/plain" as const,
      bytes: 5,
      sha256: "0".repeat(64),
      version: 1,
      uploadState: "uploaded" as const,
      parseState: "ready" as const,
      error: null,
      createdAt: "2026-10-25T15:00:00.000Z",
    })),
    resumeConversation: vi.fn(async () => ({ conversationId, courseId, sourceIds: [], boundedHistory: [], historyTruncated: false })),
    listTurns: vi.fn(async () => []),
    getPendingJob: vi.fn(async () => null),
    getJob: vi.fn(async () => ({ id: jobId, status: "queued", error: null, updatedAt: "2026-10-25T15:00:00.000Z" })),
    cancelJob: vi.fn(),
  } as unknown as OpeningApi;
}

async function edit(text: string) {
  const input = host.querySelector<HTMLTextAreaElement>("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function send() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sessionStorage.clear();
  window.history.replaceState(null, "", `/opening/agent?courseId=${courseId}`);
  currentIdentity = { id: `student-guard-${++seq}`, workspaceId: "workspace" };
  clearIdentity = publishVerifiedSessionIdentity(currentIdentity);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ user: currentIdentity })));
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearIdentity();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("opens a Today question in the real Agent editor exactly once, for its original account", async () => {
  const api = makeApi();
  mockedApi.current = api;
  window.history.replaceState(null, "", "/opening/agent");
  await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace /></ConversationCompanionProvider>));
  await edit("上一段未发送的推导");
  await act(async () => root.render(null));
  const id = saveAgentIntake({ text: "从今日带来的一半推导" })!;
  const release = publishVerifiedSessionIdentity({ ...currentIdentity, id: "other" });
  expect(consumeAgentIntake(id)).toBeNull();
  release();
  clearIdentity = publishVerifiedSessionIdentity(currentIdentity);
  window.history.replaceState(null, "", "/opening/agent?intake=" + id);
  await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace /></ConversationCompanionProvider>));
  expect(host.querySelector<HTMLTextAreaElement>('[aria-label="消息输入"]')?.value).toBe("上一段未发送的推导\n\n从今日带来的一半推导");
  expect(consumeAgentIntake(id)).toBeNull();
  expect(window.location.search).not.toContain("intake");
  expect(api.submitTurn).not.toHaveBeenCalled();
});

it.each([["老师带学", "think_together"], ["自主学习", "hint"]])("submits the last choice for %s with the original course question", async (label, mode) => {
  const api = makeApi(() => new Promise(() => {}));
  mockedApi.current = api;
  await act(async () => root.render(<AgentWorkspace initialContext={{ courseId }} />));
  await edit("矩阵秩的证明思路");
  for (const choice of ["老师带学", "自主学习", label]) {
    await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${choice}"]`)!.click());
  }
  expect(api.submitTurn).not.toHaveBeenCalled();
  await send();
  expect(api.submitTurn).toHaveBeenCalledOnce();
  expect(vi.mocked(api.submitTurn).mock.calls[0]?.[0]).toMatchObject({ mode, text: "矩阵秩的证明思路" });
});

it("blocks mobile toolbar, drawer, and desktop rail New Chat controls during an in-flight bound reply", async () => {
  const api = makeApi(() => new Promise(() => {}));
  mockedApi.current = api;
  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialContext={{ courseId }} />
      </ConversationCompanionProvider>,
    );
  });

  const activeTextarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
  expect(host.textContent).toContain("提问背景：");

  await edit("矩阵秩的证明思路");
  await send();
  expect(api.submitTurn).toHaveBeenCalledOnce();

  // Topbar 新对话 must be disabled and must not unmount the active bound session.
  const mobileNew = host.querySelector<HTMLAnchorElement>('a[data-agent-topbar-new]')!;
  expect(mobileNew.getAttribute("aria-disabled")).toBe("true");
  await act(async () => mobileNew.click());
  expect(host.querySelector("textarea")).toBe(activeTextarea);
  expect(host.textContent).toContain("提问背景：");

  // The single topbar 新对话 action must also stay blocked on desktop.
  const desktopNew = mobileNew;
  expect(desktopNew.getAttribute("aria-disabled")).toBe("true");
  await act(async () => desktopNew.click());
  expect(host.querySelector("textarea")).toBe(activeTextarea);

  // Mobile drawer 新对话 must also stay blocked.
  const openDrawer = host.querySelector<HTMLButtonElement>('[aria-label="打开会话列表"]')!;
  await act(async () => openDrawer.click());
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const drawerNew = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent?.trim() === "新对话")!;
  expect(drawerNew.disabled).toBe(true);
  await act(async () => drawerNew.click());
  expect(host.querySelector("textarea")).toBe(activeTextarea);
  expect(host.textContent).toContain("提问背景：");
});

it("routes topbar 新对话 through draft confirmation when an idle bound session has unsent input", async () => {
  const api = makeApi();
  mockedApi.current = api;
  const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialContext={{ courseId }} />
      </ConversationCompanionProvider>,
    );
  });

  await edit("尚未发出的课程追问");
  const mobileNew = host.querySelector<HTMLAnchorElement>('a[data-agent-topbar-new]')!;
  expect(mobileNew.getAttribute("aria-disabled")).toBe("false");

  // Declining confirmation preserves the bound session and draft.
  await act(async () => mobileNew.click());
  expect(confirmSpy).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("提问背景：");
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("尚未发出的课程追问");

  // Accepting confirmation starts a fresh ordinary chat.
  await act(async () => mobileNew.click());
  expect(confirmSpy).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain("提问背景：");
});

it("blocks desktop rail and mobile drawer conversation switches while pinned-source verification awaits listSources and releases on validation failure", async () => {
  const sourceId = "44444444-4444-4444-8444-444444444444";
  const readySource = { id: sourceId, name: "矩阵讲义", mime: "application/pdf", version: 1, uploadState: "uploaded", parseState: "ready" };
  let finishVerify!: (sources: typeof readySource[]) => void;
  const api = makeApi();
  vi.mocked(api.listSources)
    .mockResolvedValueOnce([readySource] as never)
    .mockImplementationOnce(() => new Promise(resolve => { finishVerify = resolve as typeof finishVerify; }) as never);
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?sourceId=${sourceId}&sourceVersion=1`);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialContext={{ sourceId, sourceVersion: 1 }} />
      </ConversationCompanionProvider>,
    );
  });

  const activeTextarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
  expect(host.textContent).toContain("提问背景：");

  await edit("第 2 页的矩阵分解怎么推？");
  await send();
  expect(api.listSources).toHaveBeenCalledTimes(2);
  expect(api.submitTurn).not.toHaveBeenCalled();

  // Desktop rail conversation switcher must stay disabled and preserve the pinned-source editor.
  const desktopRow = Array.from(host.querySelectorAll<HTMLButtonElement>("section nav button")).find(el => el.textContent?.includes("线性代数"))!;
  expect(desktopRow.disabled).toBe(true);
  await act(async () => desktopRow.click());
  expect(host.querySelector("textarea")).toBe(activeTextarea);
  expect(new URLSearchParams(window.location.search).has("conversation")).toBe(false);

  // Mobile drawer conversation switcher must also stay disabled and preserve the pinned-source editor.
  const openDrawer = host.querySelector<HTMLButtonElement>('[aria-label="打开会话列表"]')!;
  await act(async () => openDrawer.click());
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const drawerRow = Array.from(dialog.querySelectorAll<HTMLButtonElement>("nav button")).find(el => el.textContent?.includes("线性代数"))!;
  expect(drawerRow.disabled).toBe(true);
  await act(async () => drawerRow.click());
  expect(host.querySelector("textarea")).toBe(activeTextarea);
  expect(new URLSearchParams(window.location.search).has("conversation")).toBe(false);

  // Validation failure (stale pinned source version) must release the guard without calling submitTurn.
  await act(async () => finishVerify([{ ...readySource, version: 2 }]));
  expect(api.submitTurn).not.toHaveBeenCalled();
  expect(desktopRow.disabled).toBe(false);
  expect(drawerRow.disabled).toBe(false);
});

it("keeps saved drafts in their own conversation after reopening the Agent and starting a fresh chat", async () => {
  const api = makeApi();
  mockedApi.current = api;
  Object.assign(api, { listTurns: async () => [1, 2].flatMap(i =>
    ["user", "assistant"].map(role => ({ id: role+i, role, conversationId, status: "complete", mode: "hint",
      text: role === "user" ? "解释第"+i+"步" : "**正交投影** 的第"+i+"种解释", citations: [], createdAt: "2026-10-21T10:00:00Z" })),
  ) });
  const reopen = async (id: string) => {
    window.history.replaceState(null, "", "/opening/agent?conversation=" + id);
    await act(async () => root.render(null));
    await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace initialConversationId={id} /></ConversationCompanionProvider>));
  };
  const value = () => host.querySelector<HTMLTextAreaElement>("[data-agent-workspace] textarea")!.value;
  await reopen(conversationId);
  await edit("第三行为什么可以换序？");
  await act(async () => host.querySelector<HTMLAnchorElement>("[data-agent-topbar-new]")!.click());
  expect(window.location.pathname + window.location.search).toBe("/opening/agent?context=none");
  expect(value()).toBe("");
  await reopen(conversationId);
  expect(value()).toBe("第三行为什么可以换序？");
  await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('[aria-label="更多操作"]')).at(-1)!.click());
  await act(async () => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(b => b.textContent === "对话脉络图")!.click());
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="回看原回答，第 2 问 · 正交投影"]')!.click());
  expect(document.activeElement?.closest("li")?.textContent).toContain("第2种解释");
  expect(value()).toBe("第三行为什么可以换序？");
  expect(api.submitTurn).not.toHaveBeenCalled();
});

it.each([false, true])("opens one explicit fresh conversation with or without saved history (empty=%s)", async empty => {
  const api = makeApi();
  if (empty) vi.mocked(api.listConversations).mockResolvedValue([]);
  mockedApi.current = api;
  window.history.replaceState(null, "", "/opening/agent");
  await act(async () => root.render(<ConversationCompanionProvider><AgentWorkspace /></ConversationCompanionProvider>));
  const actions = host.querySelectorAll<HTMLAnchorElement>("a[data-agent-topbar-new]");
  expect(actions).toHaveLength(1);
  const href = actions[0]!.getAttribute("href")!;
  expect(href).toBe("/opening/agent?context=none");
  expect(assistantEntry(href)).toMatchObject({ fresh: true, conversation: null });
  expect(assistantEntry(href).context).toBeUndefined();
  await act(async () => actions[0]!.click());
  expect(window.location.pathname + window.location.search).toBe(href);
  expect(host.querySelector<HTMLTextAreaElement>("[data-conversation-surface] textarea")?.value).toBe("");
});

it("confirms before discarding an unsent draft in an unsaved ordinary Agent chat from the topbar or conversation drawer", async () => {
  const api = makeApi();
  mockedApi.current = api;
  window.history.replaceState(null, "", "/opening/agent");
  const confirmSpy = vi.spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace />
      </ConversationCompanionProvider>,
    );
  });

  const activeTextarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
  await edit("尚未发送的普通问题");
  expect(Object.values(sessionStorage).some(value => String(value).includes("尚未发送的普通问题"))).toBe(true);

  expect(host.querySelectorAll("a[data-agent-topbar-new]")).toHaveLength(1);
  expect(host.querySelector('[data-conversation-surface] [aria-label="新对话"]')).toBeNull();
  // Declining confirmation in the visible header preserves the editor and the stored draft.
  const headerNew = host.querySelector<HTMLAnchorElement>("a[data-agent-topbar-new]")!;
  await act(async () => headerNew.click());
  expect(confirmSpy).toHaveBeenCalledTimes(1);
  expect(host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')).toBe(activeTextarea);
  expect(activeTextarea.value).toBe("尚未发送的普通问题");
  expect(Object.values(sessionStorage).some(value => String(value).includes("尚未发送的普通问题"))).toBe(true);

  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="打开会话列表"]')!.click());
  const drawer = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const newFromDrawer = Array.from(drawer.querySelectorAll("button")).find(button => button.textContent?.trim() === "新对话")!;
  await act(async () => newFromDrawer.click());
  expect(confirmSpy).toHaveBeenCalledTimes(2);
  expect(host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')).toBe(activeTextarea);
  expect(activeTextarea.value).toBe("尚未发送的普通问题");

  // Accepting confirmation clears the stored draft and opens a fresh empty editor.
  await act(async () => headerNew.click());
  expect(confirmSpy).toHaveBeenCalledTimes(3);
  const nextTextarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  expect(nextTextarea).not.toBe(activeTextarea);
  expect(nextTextarea.value).toBe("");
  expect(host.querySelectorAll('[data-conversation-parking] textarea')).toHaveLength(0);
});

it("confirms when an unsaved saved-mode draft exists after switching to empty ephemeral mode and releases discarded idle editors", async () => {
  const api = makeApi();
  mockedApi.current = api;
  window.history.replaceState(null, "", "/opening/agent");
  const confirmSpy = vi.spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace />
      </ConversationCompanionProvider>,
    );
  });

  const activeTextarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  await edit("保存模式下的未发送草稿");
  const privacySelect = host.querySelector<HTMLSelectElement>('select[aria-label="隐私模式"]')!;
  await act(async () => {
    privacySelect.value = "ephemeral";
    privacySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')?.value).toBe("");

  // Declining confirmation preserves the saved-branch draft even while ephemeral editor is empty.
  const headerNew = host.querySelector<HTMLAnchorElement>("a[data-agent-topbar-new]")!;
  await act(async () => headerNew.click());
  expect(confirmSpy).toHaveBeenCalledTimes(1);
  expect(host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')).toBe(activeTextarea);
  expect(Object.values(sessionStorage).some(value => String(value).includes("保存模式下的未发送草稿"))).toBe(true);

  // Accepting clears storage and releases the discarded idle session instead of leaking a parked editor.
  await act(async () => headerNew.click());
  expect(confirmSpy).toHaveBeenCalledTimes(2);
  expect(host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')).not.toBe(activeTextarea);
  expect(Object.values(sessionStorage).some(value => String(value).includes("保存模式下的未发送草稿"))).toBe(false);
  expect(host.querySelectorAll('[data-conversation-parking] textarea')).toHaveLength(0);
});

it("confirms before switching history from an unsaved ephemeral draft and releases the discarded session", async () => {
  const api = makeApi();
  mockedApi.current = api;
  window.history.replaceState(null, "", "/opening/agent");
  const confirmSpy = vi.spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace />
      </ConversationCompanionProvider>,
    );
  });

  const privacySelect = host.querySelector<HTMLSelectElement>('select[aria-label="隐私模式"]')!;
  await act(async () => {
    privacySelect.value = "ephemeral";
    privacySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const activeTextarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  await edit("临时模式下的未发送草稿");

  const historyRow = Array.from(host.querySelectorAll<HTMLButtonElement>("section nav button")).find(el => el.textContent?.includes("线性代数"))!;
  await act(async () => historyRow.click());
  expect(confirmSpy).toHaveBeenCalledTimes(1);
  expect(host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')).toBe(activeTextarea);
  expect(activeTextarea.value).toBe("临时模式下的未发送草稿");
  expect(new URLSearchParams(window.location.search).has("conversation")).toBe(false);

  await act(async () => historyRow.click());
  expect(confirmSpy).toHaveBeenCalledTimes(2);
  expect(new URLSearchParams(window.location.search).get("conversation")).toBe(conversationId);
  expect(host.querySelectorAll('[data-conversation-parking] textarea')).toHaveLength(0);
});

it("preserves pending Stop state when moving a streaming ephemeral conversation from Agent to OriginalConversationSlot", async () => {
  const api = makeApi();
  vi.mocked(api.resumeConversation).mockResolvedValue({ conversationId, courseId: null, sourceIds: [], boundedHistory: [], historyTruncated: false });
  mockedApi.current = api;

  function Route({ mode }: { mode: "agent" | "companion" }) {
    return (
      <ConversationCompanionProvider>
        {mode === "agent"
          ? <ConversationSurface api={api} agent resumeBoundConversation initialConversationId={conversationId} />
          : <OriginalConversationSlot conversationId={conversationId} />}
      </ConversationCompanionProvider>
    );
  }

  await act(async () => root.render(<Route mode="agent" />));
  const privacySelect = host.querySelector<HTMLSelectElement>('select[aria-label="隐私模式"]')!;
  await act(async () => {
    privacySelect.value = "ephemeral";
    privacySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await edit("临时追问流式回答");
  await send();
  expect(api.replyEphemeral).toHaveBeenCalledOnce();
  expect(host.querySelector('[aria-label="停止回答"]')).not.toBeNull();

  await act(async () => root.render(<Route mode="companion" />));
  expect(host.querySelector('[aria-label="停止回答"]')).not.toBeNull();
  expect(api.resumeConversation).toHaveBeenCalledOnce();
});

it("keeps Stop active and abortable across changed, unknown, and active refreshes during a local ephemeral stream, then resumes saved-job polling", async () => {
  const api = makeApi();
  const otherSavedJobId = "33333333-3333-4333-8333-333333333333";
  const unknownJob = { id: jobId, status: "outcome_unknown" as const, error: null, updatedAt: "2026-10-25T15:00:00.000Z" };
  const activeSavedJob = { id: otherSavedJobId, status: "running" as const, error: null, updatedAt: "2026-10-25T15:00:01.000Z" };
  let ephemeralSignal: AbortSignal | undefined;
  vi.mocked(api.resumeConversation).mockResolvedValue({ conversationId, courseId: null, sourceIds: [], boundedHistory: [], historyTruncated: false });
  vi.mocked(api.replyEphemeral).mockImplementation((_input, signal) => {
    ephemeralSignal = signal;
    return new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
    });
  });
  vi.mocked(api.getPendingJob)
    .mockResolvedValueOnce(null)
    // Refresh 1 -> discovery.kind === "changed" (unknown job disappears before confirmation)
    .mockResolvedValueOnce(unknownJob)
    .mockResolvedValueOnce(null)
    // Refresh 2 -> discovered.kind === "unknown" (same unknown job confirmed)
    .mockResolvedValueOnce(unknownJob)
    .mockResolvedValueOnce(unknownJob)
    // Refresh 3 -> discovered.kind === "active" (another tab's saved job is running)
    .mockResolvedValueOnce(activeSavedJob);
  vi.mocked(api.getJob).mockResolvedValue({ id: otherSavedJobId, status: "running", error: null, updatedAt: "2026-10-25T15:00:02.000Z" });
  mockedApi.current = api;

  function Harness({ resumeVersion }: { resumeVersion: number }) {
    return <AssistantView api={api} agent initialConversationId={conversationId} implicitResumeVersion={resumeVersion} />;
  }

  await act(async () => root.render(<Harness resumeVersion={0} />));
  const privacySelect = host.querySelector<HTMLSelectElement>('select[aria-label="隐私模式"]')!;
  await act(async () => {
    privacySelect.value = "ephemeral";
    privacySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await edit("临时流式回答期间刷新");
  await send();
  expect(api.replyEphemeral).toHaveBeenCalledOnce();
  expect(ephemeralSignal?.aborted).toBe(false);
  expect(host.querySelector('[aria-label="停止回答"]')).not.toBeNull();

  // Refresh 1 -> discovery.kind === "changed" keeps Stop active.
  await act(async () => root.render(<Harness resumeVersion={1} />));
  await vi.waitFor(() => expect(api.getPendingJob).toHaveBeenCalledTimes(3));
  const reloadBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(btn => btn.textContent?.trim() === "重新读取对话");
  expect(reloadBtn).not.toBeUndefined();
  expect(host.querySelector('[aria-label="停止回答"]')).not.toBeNull();
  expect(ephemeralSignal?.aborted).toBe(false);

  // Refresh 2 -> discovered.kind === "unknown" keeps Stop active.
  await act(async () => reloadBtn!.click());
  await vi.waitFor(() => expect(api.getPendingJob).toHaveBeenCalledTimes(5));
  expect(host.querySelector('[aria-label="停止回答"]')).not.toBeNull();
  expect(ephemeralSignal?.aborted).toBe(false);

  // Refresh 3 -> discovered.kind === "active" defers adoption while the local ephemeral reply runs.
  await act(async () => root.render(<Harness resumeVersion={2} />));
  await vi.waitFor(() => expect(api.getPendingJob).toHaveBeenCalledTimes(6));
  const stopBtn = host.querySelector<HTMLButtonElement>('[aria-label="停止回答"]');
  expect(stopBtn).not.toBeNull();
  expect(ephemeralSignal?.aborted).toBe(false);
  expect(api.getJob).not.toHaveBeenCalled();

  // Clicking Stop aborts ONLY the local ephemeral request (never cancels the other tab's saved job)
  // and resumes polling the deferred saved job.
  await act(async () => stopBtn!.click());
  expect(ephemeralSignal?.aborted).toBe(true);
  expect(api.cancelJob).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(api.getJob).toHaveBeenCalledWith(otherSavedJobId, expect.anything()));
});

it("resets localEphemeralInFlight after a rejected ephemeral reply so subsequent refreshes and saved submits adopt active saved jobs", async () => {
  const api = makeApi();
  const otherSavedJobId = "44444444-4444-4444-8444-444444444444";
  const activeSavedJob = { id: otherSavedJobId, status: "running" as const, error: null, updatedAt: "2026-10-25T15:00:05.000Z" };
  vi.mocked(api.resumeConversation).mockResolvedValue({ conversationId, courseId: null, sourceIds: [], boundedHistory: [], historyTruncated: false });
  vi.mocked(api.replyEphemeral).mockRejectedValueOnce(new Error("temporary network failure"));
  vi.mocked(api.getPendingJob)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(activeSavedJob);
  vi.mocked(api.getJob).mockResolvedValue(activeSavedJob);
  mockedApi.current = api;

  function Harness({ resumeVersion }: { resumeVersion: number }) {
    return <AssistantView api={api} agent initialConversationId={conversationId} implicitResumeVersion={resumeVersion} />;
  }

  await act(async () => root.render(<Harness resumeVersion={0} />));
  const privacySelect = host.querySelector<HTMLSelectElement>('select[aria-label="隐私模式"]')!;
  await act(async () => {
    privacySelect.value = "ephemeral";
    privacySelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await edit("网络报错的临时问题");
  await send();
  expect(api.replyEphemeral).toHaveBeenCalledOnce();
  expect(host.querySelector('[aria-label="停止回答"]')).toBeNull();

  // After the ephemeral reply rejects, a refresh returning another tab's active saved job
  // must immediately adopt it (show Stop and start polling api.getJob) rather than deferring it.
  await act(async () => root.render(<Harness resumeVersion={1} />));
  await vi.waitFor(() => expect(api.getJob).toHaveBeenCalledWith(otherSavedJobId, expect.anything()));
  expect(host.querySelector('[aria-label="停止回答"]')).not.toBeNull();
});

it("refreshes a reopened parked saved conversation (A -> B -> A) to pick up another tab's active job, start polling, and show Stop", async () => {
  const convA = conversationId;
  const convB = "66666666-6666-4666-8666-666666666666";
  const remoteJobA = "77777777-7777-4777-8777-777777777777";
  let aHasRemoteJob = false;
  const api = makeApi();
  vi.mocked(api.listConversations).mockResolvedValue([
    { id: convA, title: "对话A", courseId: null, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null },
    { id: convB, title: "对话B", courseId: null, updatedAt: "2026-10-25T15:01:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(api.resumeConversation).mockImplementation(async (id: string) => ({
    conversationId: id,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  }));
  vi.mocked(api.getPendingJob).mockImplementation(async (id: string) => {
    if (id === convA && aHasRemoteJob) {
      return { id: remoteJobA, status: "running", error: null, updatedAt: "2026-10-25T15:02:00.000Z" };
    }
    return null;
  });
  vi.mocked(api.getJob).mockResolvedValue({
    id: remoteJobA,
    status: "running",
    error: null,
    updatedAt: "2026-10-25T15:02:01.000Z",
  });
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?conversation=${convA}`);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialConversationId={convA} />
      </ConversationCompanionProvider>,
    );
  });

  // A starts idle with no Stop button.
  expect(host.querySelector('[data-conversation-surface] [aria-label="停止回答"]')).toBeNull();
  const findHistoryButton = (label: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>("section nav button")).find(el => el.textContent?.includes(label))!;

  // Switch A -> B so A is parked while idle.
  await act(async () => findHistoryButton("对话B").click());
  await vi.waitFor(() => expect(new URLSearchParams(window.location.search).get("conversation")).toBe(convB));

  // Another tab starts a saved reply on A while the user is viewing B.
  aHasRemoteJob = true;

  // Switch B -> A: reusing A's mounted editor must still refresh, start polling remoteJobA, and show Stop.
  await act(async () => findHistoryButton("对话A").click());
  await vi.waitFor(() => expect(api.getJob).toHaveBeenCalledWith(remoteJobA, expect.anything()));
  expect(host.querySelector('[data-conversation-surface] [aria-label="停止回答"]')).not.toBeNull();
});

it("preserves pending Stop across A -> B -> A while A's local saved submitTurn is still awaiting acknowledgement", async () => {
  const convA = conversationId;
  const convB = "66666666-6666-4666-8666-666666666667";
  const submittedJobId = "77777777-7777-4777-8777-777777777778";
  let resolveSubmit!: (value: { jobId: string; turnId: string }) => void;
  const api = makeApi(() => new Promise(resolve => { resolveSubmit = resolve; }));
  vi.mocked(api.listConversations).mockResolvedValue([
    { id: convA, title: "对话A", courseId: null, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null },
    { id: convB, title: "对话B", courseId: null, updatedAt: "2026-10-25T15:01:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(api.resumeConversation).mockImplementation(async (id: string) => ({
    conversationId: id,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  }));
  vi.mocked(api.getPendingJob).mockResolvedValue(null);
  vi.mocked(api.cancelJob).mockResolvedValue({
    id: submittedJobId,
    status: "cancelled",
    error: null,
    updatedAt: "2026-10-25T15:03:00.000Z",
  });
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?conversation=${convA}`);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialConversationId={convA} />
      </ConversationCompanionProvider>,
    );
  });

  // Send a saved turn in A and hold submitTurn unresolved before the server registers the job.
  await edit("保存发送中的问题");
  await send();
  expect(api.submitTurn).toHaveBeenCalledOnce();
  expect(host.querySelector('[data-conversation-surface] [aria-label="停止回答"]')).not.toBeNull();

  const findHistoryButton = (label: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>("section nav button")).find(el => el.textContent?.includes(label))!;

  // Switch A -> B -> A while submitTurn is still in flight and getPendingJob(A) returns null.
  await act(async () => findHistoryButton("对话B").click());
  await vi.waitFor(() => expect(new URLSearchParams(window.location.search).get("conversation")).toBe(convB));
  await act(async () => findHistoryButton("对话A").click());
  await vi.waitFor(() => expect(new URLSearchParams(window.location.search).get("conversation")).toBe(convA));

  // Stop must remain rendered and record cancellation when clicked before submitTurn resolves.
  const stopBtn = host.querySelector<HTMLButtonElement>('[data-conversation-surface] [aria-label="停止回答"]');
  expect(stopBtn).not.toBeNull();
  await act(async () => stopBtn!.click());
  await act(async () => resolveSubmit({ jobId: submittedJobId, turnId: submittedJobId }));
  await vi.waitFor(() => expect(api.cancelJob).toHaveBeenCalledWith(submittedJobId));
});

it("clears pending Stop and re-enables composer when submitTurn or failed-turn retry finishes immediately with null getPendingJob", async () => {
  const api = makeApi();
  vi.mocked(api.resumeConversation).mockResolvedValue({
    conversationId,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(api.getPendingJob).mockResolvedValue(null);
  mockedApi.current = api;

  // 1. Ordinary saved send whose job finishes before the post-ack refresh (getPendingJob returns null).
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversationId} />));
  await edit("快速完成的保存问题");
  await send();
  expect(api.submitTurn).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[aria-label="停止回答"]')).toBeNull();
  const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
  expect(textarea.disabled).toBe(false);

  // Composer must immediately accept a follow-up question.
  await edit("紧接着的第二个问题");
  await send();
  expect(api.submitTurn).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[aria-label="停止回答"]')).toBeNull();

  // 2. Failed-turn retry whose job finishes immediately (or replays) with getPendingJob returning null.
  const failedTurns = [
    {
      id: "88888888-8888-4888-8888-888888888881",
      conversationId,
      role: "user" as const,
      text: "需要重试的问题",
      mode: "hint" as const,
      status: "complete" as const,
      citations: [],
      createdAt: "2026-10-25T15:00:00.000Z",
      clientKey: "ck-retry-fast-finish",
    },
    {
      id: "88888888-8888-4888-8888-888888888882",
      conversationId,
      role: "assistant" as const,
      text: "",
      mode: "hint" as const,
      status: "failed" as const,
      citations: [],
      createdAt: "2026-10-25T15:00:01.000Z",
    },
  ];
  vi.mocked(api.listTurns)
    .mockResolvedValueOnce(failedTurns)
    .mockResolvedValueOnce([
      failedTurns[0]!,
      { ...failedTurns[1]!, text: "已完成回答", status: "complete" as const },
    ]);
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversationId} implicitResumeVersion={1} />));
  const retryBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(btn => btn.textContent?.trim() === "重试");
  expect(retryBtn).not.toBeUndefined();
  await act(async () => retryBtn!.click());
  expect(api.submitTurn).toHaveBeenCalledTimes(3);
  expect(host.querySelector('[aria-label="停止回答"]')).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>("textarea")!.disabled).toBe(false);
});

it("keeps bound-session New Chat and history switching blocked after closing the reference panel during an active upload until completion", async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  })));
  const api = makeApi();
  const uploadedSourceId = "88888888-8888-4888-8888-888888888888";
  let resolveBegin!: (ticket: UploadTicket) => void;
  vi.mocked(api.beginUpload).mockImplementation(() => new Promise<UploadTicket>(resolve => {
    resolveBegin = resolve;
  }));
  mockedApi.current = api;

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialContext={{ courseId }} />
      </ConversationCompanionProvider>,
    );
  });

  const activeTextarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
  const openContextBtn = host.querySelector<HTMLButtonElement>('[aria-controls="exploration-context"]')!;
  expect(openContextBtn.getAttribute("aria-expanded")).toBe("false");
  await act(async () => openContextBtn.click());
  expect(openContextBtn.getAttribute("aria-expanded")).toBe("true");
  const fileInput = document.querySelector<HTMLInputElement>('#exploration-context input[type="file"]')!;
  const file = new File(["notes"], "lecture.txt", { type: "text/plain" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([110, 111, 116, 101, 115]).buffer });
  Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
  await act(async () => {
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await vi.waitFor(() => expect(api.beginUpload).toHaveBeenCalledOnce());

  // Close the reference panel while the upload is still in flight.
  const closeContextBtn = document.querySelector<HTMLButtonElement>('#exploration-context [aria-label="关闭上下文"]')!;
  await act(async () => closeContextBtn.click());
  expect(document.querySelector("#exploration-context")).toBeNull();
  expect(openContextBtn.getAttribute("aria-expanded")).toBe("false");

  const mobileNew = host.querySelector<HTMLAnchorElement>('a[data-agent-topbar-new]')!;
  const historyRow = Array.from(host.querySelectorAll<HTMLButtonElement>("section nav button")).find(el => el.textContent?.includes("线性代数"))!;
  expect(mobileNew.getAttribute("aria-disabled")).toBe("true");
  expect(historyRow.disabled).toBe(true);

  await act(async () => mobileNew.click());
  await act(async () => historyRow.click());
  expect(host.querySelector("textarea")).toBe(activeTextarea);
  expect(host.textContent).toContain("提问背景：");

  // Completing the upload while the panel stays closed publishes the source and releases the guard.
  await act(async () => {
    resolveBegin({
      source: {
        id: uploadedSourceId,
        workspaceId: "workspace",
        name: "lecture.txt",
        mime: "text/plain",
        bytes: 5,
        sha256: "0".repeat(64),
        version: 1,
        uploadState: "pending",
        parseState: "queued",
        error: null,
        createdAt: "2026-10-25T15:00:00.000Z",
      },
      uploadUrl: "https://uploads.example.test/lecture.txt",
      expiresAt: "2099-10-25T15:00:00.000Z",
    });
  });
  await vi.waitFor(() => expect(api.completeUpload).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(mobileNew.getAttribute("aria-disabled")).toBe("false"));
  expect(historyRow.disabled).toBe(false);
});

it("blocks switching hosted ordinary conversations during active mic recording and allows switching once stopped while background upload continues", async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  })));

  const audioBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01]);
  const originalArrayBuffer = File.prototype.arrayBuffer;
  Object.defineProperty(File.prototype, "arrayBuffer", {
    configurable: true,
    value: async () => audioBytes.buffer.slice(0),
  });
  try {
  class FakeMediaRecorder {
    static isTypeSupported(mime: string): boolean {
      return mime === "audio/webm;codecs=opus";
    }
    static instances: FakeMediaRecorder[] = [];
    state: "inactive" | "recording" = "inactive";
    mimeType: string;
    ondataavailable: ((event: BlobEvent) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
      this.mimeType = options?.mimeType ?? "audio/webm;codecs=opus";
      FakeMediaRecorder.instances.push(this);
    }
    start() {
      this.state = "recording";
    }
    stop() {
      if (this.state === "inactive") return;
      this.state = "inactive";
      const blob = new Blob([audioBytes], { type: this.mimeType });
      this.ondataavailable?.({ data: blob } as BlobEvent);
      this.onstop?.();
    }
  }

  const trackStop = vi.fn();
  const stream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => stream) },
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

  const convA = conversationId;
  const convB = "99999999-9999-4999-8999-999999999991";
  const uploadedAudioId = "99999999-9999-4999-8999-999999999992";
  let resolveBegin!: (ticket: UploadTicket) => void;
  const api = makeApi();
  vi.mocked(api.listConversations).mockResolvedValue([
    { id: convA, title: "对话A", courseId: null, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null },
    { id: convB, title: "对话B", courseId: null, updatedAt: "2026-10-25T15:01:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(api.resumeConversation).mockImplementation(async (id: string) => ({
    conversationId: id,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  }));
  vi.mocked(api.beginUpload).mockImplementation(() => new Promise<UploadTicket>(resolve => {
    resolveBegin = resolve;
  }));
  vi.mocked(api.completeUpload).mockImplementation(async (id: string) => ({
    id,
    workspaceId: "workspace",
    name: "recording.webm",
    mime: "audio/webm" as const,
    bytes: 5,
    sha256: "0".repeat(64),
    version: 1,
    uploadState: "uploaded" as const,
    parseState: "queued" as const,
    error: null,
    createdAt: "2026-10-25T15:00:00.000Z",
  }));
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?conversation=${convA}`);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialConversationId={convA} />
      </ConversationCompanionProvider>,
    );
  });

  // Open the reference inspector on desktop and start active microphone recording.
  const openContextBtn = host.querySelector<HTMLButtonElement>('[aria-controls="exploration-context"]')!;
  await act(async () => openContextBtn.click());
  const recordBtn = host.querySelector<HTMLButtonElement>('#exploration-context button[aria-label="开始录音"]')!;
  await act(async () => recordBtn.click());
  expect(FakeMediaRecorder.instances).toHaveLength(1);
  expect(FakeMediaRecorder.instances[0]!.state).toBe("recording");

  // While recording is active, switching conversations or starting a new chat must be blocked so the
  // session never moves into the hidden parking container with a live microphone.
  const historyB = Array.from(host.querySelectorAll<HTMLButtonElement>("section nav button")).find(el => el.textContent?.includes("对话B"))!;
  const desktopNew = host.querySelector<HTMLAnchorElement>('a[data-agent-topbar-new]')!;
  expect(historyB.disabled).toBe(true);
  expect(desktopNew.getAttribute("aria-disabled")).toBe("true");
  expect(host.querySelectorAll("a[data-agent-topbar-new]")).toHaveLength(1);

  await act(async () => historyB.click());
  await act(async () => desktopNew.click());
  expect(new URLSearchParams(window.location.search).get("conversation")).toBe(convA);
  expect(host.querySelectorAll('[data-conversation-parking] textarea')).toHaveLength(0);
  expect(host.querySelector('#exploration-context button[aria-label="停止录音并上传"]')).not.toBeNull();

  // Stopping recording releases the mic and enqueues the recorded file; once capture has stopped,
  // switching conversations is allowed again while the upload completes in the parked session.
  const stopRecBtn = host.querySelector<HTMLButtonElement>('#exploration-context button[aria-label="停止录音并上传"]')!;
  await act(async () => stopRecBtn.click());
  expect(trackStop).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(api.beginUpload).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(historyB.disabled).toBe(false));

  await act(async () => historyB.click());
  await vi.waitFor(() => expect(new URLSearchParams(window.location.search).get("conversation")).toBe(convB));
  expect(host.querySelectorAll('[data-conversation-parking] textarea')).toHaveLength(1);
  // Entering parked closes the reference panel while the lifted upload controller continues uploading.
  expect(host.querySelector('[data-conversation-parking] #exploration-context')).toBeNull();

  await act(async () => {
    resolveBegin({
      source: {
        id: uploadedAudioId,
        workspaceId: "workspace",
        name: "recording.webm",
        mime: "audio/webm",
        bytes: 5,
        sha256: "0".repeat(64),
        version: 1,
        uploadState: "pending",
        parseState: "queued",
        error: null,
        createdAt: "2026-10-25T15:00:00.000Z",
      },
      uploadUrl: "https://uploads.example.test/recording.webm",
      expiresAt: "2099-10-25T15:00:00.000Z",
    });
  });
  await vi.waitFor(() => expect(api.completeUpload).toHaveBeenCalledWith(uploadedAudioId, expect.anything()));
  } finally {
    if (originalArrayBuffer) {
      Object.defineProperty(File.prototype, "arrayBuffer", { configurable: true, value: originalArrayBuffer });
    } else {
      delete (File.prototype as Partial<File>).arrayBuffer;
    }
  }
});

it("opens a saved legacy conversation with mixed anchored and unanchored turns via ordinary URL and allows ordinary follow-ups, while blocking explicit anchor mismatches", async () => {
  const sourceId = "99999999-9999-4999-8999-999999999993";
  const mixedTurns = [
    {
      id: "99999999-9999-4999-8999-999999999994",
      conversationId,
      role: "user" as const,
      text: "资料里的核心结论是什么？",
      mode: "hint" as const,
      status: "complete" as const,
      citations: [],
      createdAt: "2026-10-25T15:00:00.000Z",
      contextAnchor: { courseId, sourceId, sourceVersion: 1, purpose: "material_read" as const },
    },
    {
      id: "99999999-9999-4999-8999-999999999995",
      conversationId,
      role: "assistant" as const,
      text: "核心结论是矩阵秩保持不变。",
      mode: "hint" as const,
      status: "complete" as const,
      citations: [],
      createdAt: "2026-10-25T15:00:01.000Z",
    },
    {
      id: "99999999-9999-4999-8999-999999999996",
      conversationId,
      role: "user" as const,
      text: "那能举个日常例子吗？",
      mode: "hint" as const,
      status: "complete" as const,
      citations: [],
      createdAt: "2026-10-25T15:01:00.000Z",
    },
  ];
  const api = makeApi();
  vi.mocked(api.listTurns).mockResolvedValue(mixedTurns);
  vi.mocked(api.resumeConversation).mockResolvedValue({
    conversationId,
    courseId,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  });
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?conversation=${conversationId}`);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialConversationId={conversationId} />
      </ConversationCompanionProvider>,
    );
  });

  expect(host.textContent).not.toContain("与原来的学习内容不一致");
  expect(host.textContent).toContain("资料里的核心结论是什么？");
  expect(host.textContent).toContain("那能举个日常例子吗？");
  expect(host.textContent).not.toContain("提问背景：");

  await edit("再给我一道练习题");
  await send();
  expect(api.submitTurn).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain("与原来的学习内容不一致");

  // Explicit URL anchor against the same mixed history must still fail closed.
  await act(async () => {
    root.render(
      <ConversationCompanionProvider key="explicit-anchor">
        <AgentWorkspace key="explicit-anchor" initialConversationId={conversationId} initialContext={{ sourceId, sourceVersion: 1 }} />
      </ConversationCompanionProvider>,
    );
  });
  expect(host.textContent).toContain("与原来的学习内容不一致");
  expect(host.querySelector("textarea")).toBeNull();
});

it("stops live companion microphone recording when an ancestor container becomes hidden while completing the recorded audio upload", async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  })));

  const audioBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x02]);
  const originalArrayBuffer = File.prototype.arrayBuffer;
  Object.defineProperty(File.prototype, "arrayBuffer", {
    configurable: true,
    value: async () => audioBytes.buffer.slice(0),
  });
  try {
    class FakeMediaRecorder {
      static isTypeSupported(mime: string): boolean {
        return mime === "audio/webm;codecs=opus";
      }
      static instances: FakeMediaRecorder[] = [];
      state: "inactive" | "recording" = "inactive";
      mimeType: string;
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        this.mimeType = options?.mimeType ?? "audio/webm;codecs=opus";
        FakeMediaRecorder.instances.push(this);
      }
      start() {
        this.state = "recording";
      }
      stop() {
        if (this.state === "inactive") return;
        this.state = "inactive";
        const blob = new Blob([audioBytes], { type: this.mimeType });
        this.ondataavailable?.({ data: blob } as BlobEvent);
        this.onstop?.();
      }
    }

    const trackStop = vi.fn();
    const stream = { getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => stream) },
    });
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);

    const uploadedAudioId = "99999999-9999-4999-8999-999999999998";
    let resolveBegin!: (ticket: UploadTicket) => void;
    const api = makeApi();
    vi.mocked(api.resumeConversation).mockResolvedValue({
      conversationId,
      courseId: null,
      sourceIds: [],
      boundedHistory: [],
      historyTruncated: false,
    });
    vi.mocked(api.beginUpload).mockImplementation(() => new Promise<UploadTicket>(resolve => {
      resolveBegin = resolve;
    }));
    vi.mocked(api.completeUpload).mockImplementation(async (id: string) => ({
      id,
      workspaceId: "workspace",
      name: "recording.webm",
      mime: "audio/webm" as const,
      bytes: 5,
      sha256: "0".repeat(64),
      version: 1,
      uploadState: "uploaded" as const,
      parseState: "queued" as const,
      error: null,
      createdAt: "2026-10-25T15:00:00.000Z",
    }));
    mockedApi.current = api;

    function CompanionPanel({ hidden }: { hidden: boolean }) {
      return (
        <ConversationCompanionProvider>
          <div data-study-tools-wrapper hidden={hidden}>
            <OriginalConversationSlot conversationId={conversationId} />
          </div>
        </ConversationCompanionProvider>
      );
    }

    await act(async () => root.render(<CompanionPanel hidden={false} />));
    const openContextBtn = host.querySelector<HTMLButtonElement>('[aria-controls="exploration-context"]')!;
    await act(async () => openContextBtn.click());
    const recordBtn = host.querySelector<HTMLButtonElement>('#exploration-context button[aria-label="开始录音"]')!;
    await act(async () => recordBtn.click());
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(FakeMediaRecorder.instances[0]!.state).toBe("recording");

    // Closing StudyToolsPanel sets hidden on the ancestor without unmounting OriginalConversationSlot.
    await act(async () => root.render(<CompanionPanel hidden />));
    await vi.waitFor(() => expect(FakeMediaRecorder.instances[0]!.state).toBe("inactive"));
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(host.querySelector("#exploration-context")).toBeNull();
    await vi.waitFor(() => expect(api.beginUpload).toHaveBeenCalledOnce());

    // The stopped recording still completes uploading in the hidden hosted session.
    await act(async () => {
      resolveBegin({
        source: {
          id: uploadedAudioId,
          workspaceId: "workspace",
          name: "recording.webm",
          mime: "audio/webm",
          bytes: 5,
          sha256: "0".repeat(64),
          version: 1,
          uploadState: "pending",
          parseState: "queued",
          error: null,
          createdAt: "2026-10-25T15:00:00.000Z",
        },
        uploadUrl: "https://uploads.example.test/recording.webm",
        expiresAt: "2099-10-25T15:00:00.000Z",
      });
    });
    await vi.waitFor(() => expect(api.completeUpload).toHaveBeenCalledWith(uploadedAudioId, expect.anything()));
  } finally {
    if (originalArrayBuffer) {
      Object.defineProperty(File.prototype, "arrayBuffer", { configurable: true, value: originalArrayBuffer });
    } else {
      delete (File.prototype as Partial<File>).arrayBuffer;
    }
  }
});

it("degrades mixed purpose-only and unanchored history on ordinary bookmarks while blocking explicit fragment links", async () => {
  const mixedPurposeTurns = [
    {
      id: "99999999-9999-4999-8999-999999999997",
      conversationId,
      role: "user" as const,
      text: "带着学习目的的提问",
      mode: "hint" as const,
      status: "complete" as const,
      citations: [],
      createdAt: "2026-10-25T15:00:00.000Z",
      contextAnchor: { purpose: "learning_help" as const },
    },
    {
      id: "99999999-9999-4999-8999-999999999999",
      conversationId,
      role: "user" as const,
      text: "后续无锚点普通追问",
      mode: "hint" as const,
      status: "complete" as const,
      citations: [],
      createdAt: "2026-10-25T15:01:00.000Z",
    },
  ];
  const api = makeApi();
  vi.mocked(api.listTurns).mockResolvedValue(mixedPurposeTurns);
  vi.mocked(api.resumeConversation).mockResolvedValue({
    conversationId,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  });
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?conversation=${conversationId}`);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialConversationId={conversationId} />
      </ConversationCompanionProvider>,
    );
  });

  expect(host.textContent).not.toContain("与原来的学习内容不一致");
  expect(host.textContent).toContain("带着学习目的的提问");
  expect(host.textContent).toContain("后续无锚点普通追问");
  expect(host.textContent).not.toContain("提问背景：");

  await edit("继续普通追问");
  await send();
  expect(api.submitTurn).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain("与原来的学习内容不一致");

  // Explicit ?fragment= link against the same mixed history must fail closed.
  await act(async () => {
    root.render(
      <ConversationCompanionProvider key="explicit-fragment">
        <AgentWorkspace key="explicit-fragment" initialConversationId={conversationId} initialContext={{ fragment: "选中片段" }} />
      </ConversationCompanionProvider>,
    );
  });
  expect(host.textContent).toContain("与原来的学习内容不一致");
  expect(host.querySelector("textarea")).toBeNull();
});

it("enables resumeBoundConversation re-verification when Agent takes over an empty companion portal, blocking newly added bound turns while preserving drafts when unchanged", async () => {
  const sourceId = "99999999-9999-4999-8999-999999999981";
  const convBlocked = "99999999-9999-4999-8999-999999999982";
  const convUnchanged = "99999999-9999-4999-8999-999999999983";
  const newlyBoundTurn = {
    id: "99999999-9999-4999-8999-999999999984",
    conversationId: convBlocked,
    role: "user" as const,
    text: "另一标签页刚写入的材料绑定提问",
    mode: "hint" as const,
    status: "complete" as const,
    citations: [],
    createdAt: "2026-10-25T15:02:00.000Z",
    contextAnchor: { courseId, sourceId, sourceVersion: 1, purpose: "material_read" as const },
  };
  let blockedTurnsCall = 0;
  const api = makeApi();
  vi.mocked(api.listConversations).mockResolvedValue([
    { id: convBlocked, title: "伴读空会话A", courseId: null, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null },
    { id: convUnchanged, title: "伴读空会话B", courseId: null, updatedAt: "2026-10-25T15:01:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(api.resumeConversation).mockImplementation(async (id: string) => ({
    conversationId: id,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  }));
  vi.mocked(api.listTurns).mockImplementation(async (id: string) => {
    if (id === convBlocked) {
      blockedTurnsCall += 1;
      // Call 1: companion initial load (0 turns).
      // Call 2: OwnedAgentSession pre-read (still 0 turns).
      // Call 3+: editor snapshot refresh after takeover -> another tab wrote a material-bound turn!
      return blockedTurnsCall <= 2 ? [] : [newlyBoundTurn];
    }
    return [];
  });
  mockedApi.current = api;

  function RouteHarness({ route, id }: { route: "companion" | "agent"; id: string }) {
    return (
      <ConversationCompanionProvider>
        {route === "companion"
          ? <OriginalConversationSlot conversationId={id} />
          : <AgentWorkspace initialConversationId={id} />}
      </ConversationCompanionProvider>
    );
  }

  // 1. Conflict path: open empty saved conversation in companion first, then take over in Agent.
  window.history.replaceState(null, "", `/opening/teachback?conversation=${convBlocked}`);
  await act(async () => root.render(<RouteHarness route="companion" id={convBlocked} />));
  expect(host.querySelector('[data-original-conversation] textarea')).not.toBeNull();
  await edit("伴读里尚未发出的草稿");

  window.history.replaceState(null, "", `/opening/agent?conversation=${convBlocked}`);
  await act(async () => root.render(<RouteHarness route="agent" id={convBlocked} />));

  // Secondary bound-context verification must fire on takeover and block ordinary follow-ups.
  await vi.waitFor(() => expect(host.textContent).toContain("这段对话的提问背景刚刚变化，请重新打开后再继续。"));
  const blockedTextarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  expect(blockedTextarea.disabled).toBe(true);
  await send();
  expect(api.submitTurn).not.toHaveBeenCalled();

  // 2. Clean takeover path: unchanged empty companion portal preserves the draft when Agent takes over.
  window.history.replaceState(null, "", `/opening/teachback?conversation=${convUnchanged}`);
  await act(async () => root.render(<RouteHarness route="companion" id={convUnchanged} />));
  const companionTextarea = host.querySelector<HTMLTextAreaElement>('[data-original-conversation] textarea')!;
  await edit("保留到 Agent 的草稿");
  expect(companionTextarea.value).toBe("保留到 Agent 的草稿");

  window.history.replaceState(null, "", `/opening/agent?conversation=${convUnchanged}`);
  await act(async () => root.render(<RouteHarness route="agent" id={convUnchanged} />));
  await vi.waitFor(() => expect(host.querySelector('[data-conversation-surface] textarea')).not.toBeNull());
  const agentTextarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  expect(agentTextarea).toBe(companionTextarea);
  expect(agentTextarea.value).toBe("保留到 Agent 的草稿");
  expect(agentTextarea.disabled).toBe(false);
  expect(host.querySelector('[data-conversation-surface]')?.textContent).not.toContain("提问背景刚刚变化");
});

it("re-runs deferred bound-context verification when an in-flight companion submission rejects or is stopped after Agent takeover", async () => {
  const sourceId = "99999999-9999-4999-8999-999999999985";
  const convReject = "99999999-9999-4999-8999-999999999986";
  const convStop = "99999999-9999-4999-8999-999999999987";
  const boundTurnFor = (id: string) => ({
    id: id === convReject ? "99999999-9999-4999-8999-999999999988" : "99999999-9999-4999-8999-999999999989",
    conversationId: id,
    role: "user" as const,
    text: "另一标签页刚写入的材料绑定提问",
    mode: "hint" as const,
    status: "complete" as const,
    citations: [],
    createdAt: "2026-10-25T15:03:00.000Z",
    contextAnchor: { courseId, sourceId, sourceVersion: 1, purpose: "material_read" as const },
  });

  function RouteHarness({ route, id }: { route: "companion" | "agent"; id: string }) {
    return (
      <ConversationCompanionProvider>
        {route === "companion"
          ? <OriginalConversationSlot conversationId={id} />
          : <AgentWorkspace initialConversationId={id} />}
      </ConversationCompanionProvider>
    );
  }

  // Path 1: in-flight companion submitTurn rejects after Agent takeover while a remote tab wrote a material-bound turn.
  let rejectSubmit!: (reason: Error) => void;
  let rejectRemoteBound = false;
  const rejectApi = makeApi(() => new Promise((_resolve, reject) => { rejectSubmit = reject; }));
  vi.mocked(rejectApi.listConversations).mockResolvedValue([
    { id: convReject, title: "伴读在途失败会话", courseId: null, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(rejectApi.resumeConversation).mockResolvedValue({
    conversationId: convReject,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(rejectApi.listTurns).mockImplementation(async () => (rejectRemoteBound ? [boundTurnFor(convReject)] : []));
  mockedApi.current = rejectApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convReject}`);
  await act(async () => root.render(<RouteHarness key="reject-case" route="companion" id={convReject} />));
  await edit("伴读在途发送的问题");
  await send();
  expect(rejectApi.submitTurn).toHaveBeenCalledTimes(1);

  // Agent takes over while submitTurn is still awaiting acknowledgement (OwnedAgentSession pre-read sees 0 turns).
  window.history.replaceState(null, "", `/opening/agent?conversation=${convReject}`);
  await act(async () => root.render(<RouteHarness key="reject-case" route="agent" id={convReject} />));
  expect(host.querySelector('[data-conversation-surface] [aria-label="停止回答"]')).not.toBeNull();

  // Remote tab writes the first material-bound turn; local submitTurn then rejects.
  rejectRemoteBound = true;
  await act(async () => rejectSubmit(new Error("网络暂时中断")));

  // Deferred bound-context verification must run immediately on settlement and block follow-ups.
  await vi.waitFor(() =>
    expect(host.querySelector('[data-conversation-surface]')?.textContent).toContain("这段对话的提问背景刚刚变化，请重新打开后再继续。"),
  );
  const rejectTextarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  expect(rejectTextarea.disabled).toBe(true);
  await send();
  expect(rejectApi.submitTurn).toHaveBeenCalledTimes(1);

  // Path 2: in-flight companion submitTurn is stopped by user after Agent takeover while a remote tab wrote a material-bound turn.
  let rejectStoppedSubmit!: (reason: Error) => void;
  let stopRemoteBound = false;
  const stopApi = makeApi(() => new Promise((_resolve, reject) => { rejectStoppedSubmit = reject; }));
  vi.mocked(stopApi.listConversations).mockResolvedValue([
    { id: convStop, title: "伴读在途停止会话", courseId: null, updatedAt: "2026-10-25T15:01:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(stopApi.resumeConversation).mockResolvedValue({
    conversationId: convStop,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(stopApi.listTurns).mockImplementation(async () => (stopRemoteBound ? [boundTurnFor(convStop)] : []));
  mockedApi.current = stopApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convStop}`);
  await act(async () => root.render(<RouteHarness key="stop-case" route="companion" id={convStop} />));
  await edit("伴读在途后被停止的问题");
  await send();
  expect(stopApi.submitTurn).toHaveBeenCalledTimes(1);

  window.history.replaceState(null, "", `/opening/agent?conversation=${convStop}`);
  await act(async () => root.render(<RouteHarness key="stop-case" route="agent" id={convStop} />));
  const stopBtn = host.querySelector<HTMLButtonElement>('[data-conversation-surface] [aria-label="停止回答"]')!;
  expect(stopBtn).not.toBeNull();

  // User clicks Stop, remote tab writes a material-bound turn, and the in-flight send settles with failure.
  await act(async () => stopBtn.click());
  stopRemoteBound = true;
  await act(async () => rejectStoppedSubmit(new Error("请求已中断")));

  // Deferred bound-context verification must run, show mismatch error, disable composer, and omit bypass 继续提问 button.
  await vi.waitFor(() =>
    expect(host.querySelector('[data-conversation-surface]')?.textContent).toContain("这段对话的提问背景刚刚变化，请重新打开后再继续。"),
  );
  const stopTextarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  expect(stopTextarea.disabled).toBe(true);
  const continueBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-conversation-surface] button'))
    .find(btn => btn.textContent?.trim() === "继续提问");
  expect(continueBtn).toBeUndefined();
  await send();
  expect(stopApi.submitTurn).toHaveBeenCalledTimes(1);

  // Path 3: Stop clicked after Agent takeover while in-flight submitTurn resolves and cancelJob completes.
  const convStopAck = "99999999-9999-4999-8999-999999999990";
  let resolveStoppedAck!: (value: { jobId: string; turnId: string }) => void;
  let stopAckRemoteBound = false;
  const stopAckApi = makeApi(() => new Promise(resolve => { resolveStoppedAck = resolve; }));
  vi.mocked(stopAckApi.listConversations).mockResolvedValue([
    { id: convStopAck, title: "伴读在途停止确认会话", courseId: null, updatedAt: "2026-10-25T15:02:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(stopAckApi.resumeConversation).mockResolvedValue({
    conversationId: convStopAck,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(stopAckApi.cancelJob).mockResolvedValue({
    id: jobId,
    status: "cancelled",
    error: null,
    updatedAt: "2026-10-25T15:04:00.000Z",
  });
  vi.mocked(stopAckApi.listTurns).mockImplementation(async () => (stopAckRemoteBound ? [boundTurnFor(convStopAck)] : []));
  mockedApi.current = stopAckApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convStopAck}`);
  await act(async () => root.render(<RouteHarness key="stop-ack-case" route="companion" id={convStopAck} />));
  await edit("伴读在途后停止并确认取消的问题");
  await send();
  expect(stopAckApi.submitTurn).toHaveBeenCalledTimes(1);

  window.history.replaceState(null, "", `/opening/agent?conversation=${convStopAck}`);
  await act(async () => root.render(<RouteHarness key="stop-ack-case" route="agent" id={convStopAck} />));
  const stopAckBtn = host.querySelector<HTMLButtonElement>('[data-conversation-surface] [aria-label="停止回答"]')!;
  await act(async () => stopAckBtn.click());
  stopAckRemoteBound = true;
  await act(async () => resolveStoppedAck({ jobId, turnId: jobId }));

  await vi.waitFor(() => expect(stopAckApi.cancelJob).toHaveBeenCalledWith(jobId));
  await vi.waitFor(() =>
    expect(host.querySelector('[data-conversation-surface]')?.textContent).toContain("这段对话的提问背景刚刚变化，请重新打开后再继续。"),
  );
  expect(host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!.disabled).toBe(true);
  await send();
  expect(stopAckApi.submitTurn).toHaveBeenCalledTimes(1);
});

it("blocks bound Agent takeover while a hosted companion send is in flight, then re-verifies history on reject, Stop, or mixed-turn settlement", async () => {
  const sourceId = "99999999-9999-4999-8999-999999999971";
  const convBoundReject = "99999999-9999-4999-8999-999999999972";
  const convBoundStop = "99999999-9999-4999-8999-999999999973";
  const convBoundMixed = "99999999-9999-4999-8999-999999999974";
  const boundTurnFor = (id: string) => ({
    id: `${id.slice(0, 35)}a`,
    conversationId: id,
    role: "user" as const,
    text: "另一标签页写入的材料绑定提问",
    mode: "hint" as const,
    status: "complete" as const,
    citations: [],
    createdAt: "2026-10-25T15:03:00.000Z",
    contextAnchor: { courseId, sourceId, sourceVersion: 1, purpose: "material_read" as const },
  });
  const unanchoredTurnFor = (id: string) => ({
    id: `${id.slice(0, 35)}b`,
    conversationId: id,
    role: "user" as const,
    text: "伴读刚刚落盘的无锚点提问",
    mode: "hint" as const,
    status: "complete" as const,
    citations: [],
    createdAt: "2026-10-25T15:04:00.000Z",
  });

  function RouteHarness({ route, id }: { route: "companion" | "agent"; id: string }) {
    return (
      <ConversationCompanionProvider>
        {route === "companion"
          ? <OriginalConversationSlot conversationId={id} />
          : <AgentWorkspace initialConversationId={id} />}
      </ConversationCompanionProvider>
    );
  }

  // Case 1: companion send in-flight + Agent pre-read already returns material-bound turn -> holds takeover until deterministic 4xx reject, then mounts bound view.
  let rejectSend!: (reason: Error) => void;
  let rejectRemoteBound = false;
  const rejectApi = makeApi(() => new Promise((_resolve, reject) => { rejectSend = reject; }));
  vi.mocked(rejectApi.listConversations).mockResolvedValue([
    { id: convBoundReject, title: "绑定接管失败会话", courseId, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(rejectApi.resumeConversation).mockResolvedValue({
    conversationId: convBoundReject,
    courseId,
    sourceIds: [sourceId],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(rejectApi.listTurns).mockImplementation(async () => (rejectRemoteBound ? [boundTurnFor(convBoundReject)] : []));
  mockedApi.current = rejectApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convBoundReject}`);
  await act(async () => root.render(<RouteHarness key="bound-reject" route="companion" id={convBoundReject} />));
  await edit("伴读在途保存提问");
  await send();
  expect(rejectApi.submitTurn).toHaveBeenCalledTimes(1);

  // Remote tab writes a material-bound turn BEFORE Agent opens the same conversation.
  rejectRemoteBound = true;
  window.history.replaceState(null, "", `/opening/agent?conversation=${convBoundReject}`);
  await act(async () => root.render(<RouteHarness key="bound-reject" route="agent" id={convBoundReject} />));

  // Agent must wait for companion settlement rather than opening a second bound composer concurrently.
  expect(host.querySelector('[data-hosted-submission-wait="true"]')).not.toBeNull();
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Once the companion send fails with an explicit deterministic 4xx server rejection (confirmed unpersisted),
  // Agent re-reads consistent bound history and opens the verified bound session.
  await act(async () => rejectSend(new OpeningApiError(422, "页码无效", "page_not_in_sources")));
  await vi.waitFor(() => expect(host.querySelector('[data-agent-workspace] textarea')).not.toBeNull());
  expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("提问背景：");
  expect(rejectApi.submitTurn).toHaveBeenCalledTimes(1);

  // Case 1b: unknown network disconnect (transport failure) must NOT unlock early even if initial reads only see bound history,
  // preventing concurrent mixed writes before the old companion request lands late on the server.
  const convBoundNetworkDrop = "99999999-9999-4999-8999-999999999977";
  let rejectNetworkDrop!: (reason: Error) => void;
  let dropPhase: "empty" | "bound" | "late-mixed" = "empty";
  let dropScopedJob: { id: string; clientKey: string; status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "outcome_unknown"; error: null; updatedAt: string } | null = null;
  let capturedClientKey = "";
  const dropApi = makeApi(() => new Promise((_resolve, reject) => { rejectNetworkDrop = reject; }));
  vi.mocked(dropApi.submitTurn).mockImplementation(input => {
    capturedClientKey = input.clientKey;
    return new Promise((_resolve, reject) => { rejectNetworkDrop = reject; });
  });
  vi.mocked(dropApi.listConversations).mockResolvedValue([
    { id: convBoundNetworkDrop, title: "绑定接管网络中断会话", courseId, updatedAt: "2026-10-25T15:00:30.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(dropApi.resumeConversation).mockResolvedValue({
    conversationId: convBoundNetworkDrop,
    courseId,
    sourceIds: [sourceId],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(dropApi.listTurns).mockImplementation(async () =>
    dropPhase === "empty"
      ? []
      : dropPhase === "bound"
        ? [boundTurnFor(convBoundNetworkDrop)]
        : [boundTurnFor(convBoundNetworkDrop), unanchoredTurnFor(convBoundNetworkDrop)],
  );
  vi.mocked(dropApi.getPendingJob).mockImplementation(async () => dropScopedJob);
  mockedApi.current = dropApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convBoundNetworkDrop}`);
  await act(async () => root.render(<RouteHarness key="bound-drop" route="companion" id={convBoundNetworkDrop} />));
  await edit("伴读在途断网提问");
  await send();
  expect(dropApi.submitTurn).toHaveBeenCalledTimes(1);
  expect(capturedClientKey).toBeTruthy();

  dropPhase = "bound";
  window.history.replaceState(null, "", `/opening/agent?conversation=${convBoundNetworkDrop}`);
  await act(async () => root.render(<RouteHarness key="bound-drop" route="agent" id={convBoundNetworkDrop} />));
  expect(host.querySelector('[data-hosted-submission-wait="true"]')).not.toBeNull();
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Transport disconnect has unknown server outcome; getPendingJob returns null before the old request lands.
  await act(async () => rejectNetworkDrop(new Error("网络断开")));
  await vi.waitFor(() =>
    expect(dropApi.getPendingJob).toHaveBeenCalledWith(convBoundNetworkDrop, expect.anything(), { clientKey: capturedClientKey }),
  );
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("结果尚未确认"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // If the server is actively processing the disconnected companion request, retrying still keeps Agent blocked.
  dropScopedJob = { id: jobId, clientKey: capturedClientKey, status: "running", error: null, updatedAt: "2026-10-25T15:03:30.000Z" };
  const retryDropBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-agent-workspace] button'))
    .find(btn => btn.textContent?.trim() === "重新读取")!;
  await act(async () => retryDropBtn.click());
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("仍在处理中"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Once the old companion request finally lands late on the server (producing mixed history), retry blocks on mismatch.
  dropPhase = "late-mixed";
  dropScopedJob = { id: jobId, clientKey: capturedClientKey, status: "succeeded", error: null, updatedAt: "2026-10-25T15:04:00.000Z" };
  const retryMixedBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-agent-workspace] button'))
    .find(btn => btn.textContent?.trim() === "重新读取")!;
  await act(async () => retryMixedBtn.click());
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("这段对话与原来的学习内容不一致"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Case 2: user clicks Stop from Agent waiting UI, companion send rejects unconfirmed -> Agent checks scoped pending job and stays fail-closed.
  let rejectStopped!: (reason: Error) => void;
  let stopRemoteBound = false;
  const stopApi = makeApi(() => new Promise((_resolve, reject) => { rejectStopped = reject; }));
  vi.mocked(stopApi.listConversations).mockResolvedValue([
    { id: convBoundStop, title: "绑定接管停止会话", courseId, updatedAt: "2026-10-25T15:01:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(stopApi.resumeConversation).mockResolvedValue({
    conversationId: convBoundStop,
    courseId,
    sourceIds: [sourceId],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(stopApi.listTurns).mockImplementation(async () => (stopRemoteBound ? [boundTurnFor(convBoundStop)] : []));
  vi.mocked(stopApi.getPendingJob).mockResolvedValue(null);
  mockedApi.current = stopApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convBoundStop}`);
  await act(async () => root.render(<RouteHarness key="bound-stop" route="companion" id={convBoundStop} />));
  await edit("伴读在途待停提问");
  await send();
  expect(stopApi.submitTurn).toHaveBeenCalledTimes(1);

  stopRemoteBound = true;
  window.history.replaceState(null, "", `/opening/agent?conversation=${convBoundStop}`);
  await act(async () => root.render(<RouteHarness key="bound-stop" route="agent" id={convBoundStop} />));

  const waitStopBtn = host.querySelector<HTMLButtonElement>('[data-hosted-submission-wait="true"] [aria-label="停止回答"]')!;
  expect(waitStopBtn).not.toBeNull();
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();
  await act(async () => waitStopBtn.click());
  expect(waitStopBtn.disabled).toBe(true);

  await act(async () => rejectStopped(new Error("连接中断")));
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("尚未确认之前停止的发送结果"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Case 3: companion's unanchored send lands after remote bound turn -> post-settlement re-read intercepts mixed history conflict.
  let resolveMixed!: (value: { jobId: string; turnId: string }) => void;
  let mixedPhase: "empty" | "bound" | "mixed" = "empty";
  const mixedApi = makeApi(() => new Promise(resolve => { resolveMixed = resolve; }));
  vi.mocked(mixedApi.listConversations).mockResolvedValue([
    { id: convBoundMixed, title: "绑定接管混合冲突会话", courseId, updatedAt: "2026-10-25T15:02:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(mixedApi.resumeConversation).mockResolvedValue({
    conversationId: convBoundMixed,
    courseId,
    sourceIds: [sourceId],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(mixedApi.listTurns).mockImplementation(async () =>
    mixedPhase === "empty"
      ? []
      : mixedPhase === "bound"
        ? [boundTurnFor(convBoundMixed)]
        : [boundTurnFor(convBoundMixed), unanchoredTurnFor(convBoundMixed)],
  );
  mockedApi.current = mixedApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convBoundMixed}`);
  await act(async () => root.render(<RouteHarness key="bound-mixed" route="companion" id={convBoundMixed} />));
  await edit("伴读在途无锚提问");
  await send();
  expect(mixedApi.submitTurn).toHaveBeenCalledTimes(1);

  mixedPhase = "bound";
  window.history.replaceState(null, "", `/opening/agent?conversation=${convBoundMixed}`);
  await act(async () => root.render(<RouteHarness key="bound-mixed" route="agent" id={convBoundMixed} />));
  expect(host.querySelector('[data-hosted-submission-wait="true"]')).not.toBeNull();
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Companion's unanchored send lands on server, producing a mixed bound+unanchored history.
  mixedPhase = "mixed";
  await act(async () => resolveMixed({ jobId, turnId: jobId }));
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("这段对话与原来的学习内容不一致"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Case 4: companion request A disconnects with unknown outcome -> user edits & sends B which gets deterministic 422 ->
  // Agent takeover MUST still verify A's clientKey and block while A is unknown or lands late as mixed history.
  const convMultiKey = "99999999-9999-4999-8999-999999999978";
  let rejectMultiA!: (reason: Error) => void;
  let rejectMultiB!: (reason: Error) => void;
  let multiPhase: "empty" | "bound" | "late-mixed" = "empty";
  const multiKeys: string[] = [];
  const multiApi = makeApi();
  vi.mocked(multiApi.submitTurn).mockImplementation(input => {
    multiKeys.push(input.clientKey);
    return new Promise((_resolve, reject) => {
      if (multiKeys.length === 1) rejectMultiA = reject;
      else rejectMultiB = reject;
    });
  });
  vi.mocked(multiApi.listConversations).mockResolvedValue([
    { id: convMultiKey, title: "多请求未知键保留会话", courseId, updatedAt: "2026-10-25T15:02:30.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(multiApi.resumeConversation).mockResolvedValue({
    conversationId: convMultiKey,
    courseId,
    sourceIds: [sourceId],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(multiApi.listTurns).mockImplementation(async () =>
    multiPhase === "empty"
      ? []
      : multiPhase === "bound"
        ? [boundTurnFor(convMultiKey)]
        : [boundTurnFor(convMultiKey), unanchoredTurnFor(convMultiKey)],
  );
  vi.mocked(multiApi.getPendingJob).mockResolvedValue(null);
  mockedApi.current = multiApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convMultiKey}`);
  await act(async () => root.render(<RouteHarness key="bound-multi" route="companion" id={convMultiKey} />));
  await edit("请求A断网提问");
  await send();
  await act(async () => rejectMultiA(new Error("网络断开")));

  // User edits prompt and sends request B, which receives a deterministic 422 rejection.
  await edit("请求B参数报错提问");
  await send();
  await act(async () => rejectMultiB(new OpeningApiError(422, "页码无效", "page_not_in_sources")));
  expect(multiKeys).toHaveLength(2);
  expect(multiKeys[0]).not.toBe(multiKeys[1]);

  // Remote tab wrote a bound turn; switching to Agent must still verify request A's clientKey and block.
  multiPhase = "bound";
  window.history.replaceState(null, "", `/opening/agent?conversation=${convMultiKey}`);
  await act(async () => root.render(<RouteHarness key="bound-multi" route="agent" id={convMultiKey} />));
  await vi.waitFor(() =>
    expect(multiApi.getPendingJob).toHaveBeenCalledWith(convMultiKey, expect.anything(), { clientKey: multiKeys[0] }),
  );
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("结果尚未确认"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // When request A later lands on server producing mixed history, retrying intercepts the conflict.
  multiPhase = "late-mixed";
  const retryMultiBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-agent-workspace] button'))
    .find(btn => btn.textContent?.trim() === "重新读取")!;
  await act(async () => retryMultiBtn.click());
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("这段对话与原来的学习内容不一致"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // Case 5: user clicks Stop on the Agent waiting UI and the original submitTurn returns a deterministic 422 ->
  // must NOT arm unresolvedStop or deadlock forever; Agent recovers the consistent bound session cleanly.
  const convStop422 = "99999999-9999-4999-8999-999999999979";
  let rejectStop422!: (reason: Error) => void;
  let stop422RemoteBound = false;
  const stop422Api = makeApi(() => new Promise((_resolve, reject) => { rejectStop422 = reject; }));
  vi.mocked(stop422Api.listConversations).mockResolvedValue([
    { id: convStop422, title: "停止后422恢复会话", courseId, updatedAt: "2026-10-25T15:02:45.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(stop422Api.resumeConversation).mockResolvedValue({
    conversationId: convStop422,
    courseId,
    sourceIds: [sourceId],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(stop422Api.listTurns).mockImplementation(async () => (stop422RemoteBound ? [boundTurnFor(convStop422)] : []));
  vi.mocked(stop422Api.getPendingJob).mockResolvedValue(null);
  mockedApi.current = stop422Api;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convStop422}`);
  await act(async () => root.render(<RouteHarness key="bound-stop-422" route="companion" id={convStop422} />));
  await edit("伴读待停且422拒绝的提问");
  await send();
  expect(stop422Api.submitTurn).toHaveBeenCalledTimes(1);

  stop422RemoteBound = true;
  window.history.replaceState(null, "", `/opening/agent?conversation=${convStop422}`);
  await act(async () => root.render(<RouteHarness key="bound-stop-422" route="agent" id={convStop422} />));
  const stop422Btn = host.querySelector<HTMLButtonElement>('[data-hosted-submission-wait="true"] [aria-label="停止回答"]')!;
  expect(stop422Btn).not.toBeNull();
  await act(async () => stop422Btn.click());

  await act(async () => rejectStop422(new OpeningApiError(422, "页码无效", "page_not_in_sources")));
  await vi.waitFor(() => expect(host.querySelector('[data-agent-workspace] textarea')).not.toBeNull());
  expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("提问背景：");
  expect(host.querySelector('[data-agent-workspace]')?.textContent).not.toContain("尚未确认之前停止的发送结果");
  expect(stop422Api.getPendingJob).not.toHaveBeenCalledWith(convStop422, expect.anything(), expect.objectContaining({ clientKey: expect.any(String) }));

  // Case 6: request A disconnects with unknown outcome -> resending the same draft reuses the SAME clientKey and gets 409 ->
  // the 409 on retry B MUST NOT erase A's unknown record; Agent takeover still verifies that clientKey and blocks on late mixed persistence.
  const convSameKey = "99999999-9999-4999-8999-999999999980";
  let rejectSameA!: (reason: Error) => void;
  let rejectSameB!: (reason: Error) => void;
  let samePhase: "empty" | "bound" | "late-mixed" = "empty";
  const sameKeys: string[] = [];
  const sameKeyApi = makeApi();
  vi.mocked(sameKeyApi.submitTurn).mockImplementation(input => {
    sameKeys.push(input.clientKey);
    return new Promise((_resolve, reject) => {
      if (sameKeys.length === 1) rejectSameA = reject;
      else rejectSameB = reject;
    });
  });
  vi.mocked(sameKeyApi.listConversations).mockResolvedValue([
    { id: convSameKey, title: "同键重发409保留未知会话", courseId, updatedAt: "2026-10-25T15:02:50.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(sameKeyApi.resumeConversation).mockResolvedValue({
    conversationId: convSameKey,
    courseId,
    sourceIds: [sourceId],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(sameKeyApi.listTurns).mockImplementation(async () =>
    samePhase === "empty"
      ? []
      : samePhase === "bound"
        ? [boundTurnFor(convSameKey)]
        : [boundTurnFor(convSameKey), unanchoredTurnFor(convSameKey)],
  );
  vi.mocked(sameKeyApi.getPendingJob).mockResolvedValue(null);
  mockedApi.current = sameKeyApi;

  window.history.replaceState(null, "", `/opening/teachback?conversation=${convSameKey}`);
  await act(async () => root.render(<RouteHarness key="bound-same-key" route="companion" id={convSameKey} />));
  await edit("同一草稿断网后原样重发");
  await send();
  await act(async () => rejectSameA(new Error("网络断开")));

  // Resend the EXACT same draft without editing so Composer reuses the exact same clientKey; server rejects retry B with 409.
  await send();
  await act(async () => rejectSameB(new OpeningApiError(409, "所选模型暂不可用", "AI_MODEL_UNAVAILABLE")));
  expect(sameKeys).toHaveLength(2);
  expect(sameKeys[1]).toBe(sameKeys[0]);

  samePhase = "bound";
  window.history.replaceState(null, "", `/opening/agent?conversation=${convSameKey}`);
  await act(async () => root.render(<RouteHarness key="bound-same-key" route="agent" id={convSameKey} />));
  await vi.waitFor(() =>
    expect(sameKeyApi.getPendingJob).toHaveBeenCalledWith(convSameKey, expect.anything(), { clientKey: sameKeys[0] }),
  );
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("结果尚未确认"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();

  // When original request A lands late on server producing mixed history, retry intercepts the mismatch.
  samePhase = "late-mixed";
  const retrySameBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-agent-workspace] button'))
    .find(btn => btn.textContent?.trim() === "重新读取")!;
  await act(async () => retrySameBtn.click());
  await vi.waitFor(() =>
    expect(host.querySelector('[data-agent-workspace]')?.textContent).toContain("这段对话与原来的学习内容不一致"),
  );
  expect(host.querySelector('[data-agent-workspace] textarea')).toBeNull();
});

it("blocks secondary re-verification when an empty conversation gains a late pure purpose-only anchor", async () => {
  const convPurpose = "99999999-9999-4999-8999-999999999975";
  const purposeOnlyTurn = {
    id: "99999999-9999-4999-8999-999999999976",
    conversationId: convPurpose,
    role: "user" as const,
    text: "请帮我翻译这段术语",
    mode: "hint" as const,
    status: "complete" as const,
    citations: [],
    createdAt: "2026-10-25T15:05:00.000Z",
    contextAnchor: { purpose: "language_support" as const },
  };
  let calls = 0;
  const api = makeApi();
  vi.mocked(api.listConversations).mockResolvedValue([
    { id: convPurpose, title: "纯目的锚点会话", courseId: null, updatedAt: "2026-10-25T15:00:00.000Z", lastTurnPreview: null },
  ]);
  vi.mocked(api.resumeConversation).mockResolvedValue({
    conversationId: convPurpose,
    courseId: null,
    sourceIds: [],
    boundedHistory: [],
    historyTruncated: false,
  });
  vi.mocked(api.listTurns).mockImplementation(async () => {
    calls += 1;
    // Call 1: OwnedAgentSession pre-read sees 0 turns (unbound).
    // Call 2+: AssistantView snapshot refresh sees a late pure { purpose: "language_support" } turn!
    return calls === 1 ? [] : [purposeOnlyTurn];
  });
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?conversation=${convPurpose}`);

  await act(async () => {
    root.render(
      <ConversationCompanionProvider>
        <AgentWorkspace initialConversationId={convPurpose} />
      </ConversationCompanionProvider>,
    );
  });

  await vi.waitFor(() =>
    expect(host.querySelector('[data-conversation-surface]')?.textContent).toContain("这段对话的提问背景刚刚变化，请重新打开后再继续。"),
  );
  const textarea = host.querySelector<HTMLTextAreaElement>('[data-conversation-surface] textarea')!;
  expect(textarea.disabled).toBe(true);
  await send();
  expect(api.submitTurn).not.toHaveBeenCalled();
});

it("fully unlinks URL/context on 解除关联 while preserving unsent draft, and keeps ?context=none unlinked after first turn", async () => {
  const sourceId = "66666666-6666-4666-8666-666666666666";
  const clearActiveContext = vi.fn();
  const api = makeApi();
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?courseId=${courseId}&source=${sourceId}`);

  await act(async () => {
    root.render(
      <WorkspaceLayoutContext.Provider value={{ focusMode: false, setFocusMode: vi.fn(), toggleFocusMode: vi.fn(), activeContext: { courseId, sourceId }, clearActiveContext }}>
        <ConversationCompanionProvider>
          <AgentWorkspace initialContext={{ courseId, sourceId }} />
        </ConversationCompanionProvider>
      </WorkspaceLayoutContext.Provider>,
    );
  });
  expect(host.querySelector('[data-testid="agent-linked-context-bar"]')).not.toBeNull();
  const textarea = host.querySelector<HTMLTextAreaElement>("[data-agent-workspace] textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "保留我的未发送问题");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="解除关联"]')!.click());
  expect(clearActiveContext).toHaveBeenCalledTimes(1);
  expect(window.location.search).toBe("?context=none");
  expect(host.querySelector('[data-testid="agent-linked-context-bar"]')).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>("[data-agent-workspace] textarea")?.value).toBe("保留我的未发送问题");

  // Fresh ?context=none session must stay unlinked even after first turn removes context=none from URL.
  window.history.replaceState(null, "", "/opening/agent?context=none");
  await act(async () => {
    root.render(
      <WorkspaceLayoutContext.Provider value={{ focusMode: false, setFocusMode: vi.fn(), toggleFocusMode: vi.fn(), activeContext: { courseId, sourceId }, clearActiveContext }}>
        <ConversationCompanionProvider>
          <AgentWorkspace key="ctx-none-test" />
        </ConversationCompanionProvider>
      </WorkspaceLayoutContext.Provider>,
    );
  });
  expect(host.querySelector('[data-testid="agent-linked-context-bar"]')).toBeNull();
  await edit("新的无关联提问");
  await send();
  await vi.waitFor(() => expect(window.location.search).toContain(`conversation=${conversationId}`));
  expect(host.querySelector('[data-testid="agent-linked-context-bar"]')).toBeNull();
});

it("transitions to a fresh unlinked session when clicking 解除关联 after turn 1 saves in a bound conversation (R2 P1-1)", async () => {
  const sourceId = "66666666-6666-4666-8666-666666666666";
  const secondConvId = "33333333-3333-4333-8333-333333333339";
  const readySource = {
    id: sourceId,
    workspaceId: "workspace",
    name: "lecture.pdf",
    mime: "application/pdf" as const,
    bytes: 12,
    sha256: "a".repeat(64),
    version: 1,
    uploadState: "uploaded" as const,
    parseState: "ready" as const,
    error: null,
    createdAt: "2026-10-25T15:00:00.000Z",
  };
  const clearActiveContext = vi.fn();
  const api = makeApi();
  vi.mocked(api.listSources).mockResolvedValue([readySource]);
  vi.mocked(api.createConversation)
    .mockResolvedValueOnce({ id: conversationId, title: "绑定会话", courseId })
    .mockResolvedValueOnce({ id: secondConvId, title: "无关联会话", courseId: null });
  mockedApi.current = api;
  window.history.replaceState(null, "", `/opening/agent?courseId=${courseId}&source=${sourceId}`);

  await act(async () => {
    root.render(
      <WorkspaceLayoutContext.Provider value={{ focusMode: false, setFocusMode: vi.fn(), toggleFocusMode: vi.fn(), activeContext: { courseId, sourceId }, clearActiveContext }}>
        <ConversationCompanionProvider>
          <AgentWorkspace initialContext={{ courseId, sourceId }} />
        </ConversationCompanionProvider>
      </WorkspaceLayoutContext.Provider>,
    );
  });

  // Turn 1 sends in the bound conversation and saves conversationId into currentRef & URL.
  await edit("先看这道 bound 题目");
  await send();
  await vi.waitFor(() => expect(api.submitTurn).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(window.location.search).toContain(`conversation=${conversationId}`));

  // Type a follow-up draft, then click 解除关联 -> must detach cleanly to a fresh unlinked session while keeping draft.
  await edit("现在换一个无关的问题");
  const unlinkBtn = host.querySelector<HTMLButtonElement>('button[aria-label="解除关联"]')!;
  expect(unlinkBtn).not.toBeNull();
  expect(unlinkBtn.disabled).toBe(false);
  await act(async () => unlinkBtn.click());

  expect(clearActiveContext).toHaveBeenCalledTimes(1);
  expect(window.location.search).toBe("?context=none");
  expect(host.querySelector('[data-testid="agent-linked-context-bar"]')).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>("[data-agent-workspace] textarea")?.value).toBe("现在换一个无关的问题");

  // Turn 2 must start a brand-new unlinked conversation without courseId, sourceId, or sourceSelection: "selected".
  await send();
  await vi.waitFor(() => expect(api.submitTurn).toHaveBeenCalledTimes(2));
  const secondTurnPayload = vi.mocked(api.submitTurn).mock.calls[1]![0] as Record<string, unknown>;
  expect(secondTurnPayload.conversationId).toBe(secondConvId);
  expect(secondTurnPayload.courseId).toBeUndefined();
  expect(secondTurnPayload.sourceId).toBeUndefined();
  expect(secondTurnPayload.sourceIds).not.toEqual([sourceId]);
  expect(secondTurnPayload.sourceSelection).not.toBe("selected");
  const secondConvPayload = vi.mocked(api.createConversation).mock.calls[1]![0] as Record<string, unknown>;
  expect(secondConvPayload.courseId).toBeNull();
});

it("strips all context-bearing URL params on 解除关联 from page-specific material links so reload parses cleanly (R2 P1-2)", async () => {
  const sourceId = "66666666-6666-4666-8666-666666666666";
  const clearActiveContext = vi.fn();
  const api = makeApi();
  mockedApi.current = api;
  window.history.replaceState(
    null,
    "",
    `/opening/agent?source=${sourceId}&page=3&version=1&purpose=material_read&panel=suggestions&tab=memory`,
  );

  await act(async () => {
    root.render(
      <WorkspaceLayoutContext.Provider value={{ focusMode: false, setFocusMode: vi.fn(), toggleFocusMode: vi.fn(), activeContext: undefined, clearActiveContext }}>
        <ConversationCompanionProvider>
          <AgentWorkspace initialContext={{ sourceId, sourceVersion: 1, page: 3, purpose: "material_read" }} />
        </ConversationCompanionProvider>
      </WorkspaceLayoutContext.Provider>,
    );
  });

  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="解除关联"]')!.click());
  const params = new URLSearchParams(window.location.search);
  expect(params.get("context")).toBe("none");
  expect(params.get("panel")).toBe("suggestions");
  expect(params.get("tab")).toBe("memory");
  for (const forbidden of ["source", "sourceId", "courseId", "page", "version", "sourceVersion", "purpose", "activityId", "attemptId"]) {
    expect(params.has(forbidden)).toBe(false);
  }
  const reloaded = assistantEntry(`/opening/agent${window.location.search}`);
  expect(reloaded.error).toBeUndefined();
  expect(reloaded.context).toBeUndefined();
  expect(reloaded.fresh).toBe(true);
});
