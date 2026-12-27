// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { OpeningApi } from "../client/api";
import type { TodayResumeState } from "./today-read";

const { openAssistant } = vi.hoisted(() => ({ openAssistant: vi.fn(() => true) }));
vi.mock("../assistant/agent-intake", async () => ({ ...await vi.importActual("../assistant/agent-intake"), openAgentDraft: openAssistant }));
vi.mock("./today-progress", () => ({ TodayProgress: () => <div aria-label="今天的进度"><a href="/opening/review">复习</a></div> }));
vi.mock("./today-view", async () => {
  const actual = await vi.importActual<typeof import("./today-view")>("./today-view");
  return { ...actual, TodayPlanView: ({ reloadToken, onSelect }: { reloadToken: number; onSelect: (task: unknown) => void }) => <div data-queue-revision={reloadToken}><button type="button" onClick={() => onSelect({ id: "task", title: "线性代数" })}>选择任务</button></div> };
});
vi.mock("../teaching/teaching-workspace", async () => {
  const actual = await vi.importActual<typeof import("../teaching/teaching-workspace")>("../teaching/teaching-workspace");
  return { ...actual, TeachingContinueEntry: () => <div data-inline-lesson="true">已打开学习内容</div> };
});
import { TodayDashboard } from "./today-dashboard";
import { ReviewView } from "./review-view";

const id = "11111111-1111-4111-8111-111111111111";
const state: TodayResumeState = { kind: "ready", courses: { status: "ready", items: [{ id: "course", title: "线性代数", archivedAt: null }] }, pendingReviews: { count: 1, href: "/opening/agent?panel=suggestions" } };
const candidate = { id, status: "pending", sourceIds: [], version: 0, candidate: { kind: "task", title: "练习线性方程", minutes: 20, dueText: null } };
const activity = { id, courseId: null as string | null, intentSummary: "线性代数第一节", status: "active", generateStatus: "queued", contentVersion: 0 };
function makeApi() {
  return { listTeachingActivities: vi.fn(async () => [activity]), getTeachingResume: vi.fn(async () => ({ clientInit: null })),
    listTasks: vi.fn(async () => ({ tasks: [] as Array<{ courseId: string; minutes: number; estimateMinutes?: number | null; teachingTarget: { courseId: string; activityId: string } }> })),
    listCandidates: vi.fn(async () => [candidate]), listRetestCandidates: vi.fn(async () => []), listSources: vi.fn(async () => []),
    createTask: vi.fn(), discardCandidate: vi.fn(), acceptRetest: vi.fn(), decideMemoryCandidate: vi.fn() };
}
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await act(async () => root.unmount()); document.body.innerHTML = ""; window.history.replaceState(null, "", "/"); vi.unstubAllGlobals(); openAssistant.mockClear(); });
async function render(api: ReturnType<typeof makeApi>, extra: Partial<Parameters<typeof TodayDashboard>[0]> = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); host.className = "group/workspace"; host.dataset.focus = "false"; document.body.append(host);
  const root = createRoot(host); roots.push(root);
  await act(async () => root.render(createElement(TodayDashboard, { state, api: api as unknown as OpeningApi, teachingLoopTrialEnabled: true, ...extra })));
  return host;
}
function button(host: Element, text: string) { const found = [...host.querySelectorAll("button")].find(node => node.textContent === text); if (!found) throw new Error(`missing ${text}`); return found; }
it.each([undefined, null, 17])("loads the exact activity estimate into Today's single card (%s)", async estimateMinutes => {
  const api = makeApi();
  api.listTeachingActivities.mockResolvedValue([{ ...activity, courseId: "course" }]);
  api.listTasks.mockResolvedValue({ tasks: [
    { courseId: "course", minutes: 99, estimateMinutes: 88, teachingTarget: { courseId: "course", activityId: "other" } },
    { courseId: "course", minutes: 99, estimateMinutes, teachingTarget: { courseId: "course", activityId: id } },
  ] });
  const host = await render(api), card = host.querySelector('[data-continue-card="true"]')!;
  if (estimateMinutes == null) expect(card.textContent).not.toContain("分钟");
  else expect(card.textContent).toContain("预计 17 分钟");
  expect(card.textContent).not.toContain("99 分钟"); expect(card.textContent).not.toContain("88 分钟");
});
function visibleControls(host: HTMLElement) {
  return [...host.querySelectorAll<HTMLElement>('button,a[href],summary,input,select,textarea,[tabindex]')].filter(control => {
    if (control.hasAttribute("disabled")) return false;
    for (let node: HTMLElement | null = control; node && node !== host; node = node.parentElement) {
      if (node.hidden || node.classList.contains("hidden")) return false;
      if (host.dataset.focus === "true" && node.classList.contains("group-data-[focus=true]/workspace:hidden")) return false;
      if (node instanceof HTMLDetailsElement && !node.open && !node.querySelector(":scope > summary")?.contains(control)) return false;
    }
    return true;
  });
}

it("offers exactly one first-course link after a confirmed empty read and never on a failed read", async () => {
  const api = makeApi();
  api.listTeachingActivities.mockResolvedValue([]);
  const empty = await render(api, { state: { kind: "empty", courses: { status: "ready", items: [] } } });
  expect(empty.querySelectorAll('[data-today-primary-cta="true"]')).toHaveLength(1);
  expect(empty.querySelector('[data-today-primary-cta="true"][href="/opening/courses/new"]')?.textContent).toBe("添加第一门课");
  expect(empty.querySelector('[data-today-practice-cta="true"][href="/opening/practice?import=1"]')?.textContent).toBe("直接贴题试练");
  expect(empty.textContent).not.toContain("继续写作：");
  for (const courses of [undefined, { status: "error" as const },
    { status: "ready" as const, items: [{ id: "course", title: "归档课程", archivedAt: "2026-10-01T00:00:00Z" }] }]) {
    const other = await render(api, { state: { kind: "empty", courses } });
    expect(other.textContent).not.toContain("添加第一门课");
  }
  api.listTeachingActivities.mockRejectedValueOnce(new Error("offline"));
  const failed = await render(api, { state: { kind: "empty", courses: { status: "ready", items: [] } } });
  expect(failed.textContent).not.toContain("添加第一门课");
  expect(failed.textContent).not.toContain("直接贴题试练");
  expect(failed.textContent).toContain("暂时无法读取");
});

it("names the pending activity on the real card and keeps its saved conversation separate", async () => {
  const host = await render(makeApi(), { state: { ...state, continueItem: { conversationId: id, title: "先前的对话", lastUserText: "先前的提问" } } });
  const card = host.querySelector('[data-continue-card="true"]')!;
  expect(card.textContent).toContain(activity.intentSummary);
  expect(card.textContent).toContain("生成排队中");
  expect(card.textContent).not.toContain("主讲内容已就绪");
  expect(card.textContent).not.toContain("先前的提问");
  expect(card.querySelector('[data-today-primary-cta="true"]')?.textContent).toBe("继续学习");
  expect(card.querySelector(`a[href="/opening/agent?conversation=${id}"]`)?.textContent).toBe("自由对话");
});

it("updates a queued lesson when returning to Today without replacing the unsent question or accepting a late reply", async () => {
  const api = makeApi();
  const host = await render(api);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="向 AI 提问"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "先把这一步留着");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  let finish!: (rows: (typeof activity)[]) => void;
  api.listTeachingActivities.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue([{ ...activity, generateStatus: "needs_check", contentVersion: 2 }]);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
  expect(host.textContent).toContain("生成结果待核对");
  await act(async () => finish([activity]));
  expect(host.textContent).not.toContain("生成排队中");
  expect(host.querySelector('input[aria-label="向 AI 提问"]')).toBe(input);
  expect(input.value).toBe("先把这一步留着");
  expect(openAssistant).not.toHaveBeenCalled();
});

it("keeps one next action without mounting planning or suggestion requests on Today", async () => {
  const api = makeApi();
  const host = await render(api);
  expect(host.querySelectorAll('[data-continue-card="true"]')).toHaveLength(1);
  expect(host.querySelector('[data-inline-lesson]')).toBeNull();
  expect(host.querySelector("#today-queue")).toBeNull();
  expect(host.querySelector("#suggestions")).toBeNull();
  expect(api.listCandidates).not.toHaveBeenCalled();
  const main = host.querySelector('[data-today-primary-cta="true"]')!;
  host.dataset.focus = "true";
  expect(visibleControls(host)).toContain(main);
  host.dataset.focus = "false";
  expect(host.querySelector('a[href="/opening/review"]')).not.toBeNull();
  expect(host.querySelector('a[href="/opening/settings/learning?planning=1#planning"]')).not.toBeNull();
  expect(host.querySelector('nav[aria-label="今日其他安排"] a[href="/opening/agent?panel=suggestions"]')?.textContent).toBe("待审核建议");
});

it("shows every existing course and the full course destination within learning", async () => {
  const host = await render(makeApi(), { state: { ...state, courses: { status: "ready", items: [
    { id: "course", title: "线性代数", archivedAt: null },
    { id: "old-course", title: "大学物理", archivedAt: "2026-10-01" },
  ] } } });
  const courses = host.querySelector('[aria-label="我的课程"]');
  expect(courses?.querySelector('a[href="/opening/courses/course"]')?.textContent).toContain("线性代数");
  expect(courses?.querySelector('a[href="/opening/courses/old-course"]')?.textContent).toContain("已归档");
  expect(courses?.querySelector('a[href="/opening/courses"]')?.textContent).toBe("全部课程");
});

it("keeps a draft typed before course-free activities finish loading and offers one continuation", async () => {
  const api = makeApi();
  let finish!: (rows: (typeof activity)[]) => void;
  api.listTeachingActivities.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const host = await render(api, { state: { kind: "empty", courses: { status: "ready", items: [] } } });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="向 AI 提问"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "保留这条问题");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).not.toContain("从第一门课程开始");
  await act(async () => finish([activity]));
  expect(host.querySelectorAll('[data-today-primary-cta="true"]')).toHaveLength(1);
  expect(host.querySelector('input[aria-label="向 AI 提问"]')).toBe(input);
  expect(input.value).toBe("保留这条问题");
  expect(openAssistant).not.toHaveBeenCalled();
});

it("does not remove a started question if the pending activity read returns no rows", async () => {
  const api = makeApi();
  let finish!: (rows: (typeof activity)[]) => void;
  api.listTeachingActivities.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const host = await render(api, { state: { kind: "empty", courses: { status: "ready", items: [] } } });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="向 AI 提问"]')!;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "二次型的交叉项去哪了");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => finish([]));
  expect(host.querySelector("input[aria-label='向 AI 提问']")).toBe(input);
  expect(input.value).toBe("二次型的交叉项去哪了");
  expect(host.querySelector('[data-today-practice-cta="true"]')).not.toBeNull();
  expect(openAssistant).not.toHaveBeenCalled();
});

it.each([false, true])("offers a real AI draft input even with no courses (%s), without sending a model request", async noCourses => {
  const host = await render(makeApi(), noCourses ? { state: { kind: "empty", courses: { status: "ready", items: [] } } } : {});
  const input = host.querySelector<HTMLInputElement>('input[aria-label="向 AI 提问"]');
  expect(input).not.toBeNull();
  const form = input!.closest("form")!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(submit.textContent).toBe("继续提问");
  expect(submit.disabled).toBe(true);
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(openAssistant).not.toHaveBeenCalled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "  解释矩阵的秩  ");
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(openAssistant).not.toHaveBeenCalled();
  await act(async () => {
    input!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(openAssistant).not.toHaveBeenCalled();
  await act(async () => input!.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(openAssistant).toHaveBeenCalledExactlyOnceWith({ text: "解释矩阵的秩" });
  expect(input!.value).toBe("");
});

it("opens a task deep link and keeps review discoverable even with no course", async () => {
  const host = await render(makeApi(), { planning: true, focusTaskId: "task" });
  expect((host.querySelector("#today-queue") as HTMLElement).hidden).toBe(false);
  const empty = await render(makeApi(), { state: { kind: "empty", courses: { status: "ready", items: [] } } });
  expect(empty.querySelector('a[href="/opening/review"]')).not.toBeNull();
});

it("leaves all proposal decisions to the suggestions page from learning settings", async () => {
  const api = makeApi();
  const host = await render(api, { planning: true });
  expect(host.querySelector("#suggestions")).toBeNull();
  expect(api.listCandidates).not.toHaveBeenCalled();
});

it("preserves an uncertain review request on the suggestions page and notifies only after success", async () => {
  const api = makeApi(); api.createTask.mockRejectedValueOnce(new Error("网络中断"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  await act(async () => root.render(<ReviewView api={api as unknown as OpeningApi} />));
  const title = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => button(host, "接受建议").click());
  expect(host.textContent).toContain("网络中断");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="重新读取"]')!.click());
  expect(host.querySelector("input")).toBe(title);
  expect(title.value).toBe("练习线性方程");
  api.createTask.mockResolvedValueOnce({ id: "task", title: title.value });
  const changed = vi.fn(); window.addEventListener("opening:reviews-changed", changed);
  try { await act(async () => button(host, "重试接受").click()); } finally { window.removeEventListener("opening:reviews-changed", changed); }
  expect(api.createTask).toHaveBeenCalledTimes(2);
  expect(api.createTask.mock.calls[1]).toEqual(api.createTask.mock.calls[0]);
  expect(changed).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("任务已接受");
});
