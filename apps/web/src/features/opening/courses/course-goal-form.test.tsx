// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LearningGoal, LearningGoalList } from "@aistudy/contracts";
import { CourseGoalForm, parseWeeklyMinutes, todayLocalDate } from "./course-goal-form";
import type { LearningGoalClient } from "./learning-goal-client";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
vi.mock("./course-milestones", () => ({ CourseMilestones: () => <p>阶段成果与历史记录</p> }));
const courseId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", otherId = "22222222-2222-4222-8222-222222222222", goalId = "11111111-1111-4111-8111-111111111111";
const goal: LearningGoal = { id: goalId, workspaceId: courseId, title: "理解课程", courseIds: [courseId], kind: "custom", targetDate: null, examDate: null, weeklyMinutes: 120, priority: 1, learningMode: "understand", successCriteria: "独立解释", revision: 3, lifecycle: "active", maintenanceIntervalDays: null, milestones: [], createdAt: "2026-10-27T00:00:00Z", updatedAt: "2026-10-27T00:00:00Z" };
const list: LearningGoalList = { goals: [goal], selectedGoalIds: { [courseId]: goalId }, legacyConflicts: [] };
let host: HTMLDivElement, root: Root;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); sessionStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); resetOpeningLocale(); vi.unstubAllGlobals(); });
function client(value = list): LearningGoalClient { return { list: vi.fn(async () => value), create: vi.fn(async input => ({ ...goal, ...input })), update: vi.fn(async (_id, input) => ({ ...goal, ...input, revision: 4 })), select: vi.fn(async () => value), courses: vi.fn(async () => [{ id: courseId, title: "本课程" }, { id: otherId, title: "另一门课" }]) }; }
async function render(api: LearningGoalClient) { await act(async () => root.render(<CourseGoalForm courseId={courseId} goalClient={api} />)); }
function button(text: string) { const node = [...host.querySelectorAll("button")].find(item => item.textContent === text); if (!node) throw new Error(`missing ${text}`); return node; }
async function change(label: string, value: string) { const control = [...host.querySelectorAll("input,select,textarea")].find(node => node.closest("label")?.textContent?.includes(label)) as HTMLInputElement; if (!control) throw new Error(`missing ${label}`); await act(async () => { const proto = control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(control, value); control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); }); }
it("reads formal goals without writing, with milestones and explicit multi-goal controls", async () => { const api = client(); await render(api); expect(host.textContent).toContain("理解课程"); expect(host.textContent).toContain("阶段成果与历史记录"); expect(button("添加另一个目标")).toBeTruthy(); expect(api.create).not.toHaveBeenCalled(); expect(api.select).not.toHaveBeenCalled(); });
it("creates a cross-course goal with independent ordinary and exam dates", async () => { const api = client(); await render(api); await act(async () => button("添加另一个目标").click()); await change("目标名称", "长期理解"); await change("目标日期", "2026-12-01"); const checkbox = host.querySelector(`input[value="${otherId}"]`) as HTMLInputElement; await act(async () => checkbox.click()); await act(async () => button("创建目标").click()); expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ title: "长期理解", courseIds: [courseId, otherId], kind: "custom", targetDate: "2026-12-01", examDate: null })); expect(api.select).not.toHaveBeenCalled(); });
it("saves a formal revision without overwriting another goal or changing the selected reference", async () => { const api = client(); await render(api); await change("每周投入分钟", "210"); await act(async () => button("保存目标").click()); expect(api.update).toHaveBeenCalledWith(goalId, expect.objectContaining({ expectedRevision: 3, weeklyMinutes: 210, learningMode: "understand", priority: 1 })); expect(api.select).not.toHaveBeenCalled(); });
it("requires an explicit formal selection to resolve legacy JSON", async () => { const api = client({ ...list, selectedGoalIds: {}, legacyConflicts: [{ courseId, legacyGoal: { targetDate: "2026-11-01", weeklyMinutes: 200 }, candidateGoalIds: [goalId] }] }); await render(api); expect(host.textContent).toContain("旧课程目标"); expect(api.select).not.toHaveBeenCalled(); await act(async () => button("使用此目标并保留旧值历史").click()); expect(api.select).toHaveBeenCalledWith({ courseId, goalId, expectedRevision: 3, expectedSelectedGoalId: null, resolveLegacy: true }); });
it("keeps the original command after an unknown write, including a remount", async () => { const api = client(); vi.mocked(api.update).mockRejectedValueOnce(new TypeError("lost")); await render(api); await change("目标名称", "原始意图"); await act(async () => button("保存目标").click()); expect(host.textContent).toContain("保存结果待确认"); const original = vi.mocked(api.update).mock.calls[0]; await act(async () => root.unmount()); root = createRoot(host); await render(api); expect(host.textContent).toContain("保存结果待确认"); await act(async () => button("重新确认这次保存").click()); expect(vi.mocked(api.update).mock.calls[1]).toEqual(original); });
it("preserves a timed-out goal creation across remount and a rejected retry", async () => {
  const { LearningGoalRequestError } = await import("./learning-goal-client");
  const api = client({ goals: [], selectedGoalIds: {}, legacyConflicts: [] });
  vi.mocked(api.create).mockRejectedValueOnce(new LearningGoalRequestError("创建请求超时", 408)).mockRejectedValueOnce(new LearningGoalRequestError("登录恢复中", 401));
  await render(api); await change("目标名称", "超时原目标");
  await act(async () => button("创建目标").click());
  const original = vi.mocked(api.create).mock.calls[0];
  expect(host.textContent).toContain("保存结果待确认");
  await act(async () => root.unmount()); root = createRoot(host); await render(api);
  await act(async () => button("重新确认这次保存").click());
  expect(host.textContent).toContain("保存结果待确认");
  await act(async () => button("重新确认这次保存").click());
  expect(vi.mocked(api.create).mock.calls).toEqual([original, original, original]);
});
it.each([401, 409])("clears a definitely rejected new goal request after HTTP %i", async status => {
  const { LearningGoalRequestError } = await import("./learning-goal-client");
  const api = client({ goals: [], selectedGoalIds: {}, legacyConflicts: [] });
  vi.mocked(api.create).mockRejectedValueOnce(new LearningGoalRequestError("请求已拒绝", status));
  await render(api); await change("目标名称", "被拒绝的目标");
  await act(async () => button("创建目标").click());
  const rejected = vi.mocked(api.create).mock.calls[0]![0];
  expect(host.textContent).not.toContain("保存结果待确认");
  await act(async () => button("重新读取课程目标").click());
  await change("目标名称", "重新选择的目标");
  await act(async () => button("创建目标").click());
  expect(vi.mocked(api.create).mock.calls[1]![0].clientKey).not.toBe(rejected.clientKey);
});
it("does not treat a failed read as an empty goal list", async () => { const api = client(); vi.mocked(api.list).mockRejectedValue(new Error("offline")); await render(api); expect(host.textContent).toContain("重新读取课程目标"); expect(host.querySelector('input')).toBeNull(); expect(api.create).not.toHaveBeenCalled(); });
it("rejects a weekly budget outside the existing limits", () => { expect(parseWeeklyMinutes("3001").ok).toBe(false); expect(parseWeeklyMinutes("12.5").ok).toBe(false); expect(parseWeeklyMinutes("0")).toEqual({ ok: true, value: 0 }); });
it("retains an unknown formal-goal command when a retry is rejected", async () => { const { LearningGoalRequestError } = await import("./learning-goal-client"); const api = client(); vi.mocked(api.update).mockRejectedValueOnce(new TypeError("lost")).mockRejectedValueOnce(new LearningGoalRequestError("登录恢复中", 401)); await render(api); await act(async () => button("保存目标").click()); const original = vi.mocked(api.update).mock.calls[0]; await act(async () => button("重新确认这次保存").click()); expect(host.textContent).toContain("保存结果待确认"); await act(async () => button("重新确认这次保存").click()); expect(vi.mocked(api.update).mock.calls[2]).toEqual(original); });
it("resolves an unknown update only after an explicit read of a strictly newer goal revision", async () => { const { LearningGoalRequestError } = await import("./learning-goal-client"); const api = client(); vi.mocked(api.update).mockRejectedValueOnce(new TypeError("lost")).mockRejectedValueOnce(new LearningGoalRequestError("目标版本已改变", 409)); await render(api); await act(async () => button("保存目标").click()); await act(async () => button("重新确认这次保存").click()); vi.mocked(api.list).mockResolvedValueOnce({ ...list, goals: [{ ...goal, title: "其他设备保存的当前目标", revision: 5 }] }); await act(async () => button("重新读取课程目标").click()); expect(host.textContent).not.toContain("保存结果待确认"); expect(host.textContent).toContain("目标已更新"); expect((host.querySelector('input') as HTMLInputElement).value).toBe("其他设备保存的当前目标"); expect(api.update).toHaveBeenCalledTimes(2); });
it("does not resolve an unknown update by reading the same old goal revision", async () => { const api = client(); vi.mocked(api.update).mockRejectedValueOnce(new TypeError("lost")); await render(api); await act(async () => button("保存目标").click()); await act(async () => button("重新读取课程目标").click()); expect(host.textContent).toContain("保存结果待确认"); expect(button("保存目标").disabled).toBe(true); });
it("unifies the Current goal heading and form labels in zh and en", async () => {
  const api = client();
  await render(api);
  expect(host.querySelector("#course-goal-heading")?.textContent).toBe("本次目标");
  await act(async () => { setOpeningLocale("en"); });
  expect(host.querySelector("#course-goal-heading")?.textContent).toBe("Current goal");
  expect(button("Save goal")).toBeTruthy();
  expect(button("Reload goals")).toBeTruthy();
  expect(parseWeeklyMinutes("3001", "en")).toEqual({ ok: false, error: "Weekly minutes must be a whole number from 0 to 3000." });
});
it("keeps the persisted default legacy goal title independent of UI locale while translating status notices live", async () => {
  const legacyCourseId = "33333333-3333-4333-8333-333333333333";
  const api = client({ ...list, selectedGoalIds: {}, legacyConflicts: [{ courseId: legacyCourseId, legacyGoal: { targetDate: "2026-11-01", weeklyMinutes: 200 }, candidateGoalIds: [goalId] }] });
  setOpeningLocale("en");
  await act(async () => root.render(<CourseGoalForm courseId={legacyCourseId} goalClient={api} />));
  await act(async () => button("Keep legacy goal as another goal").click());
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Legacy values loaded into a new draft");
  await act(async () => button("Create goal").click());
  expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ title: "保留的旧课程目标", weeklyMinutes: 200, targetDate: "2026-11-01" }));
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Goal saved.");
  await act(async () => { setOpeningLocale("zh"); });
  expect(host.querySelector('[role="status"]')?.textContent).toContain("目标已保存。");
});
it("shows exam-season templates only for new goals, applies local date offsets, and clears errors/status", async () => {
  const cid = "44444444-4444-4444-8444-444444444444";
  const api = client({ goals: [{ ...goal, courseIds: [cid] }], selectedGoalIds: { [cid]: goalId }, legacyConflicts: [] });
  await act(async () => root.render(<CourseGoalForm courseId={cid} goalClient={api} />));
  expect(host.querySelector('[data-testid="course-goal-templates"]')).toBeNull();
  const baseNow = new Date();
  const plus = (days: number) => todayLocalDate(new Date(baseNow.getFullYear(), baseNow.getMonth(), baseNow.getDate() + days));
  await act(async () => button("添加另一个目标").click());
  expect(host.querySelectorAll('[data-testid="course-goal-templates"] button')).toHaveLength(3);
  await change("每周投入分钟", "12.5");
  await act(async () => button("创建目标").click());
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => button("期末 21 天急救").click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await act(async () => button("创建目标").click());
  expect(api.create).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "final-exam", learningMode: "exam", weeklyMinutes: 420, priority: 5, targetDate: plus(21), examDate: plus(21) }));
  await act(async () => button("添加另一个目标").click());
  await act(async () => button("考研高数·408 排雷").click());
  await act(async () => button("创建目标").click());
  expect(api.create).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "entrance-exam", learningMode: "exam", weeklyMinutes: 600, priority: 5, targetDate: plus(30), examDate: plus(30) }));
  await act(async () => button("添加另一个目标").click());
  await act(async () => button("日常理解夯实").click());
  await act(async () => button("创建目标").click());
  expect(api.create).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "custom", learningMode: "understand", weeklyMinutes: 180, priority: 3, targetDate: plus(30), examDate: null }));
});
it("disables template buttons while locked and clears legacy draft status on template pick", async () => {
  const cid = "55555555-5555-4555-8555-555555555555";
  const api = client({ goals: [{ ...goal, courseIds: [cid] }], selectedGoalIds: {}, legacyConflicts: [{ courseId: cid, legacyGoal: { targetDate: "2026-11-01", weeklyMinutes: 200 }, candidateGoalIds: [goalId] }] });
  vi.mocked(api.create).mockRejectedValueOnce(new TypeError("lost"));
  await act(async () => root.render(<CourseGoalForm courseId={cid} goalClient={api} />));
  await act(async () => button("将旧目标保留为另一个目标").click());
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  await act(async () => button("日常理解夯实").click());
  expect(host.querySelector('[role="status"]')).toBeNull();
  await act(async () => button("创建目标").click());
  const buttons = [...host.querySelectorAll('[data-testid="course-goal-templates"] button')] as HTMLButtonElement[];
  expect(buttons).toHaveLength(3);
  expect(buttons.every(item => item.disabled)).toBe(true);
});
