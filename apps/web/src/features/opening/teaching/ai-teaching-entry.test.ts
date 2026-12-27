// @vitest-environment jsdom
/**
 * J1 / G8: lock the "AI 主讲" entry path (Today → teaching activity) so the
 * notes surface does not degrade it into read-materials / take-notes only.
 * Gating on 07862cf: dual flag (OPENING_TEACHING_LOOP && _WORKSPACE). PR-H
 * (e22ef8f) replaces this with server capabilities; then swap the gate input,
 * the expectations below stay.
 */
import { act, cloneElement, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningResume, PlanDraft, TeachingActivity } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";
import { CLOSED_CAPABILITIES } from "@aistudy/config/public";
import { OpeningCapabilitiesContext } from "../capabilities/capabilities-provider";
import { openingNavigation } from "../shell/navigation";
import { TeachingLoopTrialEmpty } from "./teaching-loop-trial-empty";
import { resolveTeachingLoopTrialGate } from "./teaching-loop-trial";
import { TodayDashboard } from "../planning/today-dashboard";

import OpeningTodayPage from "../../../app/(opening)/opening/today/page";

const serverTodayMocks = vi.hoisted(() => ({
  listActivities: vi.fn(async (): Promise<TeachingActivity[]> => []),
}));

vi.mock("../planning/load-today-page", () => ({ loadTodayPage: vi.fn(async () => ({ state: { kind: "empty", courses: { status: "ready", items: [] } }, timeZone: "Etc/UTC" })) }));
vi.mock("../runtime", () => ({
  getTeachingActivityService: () => ({ list: serverTodayMocks.listActivities }),
}));
vi.mock("../shell/load-shell-bootstrap", () => ({
  loadOpeningPageScope: vi.fn(async () => ({
    scope: { workspaceId: "22222222-2222-4222-8222-222222222222", ownerUserId: "33333333-3333-4333-8333-333333333333" },
    sql: {},
  })),
}));

vi.mock("../cards/cards-client", () => ({ createOpeningCardsClient: () => ({ listDue: async () => [] }) }));
vi.mock("../planning/today-view", async importOriginal => ({
  ...await importOriginal<typeof import("../planning/today-view")>(),
  TodayPlanView: () => null,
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

let container: HTMLDivElement, root: Root;
beforeEach(() => {
  serverTodayMocks.listActivities.mockResolvedValue([]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    media: query,
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals();
});

const activity: TeachingActivity = {
  id: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  ownerUserId: "33333333-3333-4333-8333-333333333333",
  courseId: null, status: "active", generateStatus: "queued", intentKind: "topic",
  intentSummary: "今日主题学习", sourceIds: [], pathVersion: 1, contentVersion: 0,
  clientKey: "today-topic:2026-10-11", createdAt: "2026-10-11T01:00:00.000Z", updatedAt: "2026-10-11T02:00:00.000Z",
};

async function renderToday(activities: TeachingActivity[], trialEnabled: boolean, noCourses = false) {
  const api = {
    listTeachingActivities: vi.fn<OpeningApi["listTeachingActivities"]>().mockResolvedValue(activities),
    getTeachingResume: vi.fn<OpeningApi["getTeachingResume"]>(() => new Promise(() => {})),
    listTasks: vi.fn<OpeningApi["listTasks"]>().mockResolvedValue({ tasks: [] }),
    getToday: vi.fn<OpeningApi["getToday"]>(async date => ({ date, acceptedVersion: 0, blocks: [], hardBlocks: [] })),
  } satisfies Pick<OpeningApi, "listTeachingActivities" | "getTeachingResume" | "listTasks" | "getToday">;
  await act(async () => root.render(createElement(TodayDashboard, {
    state: noCourses ? { kind: "empty", courses: { status: "ready", items: [] } } : { kind: "ready" }, api: api as unknown as OpeningApi, teachingLoopEnabled: true, teachingCompileEnabled: false,
    teachingWorkspaceEnabled: trialEnabled, teachingLoopTrialEnabled: trialEnabled,
  })));
  expect(api.listTeachingActivities).toHaveBeenCalledOnce();
  // Progress reads tasks once; a course-bound single card also resolves its exact activity estimate.
  expect(api.listTasks).toHaveBeenCalledTimes(activities.some(row => row.courseId) ? 2 : 1);
  expect(api.getToday).toHaveBeenCalledOnce();
  expect(container.querySelector('[aria-label="今天的进度"]')?.textContent).toContain("复习 · 0 项");
  expect(container.querySelector('a[href^="/opening/library"]')).toBeNull();
}

const webSrc = resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(resolve(webSrc, p), "utf8");

describe("AI 主讲 entry path", () => {
  it("keeps Today first with all five primary destinations in V2", () => {
    const core = openingNavigation({ studySessionV2: true }).filter(i => i.group === "core").map(i => i.href);
    expect(core).toEqual(["/opening/today", "/opening/courses", "/opening/agent", "/opening/library", "/opening/review"]);
  });

  it("/opening/today mounts the general-purpose TodayDashboard instead of hardcoded subject workbench", async () => {
    const page = await OpeningTodayPage({ searchParams: Promise.resolve({}) });
    expect(page.type).toBe(TodayDashboard);
  });

  it("reopens the real Today route at the saved unit when a queued lecture finishes and drops a completed activity", async () => {
    const row = { ...activity, courseId: "course-1" };
    const ready = { ...row, generateStatus: "ready" as const, contentVersion: 3 };
    const blocks = [
      { blockId: "intro", position: 0, role: "teach", blockType: "text", content: null },
      { blockId: "next", position: 1, role: "prompt", blockType: "question", content: null },
    ];
    const checkpoint = { activityId: row.id, contentVersion: 3, pathVersion: 1, status: "active", generateStatus: "ready",
      thoughtTrain: { currentBlockId: "next" },
      clientInit: { activityId: row.id, contentVersion: 3, blocks, blockOrder: blocks, checkpointJson: { currentBlockId: "next" } } } as unknown as LearningResume;
    const api = {
      listTeachingActivities: vi.fn<OpeningApi["listTeachingActivities"]>().mockResolvedValue([row]),
      getTeachingResume: vi.fn<OpeningApi["getTeachingResume"]>().mockResolvedValueOnce({
        ...checkpoint, generateStatus: "queued", clientInit: null, contentVersion: 0,
      }).mockResolvedValue(checkpoint),
      listTasks: vi.fn(async () => ({ tasks: [] })),
      getToday: vi.fn(async () => ({ acceptedVersion: 0, blocks: [] })),
      createTeachingActivity: vi.fn(),
    };
    const open = async () => {
      const page = await OpeningTodayPage({ searchParams: Promise.resolve({}) });
      await act(async () => root.render(cloneElement(page, { api, teachingLoopTrialEnabled: true })));
    };
    const card = () => container.querySelector('[data-continue-card="true"]');
    await open();
    expect(card()?.textContent).toContain("生成排队中");
    await act(async () => root.render(null));
    // A resume can already have the new blocks even if the list was read a moment earlier.
    await open();
    expect.soft(card()?.textContent).not.toContain("生成排队中");
    expect.soft(card()?.textContent).toContain("上次停在第 2 / 2 单元");
    expect(card()?.querySelector("[data-today-primary-cta]")?.getAttribute("href")).toBe(`/opening/courses/course-1/study?activity=${row.id}`);
    api.listTeachingActivities.mockResolvedValue([{ ...ready, status: "completed" }]);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(card()).toBeNull();
    expect(container.textContent).toContain("添加第一门课");
    expect(api.createTeachingActivity).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "keeps a course-free lesson accessible when the course list is empty and the trial gate is %s",
    async enabled => {
      await renderToday([{ ...activity, generateStatus: "ready" }], enabled, true);
      expect(container.querySelector("[data-teaching-continue-entry]")).toBeNull();
      expect(container.querySelector('[data-teaching-loop-trial-empty="true"]')).toBeNull();
      expect(container.textContent).not.toContain("从第一门课程开始");
      container.querySelector<HTMLDivElement>('[data-today-teaching-pane="true"]')!.scrollIntoView = vi.fn();

      const entry = container.querySelector<HTMLButtonElement>('button[data-today-primary-cta="true"]');
      expect(entry).not.toBeNull();
      expect(entry!.disabled).toBe(false);
      expect(entry!.textContent).toContain("继续学习");

      await act(async () => {
        entry!.click();
      });

      expect(container.querySelector('[data-teaching-continue-entry="card"]') !== null).toBe(enabled);
      expect(container.querySelector('[data-teaching-loop-trial-empty="true"]') !== null).toBe(!enabled);
      if (enabled) {
        expect(container.querySelector('[data-teaching-content-state="disabled"]')).not.toBeNull();
        expect(container.querySelector('[data-teaching-request-compile="true"]')).toBeNull();
        expect(container.textContent).not.toContain("生成并开始学习");
      } else {
        expect(container.textContent).toContain("AI 主讲试运行未开启");
      }
    },
  );

  it.each([true, false])("Today keeps unscoped activity continuation honest when the trial gate is %s", async enabled => {
    await renderToday([activity], enabled);
    expect(container.querySelector("[data-teaching-continue-entry]")).toBeNull();
    expect(container.querySelector('[data-teaching-loop-trial-empty="true"]')).toBeNull();
    const entry = container.querySelector<HTMLButtonElement>('button[data-today-primary-cta="true"]');
    expect(entry).not.toBeNull();
    expect(entry!.disabled).toBe(false);
    container.querySelector<HTMLDivElement>('[data-today-teaching-pane="true"]')!.scrollIntoView = vi.fn();
    await act(async () => entry!.click());
    expect(container.querySelector('[data-teaching-continue-entry="card"]') !== null).toBe(enabled);
    expect(container.querySelector('[data-teaching-loop-trial-empty="true"]') !== null).toBe(!enabled);
    if (enabled) expect(container.querySelector('[data-teaching-content-state="pending"]')).not.toBeNull();
    if (!enabled) expect(container.textContent).toContain("AI 主讲试运行未开启");
  });

  it("Today continues course activities in their course workspace", async () => {
    await renderToday([{ ...activity, courseId: "course-1" }], true);
    const entry = container.querySelector<HTMLAnchorElement>('a[data-today-primary-cta="true"]');
    expect(entry?.getAttribute("href")).toBe(`/opening/courses/course-1/study?activity=${activity.id}`);
    expect(entry?.textContent).toContain(activity.intentSummary);
    expect(container.querySelector("[data-teaching-continue-entry]")).toBeNull();
  });

  it("offers the opted-in coach decision on Today and only accepts on click", async () => {
    const draft: PlanDraft = { id: activity.id, date: "2026-11-19", origin: "auto_draft", status: "draft", version: 2, baseVersion: 0, blocks: [], unscheduledTaskIds: [] };
    const client = {
      listTeachingActivities: vi.fn().mockResolvedValue([]),
      listTasks: vi.fn().mockResolvedValue({ tasks: [] }),
      getToday: vi.fn().mockResolvedValue({ date: draft.date, acceptedVersion: 0, blocks: [], hardBlocks: [], dailyDraft: draft }),
      getActionDigest: vi.fn().mockResolvedValue({ primary: [], pendingConfirmationCount: 0 }),
      getAdaptivePrefs: vi.fn().mockResolvedValue({ prefs: { autonomy: "coach", coachAutoAcceptEnabled: true } }),
      getCoachAcceptance: vi.fn().mockResolvedValue(null),
      acceptCoachPlan: vi.fn().mockResolvedValue({ acceptance: { scheduledMinutes: 20, createdTaskIds: [] } }),
    };
    await act(async () => root.render(createElement(OpeningCapabilitiesContext.Provider, {
      value: { ...CLOSED_CAPABILITIES, adaptivePlanning: true },
    }, createElement(TodayDashboard, { state: { kind: "ready" }, api: client as unknown as OpeningApi }))));
    const coach = container.querySelector('[aria-label="教练安排摘要"]');
    const confirm = coach?.querySelector("button");
    expect(confirm?.textContent).toBe("按预算安排今日草案");
    expect(client.getToday).toHaveBeenCalledTimes(1);
    expect(client.getToday.mock.calls[0]).toHaveLength(1);
    expect(client.acceptCoachPlan).not.toHaveBeenCalled();
    await act(async () => confirm!.click());
    expect(client.acceptCoachPlan).toHaveBeenCalledExactlyOnceWith({
      draftId: draft.id, expectedDraftVersion: draft.version, clientKey: `coach:${draft.id}:${draft.version}`,
    });
  });

  it("Today offers a course entry after confirming there is no activity to continue", async () => {
    await renderToday([], true);
    expect(container.textContent).toContain("从课程继续学习");
    expect(container.querySelector('input[aria-label="向 AI 提问"]')).not.toBeNull();
    expect(container.querySelector('[data-today-primary-cta][href^="/opening/library"]')).toBeNull();
    expect(container.querySelector('[aria-label="学习对话"]')).toBeNull();
    expect(container.querySelector('a[href="/opening/courses"]')?.textContent).toBe("选择课程");
    expect(container.querySelector("[data-teaching-continue-entry]")).toBeNull();
  });

  it("gate open (both flags) → trial entry; any flag off → closed", () => {
    expect(resolveTeachingLoopTrialGate({ OPENING_TEACHING_LOOP: "1", OPENING_TEACHING_WORKSPACE: "1" }).trialEnabled).toBe(true);
    expect(resolveTeachingLoopTrialGate({ OPENING_TEACHING_LOOP: "1" }).trialEnabled).toBe(false);
    expect(resolveTeachingLoopTrialGate({}).trialEnabled).toBe(false);
  });

  it("gate closed → honest 'AI 主讲试运行未开启', not redirected into notes/materials", () => {
    const html = renderToStaticMarkup(createElement(TeachingLoopTrialEmpty, { loopEnabled: false, workspaceEnabled: true }));
    expect(html).toContain("AI 主讲试运行未开启");
    expect(html).toContain('data-loop-enabled="false"');
    expect(html).not.toContain("/opening/library");
  });

  it("notes entry routes stay inside the Opening shell", () => {
    expect(read("app/(opening)/opening/library/[id]/page.tsx")).toMatch(/basePath="\/opening\/library"/);
    expect(read("app/(opening)/opening/library/new/page.tsx")).toMatch(/basePath="\/opening\/library"/);
  });
});
