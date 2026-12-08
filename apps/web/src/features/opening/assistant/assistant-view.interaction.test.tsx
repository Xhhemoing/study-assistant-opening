// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningAttempt, SourceRecord } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";

const readiness = vi.hoisted(() => ({ blocked: false }));
const putPrivate = vi.hoisted(() => vi.fn(async () => undefined));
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
vi.mock("../teaching/learner-state-card", () => ({ LearnerStateCard: () => null }));
vi.mock("./ai-readiness", async () => {
  const { useEffect } = await import("react");
  return {
    AiReadinessChecklist: ({ onBlockedChange }: { onBlockedChange?: (value: boolean) => void }) => {
      useEffect(() => { onBlockedChange?.(readiness.blocked); }, [onBlockedChange]);
      return null;
    },
  };
});
vi.mock("./proposal-panel", () => ({ ProposalPanel: () => null }));
vi.mock("../inbox/put-private", () => ({ putPrivateBytes: putPrivate }));

import { AssistantView } from "./assistant-view";
import { setupUploadIdentity, uploadTestIdentity } from "../inbox/upload-identity-test-fixture";

const courseId = "22222222-2222-4222-8222-222222222222";
const conversationId = "11111111-1111-4111-8111-111111111111";
const sourceId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";

let host: HTMLDivElement;
let root: Root;

function uploadedSource(overrides: Partial<SourceRecord> = {}): SourceRecord {
  return {
    id: sourceId,
    workspaceId: courseId,
    name: "pasted-problem.png",
    mime: "image/png",
    sizeBytes: 128,
    version: 1,
    uploadState: "uploaded",
    parseState: "ready",
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
    ...overrides,
  } as SourceRecord;
}

function makeApi(overrides: Partial<OpeningApi> = {}): OpeningApi {
  const saved = uploadedSource();
  let listed: SourceRecord[] = [];
  return {
    listSources: vi.fn(async () => listed),
    listConversations: vi.fn(async () => []),
    createConversation: vi.fn(async () => ({ id: conversationId, title: "学习对话", courseId: null })),
    resumeConversation: vi.fn(async () => ({
      conversationId,
      courseId: null,
      sourceIds: [],
      boundedHistory: [],
      historyTruncated: false,
    })),
    listTurns: vi.fn(async () => []),
    getPendingJob: vi.fn(async () => null),
    getJob: vi.fn(async () => ({ id: jobId, status: "succeeded", error: null, updatedAt: "2026-11-26T00:00:00.000Z" })),
    submitTurn: vi.fn(async () => ({ jobId, turnId: sourceId, replayed: false })),
    listTutorActions: vi.fn(async () => []),
    getCourseKnowledge: vi.fn(async () => ({ snapshot: { nodes: [] } })),
    beginUpload: vi.fn(async () => ({
      source: saved,
      uploadUrl: "https://upload.invalid/put",
      expiresAt: "2099-01-01T00:00:00.000Z",
    })),
    completeUpload: vi.fn(async () => {
      listed = [saved];
      return saved;
    }),
    refreshUploadTicket: vi.fn(async () => ({
      source: saved,
      uploadUrl: "https://upload.invalid/put",
      expiresAt: "2099-01-01T00:00:00.000Z",
    })),
    ...overrides,
  } as unknown as OpeningApi;
}

let clearUploadIdentity: (() => void) | undefined;

beforeEach(() => {
  readiness.blocked = false;
  putPrivate.mockClear();
  clearUploadIdentity = setupUploadIdentity();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
    String(input).includes("/api/auth/me")
      ? Response.json({ user: uploadTestIdentity })
      : new Response(null, { status: 404 })));
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearUploadIdentity?.();
  clearUploadIdentity = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  }
}

describe("AssistantView embedded uploads, practice guard, and autoSend", () => {
  it("exposes StartUploads in embedded drawer and uploads pasted images directly into context chips", async () => {
    const api = makeApi();
    await act(async () => root.render(<AssistantView api={api} embedded startFresh />));
    await flush();

    const buttons = Array.from(host.querySelectorAll("button")).map(b => b.textContent);
    expect(buttons.some(text => text?.includes("拍题"))).toBe(true);
    expect(buttons.some(text => text?.includes("上传"))).toBe(true);

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="消息输入"]')!;
    const file = new File([new Uint8Array([1, 2, 3])], "pasted-problem.png", { type: "image/png" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1, 2, 3]).buffer });
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        items: [{ kind: "file", getAsFile: () => file }],
        files: [file],
      },
    });
    await act(async () => { textarea.dispatchEvent(pasteEvent); });
    await flush();

    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(api.beginUpload).toHaveBeenCalledOnce();
    expect(api.completeUpload).toHaveBeenCalledOnce();
    expect(host.querySelector('[aria-label="提问上下文"]')?.textContent).toContain("pasted-problem.png");
  });

  it("allows helper image attachment during an active learningAttempt while preserving practiceMode and hint default", async () => {
    const attempt: LearningAttempt = {
      id: sourceId,
      workspaceId: courseId,
      sessionId: courseId,
      courseId,
      skillLabel: "线性变换",
      requirementKey: null,
      problemId: sourceId,
      itemVersionId: null,
      sourceIds: [],
      sourceVersions: {},
      startedAt: "2026-11-26T00:00:00.000Z",
      submittedAt: null,
      observationId: null,
      historyRevision: 1,
    };
    const api = makeApi();
    await act(async () => root.render(
      <AssistantView api={api} embedded learningAttempt={attempt} studyContext={{ courseId, attemptId: attempt.id }} />,
    ));
    await flush();

    expect(host.textContent).toContain("练习辅导会保存对话并记录帮助");
    expect(host.querySelector('[aria-label="隐私模式"]')).toBeNull();
    const buttons = Array.from(host.querySelectorAll("button")).map(b => b.textContent);
    expect(buttons.some(text => text?.includes("拍题"))).toBe(true);
  });

  it("blocks attachments and upload paste when studyContextError or missing attempt blocks the question", async () => {
    const api = makeApi();
    await act(async () => root.render(
      <AssistantView api={api} embedded startFresh studyContext={{ courseId, attemptId: sourceId }} studyContextError="先开始这道题，再围绕它提问。" />,
    ));
    await flush();

    const buttons = Array.from(host.querySelectorAll("button")).map(b => b.textContent);
    expect(buttons.some(text => text?.includes("拍题"))).toBe(false);
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="消息输入"]')!;
    const file = new File([new Uint8Array([1, 2, 3])], "blocked.png", { type: "image/png" });
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => file }], files: [file] } });
    await act(async () => { textarea.dispatchEvent(pasteEvent); });
    await flush();
    expect(api.beginUpload).not.toHaveBeenCalled();
  });

  it("auto-sends promptRequest once when ready with an idempotent clientKey and never duplicates on re-render", async () => {
    const api = makeApi();
    const request = { id: "req-today-1", text: "帮我梳理特征值定义", autoSend: true };
    await act(async () => root.render(<AssistantView api={api} embedded startFresh promptRequest={request} />));
    await flush();

    expect(api.createConversation).toHaveBeenCalledOnce();
    expect(api.submitTurn).toHaveBeenCalledOnce();
    expect(api.submitTurn).toHaveBeenCalledWith(expect.objectContaining({
      conversationId,
      text: "帮我梳理特征值定义",
      clientKey: "ck-prompt-req-today-1",
      privacy: "saved",
    }));

    // Re-rendering with a new object carrying the same request id must not send a second time.
    await act(async () => root.render(<AssistantView api={api} embedded startFresh promptRequest={{ ...request }} />));
    await flush();
    expect(api.submitTurn).toHaveBeenCalledTimes(1);
  });
});
