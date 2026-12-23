// @vitest-environment jsdom
import { act, createElement, useEffect, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED_CAPABILITIES } from "@aistudy/config/public";
import {
  studyContextAnchorSchema,
  tutorModeSchema,
  type AgentRunSnapshot,
  type AssistantProposalRecord,
  type SourceRecord,
  type TeachingActivity,
} from "@aistudy/contracts";
import { OpeningCapabilitiesContext } from "../capabilities/capabilities-provider";
import { normalizeLayoutPref, type LayoutPref } from "../v3/shell/use-layout-pref";
import { ASSISTANT_OPEN_EVENT } from "../assistant/assistant-entry";
import { OpeningApiError } from "../client/api";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
import type { TodayResumeState } from "../planning/today-read";
import { todaySessionHref } from "./action-cards";
import type { SuperAgentApi } from "./api";
import { SuperAgentWorkspace } from "./super-agent-workspace";

const mockLayout = vi.hoisted(() => ({
  pref: null as unknown as LayoutPref,
  listeners: new Set<() => void>(),
}));

const recordedLinkProps = vi.hoisted(
  () => [] as Array<{ href: string; prefetch: unknown; chipKind?: string }>,
);

vi.mock("next/link", async () => {
  const actual = await vi.importActual<{
    default: React.ComponentType<Record<string, unknown>>;
  }>("next/link");
  const ActualLink = actual.default;
  return {
    ...actual,
    default: (props: Record<string, unknown>) => {
      recordedLinkProps.push({
        href: String(props.href ?? ""),
        prefetch: props.prefetch,
        chipKind:
          typeof props["data-intent-chip-kind"] === "string"
            ? props["data-intent-chip-kind"]
            : undefined,
      });
      return createElement(ActualLink, props);
    },
  };
});

vi.mock("../v3/shell/use-layout-pref", async () => ({
  ...(await vi.importActual("../v3/shell/use-layout-pref")),
  useLayoutPref: () => [
    useSyncExternalStore(
      callback => {
        mockLayout.listeners.add(callback);
        return () => {
          mockLayout.listeners.delete(callback);
        };
      },
      () => mockLayout.pref,
    ),
    (patch: Partial<LayoutPref>) => {
      mockLayout.pref = { ...mockLayout.pref, ...patch };
      mockLayout.listeners.forEach(callback => callback());
    },
  ],
}));

vi.mock("../shell/review-count", () => ({
  useDueReviewCount: () => 0,
}));

vi.mock("react-resizable-panels", () => ({
  Group: (props: { children?: React.ReactNode; className?: string }) =>
    createElement("div", { "data-split-group": "true", className: props.className }, props.children),
  Panel: (props: {
    id?: string;
    children?: React.ReactNode;
    panelRef?: { current: unknown };
  }) => {
    useEffect(() => {
      if (props.panelRef && typeof props.panelRef === "object") {
        props.panelRef.current = {
          collapse: vi.fn(),
          expand: vi.fn(),
          resize: vi.fn(),
          getSize: () => ({ asPercentage: 30, inPixels: 360 }),
          isCollapsed: () => false,
        };
      }
    }, [props.panelRef]);
    return createElement("div", { id: props.id, "data-panel": "true" }, props.children);
  },
  Separator: (props: { "aria-label"?: string }) =>
    createElement("div", { role: "separator", "aria-label": props["aria-label"] }),
}));

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const RUN_ID_2 = "11111111-1111-4111-8111-111111111112";
const WS_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const CONV_ID = "44444444-4444-4444-8444-444444444444";
const TURN_ID = "55555555-5555-4555-8555-555555555555";
const SOURCE_ID = "66666666-6666-4666-8666-666666666666";
const UPLOADED_SOURCE_ID = "66666666-6666-4666-8666-666666666667";
const PROPOSAL_ID = "77777777-7777-4777-8777-777777777777";
const OLD_PROPOSAL_ID = "77777777-7777-4777-8777-777777777778";
const OBS_ID = "88888888-8888-4888-8888-888888888888";
const COURSE_1 = "99999999-9999-4999-8999-999999999991";
const COURSE_2 = "99999999-9999-4999-8999-999999999992";
const COURSE_3 = "99999999-9999-4999-8999-999999999993";
const COURSE_4 = "99999999-9999-4999-8999-999999999994";
const ISO = "2026-11-30T10:00:00.000Z";

function makeCompositeRun(overrides: Partial<AgentRunSnapshot> = {}): AgentRunSnapshot {
  return {
    id: RUN_ID,
    workspaceId: WS_ID,
    userId: USER_ID,
    conversationId: CONV_ID,
    sourceTurnId: TURN_ID,
    courseId: COURSE_1,
    revision: 1,
    status: "running",
    goalSummary: "读讲义、排冲刺计划、出一组盲测题、生成候选闪卡",
    steerInstruction: null,
    parentInteractionId: null,
    steps: [
      {
        jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
        runId: RUN_ID,
        revision: 1,
        stepKey: "sprint",
        stepKind: "sprint_draft",
        title: "今晚 45 分钟冲刺草案",
        state: "succeeded",
        result: {
          summaryText: "优先复习第 3 章特征值与对角化，再完成 15 分钟盲测。",
          sprintHeadline: "第 3 章核心突破 · 45 分钟",
          citations: [
            {
              sourceId: SOURCE_ID,
              sourceVersion: 1,
              page: 12,
              label: "线代讲义第 3 章",
              excerpt: "若非零向量 v 满足 Av = λv，则称 λ 为特征值。",
            },
          ],
          proposalIds: [],
          artifactRefs: [{ kind: "sprint_draft", targetId: "sprint-1", label: "查看冲刺草案" }],
        },
        error: null,
        createdAt: ISO,
        updatedAt: ISO,
      },
      {
        jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
        runId: RUN_ID,
        revision: 1,
        stepKey: "quiz",
        stepKind: "blind_quiz",
        title: "第 3 章盲测自检",
        state: "succeeded",
        result: {
          summaryText: "共 2 题，先独立思考再核对。",
          citations: [],
          proposalIds: [],
          artifactRefs: [{ kind: "blind_quiz", targetId: "quiz-1", label: "进入盲测" }],
          blindQuizQuestions: [
            {
              questionId: "q1",
              prompt: "为什么矩阵相似不改变特征值？",
              difficulty: "中等",
              conceptKey: "相似矩阵",
            },
            {
              questionId: "q2",
              prompt: "给出一个不可对角化的 2x2 实矩阵例子。",
              choices: ["[[1,1],[0,1]]", "[[2,0],[0,3]]"],
            },
          ],
        },
        error: null,
        createdAt: ISO,
        updatedAt: ISO,
      },
      {
        jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
        runId: RUN_ID,
        revision: 1,
        stepKey: "cards",
        stepKind: "candidate_cards",
        title: "候选闪卡整理",
        state: "running",
        result: {
          summaryText: "已整理 1 张高频概念闪卡。",
          citations: [],
          proposalIds: [PROPOSAL_ID],
          artifactRefs: [{ kind: "candidate_cards", targetId: "cards-1", label: "预览候选闪卡" }],
          candidateCardCount: 1,
        },
        error: null,
        createdAt: ISO,
        updatedAt: ISO,
      },
      {
        jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
        runId: RUN_ID,
        revision: 1,
        stepKey: "query",
        stepKind: "system_query",
        title: "核对近期练习记录",
        state: "outcome_unknown",
        result: {
          summaryText: "",
          citations: [],
          proposalIds: [],
          artifactRefs: [],
          outcomeUnknownNotice: "近期练习记录返回超时，结果暂待核实。",
        },
        error: null,
        createdAt: ISO,
        updatedAt: ISO,
      },
    ],
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

function makeProposal(overrides: Partial<AssistantProposalRecord> = {}): AssistantProposalRecord {
  return {
    id: PROPOSAL_ID,
    sourceTurnId: TURN_ID,
    tool: {
      name: "propose_card",
      arguments: {
        observationId: OBS_ID,
        front: "特征值的几何意义是什么？",
        back: "对应特征向量在线性变换下的伸缩比例。",
      },
    },
    version: 1,
    status: "draft",
    createdAt: ISO,
    basisVersion: "v1",
    result: null,
    prepared: null,
    ...overrides,
  };
}

function makeUploadedSource(overrides: Partial<SourceRecord> = {}): SourceRecord {
  return {
    id: UPLOADED_SOURCE_ID,
    workspaceId: WS_ID,
    name: "photo-question.png",
    mime: "image/png",
    bytes: 4,
    sha256: "a".repeat(64),
    version: 0,
    uploadState: "uploaded",
    parseState: "queued",
    error: null,
    createdAt: ISO,
    ...overrides,
  };
}

function createMockApi(overrides: Partial<SuperAgentApi> = {}): SuperAgentApi {
  return {
    uploadAttachment: vi.fn(async () => makeUploadedSource()),
    dispatchRun: vi.fn(async () => ({ run: makeCompositeRun(), replayed: false })),
    listRuns: vi.fn(async () => []),
    getRun: vi.fn(async () => ({ run: makeCompositeRun(), proposals: [makeProposal()] })),
    steerRun: vi.fn(async () => ({
      run: makeCompositeRun({ revision: 2, steerInstruction: "先只做第 3 章" }),
    })),
    cancelRun: vi.fn(async () => ({
      run: makeCompositeRun({ revision: 2, status: "cancelled" }),
      replayed: false,
    })),
    decideProposal: vi.fn(async (_id, input) =>
      makeProposal({
        status: input.action === "accept" ? "accepted" : "rejected",
        result:
          input.action === "accept"
            ? { kind: "card", id: OBS_ID, href: "/opening/review" }
            : null,
      }),
    ),
    listPendingProposals: vi.fn(async () => []),
    listSources: vi.fn(async () => []),
    listCourses: vi.fn(async () => []),
    ...overrides,
  };
}

function setInputValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

function setInputFiles(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, "files", {
    configurable: true,
    value: files,
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  recordedLinkProps.length = 0;
  mockLayout.pref = normalizeLayoutPref({});
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: query.includes("min-width: 1024px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  resetOpeningLocale();
  host.remove();
  vi.unstubAllGlobals();
});

describe("SuperAgentWorkspace", () => {
  it("renders /opening/today empty state cleanly with zero fabricated resume cards and working drawer handoff", async () => {
    const api = createMockApi();
    const drawerEvents: unknown[] = [];
    const listener = (event: Event) => drawerEvents.push((event as CustomEvent).detail);
    window.addEventListener(ASSISTANT_OPEN_EVENT, listener);

    try {
      const emptyState: TodayResumeState = {
        kind: "empty",
        courses: { status: "ready", items: [] },
      };

      await act(async () => {
        root.render(
          createElement(SuperAgentWorkspace, {
            mode: "today",
            todayState: emptyState,
            timeZone: "Asia/Shanghai",
            api,
          }),
        );
      });

      expect(host.querySelector("h1")?.textContent).toBe("今日学习");
      expect(host.querySelector("h2")?.textContent).toBe("从第一门课程开始");

      const firstCourseLink = Array.from(host.querySelectorAll("a")).find(
        link => link.textContent?.trim() === "添加第一门课",
      );
      expect(firstCourseLink?.getAttribute("href")).toBe("/opening/courses/new");

      const allCoursesLink = Array.from(host.querySelectorAll("a")).find(
        link => link.textContent?.trim() === "全部课程",
      );
      expect(allCoursesLink?.getAttribute("href")).toBe("/opening/courses");

      // Zero fabricated resume data
      expect(host.querySelector('article[aria-label="继续学习"]')).toBeNull();
      expect(host.textContent).not.toContain("上次学习：");

      // Cold-start right-hand workshop is completely unmounted
      expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();

      // Today textbox + 继续提问 toggle
      const input = host.querySelector('textarea[aria-label="向 AI 提问"]') as HTMLTextAreaElement;
      expect(input).not.toBeNull();
      expect(input.disabled).toBe(false);

      const continueBtn = Array.from(host.querySelectorAll("button")).find(
        btn => btn.textContent?.trim() === "继续提问",
      )!;
      expect(continueBtn.disabled).toBe(true);

      await act(async () => {
        setInputValue(input, "如何开始学习？");
      });
      expect(continueBtn.disabled).toBe(false);

      await act(async () => {
        continueBtn.click();
      });
      expect(drawerEvents).toHaveLength(1);
    } finally {
      window.removeEventListener(ASSISTANT_OPEN_EVENT, listener);
    }
  });

  it("renders /opening/agent with 消息输入, 拍题, and 上传 enabled immediately on mount and back link", async () => {
    const api = createMockApi();
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    expect(host.querySelector("h1")?.textContent).toBe("AI 助手");
    const backLink = Array.from(host.querySelectorAll("a")).find(
      link => link.textContent?.trim() === "返回自由对话与材料阅读",
    );
    expect(backLink?.getAttribute("href")).toBe("/opening/agent");
    const input = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    expect(input).not.toBeNull();
    expect(input.disabled).toBe(false);

    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.find(b => b.textContent?.trim() === "拍题")?.disabled).toBe(false);
    expect(buttons.find(b => b.textContent?.trim() === "上传")?.disabled).toBe(false);
    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();
  });

  it("publishes a StartNewGuard for an unsent super-agent draft and clears it only after confirmation", async () => {
    const api = createMockApi();
    type Guard = { blocked: boolean; isBlocked: () => boolean; confirm: () => boolean };
    let guard: Guard | null = null;
    function StatefulParent() {
      const [state, setState] = useState<Guard | null>(null);
      guard = state;
      return createElement(SuperAgentWorkspace, { mode: "agent", api, onStartNewGuardChange: setState });
    }
    await act(async () => {
      root.render(createElement(StatefulParent));
    });
    const input = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => setInputValue(input, "未发送的多步任务"));
    const activeGuard = guard as unknown as Guard;
    expect(activeGuard.blocked).toBe(false);
    expect(activeGuard.isBlocked()).toBe(false);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    await act(async () => { expect(activeGuard.confirm()).toBe(true); });
    expect(confirmSpy).toHaveBeenCalledOnce();
    expect((host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement).value).toBe("");
  });

  it("loads a specific run directly when initialRunId is supplied", async () => {
    const linkedRun = makeCompositeRun({ status: "completed" });
    const api = createMockApi({
      getRun: vi.fn(async () => ({ run: linkedRun, proposals: [makeProposal()] })),
    });
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialRunId: RUN_ID, api }));
    });
    expect(api.getRun).toHaveBeenCalledWith(RUN_ID, expect.any(AbortSignal));
    expect(api.listRuns).not.toHaveBeenCalled();
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).not.toBeNull();
  });

  it("caps real Today action cards strictly at <= 3 when many courses exist", async () => {
    const api = createMockApi();
    const state: TodayResumeState = {
      kind: "ready",
      pendingReviews: { count: 3, href: "/opening/suggestions" },
      courses: {
        status: "ready",
        items: [
          { id: COURSE_1, title: "线性代数", archivedAt: null, weeklyMinutes: 210 },
          { id: COURSE_2, title: "概率论", archivedAt: null, targetDate: "2026-12-20" },
          { id: COURSE_3, title: "数据结构", archivedAt: null },
          { id: COURSE_4, title: "计算机网络", archivedAt: null },
        ],
      },
    };

    await act(async () => {
      root.render(
        createElement(SuperAgentWorkspace, {
          mode: "today",
          todayState: state,
          initialDueCardCount: 4,
          api,
        }),
      );
    });

    const prioritySection = host.querySelector('section[aria-label="今日优先行动"]');
    expect(prioritySection).not.toBeNull();
    const primaryArticle = prioritySection?.querySelector('article[aria-label="继续学习"]');
    expect(primaryArticle).not.toBeNull();

    const primaryCta = primaryArticle?.querySelector('a[data-today-primary-cta="true"]');
    const expectedSession = todaySessionHref({
      href: `/opening/courses/${COURSE_1}/study`,
      label: "线性代数",
    });
    expect(primaryCta?.textContent?.trim()).toBe("开始学习 · 先复习 4 张卡");
    expect(primaryCta?.getAttribute("data-today-session")).toBe("true");
    expect(primaryCta?.getAttribute("href")).toBe(expectedSession);

    const linksInPriority = prioritySection?.querySelectorAll("a") ?? [];
    expect(linksInPriority.length).toBeLessThanOrEqual(3);
    expect(linksInPriority[1]?.getAttribute("href")).toBe(expectedSession);
  });

  it("dispatches contract-valid payload, renders live pills & honest outcome_unknown, steers, cancels, confirms proposal, and mounts/closes SplitView workshop on demand", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const api = createMockApi();
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "读讲义、排冲刺计划、出一组盲测题、生成候选闪卡");
    });

    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });

    const dispatchedPayload = vi.mocked(api.dispatchRun).mock.calls[0]![0];
    expect(dispatchedPayload).toMatchObject({
      text: "读讲义、排冲刺计划、出一组盲测题、生成候选闪卡",
      clientKey: expect.stringMatching(/^agent-run-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    });
    expect(tutorModeSchema.optional().safeParse(dispatchedPayload.mode).success).toBe(true);
    expect(
      studyContextAnchorSchema.optional().safeParse(dispatchedPayload.contextAnchor).success,
    ).toBe(true);
    expect(dispatchedPayload.mode).toBeUndefined();
    expect(dispatchedPayload.contextAnchor).toBeUndefined();

    // Sub-task progress pills + honest outcome_unknown notice
    const pills = host.querySelectorAll('ul[aria-label="子任务进度"] button');
    expect(pills.length).toBe(4);
    expect(host.textContent).toContain("冲刺草案");
    expect(host.textContent).toContain("盲测自检");
    expect(host.textContent).toContain("候选闪卡");
    expect(host.textContent).toContain("待核实");
    expect(host.textContent).toContain("近期练习记录返回超时，结果暂待核实。");

    // Mid-flight steer bumps expectedRevision
    const steerInput = host.querySelector('input[aria-label="调整任务方向"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(steerInput, "先只做第 3 章");
    });
    const steerBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "调整方向",
    )!;
    await act(async () => {
      steerBtn.click();
    });
    expect(api.steerRun).toHaveBeenCalledWith(RUN_ID, {
      instruction: "先只做第 3 章",
      expectedRevision: 1,
    });
    expect(host.textContent).toContain("第 2 轮调整");
    expect(host.textContent).toContain("已调整方向：先只做第 3 章");

    // 1-click proposal confirmation
    const acceptBtn = host.querySelector(
      'button[data-proposal-action="accept"]',
    ) as HTMLButtonElement;
    expect(acceptBtn).not.toBeNull();
    await act(async () => {
      acceptBtn.click();
    });
    expect(api.decideProposal).toHaveBeenCalledWith(
      PROPOSAL_ID,
      expect.objectContaining({ expectedVersion: 1, action: "accept" }),
    );
    expect(host.textContent).toContain("已确认采纳");

    // On-demand right-hand SplitView workshop: closed until citation clicked
    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();
    const citationBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("线代讲义第 3 章 · 第 12 页"),
    )!;
    await act(async () => {
      citationBtn.click();
    });
    const citationWorkshop = host.querySelector('[data-super-agent-workshop="citation"]');
    expect(citationWorkshop).not.toBeNull();
    expect(citationWorkshop?.textContent).toContain("若非零向量 v 满足 Av = λv");
    const readerLink = citationWorkshop?.querySelector("a");
    expect(readerLink?.getAttribute("href")).toContain(
      `/opening/library?tab=materials&source=${SOURCE_ID}&version=1&page=12`,
    );

    // Switch workshop to blind quiz
    const blindQuizBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "开始盲测",
    )!;
    await act(async () => {
      blindQuizBtn.click();
    });
    const quizWorkshop = host.querySelector('[data-super-agent-workshop="blind_quiz"]');
    expect(quizWorkshop).not.toBeNull();
    expect(quizWorkshop?.textContent).toContain("为什么矩阵相似不改变特征值？");

    // Close workshop cleanly
    const closeBtn = host.querySelector('button[aria-label="收起右侧工作台"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();

    // Cancel active run
    const cancelBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "取消任务",
    )!;
    await act(async () => {
      cancelBtn.click();
    });
    expect(api.cancelRun).toHaveBeenCalledWith(RUN_ID, { expectedRevision: 2 });
    expect(host.textContent).toContain("任务已取消");
  });

  it("uploads attached files and passes uploaded sourceIds to dispatchRun, and preserves draft/files on error", async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], "photo-question.png", {
      type: "image/png",
    });

    // Case A: upload succeeds with attachment-only submit (empty text)
    const apiOk = createMockApi();
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api: apiOk }));
    });
    const fileInput = host.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    await act(async () => {
      setInputFiles(fileInput, [file]);
    });
    expect(host.textContent).toContain("photo-question.png");
    const submitBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      submitBtn.click();
    });
    expect(apiOk.uploadAttachment).toHaveBeenCalledWith(file);
    expect(apiOk.dispatchRun).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "请结合上传的题目或材料进行解析与讲解",
        sourceIds: [UPLOADED_SOURCE_ID],
      }),
    );

    // Case B: dispatch fails -> draft AND attachment remain intact for retry
    const apiFail = createMockApi({
      dispatchRun: vi.fn(async () => {
        throw new OpeningApiError(503, "服务暂时不可用");
      }),
    });
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { key: "fail", mode: "agent", api: apiFail }));
    });
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    const fileInput2 = host.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    await act(async () => {
      setInputValue(composer, "请帮我分析这道证明题");
      setInputFiles(fileInput2, [file]);
    });
    const submitBtn2 = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      submitBtn2.click();
    });
    expect(composer.value).toBe("请帮我分析这道证明题");
    expect(host.textContent).toContain("photo-question.png");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("服务暂时不可用");
  });

  it("ignores stale pre-steer polls (revision 1) after steer resolves at revision 2", async () => {
    vi.useFakeTimers();
    const stalePoll = deferred<{ run: AgentRunSnapshot; proposals: AssistantProposalRecord[] }>();
    let getRunCount = 0;
    const api = createMockApi({
      getRun: vi.fn(() => {
        getRunCount += 1;
        if (getRunCount === 1) {
          return Promise.resolve({ run: makeCompositeRun({ revision: 1 }), proposals: [] });
        }
        return stalePoll.promise;
      }),
      steerRun: vi.fn(async () => ({
        run: makeCompositeRun({ revision: 2, steerInstruction: "先只做第 3 章" }),
      })),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "帮我安排复习");
    });
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });

    // Trigger 1.5s poll that stays in flight at revision 1
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(getRunCount).toBe(2);

    // Steer resolves to revision 2 while poll is still in flight
    const steerInput = host.querySelector('input[aria-label="调整任务方向"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(steerInput, "先只做第 3 章");
    });
    const steerBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "调整方向",
    )!;
    await act(async () => {
      steerBtn.click();
    });
    expect(host.textContent).toContain("第 2 轮调整");

    // Stale revision-1 poll resolves late -> MUST be ignored!
    await act(async () => {
      stalePoll.resolve({
        run: makeCompositeRun({ revision: 1, steerInstruction: null }),
        proposals: [makeProposal()],
      });
    });
    expect(host.textContent).toContain("第 2 轮调整");
    expect(host.textContent).toContain("已调整方向：先只做第 3 章");
  });

  it("discards slow initial restore after a fresh dispatch so old run & proposals never leak", async () => {
    const slowRestoreRuns = deferred<AgentRunSnapshot[]>();
    const newRun = makeCompositeRun({
      id: RUN_ID_2,
      status: "completed",
      goalSummary: "全新的学习任务",
    });
    const oldRun = makeCompositeRun({
      id: RUN_ID,
      status: "completed",
      goalSummary: "旧的恢复任务",
    });

    const api = createMockApi({
      listRuns: vi.fn(() => slowRestoreRuns.promise),
      dispatchRun: vi.fn(async () => ({ run: newRun, replayed: false })),
      getRun: vi.fn(async id => {
        if (id === RUN_ID_2) return { run: newRun, proposals: [] };
        return {
          run: oldRun,
          proposals: [makeProposal({ id: OLD_PROPOSAL_ID })],
        };
      }),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "全新的学习任务");
    });
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID_2}"]`)).not.toBeNull();

    // Slow initial restore finishes AFTER fresh dispatch -> must be ignored completely!
    await act(async () => {
      slowRestoreRuns.resolve([oldRun]);
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID_2}"]`)).not.toBeNull();
    expect(host.textContent).toContain("全新的学习任务");
    expect(host.textContent).not.toContain("旧的恢复任务");
    expect(host.textContent).not.toContain("待确认建议");
  });

  it("stops polling immediately when GET /api/opening/agent-runs/:id returns 404", async () => {
    vi.useFakeTimers();
    let getCalls = 0;
    const api = createMockApi({
      getRun: vi.fn(async () => {
        getCalls += 1;
        if (getCalls === 1) return { run: makeCompositeRun({ status: "running" }), proposals: [] };
        throw new OpeningApiError(404, "未找到任务");
      }),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "测试 404 停止轮询");
    });
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });
    expect(getCalls).toBe(1);

    // First poll gets 404 -> polling stops
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(getCalls).toBe(2);

    // Subsequent intervals must NOT poll again
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(getCalls).toBe(2);
  });

  it("shares pendingProposalIds across stream and workshop so duplicate clicks are disabled simultaneously", async () => {
    const pendingDecision = deferred<AssistantProposalRecord>();
    const api = createMockApi({
      getRun: vi.fn(async () => ({
        run: makeCompositeRun({ status: "completed" }),
        proposals: [makeProposal()],
      })),
      listRuns: vi.fn(async () => [makeCompositeRun({ status: "completed" })]),
      decideProposal: vi.fn(() => pendingDecision.promise),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    // Open proposal detail in right-hand workshop so the same proposal renders in both stream and workshop
    const inspectBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "详情",
    )!;
    await act(async () => {
      inspectBtn.click();
    });

    const acceptButtons = Array.from(
      host.querySelectorAll<HTMLButtonElement>('button[data-proposal-action="accept"]'),
    );
    expect(acceptButtons).toHaveLength(2);
    expect(acceptButtons.every(btn => !btn.disabled)).toBe(true);

    // Click accept in the stream -> BOTH stream & workshop buttons disable immediately!
    await act(async () => {
      acceptButtons[0]!.click();
    });
    const afterClickButtons = Array.from(
      host.querySelectorAll<HTMLButtonElement>('button[data-proposal-action="accept"]'),
    );
    expect(afterClickButtons.every(btn => btn.disabled)).toBe(true);

    await act(async () => {
      pendingDecision.resolve(
        makeProposal({
          status: "accepted",
          result: { kind: "card", id: OBS_ID, href: "/opening/review" },
        }),
      );
    });
    expect(api.decideProposal).toHaveBeenCalledTimes(1);
  });

  it("resumes an existing run after page reload via GET /api/opening/agent-runs", async () => {
    const resumedRun = makeCompositeRun({ status: "completed" });
    const api = createMockApi({
      listRuns: vi.fn(async () => [resumedRun]),
      getRun: vi.fn(async () => ({ run: resumedRun, proposals: [makeProposal()] })),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    expect(api.listRuns).toHaveBeenCalledWith(5, expect.any(AbortSignal));
    expect(api.getRun).toHaveBeenCalledWith(RUN_ID, expect.any(AbortSignal));
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).not.toBeNull();
    expect(host.textContent).toContain("读讲义、排冲刺计划、出一组盲测题、生成候选闪卡");
    expect(host.textContent).toContain("任务已完成");
  });

  it("preserves active run polling and steering when a subsequent dispatchRun fails", async () => {
    vi.useFakeTimers();
    let dispatchCount = 0;
    let pollCount = 0;
    const api = createMockApi({
      dispatchRun: vi.fn(async () => {
        dispatchCount += 1;
        if (dispatchCount === 1) {
          return { run: makeCompositeRun({ id: RUN_ID, revision: 1, status: "running" }), replayed: false };
        }
        throw new OpeningApiError(503, "新任务派发失败");
      }),
      getRun: vi.fn(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return { run: makeCompositeRun({ id: RUN_ID, revision: 1, status: "running" }), proposals: [] };
        }
        return {
          run: makeCompositeRun({
            id: RUN_ID,
            revision: 1,
            status: "running",
            goalSummary: "轮询刷新后的运行中任务",
          }),
          proposals: [],
        };
      }),
      steerRun: vi.fn(async () => ({
        run: makeCompositeRun({
          id: RUN_ID,
          revision: 2,
          status: "running",
          steerInstruction: "继续聚焦第 3 章",
        }),
      })),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    const getDispatchBtn = () =>
      Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes("派发任务"))!;

    // First dispatch succeeds -> runA is active
    await act(async () => {
      setInputValue(composer, "任务 A");
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).not.toBeNull();

    // Second dispatch fails while runA is still active
    await act(async () => {
      setInputValue(composer, "会失败的任务 B");
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("新任务派发失败");

    // runA polling MUST continue applying updates
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(pollCount).toBe(2);
    expect(host.textContent).toContain("轮询刷新后的运行中任务");

    // runA steering MUST still apply revision 2
    const steerInput = host.querySelector('input[aria-label="调整任务方向"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(steerInput, "继续聚焦第 3 章");
    });
    const steerBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "调整方向",
    )!;
    await act(async () => {
      steerBtn.click();
    });
    expect(host.textContent).toContain("第 2 轮调整");
    expect(host.textContent).toContain("已调整方向：继续聚焦第 3 章");
  });

  it("reuses file1's uploaded SourceRecord on retry after file2 or dispatchRun fails without re-uploading file1", async () => {
    const file1 = new File([new Uint8Array([1, 2])], "first.png", { type: "image/png" });
    const file2 = new File([new Uint8Array([3, 4])], "second.png", { type: "image/png" });
    const source1 = makeUploadedSource({ id: UPLOADED_SOURCE_ID, name: "first.png" });
    const source2Id = "66666666-6666-4666-8666-666666666668";
    const source2 = makeUploadedSource({ id: source2Id, name: "second.png" });

    let file2Attempts = 0;
    let dispatchAttempts = 0;
    const uploadAttachment = vi.fn(async (file: File) => {
      if (file === file1) return source1;
      file2Attempts += 1;
      if (file2Attempts === 1) {
        throw new OpeningApiError(500, "第二个文件上传失败");
      }
      return source2;
    });
    const dispatchRun = vi.fn(async () => {
      dispatchAttempts += 1;
      if (dispatchAttempts === 1) {
        throw new OpeningApiError(503, "派发暂时繁忙");
      }
      return { run: makeCompositeRun({ status: "completed" }), replayed: false };
    });

    const api = createMockApi({ uploadAttachment, dispatchRun });
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const fileInput = host.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    await act(async () => {
      setInputFiles(fileInput, [file1, file2]);
    });
    const getDispatchBtn = () =>
      Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes("派发任务"))!;

    // Attempt 1: file1 succeeds, file2 fails
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(uploadAttachment).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("第二个文件上传失败");

    // Attempt 2: file1 is cached (NOT uploaded again), file2 succeeds, dispatchRun fails
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(uploadAttachment).toHaveBeenCalledTimes(3);
    expect(uploadAttachment.mock.calls.filter(call => call[0] === file1)).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("派发暂时繁忙");

    // Attempt 3: BOTH file1 and file2 are cached, dispatchRun succeeds with both sourceIds
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(uploadAttachment).toHaveBeenCalledTimes(3);
    expect(dispatchRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourceIds: [UPLOADED_SOURCE_ID, source2Id] }),
    );
  });

  it("live-updates an open step WorkshopPane on poll, closes it when steered revision drops the step, and clears workshop on new run", async () => {
    vi.useFakeTimers();
    const quizJobId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
    const runningQuizRun = makeCompositeRun({
      id: RUN_ID,
      revision: 1,
      status: "running",
      steps: [
        {
          jobId: quizJobId,
          runId: RUN_ID,
          revision: 1,
          stepKey: "quiz",
          stepKind: "blind_quiz",
          title: "第 3 章盲测自检",
          state: "running",
          result: null,
          error: null,
          createdAt: ISO,
          updatedAt: ISO,
        },
      ],
    });
    const completedQuizRun = makeCompositeRun({
      id: RUN_ID,
      revision: 1,
      status: "running",
      steps: [
        {
          jobId: quizJobId,
          runId: RUN_ID,
          revision: 1,
          stepKey: "quiz",
          stepKind: "blind_quiz",
          title: "第 3 章盲测自检",
          state: "succeeded",
          result: {
            summaryText: "盲测已生成",
            citations: [],
            proposalIds: [],
            artifactRefs: [],
            blindQuizQuestions: [
              { questionId: "q-live", prompt: "动态刷新的特征值盲测题" },
            ],
          },
          error: null,
          createdAt: ISO,
          updatedAt: ISO,
        },
      ],
    });
    const steeredRunDroppedQuiz = makeCompositeRun({
      id: RUN_ID,
      revision: 2,
      status: "completed",
      steerInstruction: "改为冲刺计划",
      steps: [
        makeCompositeRun().steps[0]!,
      ],
    });

    let getCalls = 0;
    let dispatchCalls = 0;
    const api = createMockApi({
      dispatchRun: vi.fn(async () => {
        dispatchCalls += 1;
        if (dispatchCalls === 1) return { run: runningQuizRun, replayed: false };
        return {
          run: makeCompositeRun({ id: RUN_ID_2, status: "completed", goalSummary: "新任务 2" }),
          replayed: false,
        };
      }),
      getRun: vi.fn(async id => {
        if (id === RUN_ID_2) {
          return {
            run: makeCompositeRun({ id: RUN_ID_2, status: "completed", goalSummary: "新任务 2" }),
            proposals: [],
          };
        }
        getCalls += 1;
        if (getCalls === 1) return { run: runningQuizRun, proposals: [] };
        return { run: completedQuizRun, proposals: [] };
      }),
      steerRun: vi.fn(async () => ({ run: steeredRunDroppedQuiz })),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    const getDispatchBtn = () =>
      Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes("派发任务"))!;

    await act(async () => {
      setInputValue(composer, "先出盲测题");
    });
    await act(async () => {
      getDispatchBtn().click();
    });

    // Click running quiz pill -> workshop opens with empty state
    const quizPill = host.querySelector('button[data-step-kind="blind_quiz"]') as HTMLButtonElement;
    await act(async () => {
      quizPill.click();
    });
    expect(host.querySelector('[data-super-agent-workshop="blind_quiz"]')?.textContent).toContain(
      "当前还没有可作答的盲测题目",
    );

    // Poll ticks -> workshop live-updates with newly completed question
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(host.querySelector('[data-super-agent-workshop="blind_quiz"]')?.textContent).toContain(
      "动态刷新的特征值盲测题",
    );

    // Steer drops the quiz step -> workshop closes cleanly
    const steerInput = host.querySelector('input[aria-label="调整任务方向"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(steerInput, "改为冲刺计划");
    });
    const steerBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "调整方向",
    )!;
    await act(async () => {
      steerBtn.click();
    });
    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();

    // Open citation workshop on run 1, then dispatch run 2 -> workshop clears cleanly
    const citationBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("线代讲义第 3 章 · 第 12 页"),
    )!;
    await act(async () => {
      citationBtn.click();
    });
    expect(host.querySelector('[data-super-agent-workshop="citation"]')).not.toBeNull();

    await act(async () => {
      setInputValue(composer, "开启全新任务 2");
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID_2}"]`)).not.toBeNull();
    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();
  });

  it("keeps higher-version decided proposals monotonic against stale polls and shows an unavailable reset notice on 404 poll", async () => {
    vi.useFakeTimers();
    let getCalls = 0;
    const api = createMockApi({
      getRun: vi.fn(async () => {
        getCalls += 1;
        if (getCalls === 1) {
          return {
            run: makeCompositeRun({ status: "running" }),
            proposals: [makeProposal({ version: 1, status: "draft" })],
          };
        }
        if (getCalls === 2) {
          // Stale poll returns older version 1 draft after local accept bumped it to version 2
          return {
            run: makeCompositeRun({ status: "running" }),
            proposals: [makeProposal({ version: 1, status: "draft" })],
          };
        }
        throw new OpeningApiError(404, "未找到任务");
      }),
      decideProposal: vi.fn(async () =>
        makeProposal({
          version: 2,
          status: "accepted",
          result: { kind: "card", id: OBS_ID, href: "/opening/review" },
        }),
      ),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "测试建议单调性与 404 状态");
    });
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });

    // Accept proposal locally -> version 2 accepted
    const acceptBtn = host.querySelector(
      'button[data-proposal-action="accept"]',
    ) as HTMLButtonElement;
    await act(async () => {
      acceptBtn.click();
    });
    expect(host.textContent).toContain("已确认采纳");

    // Stale poll returns version 1 draft -> MUST NOT overwrite version 2 accepted
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(getCalls).toBe(2);
    expect(host.textContent).toContain("已确认采纳");
    expect(host.querySelector('button[data-proposal-action="accept"]')).toBeNull();

    // Next poll returns 404 -> hides steer/cancel buttons and shows unavailable notice + reset button
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(getCalls).toBe(3);
    const unavailableBanner = host.querySelector('[data-super-agent-run-unavailable="true"]');
    expect(unavailableBanner).not.toBeNull();
    expect(unavailableBanner?.textContent).toContain("当前任务记录已不可用");
    expect(host.querySelector('input[aria-label="调整任务方向"]')).toBeNull();
    expect(
      Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.trim() === "取消任务"),
    ).toBeUndefined();

    // Clicking reset clears the stale unavailable run view
    const resetBtn = Array.from(unavailableBanner!.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("清除并开始新任务"),
    )!;
    await act(async () => {
      resetBtn.click();
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).toBeNull();
  });

  it("reuses the exact same clientKey when retrying an identical failed dispatchRun and mints a new clientKey after editing the draft", async () => {
    const seenClientKeys: Array<string | undefined> = [];
    let attempts = 0;
    const api = createMockApi({
      dispatchRun: vi.fn(async input => {
        seenClientKeys.push(input.clientKey);
        attempts += 1;
        if (attempts <= 2) {
          throw new OpeningApiError(503, "派发网络超时");
        }
        return { run: makeCompositeRun({ status: "completed" }), replayed: false };
      }),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    const getDispatchBtn = () =>
      Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes("派发任务"))!;

    // Attempt 1 fails -> records initial clientKey
    await act(async () => {
      setInputValue(composer, "帮我整理线性代数重点");
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(seenClientKeys).toHaveLength(1);
    expect(typeof seenClientKeys[0]).toBe("string");
    expect(seenClientKeys[0]!.length).toBeGreaterThan(0);

    // Attempt 2 with identical payload -> MUST reuse the exact same clientKey
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(seenClientKeys).toHaveLength(2);
    expect(seenClientKeys[1]).toBe(seenClientKeys[0]);

    // Edit text after failure -> MUST mint a fresh clientKey
    await act(async () => {
      setInputValue(composer, "帮我整理线性代数第 3 章重点");
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(seenClientKeys).toHaveLength(3);
    expect(seenClientKeys[2]).not.toBe(seenClientKeys[0]);

    // Subsequent submission with the same text after success -> MUST mint a fresh clientKey
    await act(async () => {
      setInputValue(composer, "帮我整理线性代数第 3 章重点");
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(seenClientKeys).toHaveLength(4);
    expect(seenClientKeys[3]).not.toBe(seenClientKeys[2]);
  });

  it("clears rendered proposals and closes an open proposal workshop when handleCancel succeeds", async () => {
    const api = createMockApi({
      listRuns: vi.fn(async () => [makeCompositeRun({ status: "running" })]),
      getRun: vi.fn(async () => ({
        run: makeCompositeRun({ status: "running" }),
        proposals: [makeProposal({ status: "draft" })],
      })),
      cancelRun: vi.fn(async () => ({
        run: makeCompositeRun({ revision: 2, status: "cancelled" }),
        replayed: false,
      })),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    // Open proposal in workshop so it is visible in both stream and SplitView
    const inspectBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "详情",
    )!;
    await act(async () => {
      inspectBtn.click();
    });
    expect(host.querySelector('[data-super-agent-workshop="proposal"]')).not.toBeNull();
    expect(host.querySelectorAll('button[data-proposal-action="accept"]').length).toBeGreaterThan(0);

    // Cancel run -> clears proposals and closes proposal workshop cleanly
    const cancelBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "取消任务",
    )!;
    await act(async () => {
      cancelBtn.click();
    });

    expect(api.cancelRun).toHaveBeenCalledWith(RUN_ID, { expectedRevision: 1 });
    expect(host.textContent).toContain("任务已取消");
    expect(host.querySelectorAll('button[data-proposal-action="accept"]')).toHaveLength(0);
    expect(host.textContent).not.toContain("待确认建议");
    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();
  });

  it("closes a step-bound citation workshop when steering drops that step", async () => {
    const steeredWithoutSprint = makeCompositeRun({
      revision: 2,
      status: "completed",
      steerInstruction: "只要盲测题",
      steps: [makeCompositeRun().steps[1]!],
    });
    const api = createMockApi({
      listRuns: vi.fn(async () => [makeCompositeRun({ status: "running" })]),
      getRun: vi.fn(async () => ({
        run: makeCompositeRun({ status: "running" }),
        proposals: [],
      })),
      steerRun: vi.fn(async () => ({ run: steeredWithoutSprint })),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const citationBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("线代讲义第 3 章 · 第 12 页"),
    )!;
    await act(async () => {
      citationBtn.click();
    });
    expect(host.querySelector('[data-super-agent-workshop="citation"]')).not.toBeNull();

    const steerInput = host.querySelector('input[aria-label="调整任务方向"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(steerInput, "只要盲测题");
    });
    const steerBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "调整方向",
    )!;
    await act(async () => {
      steerBtn.click();
    });

    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();
  });

  it("surfaces a calm dismissible unavailable notice when initialRunId fails with 404 or 403", async () => {
    for (const status of [404, 403] as const) {
      const api = createMockApi({
        getRun: vi.fn(async () => {
          throw new OpeningApiError(status, status === 404 ? "任务不存在" : "无权访问");
        }),
      });
      await act(async () => {
        root.render(
          createElement(SuperAgentWorkspace, {
            key: `deep-link-${status}`,
            mode: "agent",
            initialRunId: RUN_ID,
            api,
          }),
        );
      });

      const notice = host.querySelector('[data-super-agent-initial-run-unavailable="true"]');
      expect(notice).not.toBeNull();
      expect(notice?.textContent).toContain("该学习任务记录已不存在或无权查看");

      const dismissBtn = Array.from(notice!.querySelectorAll("button")).find(btn =>
        btn.textContent?.includes("我知道了"),
      )!;
      await act(async () => {
        dismissBtn.click();
      });
      expect(host.querySelector('[data-super-agent-initial-run-unavailable="true"]')).toBeNull();
    }
  });

  it("replaces an existing course chip when picking a different course from the @ context picker", async () => {
    const api = createMockApi({
      listCourses: vi.fn(async () => [
        { id: COURSE_1, title: "线性代数", archivedAt: null },
        { id: COURSE_2, title: "概率论", archivedAt: null },
      ]),
      listSources: vi.fn(async () => [
        makeUploadedSource({ id: SOURCE_ID, name: "线代讲义.pdf" }),
      ]),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const openPicker = async () => {
      const btn = Array.from(host.querySelectorAll("button")).find(
        item => item.textContent?.trim() === "上下文",
      )!;
      await act(async () => {
        btn.click();
      });
    };

    const pickOption = async (label: string) => {
      const option = Array.from(
        host.querySelectorAll('ul[aria-label="可选学习上下文"] button'),
      ).find(btn => btn.textContent?.includes(label)) as HTMLButtonElement;
      expect(option).toBeDefined();
      await act(async () => {
        option.click();
      });
    };

    // Pick course 1 + source 1
    await openPicker();
    await pickOption("线性代数");
    await openPicker();
    await pickOption("线代讲义.pdf");

    // Pick course 2 -> must replace course 1 while preserving source 1
    await openPicker();
    await pickOption("概率论");

    const selectedChips = Array.from(
      host.querySelectorAll('ul[aria-label="已选学习上下文"] li'),
    ).map(li => li.textContent?.trim() ?? "");
    expect(selectedChips).toHaveLength(2);
    expect(selectedChips.some(text => text.includes("概率论"))).toBe(true);
    expect(selectedChips.some(text => text.includes("线代讲义.pdf"))).toBe(true);
    expect(selectedChips.some(text => text.includes("线性代数"))).toBe(false);

    // Dispatch binds the single selected courseId (COURSE_2) + sourceId
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "帮我复习概率论");
    });
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });
    expect(api.dispatchRun).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: COURSE_2,
        sourceIds: [SOURCE_ID],
      }),
    );
  });

  it("preserves the original text-only clientKey across an unrelated attachment upload 409 error", async () => {
    const seenClientKeys: Array<string | undefined> = [];
    let dispatchAttempts = 0;
    const api = createMockApi({
      uploadAttachment: vi.fn(async () => {
        throw new OpeningApiError(409, "上传冲突，请重新选择文件");
      }),
      dispatchRun: vi.fn(async input => {
        seenClientKeys.push(input.clientKey);
        dispatchAttempts += 1;
        if (dispatchAttempts === 1) {
          throw new OpeningApiError(503, "响应丢失，请重试");
        }
        return { run: makeCompositeRun({ status: "completed" }), replayed: false };
      }),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    const fileInput = host.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const getDispatchBtn = () =>
      Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes("派发任务"))!;

    // Step 1: text-only dispatch fails (response lost) -> saves clientKey for text T
    await act(async () => {
      setInputValue(composer, "帮我复盘第 3 章特征值证明");
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(seenClientKeys).toHaveLength(1);
    const originalClientKey = seenClientKeys[0];
    expect(typeof originalClientKey).toBe("string");

    // Step 2: attach conflicting file -> upload fails with 409 BEFORE dispatchRun
    const conflictFile = new File([new Uint8Array([7, 7, 7])], "conflict.png", { type: "image/png" });
    await act(async () => {
      setInputFiles(fileInput, [conflictFile]);
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(api.uploadAttachment).toHaveBeenCalledTimes(1);
    expect(seenClientKeys).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("上传冲突");

    // Step 3: remove conflicting file and retry text T -> MUST send the exact original clientKey!
    const removeFileBtn = host.querySelector(
      'button[aria-label="移除 conflict.png"]',
    ) as HTMLButtonElement;
    expect(removeFileBtn).not.toBeNull();
    await act(async () => {
      removeFileBtn.click();
    });
    await act(async () => {
      getDispatchBtn().click();
    });
    expect(seenClientKeys).toHaveLength(2);
    expect(seenClientKeys[1]).toBe(originalClientKey);
  });

  it("resets run state cleanly and surfaces unavailable notice when switching initialRunId prop", async () => {
    const firstRun = makeCompositeRun({ id: RUN_ID, status: "completed", goalSummary: "首个任务" });
    const api = createMockApi({
      getRun: vi.fn(async id => {
        if (id === RUN_ID) return { run: firstRun, proposals: [] };
        throw new OpeningApiError(404, "目标任务不存在");
      }),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialRunId: RUN_ID, api }));
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).not.toBeNull();
    expect(host.textContent).toContain("首个任务");

    // Switch initialRunId to an unavailable run on the same mounted workspace
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialRunId: RUN_ID_2, api }));
    });
    expect(api.getRun).toHaveBeenCalledWith(RUN_ID_2, expect.any(AbortSignal));
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).toBeNull();
    const notice = host.querySelector('[data-super-agent-initial-run-unavailable="true"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain("该学习任务记录已不存在或无权查看");
  });

  it("persists blind-quiz draft answers and temporary saved state across workshop close and reopen", async () => {
    const api = createMockApi({
      listRuns: vi.fn(async () => [makeCompositeRun({ status: "completed" })]),
      getRun: vi.fn(async () => ({ run: makeCompositeRun({ status: "completed" }), proposals: [] })),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const openQuiz = async () => {
      const btn = Array.from(host.querySelectorAll("button")).find(
        item => item.textContent?.trim() === "开始盲测",
      )!;
      await act(async () => {
        btn.click();
      });
    };

    await openQuiz();
    const textarea = host.querySelector('textarea[aria-label="第 1 题作答"]') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();
    await act(async () => {
      setInputValue(textarea, "相似矩阵有相同的特征多项式 det(λI - P^-1AP) = det(λI - A)");
    });

    const saveDraftBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "暂存作答",
    )!;
    expect(saveDraftBtn).toBeDefined();
    await act(async () => {
      saveDraftBtn.click();
    });
    expect(host.querySelector('[data-super-agent-workshop="blind_quiz"]')?.textContent).toContain(
      "已暂存本轮作答",
    );

    // Close workshop completely
    const closeBtn = host.querySelector('button[aria-label="收起右侧工作台"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    expect(host.querySelector('[data-super-agent-workshop="blind_quiz"]')).toBeNull();

    // Reopen blind-quiz workshop -> typed answer AND temporary saved status are preserved!
    await openQuiz();
    const reopenedTextarea = host.querySelector(
      'textarea[aria-label="第 1 题作答"]',
    ) as HTMLTextAreaElement;
    expect(reopenedTextarea.value).toBe(
      "相似矩阵有相同的特征多项式 det(λI - P^-1AP) = det(λI - A)",
    );
    expect(host.querySelector('[data-super-agent-workshop="blind_quiz"]')?.textContent).toContain(
      "已暂存本轮作答",
    );
  });

  it("ignores a late dispatchRun resolution if initialRunId changed mid-flight on the same mounted instance", async () => {
    const pendingDispatch = deferred<Awaited<ReturnType<SuperAgentApi["dispatchRun"]>>>();
    const staleDispatchedRun = makeCompositeRun({
      id: RUN_ID,
      status: "running",
      goalSummary: "过期的派发任务",
    });
    const newlyLinkedRun = makeCompositeRun({
      id: RUN_ID_2,
      status: "completed",
      goalSummary: "新链接的目标任务",
    });

    const api = createMockApi({
      dispatchRun: vi.fn(() => pendingDispatch.promise),
      getRun: vi.fn(async id => {
        if (id === RUN_ID_2) return { run: newlyLinkedRun, proposals: [] };
        return { run: staleDispatchedRun, proposals: [] };
      }),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialRunId: null, api }));
    });

    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "过期的派发任务");
    });
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });
    expect(api.dispatchRun).toHaveBeenCalledTimes(1);

    // While dispatchRun is still in flight, initialRunId switches to RUN_ID_2 on the same instance.
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialRunId: RUN_ID_2, api }));
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID_2}"]`)).not.toBeNull();
    expect(host.textContent).toContain("新链接的目标任务");

    // Now the stale dispatch resolves -> MUST NOT overwrite RUN_ID_2!
    await act(async () => {
      pendingDispatch.resolve({ run: staleDispatchedRun, replayed: false });
    });

    const activeRunEl = host.querySelector(`[data-super-agent-run="${RUN_ID_2}"]`);
    expect(activeRunEl).not.toBeNull();
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).toBeNull();
    expect(activeRunEl?.textContent).toContain("新链接的目标任务");
    expect(activeRunEl?.textContent).not.toContain("过期的派发任务");
    expect(api.getRun).not.toHaveBeenCalledWith(RUN_ID);
  });

  it("forwards teachingCompileEnabled={false} to standalone TeachingContinueEntry and hides compile CTA", async () => {
    const standaloneActivity: TeachingActivity = {
      id: "11111111-1111-4111-8111-111111111119",
      workspaceId: WS_ID,
      ownerUserId: USER_ID,
      courseId: null,
      status: "active",
      generateStatus: "ready",
      intentKind: "topic",
      intentSummary: "特征值独立主题学习",
      sourceIds: [],
      pathVersion: 1,
      contentVersion: 0,
      clientKey: "today-topic:disabled-compiler",
      createdAt: ISO,
      updatedAt: ISO,
    };
    const api = createMockApi();
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));

    await act(async () => {
      root.render(
        createElement(
          OpeningCapabilitiesContext.Provider,
          {
            value: {
              ...CLOSED_CAPABILITIES,
              teachingLoop: { api: true, ui: true },
            },
          },
          createElement(SuperAgentWorkspace, {
            mode: "today",
            todayState: { kind: "empty", courses: { status: "ready", items: [] } },
            todayActivities: [standaloneActivity],
            timeZone: "Etc/UTC",
            teachingCompileEnabled: false,
            api,
          }),
        ),
      );
    });

    const primaryCta = host.querySelector<HTMLButtonElement>(
      'button[data-today-primary-cta="true"]',
    );
    expect(primaryCta).not.toBeNull();

    await act(async () => {
      primaryCta!.click();
    });

    expect(host.querySelector('[data-teaching-continue-entry="card"]')).not.toBeNull();
    expect(host.querySelector('[data-teaching-content-state="disabled"]')).not.toBeNull();
    expect(host.querySelector('[data-teaching-request-compile="true"]')).toBeNull();
    expect(host.textContent).not.toContain("生成并开始学习");
  });

  it("renders today cold-start intent chips (max 3 by default with collapsible 更多模板), prefills & focuses without auto-dispatching, exposes flagship links, and hides chips/onboarding during active runs", async () => {
    const api = createMockApi();
    const emptyState: TodayResumeState = {
      kind: "empty",
      courses: { status: "ready", items: [] },
    };

    await act(async () => {
      root.render(
        createElement(SuperAgentWorkspace, {
          mode: "today",
          todayState: emptyState,
          timeZone: "Asia/Shanghai",
          api,
        }),
      );
    });

    const subtitle = host.querySelector('[data-super-agent-subtitle="today"]');
    expect(subtitle?.textContent).toContain("先看独立掌握进度与今日重点，所有安排变更由你确认");

    const chipsList = host.querySelector('[data-super-agent-intent-chips="today"]');
    expect(chipsList).not.toBeNull();
    const prefillButtons = chipsList!.querySelectorAll<HTMLButtonElement>(
      'button[data-intent-chip-kind="prefill"]',
    );
    const defaultNavLinks = chipsList!.querySelectorAll<HTMLAnchorElement>(
      'a[data-intent-chip-kind="navigate"]',
    );
    expect(prefillButtons).toHaveLength(2);
    expect(defaultNavLinks).toHaveLength(1);
    expect(defaultNavLinks[0]?.getAttribute("href")).toBe("/opening/courses/cartridges/stack-408");

    const moreToggle = chipsList!.querySelector<HTMLButtonElement>(
      'button[data-super-agent-more-chips="true"]',
    );
    expect(moreToggle).not.toBeNull();
    expect(moreToggle?.textContent).toContain("更多模板");
    expect(moreToggle?.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      moreToggle!.click();
    });
    expect(moreToggle?.getAttribute("aria-expanded")).toBe("true");

    const navLinks = chipsList!.querySelectorAll<HTMLAnchorElement>(
      'a[data-intent-chip-kind="navigate"]',
    );
    expect(navLinks).toHaveLength(2);
    expect(Array.from(navLinks).map(link => link.getAttribute("href"))).toEqual([
      "/opening/courses/cartridges/stack-408",
      "/opening/courses/cartridges",
    ]);
    const todayNavigateLinkCalls = recordedLinkProps.filter(entry => entry.chipKind === "navigate");
    expect(todayNavigateLinkCalls.length).toBeGreaterThanOrEqual(2);
    expect(todayNavigateLinkCalls.every(entry => entry.prefetch === false)).toBe(true);
    expect([...new Set(todayNavigateLinkCalls.map(entry => entry.href))]).toEqual([
      "/opening/courses/cartridges/stack-408",
      "/opening/courses/cartridges",
    ]);

    const input = host.querySelector('textarea[aria-label="向 AI 提问"]') as HTMLTextAreaElement;
    expect(input.value).toBe("");

    await act(async () => {
      prefillButtons[0]!.click();
    });

    expect(input.value).toBe("上传带答案讲义，封存答案并出 3 题盲测");
    expect(document.activeElement).toBe(input);
    expect(api.dispatchRun).not.toHaveBeenCalled();
    expect(api.uploadAttachment).not.toHaveBeenCalled();
    expect(host.querySelector("[data-super-agent-workshop]")).toBeNull();

    // Dispatching hides intent chips and onboarding clutter while a run is active; 新任务 resets cleanly.
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });
    expect(api.dispatchRun).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-super-agent-intent-chips="today"]')).toBeNull();
    expect(host.querySelector('section[aria-label="开始第一门课程"]')).toBeNull();

    const newTaskBtn = host.querySelector<HTMLButtonElement>('button[data-super-agent-new-task="true"]');
    expect(newTaskBtn).not.toBeNull();
    expect(newTaskBtn?.textContent).toContain("新任务");

    const cancelBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "取消任务",
    )!;
    expect(cancelBtn).toBeDefined();
    await act(async () => {
      cancelBtn.click();
    });
    const resetBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "开始新任务",
    )!;
    expect(resetBtn).toBeDefined();
    await act(async () => {
      resetBtn.click();
    });
    expect(host.querySelector('[data-super-agent-intent-chips="today"]')).not.toBeNull();
    expect(host.querySelector('section[aria-label="开始第一门课程"]')).not.toBeNull();
  });

  it("renders agent cold-start intent chips in zh and en (max 3 default + 更多模板), prefills without auto-submitting, and collapses on linked active run", async () => {
    const api = createMockApi();
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api }));
    });

    const subtitleZh = host.querySelector('[data-super-agent-subtitle="agent"]');
    expect(subtitleZh?.textContent).toBe("贴外部 AI 讲解验真懂、封存讲义答案盲测，或随时追问沉淀笔记");

    const chipsList = host.querySelector('[data-super-agent-intent-chips="agent"]');
    expect(chipsList).not.toBeNull();
    const prefillButtons = chipsList!.querySelectorAll<HTMLButtonElement>(
      'button[data-intent-chip-kind="prefill"]',
    );
    expect(prefillButtons).toHaveLength(2);
    expect(chipsList!.querySelectorAll('a[data-intent-chip-kind="navigate"]')).toHaveLength(1);

    const moreToggle = chipsList!.querySelector<HTMLButtonElement>(
      'button[data-super-agent-more-chips="true"]',
    )!;
    expect(moreToggle.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      moreToggle.click();
    });
    expect(moreToggle.getAttribute("aria-expanded")).toBe("true");

    const navLinks = chipsList!.querySelectorAll<HTMLAnchorElement>(
      'a[data-intent-chip-kind="navigate"]',
    );
    expect(navLinks).toHaveLength(2);
    expect(Array.from(navLinks).map(link => link.getAttribute("href"))).toEqual([
      "/opening/map",
      "/opening/courses/cartridges",
    ]);
    const agentNavigateLinkCalls = recordedLinkProps.filter(entry => entry.chipKind === "navigate");
    expect(agentNavigateLinkCalls.length).toBeGreaterThanOrEqual(2);
    expect(agentNavigateLinkCalls.every(entry => entry.prefetch === false)).toBe(true);
    expect([...new Set(agentNavigateLinkCalls.map(entry => entry.href))]).toEqual([
      "/opening/map",
      "/opening/courses/cartridges",
    ]);

    const input = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      prefillButtons[1]!.click();
    });
    expect(input.value).toBe("按 IELTS 写作四维量规批改并给改写建议");
    expect(document.activeElement).toBe(input);
    expect(api.dispatchRun).not.toHaveBeenCalled();

    // Switching locale updates header subtitle and chips to English without network requests.
    await act(async () => {
      setOpeningLocale("en");
    });
    expect(host.querySelector("h1")?.textContent).toBe("AI Assistant");
    expect(host.querySelector('[data-super-agent-subtitle="agent"]')?.textContent).toContain(
      "Blind-check ChatGPT explanations, seal handout answers",
    );
    expect(
      host
        .querySelector('[data-intent-chip-id="agent-knowledge-map"]')
        ?.getAttribute("href"),
    ).toBe("/opening/map");
    expect(host.textContent).toContain("Personal Knowledge Map");

    // When an initialRunId loads a run, chips collapse immediately and 新任务 resets back.
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialRunId: RUN_ID, api }));
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).not.toBeNull();
    expect(host.querySelector('[data-super-agent-intent-chips="agent"]')).toBeNull();
    const newTaskBtn = host.querySelector<HTMLButtonElement>('button[data-super-agent-new-task="true"]')!;
    expect(newTaskBtn).not.toBeNull();
    await act(async () => {
      newTaskBtn.click();
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).toBeNull();
    expect(host.querySelector('[data-super-agent-intent-chips="agent"]')).not.toBeNull();
  });

  it("blocks 新任务 reset while dispatch or steer is in flight and keeps stream ahead of composer in DOM/Tab order", async () => {
    const firstRun = makeCompositeRun({ id: RUN_ID, status: "completed", goalSummary: "当前展示任务" });
    const nextRun = makeCompositeRun({ id: RUN_ID_2, status: "completed", goalSummary: "新派发完成的任务" });
    const pendingDispatch = deferred<Awaited<ReturnType<SuperAgentApi["dispatchRun"]>>>();
    const pendingSteer = deferred<Awaited<ReturnType<SuperAgentApi["steerRun"]>>>();
    const api = createMockApi({
      getRun: vi.fn(async id => ({
        run: id === RUN_ID_2 ? nextRun : firstRun,
        proposals: [],
      })),
      dispatchRun: vi.fn(() => pendingDispatch.promise),
      steerRun: vi.fn(() => pendingSteer.promise),
    });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialRunId: RUN_ID, api }));
    });

    const runSection = host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)!;
    const composerSection = host.querySelector('section[aria-label="任务输入台"]')!;
    expect(runSection).not.toBeNull();
    expect(composerSection).not.toBeNull();
    // Visual order === DOM/Tab order: run stream precedes composer section directly in the DOM.
    expect(Boolean(runSection.compareDocumentPosition(composerSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const newTaskBtn = () => host.querySelector<HTMLButtonElement>('button[data-super-agent-new-task="true"]')!;
    expect(newTaskBtn().disabled).toBe(false);

    // Start a deferred steer while the run is displayed -> 新任务 must be disabled and ignore clicks.
    const steerInput = host.querySelector('input[aria-label="调整任务方向"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(steerInput, "先讲核心定理");
    });
    const steerBtn = Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.trim() === "调整方向")!;
    await act(async () => {
      steerBtn.click();
    });
    expect(newTaskBtn().disabled).toBe(true);
    await act(async () => {
      newTaskBtn().click();
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).not.toBeNull();

    await act(async () => {
      pendingSteer.resolve({ run: { ...firstRun, revision: 2, steerInstruction: "先讲核心定理" } });
    });
    expect(newTaskBtn().disabled).toBe(false);

    // Start a deferred follow-up dispatch while firstRun is displayed -> 新任务 must stay blocked.
    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(composer, "新派发完成的任务");
    });
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      dispatchBtn.click();
    });
    expect(api.dispatchRun).toHaveBeenCalledTimes(1);
    expect(newTaskBtn().disabled).toBe(true);

    // Clicking 新任务 (and even bypassing disabled on the Reset button inside RunStream) must NOT clear or invalidate the in-flight dispatch!
    await act(async () => {
      newTaskBtn().click();
    });
    const streamResetBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.trim() === "开始新任务",
    );
    if (streamResetBtn) {
      await act(async () => {
        streamResetBtn.click();
      });
    }
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID}"]`)).not.toBeNull();

    // When the deferred dispatch resolves, the newly created run MUST appear in the workspace.
    await act(async () => {
      pendingDispatch.resolve({ run: nextRun, replayed: false });
    });
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID_2}"]`)).not.toBeNull();
    expect(host.textContent).toContain("新派发完成的任务");
    expect(newTaskBtn().disabled).toBe(false);
  });

  it("resolves and dispatches initialSourceId beyond the first 12 uploaded sources", async () => {
    const sources = Array.from({ length: 14 }, (_, idx) =>
      makeUploadedSource({
        id: `10000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
        name: `讲义-${idx + 1}.pdf`,
        uploadState: "uploaded",
      }),
    );
    const thirteenth = sources[12]!;
    const api = createMockApi({ listSources: vi.fn(async () => sources) });

    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", initialSourceId: thirteenth.id, api }));
    });
    await vi.waitFor(() => expect(host.textContent).toContain(thirteenth.name));

    const composer = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    await act(async () => setInputValue(composer, "整理这份讲义的要点"));
    const dispatchBtn = Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes("派发任务"))!;
    await act(async () => dispatchBtn.click());
    await vi.waitFor(() => expect(api.dispatchRun).toHaveBeenCalledTimes(1));
    expect(api.dispatchRun).toHaveBeenCalledWith(expect.objectContaining({ sourceIds: [thirteenth.id] }));
  });

  it("auto-dispatches initialAutoAnalyze once without calling listRuns and strips analyze/sourceId from URL", async () => {
    const sourceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const courseId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const createdRun = makeCompositeRun({ id: RUN_ID_2, status: "running", goalSummary: "材料深度分析" });
    window.history.replaceState(null, "", `/opening/agent?sourceId=${sourceId}&courseId=${courseId}&analyze=1`);
    const onConsumed = vi.fn();
    const api = createMockApi({
      dispatchRun: vi.fn(async () => ({ run: createdRun, replayed: false })),
      getRun: vi.fn(async () => ({ run: createdRun, proposals: [] })),
    });
    await act(async () => {
      root.render(
        createElement(SuperAgentWorkspace, {
          mode: "agent",
          api,
          initialAutoAnalyze: { sourceIds: [sourceId], courseId },
          onAutoAnalyzeConsumed: onConsumed,
        }),
      );
    });
    expect(api.listRuns).not.toHaveBeenCalled();
    expect(api.dispatchRun).toHaveBeenCalledTimes(1);
    expect(api.dispatchRun).toHaveBeenCalledWith(
      expect.objectContaining({ sourceIds: [sourceId], courseId }),
    );
    expect(onConsumed).toHaveBeenCalledWith(RUN_ID_2);
    expect(window.location.search).toContain(`run=${RUN_ID_2}`);
    expect(window.location.search).toContain("mode=super");
    expect(window.location.search).not.toContain("analyze=1");
    expect(window.location.search).not.toContain("sourceId=");
    expect(host.querySelector(`[data-super-agent-run="${RUN_ID_2}"]`)).not.toBeNull();
  });

  it("does not auto-dispatch when initialAutoAnalyze has empty sourceIds", async () => {
    const api = createMockApi();
    await act(async () => {
      root.render(
        createElement(SuperAgentWorkspace, {
          mode: "agent",
          api,
          initialAutoAnalyze: { sourceIds: [] },
        }),
      );
    });
    expect(api.dispatchRun).not.toHaveBeenCalled();
    expect(api.listRuns).toHaveBeenCalledTimes(1);
  });

  it("reuses the same clientKey across remount while auto-analyze dispatch is in flight", async () => {
    window.sessionStorage.clear();
    const sourceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    let resolveFirst!: (v: { run: ReturnType<typeof makeCompositeRun>; replayed: boolean }) => void;
    const keys: string[] = [];
    const api = createMockApi({
      dispatchRun: vi.fn((input: { clientKey?: string }) => {
        keys.push(String(input.clientKey));
        return new Promise<{ run: ReturnType<typeof makeCompositeRun>; replayed: boolean }>(resolve => { resolveFirst = resolve; });
      }),
    });
    await act(async () => { root.render(createElement(SuperAgentWorkspace, { mode: "agent", api, initialAutoAnalyze: { sourceIds: [sourceId] } })); });
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { root.render(createElement(SuperAgentWorkspace, { mode: "agent", api, initialAutoAnalyze: { sourceIds: [sourceId] } })); });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    await act(async () => {
      resolveFirst({ run: makeCompositeRun({ id: RUN_ID_2, status: "running" }), replayed: false });
    });
  });

  it("attaches uploaded files to selected course before dispatchRun and retains upload cache on membership retry", async () => {
    const file = new File(["calc"], "calc.pdf", { type: "application/pdf" });
    const uploadAttachment = vi.fn().mockResolvedValue(
      makeUploadedSource({ id: UPLOADED_SOURCE_ID, name: "calc.pdf", mime: "application/pdf" }),
    );
    let attachAttempts = 0;
    const ensureCourseMaterials = vi.fn(async () => {
      attachAttempts += 1;
      if (attachAttempts === 1) throw new OpeningApiError(409, "课程归入暂时失败，请重试");
    });
    const dispatchRun = vi.fn().mockResolvedValue({ run: makeCompositeRun({ status: "running" }), replayed: false });
    const listCourses = vi.fn().mockResolvedValue([{ id: COURSE_1, title: "高等数学", archivedAt: null }]);
    const api = createMockApi({ uploadAttachment, ensureCourseMaterials, dispatchRun, listCourses });
    await act(async () => {
      root.render(createElement(SuperAgentWorkspace, { mode: "agent", api, initialCourseId: COURSE_1 }));
    });
    expect(host.textContent).toContain("高等数学");
    const fileInput = host.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    await act(async () => { setInputFiles(fileInput, [file]); });
    const getDispatchBtn = () => Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes("派发任务"))!;

    await act(async () => { getDispatchBtn().click(); });
    expect(uploadAttachment).toHaveBeenCalledTimes(1);
    expect(ensureCourseMaterials).toHaveBeenCalledWith(COURSE_1, [UPLOADED_SOURCE_ID]);
    expect(dispatchRun).not.toHaveBeenCalled();

    await act(async () => { getDispatchBtn().click(); });
    expect(uploadAttachment).toHaveBeenCalledTimes(1);
    expect(ensureCourseMaterials).toHaveBeenCalledTimes(2);
    expect(dispatchRun).toHaveBeenCalledWith(expect.objectContaining({ courseId: COURSE_1, sourceIds: [UPLOADED_SOURCE_ID] }));
  });
});
