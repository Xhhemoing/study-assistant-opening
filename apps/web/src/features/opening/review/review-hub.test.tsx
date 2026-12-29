// @vitest-environment jsdom
import { act } from "react";
import { createInitialLoopState } from "../practice/workbench-local-store";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  learningCardSessionCommandSchema,
  learningLifecycleWriteCommandSchema,
  type GoalLongTermCommitment,
  type LearningCardSession,
  type LearningLifecycleResult,
  type ReviewCard,
  type ReviewQueueItem,
  type ReviewState,
} from "@aistudy/contracts";
import type { OpeningCardsClient } from "../cards/cards-client";
import { ReviewHub } from "./review-hub";

const mockListDue = vi.fn<OpeningCardsClient["listDue"]>();

vi.mock("../../auth/session-identity", () => ({
  getVerifiedSessionNamespace: () => "verified-review-reentry-test",
  getVerifiedSessionIdentity: () => ({ id: "review-owner", workspaceId: "review-workspace" }),
}));

vi.mock("../assistant/conversation-object-context", () => ({
  useConversationObjectHref: () => (href: string) => href,
}));

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock("../client/api", () => ({
  createOpeningApi: () => ({
    listTasks: vi.fn(async () => ({ tasks: [] })),
  }),
}));

vi.mock("../cards/cards-client", () => ({
  createOpeningCardsClient: () => ({
    listDue: mockListDue,
  }),
}));

vi.mock("./offline-lease-bar", () => ({
  OfflineLeaseBar: () => <div data-testid="offline-lease-stub" />,
}));

vi.mock("./budget-card-session", () => ({
  BudgetCardSession: ({ initialActivityId }: { initialActivityId: string }) => (
    <div data-testid="budget-card-session-mounted">{initialActivityId}</div>
  ),
}));

function makeDueItems(count: number): ReviewQueueItem[] {
  const iso = "2026-12-06T08:00:00.000Z";
  return Array.from({ length: count }, (_, idx) => {
    const suffix = String(idx + 1).padStart(12, "0");
    const cardId = `11111111-1111-4111-8111-${suffix}`;
    const card: ReviewCard = {
      id: cardId,
      ownerUserId: "99999999-9999-4999-8999-999999999999",
      front: `Q-${idx + 1}`,
      back: `A-${idx + 1}`,
      sourceDocumentId: null,
      syllabusPointId: null,
      tags: ["review:concept"],
      courseId: null,
      skillLabel: null,
      archived: false,
      contentVersion: 1,
      pausedUntil: null,
      maintainUntil: null,
      excludeFromAssessment: false,
      createdAt: "2026-10-01T00:00:00.000Z",
    };
    const state: ReviewState = {
      cardId,
      ease: 2.5,
      intervalDays: 1,
      dueAt: iso,
      reps: 1,
      lapses: 0,
      lastGrade: "good",
      updatedAt: iso,
      srsVersion: "fsrs-5.4.2",
    };
    return { card, state, goalPriority: 1 };
  });
}

const goalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const courseId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeCommitment(overrides: Partial<GoalLongTermCommitment> = {}): GoalLongTermCommitment {
  return {
    goalId,
    title: "线性代数期末目标",
    courseIds: [courseId],
    revision: 3,
    lifecycle: "active",
    maintenanceIntervalDays: null,
    hibernation: {
      hibernating: false,
      hibernatedAt: null,
      resumedAt: null,
      reason: null,
    },
    woop: null,
    artifactCycle: null,
    lastDebtWriteDown: null,
    ...overrides,
  };
}

function makeLifecycleResult(revision = 4): LearningLifecycleResult {
  return {
    goal: {
      id: goalId,
      workspaceId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      courseIds: [courseId],
      title: "线性代数期末目标",
      kind: "final-exam",
      targetDate: "2026-12-30",
      examDate: "2026-12-30",
      weeklyMinutes: 180,
      priority: 3,
      learningMode: "exam",
      successCriteria: "掌握核心定理与计算",
      revision,
      lifecycle: "active",
      maintenanceIntervalDays: null,
      milestones: [],
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-12-06T08:00:00.000Z",
    },
    acceptedPolicy: "keep",
    message: "已更新目标分片节奏。",
    debtWriteDown: {
      enabled: true,
      evaluatedOverdueCards: 45,
      rescheduledCards: 30,
      retainedTodayCards: 15,
      spreadDays: 7,
      dailyCapCards: 15,
      scheduleByDay: [{ dayOffset: 0, localDate: "2026-12-06", count: 15 }],
      preservedStabilityGuaranteed: true,
      executedAt: "2026-12-06T08:00:00.000Z",
    },
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  window.history.replaceState(null, "", "/opening/review?strategy=gentle_7d");
  mockListDue.mockReset();
  mockListDue.mockResolvedValue(makeDueItems(45));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps device retests anonymous and links the due 408 paper without mixing it into the course grade", async () => {
  mockListDue.mockResolvedValue([]);
  const key = "aistudy.workbench.loop.v1:verified-review-reentry-test";
  const row = { id: "r1", originalProblemId: "p1", followUpProblemId: "p2", subject: "cs408_pages", nodeId: "n1",
    conceptTitle: "不提前透露的考点", createdDayKey: "2026-12-16", createdAt: 1, dueAt: 1000 };
  localStorage.setItem(key, JSON.stringify({ ...createInitialLoopState(), retestHooks: [row] }));
  try {
    await act(async () => root.render(<ReviewHub initialTab="retests" />));
    expect(host.textContent).toContain("本机闭卷复测");
    expect(host.textContent).not.toMatch(/不提前透露的考点|今天到期的复习已完成|当前没有可开始的任务/);
    expect(host.querySelector('a[href*="retestAt=1000"]')?.getAttribute("href")).toBe("/opening/practice?view=studio&discipline=cs408&retestAt=1000");
  } finally { localStorage.removeItem(key); }
});

it.each(["all", "retests"] as const)("shows the same account's outstanding handout on %s without claiming completion", async tab => {
  mockListDue.mockResolvedValue([]);
  window.history.replaceState(null, "", "/opening/review?tab=" + tab);
  let online = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => online && url.endsWith("/math1-exam")
    ? Response.json({ retests: [] }) : new Response(null, { status: 404 })));
  const key = "aistudy.exam_pack.progress.v1:verified-review-reentry-test";
  const pack = (title: string) => JSON.stringify({ pack: { resume: { title, vaultToken: "local" },
    grades: { "exam-2": { variantPlan: { dueAt: Date.now() - 10, receipt: "a".repeat(64) } } } } });
  localStorage.setItem(key, pack("本机的线代讲义"));
  localStorage.setItem(key + "-other", pack("别人的复测"));
  try {
    await act(async () => root.render(<ReviewHub initialTab={tab} />));
    expect(host.textContent).toContain("本机的线代讲义");
    expect(host.textContent).toContain("开始 48 小时复测");
    expect(host.textContent).not.toMatch(/别人的复测|今天到期的复习已完成|当前没有可开始的任务|暂时没有复测或补强/);
    localStorage.removeItem(key);
    await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key })); });
    expect(host.textContent).not.toContain("本机的线代讲义");
    expect(host.textContent).toContain("未能同步");
    expect(host.textContent).not.toContain("今天到期的复习已完成");
    online = true;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(host.textContent).toContain("今天到期的复习已完成");
  } finally { localStorage.removeItem(key); localStorage.removeItem(key + "-other"); }
});

it("opens a changed-condition form from Review and sends the reasoning plus explicit first sight", async () => {
  mockListDue.mockResolvedValue([]);
  const plan = { dueAt: Date.now() - 100, receipt: "b".repeat(64), synced: true };
  const submit = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (!url.endsWith("/math1-exam")) return new Response(null, { status: 404 });
    const data = JSON.parse(String(init.body));
    if (data.action === "sync_handout_retests") return Response.json({ retests: [
      { title: "二次型", packId: "forms", itemId: "exam-1", retest: "ready", plan }] });
    if (data.action === "open_compiled_variant") return Response.json({
      packId: "forms-exam-1-retest", itemId: "exam-1-retest", vaultToken: "sealed",
      practiceFocus: "form", check: "form", prompt: "Classify q(x,y) = x² + 4xy + 2y² over the reals." });
    submit(data);
    return Response.json({ result: { verified: true, correct: true, masteryOutcome: "hollow", firstResult: "independent" } });
  }));
  await act(async () => root.render(<ReviewHub initialTab="retests" />));
  const click = (label: string) => act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === label)!.click());
  await click("开始 48 小时复测");
  const section = host.querySelector("article[data-testid='compiled-item-exam-1-retest']")!;
  const inputs = section.querySelectorAll<HTMLInputElement>('input[type="text"]');
  const fresh = section.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(fresh.checked).toBe(false);
  await act(async () => {
    for (const [i, value] of ["2", "-2"].entries()) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(inputs[i], value);
      inputs[i]!.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const select = section.querySelector("select")!;
    select.value = "IND";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    fresh.click();
  });
  await click("提交检查");
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ firstSight: true, assisted: false, userAnswer: "2;-2;IND" }));
  expect(host.textContent).toContain("首次独立答对");
  localStorage.removeItem("aistudy.exam_pack.progress.v1:verified-review-reentry-test");
});

it("shows the first result after the last changed-condition task has left the queue", async () => {
  mockListDue.mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/math1-exam")
    ? Response.json({ retests: [], history: [{ title: "运动学", itemId: "exam-1", sourceAssisted: true,
      firstAt: new Date().toISOString(), result: "missed" }] }) : new Response(null, { status: 404 })));
  await act(async () => root.render(<ReviewHub initialTab="retests" />));
  const entry = [...host.querySelectorAll("p")].find(el => el.textContent?.includes("首次未答对"))!;
  expect(entry.textContent).toContain("原题受助");
  expect(entry.closest("[hidden], details:not([open])")).toBeNull();
  expect(host.textContent).not.toContain("首次独立答对");
});

it("restores an account retest without a browser draft, then refreshes after another device finishes", async () => {
  mockListDue.mockResolvedValue([]);
  const retests = [{ title: "换设备的线代讲义", packId: "pack", itemId: "exam-1", retest: "assisted",
    plan: { dueAt: Date.now() - 1, receipt: "b".repeat(64), synced: true } }];
  const sync = vi.fn(async (_init: RequestInit) => Response.json({ retests }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) =>
    url.endsWith("/math1-exam") ? sync(init) : new Response(null, { status: 404 })));
  await act(async () => root.render(<ReviewHub initialTab="retests" />));
  const request = sync.mock.calls[0]![0];
  expect(new Headers(request.headers).get("x-opening-session-namespace")).toBe("review-owner:review-workspace");
  expect(JSON.parse(String(request.body))).toEqual({ action: "sync_handout_retests", legacy: [] });
  expect(host.textContent).toContain("换设备的线代讲义");
  expect(host.textContent).toContain("上次看过提示");
  expect(host.textContent).toContain("继续复测");
  retests.length = 0;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(host.textContent).not.toContain("换设备的线代讲义");
  expect(host.textContent).toContain("今天到期的复习已完成");
});

it("hides the previous browser queue if the server rejects the current session", async () => {
  mockListDue.mockResolvedValue([]);
  const key = "aistudy.exam_pack.progress.v1:verified-review-reentry-test";
  localStorage.setItem(key, JSON.stringify({ pack: { resume: { title: "上一账号的私有讲义", vaultToken: "local" },
    grades: { "exam-1": { variantPlan: { dueAt: Date.now() - 1, receipt: "a".repeat(64) } } } } }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
  try {
    await act(async () => root.render(<ReviewHub initialTab="retests" />));
    expect(host.textContent).toContain("请重新登录后查看讲义复测");
    expect(host.textContent).not.toMatch(/上一账号的私有讲义|今天到期的复习已完成/);
  } finally { localStorage.removeItem(key); }
});

describe("ReviewHub backlog reentry triage persistence & honest error handling", () => {
  it("posts valid learningLifecycleWriteCommandSchema with debtWriteDown when active goal commitments exist", async () => {
    const lifecyclePosts: unknown[] = [];
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/cards") {
        return new Response(null, { status: 404 });
      }
      if (url === "/api/opening/planning/long-term/lifecycle" && (!init?.method || init.method === "GET")) {
        return Response.json({ commitments: [makeCommitment()] });
      }
      if (url === "/api/opening/planning/long-term/lifecycle" && init?.method === "POST") {
        const body: unknown = JSON.parse(String(init.body));
        lifecyclePosts.push(body);
        return Response.json(makeLifecycleResult());
      }
      throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
    });
    vi.stubGlobal("fetch", fetchSpy);

    await act(async () => root.render(<ReviewHub initialTab="all" />));

    const gentleBtn = [...host.querySelectorAll("button")].find(b =>
      b.textContent?.includes("温和重启"),
    )!;
    expect(gentleBtn).toBeDefined();

    await act(async () => {
      gentleBtn.click();
    });

    expect(lifecyclePosts).toHaveLength(1);
    const parsed = learningLifecycleWriteCommandSchema.parse(lifecyclePosts[0]);
    expect(parsed).toMatchObject({
      goalId,
      expectedRevision: 3,
      lifecycle: "active",
      acceptedPolicy: "keep",
      debtWriteDown: { enabled: true, spreadDays: 7, dailyCapCards: 15 },
      clientKey: `review-reentry:gentle_7d:${goalId}:3`,
    });
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).includes("/long-term/recovery")),
    ).toBe(false);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "已切换为温和重启：今日先处理 15 项，其余顺延。",
    );
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("starts a persisted capped card session via learningCardSessionCommandSchema when no formal goal commitments exist", async () => {
    const dueItems = makeDueItems(45);
    mockListDue.mockResolvedValue(dueItems);
    const sessionActivityId = "33333333-3333-4333-8333-333333333333";
    const cardSessionPosts: unknown[] = [];
    const startedSession: LearningCardSession = {
      activityId: sessionActivityId,
      status: "active",
      revision: 1,
      cardIds: dueItems.slice(0, 15).map(item => item.card.id),
      reviewedCardIds: [],
      budgetMinutes: 12,
      elapsedSeconds: 0,
      startedAt: "2026-12-06T08:00:00.000Z",
      stoppedAt: null,
      href: `/opening/review?cardSession=${sessionActivityId}`,
    };

    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/cards") return new Response(null, { status: 404 });
      if (url === "/api/opening/planning/long-term/lifecycle" && (!init?.method || init.method === "GET")) {
        return Response.json({ commitments: [] });
      }
      if (url === "/api/opening/planning/long-term/card-session" && init?.method === "POST") {
        const body: unknown = JSON.parse(String(init.body));
        cardSessionPosts.push(body);
        return Response.json(startedSession);
      }
      throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
    });
    vi.stubGlobal("fetch", fetchSpy);

    await act(async () => root.render(<ReviewHub initialTab="all" />));

    const gentleBtn = [...host.querySelectorAll("button")].find(b =>
      b.textContent?.includes("温和重启"),
    )!;
    await act(async () => {
      gentleBtn.click();
    });

    expect(cardSessionPosts).toHaveLength(1);
    const parsed = learningCardSessionCommandSchema.parse(cardSessionPosts[0]);
    expect(parsed).toMatchObject({
      action: "start",
      budgetMinutes: 12,
      cardIds: dueItems.slice(0, 15).map(item => item.card.id),
      goalIds: [],
    });
    expect(new URLSearchParams(window.location.search).get("cardSession")).toBe(sessionActivityId);
    expect(host.querySelector('[data-testid="budget-card-session-mounted"]')?.textContent).toBe(
      sessionActivityId,
    );
    const statusText = host.querySelector('[role="status"]')?.textContent ?? "";
    expect(statusText).toContain("已开启今日 15 张卡片的专注复习会话");
    expect(statusText).not.toContain("其余顺延");
  });

  it("keeps active goal lifecycle intact on trim and keeps partial-save alert + retry controls mounted when refreshed due count drops below 40 without strategy query param", async () => {
    window.history.replaceState(null, "", "/opening/review");
    mockListDue
      .mockReset()
      .mockResolvedValueOnce(makeDueItems(45))
      .mockResolvedValue(makeDueItems(22));
    const secondGoalId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const postedBodies: Array<Record<string, unknown>> = [];
    let postCall = 0;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/cards") return new Response(null, { status: 404 });
      if (url === "/api/opening/planning/long-term/lifecycle" && (!init?.method || init.method === "GET")) {
        return Response.json({
          commitments: [
            makeCommitment({ goalId, revision: 3, lifecycle: "active" }),
            makeCommitment({ goalId: secondGoalId, revision: 5, lifecycle: "active" }),
          ],
        });
      }
      if (url === "/api/opening/planning/long-term/lifecycle" && init?.method === "POST") {
        postCall += 1;
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        postedBodies.push(body);
        if (postCall === 1) {
          return Response.json(makeLifecycleResult(4));
        }
        return Response.json({ error: { code: "CONFLICT", message: "revision changed" } }, { status: 409 });
      }
      throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
    });
    vi.stubGlobal("fetch", fetchSpy);

    await act(async () => root.render(<ReviewHub initialTab="all" />));
    const listDueCallsBefore = mockListDue.mock.calls.length;

    const trimBtn = [...host.querySelectorAll("button")].find(b =>
      b.textContent?.includes("整理低优先级队列"),
    )!;
    await act(async () => {
      trimBtn.click();
    });

    expect(postedBodies).toHaveLength(2);
    expect(postedBodies[0]?.lifecycle).toBe("active");
    expect(postedBodies[0]?.maintenanceIntervalDays).toBeUndefined();
    expect(postedBodies[0]?.debtWriteDown).toEqual({ enabled: true, spreadDays: 14, dailyCapCards: 10 });
    expect(postedBodies[1]?.lifecycle).toBe("active");

    const alertText = host.querySelector('[data-testid="review-backlog-triage"] [role="alert"]')?.textContent ?? "";
    expect(alertText).toContain("已完成 1/2 个目标");
    expect(alertText).not.toContain("当前计划未变更");
    expect(mockListDue.mock.calls.length).toBeGreaterThan(listDueCallsBefore);
    expect(host.textContent).toContain("到期巩固 22 项");
    const retryTrimBtn = [
      ...host.querySelectorAll<HTMLButtonElement>('[data-testid="review-backlog-triage"] button'),
    ].find(b => b.textContent?.includes("整理低优先级队列"));
    expect(retryTrimBtn).toBeDefined();
    expect(retryTrimBtn?.disabled).toBe(false);
  });

  it.each([400, 500, "network_error"] as const)(
    "never claims 已切换 on %s failure and renders an honest role=alert error",
    async failureMode => {
      const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/cards") return new Response(null, { status: 404 });
        if (url === "/api/opening/planning/long-term/lifecycle" && (!init?.method || init.method === "GET")) {
          if (failureMode === "network_error") throw new Error("network down");
          return Response.json({ commitments: [makeCommitment()] });
        }
        if (url === "/api/opening/planning/long-term/lifecycle" && init?.method === "POST") {
          return Response.json(
            { error: { code: "BAD_REQUEST", message: "invalid" } },
            { status: typeof failureMode === "number" ? failureMode : 500 },
          );
        }
        return new Response(null, { status: 500 });
      });
      vi.stubGlobal("fetch", fetchSpy);

      await act(async () => root.render(<ReviewHub initialTab="all" />));

      const gentleBtn = [...host.querySelectorAll("button")].find(b =>
        b.textContent?.includes("温和重启"),
      )!;
      await act(async () => {
        gentleBtn.click();
      });

      expect(host.textContent).not.toContain("已切换");
      const alert = host.querySelector('[data-testid="review-backlog-triage"] [role="alert"]');
      expect(alert?.textContent).toBe("复习分诊节奏保存失败，当前计划未变更，请稍后重试。");
    },
  );

  it("folds secondary review tabs into 更多分类 and auto-opens on secondary tab", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    await act(async () => root.render(<ReviewHub initialTab="all" />));
    const nav = host.querySelector('nav[aria-label="复习分类"]')!;
    const more = nav.querySelector("details")!;
    expect(more.open).toBe(false);
    expect(more.textContent).toContain("更多分类");
    expect(more.textContent).toContain("易错点");
    window.history.replaceState(null, "", "/opening/review?tab=weak");
    await act(async () => root.render(<ReviewHub key="weak" initialTab="weak" />));
    expect(host.querySelector<HTMLDetailsElement>('nav[aria-label="复习分类"] details')?.open).toBe(true);
  });
});
