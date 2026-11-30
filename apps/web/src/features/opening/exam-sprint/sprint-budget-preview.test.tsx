// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SprintBudgetResponse } from "@aistudy/contracts";
import { readSprintBudget, SprintBudgetPreview, SprintChecklist } from "./sprint-budget-preview";
import type { SprintPlan } from "./sprint-close";

const courseId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const result: SprintBudgetResponse = {
  courseId, generatedAt: "2026-10-23T00:00:00.000Z", status: "ready", examDate: "2026-10-30",
  timeZone: "Asia/Shanghai", dailyMinutes: 60, horizonTruncated: false,
  tasks: [{ id: taskId, title: "极限独立练习" }], days: [], scheduledTaskIds: [],
  unscheduled: [{ taskId, reason: "budget_exhausted" }], deferredTaskIds: [], warnings: ["不代表已确认安排"],
};
let host: HTMLDivElement, root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });
const click = async () => { await act(async () => host.querySelector("button")!.click()); };

describe("read-only sprint budget preview", () => {
  it("does not fetch on mount or StrictMode, only reads on explicit click", async () => {
    const load = vi.fn().mockResolvedValue(result);
    await act(async () => root.render(createElement(StrictMode, null, createElement(SprintBudgetPreview, { courseId, load }))));
    expect(load).not.toHaveBeenCalled(); await click();
    expect(load).toHaveBeenCalledTimes(1); expect(host.textContent).toContain("只读预估，尚未应用");
    expect(host.textContent).toContain("极限独立练习：课程时间预算不足");
    expect(host.textContent).not.toContain("已经学会");
  });
  it("suppresses concurrent reads and ignores late result after changing course", async () => {
    let finish!: (value: SprintBudgetResponse) => void;
    const load = vi.fn().mockImplementation(() => new Promise<SprintBudgetResponse>(resolve => { finish = resolve; }));
    await act(async () => root.render(createElement(SprintBudgetPreview, { courseId, load })));
    await act(async () => { host.querySelector("button")!.click(); host.querySelector("button")!.click(); });
    expect(load).toHaveBeenCalledTimes(1);
    const signal = load.mock.calls[0]![1] as AbortSignal;
    await act(async () => root.render(createElement(SprintBudgetPreview, { courseId: other, load })));
    expect(signal.aborted).toBe(true);
    await act(async () => finish(result));
    expect(host.textContent).not.toContain("极限独立练习");
    expect(host.querySelector("button")!.disabled).toBe(false);
  });
  it("aborts an owned in-flight read on unmount", async () => {
    const load = vi.fn().mockReturnValue(new Promise(() => {}));
    await act(async () => root.render(createElement(SprintBudgetPreview, { courseId, load }))); await click();
    const signal = load.mock.calls[0]![1] as AbortSignal;
    await act(async () => root.render(null)); expect(signal.aborted).toBe(true);
  });
  it("removes stale estimates when a refresh fails and remains retryable", async () => {
    const load = vi.fn().mockResolvedValueOnce(result).mockRejectedValueOnce(new Error("网络失败")).mockResolvedValue(result);
    await act(async () => root.render(createElement(SprintBudgetPreview, { courseId, load }))); await click(); await click();
    expect(host.textContent).toContain("网络失败"); expect(host.textContent).not.toContain("极限独立练习");
    await click(); expect(host.textContent).toContain("极限独立练习");
  });
  it.each(["needs_goal", "needs_settings", "invalid_settings", "deadline_reached"] as const)("shows %s without fabricated capacity", async status => {
    const load = vi.fn().mockResolvedValue({ ...result, status, tasks: [], unscheduled: [] });
    await act(async () => root.render(createElement(SprintBudgetPreview, { courseId, load }))); await click();
    expect(host.querySelector('[role="status"]')?.textContent).toBeTruthy();
    expect(host.textContent).not.toContain("新增可排");
  });
  it("marks a truncated horizon and empty task list without claiming mastery", async () => {
    const load = vi.fn().mockResolvedValue({ ...result, tasks: [], unscheduled: [], horizonTruncated: true });
    await act(async () => root.render(createElement(SprintBudgetPreview, { courseId, load }))); await click();
    expect(host.textContent).toContain("并非完整考前安排"); expect(host.textContent).toContain("不代表全部课程已经学会");
  });
});

describe("budget response boundary", () => {
  it("sends GET/no-store with cancellation and validates owned course identity", async () => {
    const request = vi.fn().mockResolvedValue(Response.json(result)); const signal = new AbortController().signal;
    expect(await readSprintBudget(courseId, signal, request)).toEqual(result);
    expect(request).toHaveBeenCalledWith(`/api/opening/courses/${courseId}/sprint-budget`, { method: "GET", cache: "no-store", signal });
    request.mockResolvedValue(Response.json({ ...result, courseId: other }));
    await expect(readSprintBudget(courseId, signal, request)).rejects.toThrow("课程已变化");
  });
  it("accepts the canonical response to an uppercase course UUID", async () => {
    const id = "a1111111-1111-4111-8111-111111111111";
    const request = vi.fn().mockResolvedValue(Response.json({ ...result, courseId: id }));
    expect((await readSprintBudget(id.toUpperCase(), new AbortController().signal, request)).courseId).toBe(id);
  });
  it("rejects server errors and malformed estimates", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ secret: "do not display" }, { status: 500 })).mockResolvedValueOnce(Response.json({ courseId }));
    const signal = new AbortController().signal;
    await expect(readSprintBudget(courseId, signal, request)).rejects.toThrow("当前正式安排没有改变");
    await expect(readSprintBudget(courseId, signal, request)).rejects.toThrow("暂时读不懂");
  });
});

describe("48-hour checklist and archive", () => {
  const checklist: SprintPlan = {
    courseId, targetDate: "2026-10-25", examReached: false, window: {
      start: "2026-10-23T00:00:00.000Z", end: "2026-10-25T00:00:00.000Z", timeZone: "UTC",
    }, defaultMinutes: 30, plan: { version: 1, selection: null, archived: null }, windowBlocks: [],
    candidates: [{ key: taskId, taskId, protected: false, title: "极限练习", minutes: 20, dueAt: null, notBefore: null,
      requirement: "required", goalPriority: 2, evidence: "unverified" }],
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(checklist.window.start));
  });
  const press = async (text: string) => {
    const button = [...host.querySelectorAll("button")].find(item => item.textContent === text);
    expect(button).toBeTruthy();
    await act(async () => button!.click());
  };
  it("updates tiers and saves the learner's selection", async () => {
    const apply = vi.fn().mockResolvedValue({ plan: checklist.plan, preview: null });
    const client = { read: vi.fn().mockResolvedValue(checklist), apply };
    await act(async () => root.render(createElement(SprintChecklist, { courseId, onScheduleChange: vi.fn(), client })));
    await press("查看冲刺清单");
    expect(host.textContent).toContain("权重 7");
    expect(host.textContent).toContain("优先练共 20 分钟");
    const select = host.querySelector("select")!;
    await act(async () => { select.value = "skip"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(host.textContent).toContain("优先练共 0 分钟");
    await press("保存冲刺清单");
    expect(apply).toHaveBeenCalledWith(courseId, { action: "save", expectedVersion: 1,
      selection: { minutes: 30, edits: [{ key: taskId, tier: "skip" }], taskIds: [], blocks: [] } }, expect.any(AbortSignal));
  });
  it("binds only checked slots and reopens with the saved selection", async () => {
    const morning = { day: "2026-10-23", taskId, start: "2026-10-23T11:00:00Z", end: "2026-10-23T11:20:00Z" };
    const evening = { ...morning, start: "2026-10-23T20:00:00Z", end: "2026-10-23T20:20:00Z" };
    const windowBlocks = [morning, evening];
    const selection = { minutes: 30, edits: [], taskIds: [taskId], blocks: [morning] };
    const plan = { ...checklist.plan, version: 2, selection };
    const apply = vi.fn().mockResolvedValueOnce({ plan, preview: null })
      .mockResolvedValueOnce({ plan: { ...plan, version: 3, selection: { ...selection, blocks: [] } }, preview: null });
    const client = { read: vi.fn().mockResolvedValueOnce({ ...checklist, windowBlocks })
      .mockResolvedValueOnce({ ...checklist, plan, windowBlocks }), apply };
    await act(async () => root.render(createElement(SprintChecklist, { courseId, onScheduleChange: vi.fn(), client })));
    await press("查看冲刺清单");
    const states = () => [...host.querySelectorAll<HTMLInputElement>('fieldset input[type="checkbox"]')].map(box => box.checked);
    expect(states()).toEqual([false, false]);
    await act(async () => host.querySelector<HTMLInputElement>('fieldset input[type="checkbox"]')!.click());
    await press("保存冲刺清单");
    expect(apply).toHaveBeenCalledExactlyOnceWith(courseId, { action: "save", expectedVersion: 1, selection }, expect.any(AbortSignal));
    await press("收起冲刺清单");
    await press("查看冲刺清单");
    expect(states()).toEqual([true, false]);
    await act(async () => host.querySelector<HTMLInputElement>('fieldset input[type="checkbox"]')!.click());
    await press("保存冲刺清单");
    expect(apply).toHaveBeenLastCalledWith(courseId, { action: "save", expectedVersion: 2, selection: { ...selection, blocks: [] } }, expect.any(AbortSignal));
    expect(states()).toEqual([false, false]);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("冲刺清单已保存。");
  });
  it("lets the learner clear and retype the minutes before committing on blur", async () => {
    const apply = vi.fn().mockResolvedValue({ plan: checklist.plan, preview: null });
    const client = { read: vi.fn().mockResolvedValue(checklist), apply };
    await act(async () => root.render(createElement(SprintChecklist, { courseId, onScheduleChange: vi.fn(), client })));
    await press("查看冲刺清单");
    const input = host.querySelector<HTMLInputElement>('input[aria-label="极限练习的预计分钟数"]')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const type = async (value: string) => act(async () => {
      setValue.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.focus());
    await type("");
    expect(input.value).toBe("");
    expect(host.textContent).toContain("优先练共 20 分钟");
    await type("8");
    await act(async () => input.blur());
    expect(host.textContent).toContain("优先练共 8 分钟");
    await press("保存冲刺清单");
    expect(apply).toHaveBeenCalledWith(courseId, { action: "save", expectedVersion: 1,
      selection: { minutes: 30, edits: [{ key: taskId, minutes: 8 }], taskIds: [taskId], blocks: [] } }, expect.any(AbortSignal));
  });
  it("keeps exam-day edits open and sends confirmation with both archive requests", async () => {
    vi.setSystemTime(new Date("2026-10-24T23:30:00.000Z"));
    const examDay = { ...checklist, window: { start: "2026-10-24T23:30:00.000Z", end: "2026-10-25T16:00:00.000Z", timeZone: "Asia/Shanghai" } };
    const apply = vi.fn().mockResolvedValueOnce({ plan: examDay.plan, preview: { id: other, action: "archive", tasks: [], blocks: [], assets: [] } })
      .mockResolvedValueOnce({ plan: examDay.plan, preview: null });
    const client = { read: vi.fn().mockResolvedValue(examDay), apply };
    await act(async () => root.render(createElement(SprintChecklist, { courseId, onScheduleChange: vi.fn(), client })));
    await press("查看冲刺清单");
    expect(host.textContent).toContain("保存冲刺清单");
    await press("预览考后归档");
    expect(apply).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press("预览考后归档");
    expect(host.textContent).toContain("常规安排会保留");
    await press("确认归档冲刺");
    expect(apply).toHaveBeenNthCalledWith(1, courseId, { action: "preview_archive", examEndedConfirmed: true }, expect.any(AbortSignal));
    expect(apply).toHaveBeenNthCalledWith(2, courseId, { action: "archive", previewId: other, assetIds: [], examEndedConfirmed: true }, expect.any(AbortSignal));
  });
  it("stops asking for exam confirmation when the open checklist crosses local midnight", async () => {
    vi.setSystemTime(new Date("2026-10-25T15:59:59.000Z"));
    const examDay = { ...checklist, window: {
      start: "2026-10-25T15:59:00.000Z", end: "2026-10-25T16:00:00.000Z", timeZone: "Asia/Shanghai",
    } };
    const apply = vi.fn().mockResolvedValue({ plan: examDay.plan, preview: null });
    const client = { read: vi.fn().mockResolvedValue(examDay), apply };
    await act(async () => root.render(createElement(SprintChecklist, { courseId, onScheduleChange: vi.fn(), client })));
    await press("查看冲刺清单");
    expect(host.querySelector('input[type="checkbox"]')).not.toBeNull();
    await press("预览考后归档");
    expect(apply).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    await press("预览考后归档");
    expect(apply).toHaveBeenCalledWith(courseId, { action: "preview_archive" }, expect.any(AbortSignal));
    expect(client.read).toHaveBeenCalledTimes(1);
  });
  it("asks for separate archive and restore confirmation", async () => {
    vi.setSystemTime(new Date("2026-10-26T00:00:00.000Z"));
    const asset = { id: other, title: "保留下来的反例", kind: "correction" as const };
    const ready = { ...checklist, examReached: true };
    const archived = { ...checklist.plan, archived: { at: checklist.window.end, assets: [asset] } };
    const preview = { id: other, action: "archive", blocks: [], tasks: [], assets: [asset] };
    const apply = vi.fn().mockResolvedValueOnce({ plan: checklist.plan, preview })
      .mockResolvedValueOnce({ plan: archived, preview: null })
      .mockResolvedValueOnce({ plan: archived, preview: { ...preview, action: "restore", assets: [] } })
      .mockResolvedValueOnce({ plan: checklist.plan, preview: null });
    const client = { read: vi.fn().mockResolvedValueOnce(ready).mockResolvedValueOnce({ ...ready, plan: archived }).mockResolvedValue(ready), apply };
    const onScheduleChange = vi.fn();
    await act(async () => root.render(createElement(SprintChecklist, { courseId, onScheduleChange, client })));
    await press("查看冲刺清单");
    await press("预览考后归档");
    expect(onScheduleChange).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press("确认归档冲刺");
    expect(apply).toHaveBeenNthCalledWith(2, courseId, { action: "archive", previewId: other, assetIds: [other] }, expect.any(AbortSignal));
    await press("查看可恢复的安排");
    expect(onScheduleChange).toHaveBeenCalledTimes(1);
    await press("撤销归档");
    expect(apply).toHaveBeenNthCalledWith(4, courseId, { action: "restore", previewId: other }, expect.any(AbortSignal));
    expect(onScheduleChange).toHaveBeenCalledTimes(2);
  });
});
