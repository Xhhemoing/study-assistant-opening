// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OpeningApi } from "../client/api";
import { PracticeStudyBinding } from "../assistant/current-study-context";
import type { LearningAttempt, ActivitySpecClientInit, LearningResume, TeachingActivity } from "@aistudy/contracts";

const data = vi.hoisted(() => ({
  attempt: null as LearningAttempt | null,
  course: { id: "11111111-1111-4111-8111-111111111111", title: "线性代数", archivedAt: null as string | null },
  activity: { id: "22222222-2222-4222-8222-222222222222", courseId: "11111111-1111-4111-8111-111111111111",
    workspaceId: "33333333-3333-4333-8333-333333333333", ownerUserId: "44444444-4444-4444-8444-444444444444",
    status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, intentKind: "goal", intentSummary: "矩阵",
    sourceIds: [], clientKey: "test:course-study", createdAt: "2026-10-23T00:00:00.000Z", updatedAt: "2026-10-23T00:00:00.000Z" } satisfies TeachingActivity,
  teachingMount: vi.fn(), practiceMount: vi.fn(), practiceProps: vi.fn(), materialsProps: vi.fn(), router: { replace: vi.fn() },
  useRealContinueEntry: false,
  useRealCourseBundle: false,
  submitAnswer: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => data.router, usePathname: () => `/opening/courses/${data.course.id}/study` }));
vi.mock("./course-detail", async importOriginal => {
  const actual = await importOriginal<typeof import("./course-detail")>();
  return { useCourseBundle: (...args: Parameters<typeof actual.useCourseBundle>) => data.useRealCourseBundle
    ? actual.useCourseBundle(...args)
    : { course: data.course, loading: false, error: null, reload: vi.fn() } };
});
vi.mock("./course-study-entry", () => ({ openCourseStudy: vi.fn(async () => ({ kind: "activity", activity: data.activity })) }));
vi.mock("./course-study-context-tools", () => ({ CourseStudyContextTools: () => null }));
vi.mock("./course-study-materials", () => ({ CourseStudyMaterials: ({ children, gate, materialsHref }: { children: React.ReactNode; gate: string; materialsHref: string }) => { data.materialsProps({ gate, materialsHref }); return children; } }));
vi.mock("./course-route-next-control", () => ({ CourseRouteNextControl: ({ originalConversationId }: { originalConversationId?: string | null }) => createElement("p", { "data-route-conversation": originalConversationId ?? "" }) }));
vi.mock("../teaching/teaching-workspace", async () => {
  const actual = await vi.importActual<typeof import("../teaching/teaching-workspace")>("../teaching/teaching-workspace");
  function MockTeachingContinueEntry({ onWorkspaceVisibilityChange, previousToolsAction }: { onWorkspaceVisibilityChange?: (visible: boolean) => void; previousToolsAction?: React.ReactNode }) {
    useEffect(() => { data.teachingMount(); }, []);
    return <><form onSubmit={event => { event.preventDefault(); data.submitAnswer(new FormData(event.currentTarget).get("answer")); }}><textarea aria-label="讲解原答" name="answer" defaultValue="讲解中的步骤" /><button type="submit">提交作答</button></form><button onClick={() => onWorkspaceVisibilityChange?.(true)}>讲义已就绪</button>{previousToolsAction}</>;
  }
  return {
    ...actual,
    TeachingContinueEntry: (props: React.ComponentProps<typeof actual.TeachingContinueEntry>) =>
      data.useRealContinueEntry ? <actual.TeachingContinueEntry {...props} /> : <MockTeachingContinueEntry {...props} />,
  };
});
vi.mock("../learning/attempt-form", () => ({ LearningAttemptForm: (props: { onAskAttempt?: (attempt: LearningAttempt) => void; initialFocus?: { skillLabel: string; requirementKey: string | null } }) => {
  data.practiceProps(props);
  useEffect(() => { data.practiceMount(); }, []);
  return <><textarea aria-label="练习原答" />{data.attempt && <>
    <PracticeStudyBinding courseId={data.course.id} attempt={data.attempt} />
    <button onClick={() => props.onAskAttempt?.(data.attempt!)}>问本题</button>
  </>}</>;
} }));
vi.mock("../assistant/conversation-companion", () => ({ OriginalConversationSlot: ({ conversationId }: { conversationId: string }) => <textarea aria-label="原对话记录" data-original-conversation={conversationId} defaultValue="原对话" /> }));

vi.mock("../assistant/assistant-session", () => ({ AssistantSession: ({ entry }: { entry: { learningAttempt?: LearningAttempt } }) => <textarea aria-label="课前工具草稿" data-bound={entry.learningAttempt?.id} /> }));
import { CourseStudyWorkspace } from "./course-study-workspace";
import { openCourseStudy } from "./course-study-entry";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  data.attempt = null;
  data.course.archivedAt = null;
  data.useRealContinueEntry = false;
  data.useRealCourseBundle = false;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", vi.fn((media: string) => ({
    media, matches: false, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function click(label: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === label)!;
  await act(async () => button.click());
}

it("keeps Today's selected predecessor through the mounted course workspace", async () => {
  const after = "55555555-5555-4555-8555-555555555555";
  vi.mocked(openCourseStudy).mockResolvedValueOnce({ kind: "practice" });
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} after={after}
    teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" />));
  expect(vi.mocked(openCourseStudy).mock.lastCall?.[1]).toMatchObject({ after, courseId: data.course.id });
});

it("resumes and allows answers while the independently retried materials list is failing", async () => {
  data.useRealCourseBundle = true;
  const originalUrl = window.location.href;
  vi.mocked(window.matchMedia).mockImplementation(media => ({
    media, matches: media === "(min-width: 1024px)", onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
  const fetcher = vi.fn(async (input: string) => {
    if (input === `/api/courses/${data.course.id}`) return Response.json({ course: data.course });
    if (input === `/api/courses/${data.course.id}/assets`) return new Response(null, { status: 503 });
    return Response.json({ courses: [], memberships: [] });
  });
  vi.stubGlobal("fetch", fetcher);
  const getTeachingResume = vi.fn(async () => fullResume({ generateStatus: "ready" }));
  const listSources = vi.fn().mockRejectedValueOnce(new Error("list temporarily unavailable")).mockResolvedValueOnce([]);
  const api = { getTeachingResume, listSources } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} activityId={data.activity.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(getTeachingResume).toHaveBeenCalledExactlyOnceWith(data.activity.id);
  await click("工具");
  await click("资料");
  expect(host.textContent).toContain("材料暂时无法读取");
  expect(host.querySelector('[aria-label="讲解原答"]')?.closest("[hidden],[inert]")).toBeNull();
  expect(host.querySelector('[aria-label="课程学习台"]')?.getAttribute("data-density")).toBe("comfortable");
  expect(host.querySelector("[data-skin]")).toBeNull();
  await click("提交作答");
  expect(data.submitAnswer).toHaveBeenCalledExactlyOnceWith("讲解中的步骤");
  await click("刷新状态");
  expect(listSources).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain("材料暂时无法读取");
  expect(getTeachingResume).toHaveBeenCalledTimes(1);
  await click("对话");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭学习工具"]')!.click());
  window.history.replaceState(null, "", originalUrl);
});

it.each([undefined, "55555555-5555-4555-8555-555555555555"])("mounts static lesson navigation with persisted retest %s without ordinary resume/create", async retestId => {
  const real = await vi.importActual<typeof import("./course-study-entry")>("./course-study-entry");
  vi.mocked(openCourseStudy).mockImplementationOnce(real.openCourseStudy);
  const lesson: TeachingActivity = { ...data.activity, intentKind: "course_continue", contentVersion: 0,
    staticLesson: { protocol: "span-lesson-v1", sessionId: "66666666-6666-4666-8666-666666666666", ...(retestId ? { retestId } : {}) } };
  const api = { listTeachingActivities: vi.fn(async () => [lesson]), getTeachingActivity: vi.fn(),
    getTeachingResume: vi.fn(), createTeachingActivity: vi.fn() } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(data.router.replace).toHaveBeenCalledExactlyOnceWith(`/opening/courses/${data.course.id}/study/span?lesson=${lesson.id}${retestId ? `&retest=${retestId}` : ""}`);
  expect(api.getTeachingResume).not.toHaveBeenCalled(); expect(api.createTeachingActivity).not.toHaveBeenCalled();
  expect(data.teachingMount).not.toHaveBeenCalled(); expect(data.practiceMount).not.toHaveBeenCalled();
});
it.each([
  { explicit: false, conversation: undefined, identity: "attempt-1-continue" },
  { explicit: true, conversation: "55555555-5555-4555-8555-555555555555", identity: "source-2-register" },
])("returns exam evidence to its course-scoped sprint without ordinary teaching: %j", async ({ explicit, conversation, identity }) => {
  const real = await vi.importActual<typeof import("./course-study-entry")>("./course-study-entry");
  vi.mocked(openCourseStudy).mockImplementationOnce(real.openCourseStudy);
  const evidence: TeachingActivity = { ...data.activity, intentKind: "question", contentVersion: 0,
    clientKey: `exam-activity:66666666-6666-4666-8666-666666666666:${identity}` };
  const api = { listTeachingActivities: vi.fn(async () => [evidence]), getTeachingActivity: vi.fn(async () => evidence),
    getTeachingResume: vi.fn(), getTeachingClientInit: vi.fn(), createTeachingActivity: vi.fn(), requestTeachingCompile: vi.fn() } as unknown as OpeningApi;
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} activityId={explicit ? evidence.id : undefined}
    originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  const href = `/opening/sprint?courseId=${data.course.id}${conversation ? `&conversation=${conversation}` : ""}`;
  expect(data.router.replace).toHaveBeenCalledExactlyOnceWith(href);
  expect(host.querySelector('a[href^="/opening/sprint"]')?.getAttribute("href")).toBe(href);
  expect(api.getTeachingResume).not.toHaveBeenCalled(); expect(api.getTeachingClientInit).not.toHaveBeenCalled();
  expect(api.createTeachingActivity).not.toHaveBeenCalled(); expect(api.requestTeachingCompile).not.toHaveBeenCalled();
  expect(data.teachingMount).not.toHaveBeenCalled(); expect(data.practiceMount).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
  expect(host.querySelector("[data-study-alternatives]")).toBeNull();
});
it("does not navigate or enter ordinary teaching for a foreign exam activity", async () => {
  const real = await vi.importActual<typeof import("./course-study-entry")>("./course-study-entry");
  vi.mocked(openCourseStudy).mockImplementationOnce(real.openCourseStudy);
  const evidence: TeachingActivity = { ...data.activity, courseId: "55555555-5555-4555-8555-555555555555", intentKind: "question",
    clientKey: "exam-activity:66666666-6666-4666-8666-666666666666:attempt-1-continue" };
  const api = { getTeachingActivity: vi.fn(async () => evidence), getTeachingResume: vi.fn(), getTeachingClientInit: vi.fn(),
    createTeachingActivity: vi.fn(), requestTeachingCompile: vi.fn() } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} activityId={evidence.id}
    teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(host.textContent).toContain("不属于本课程");
  expect(data.router.replace).not.toHaveBeenCalled();
  expect(api.getTeachingResume).not.toHaveBeenCalled(); expect(api.getTeachingClientInit).not.toHaveBeenCalled();
  expect(api.createTeachingActivity).not.toHaveBeenCalled(); expect(api.requestTeachingCompile).not.toHaveBeenCalled();
  expect(data.teachingMount).not.toHaveBeenCalled(); expect(data.practiceMount).not.toHaveBeenCalled();
});
it("does not create on mount for a completed chain and explicitly confirms once before restoring teaching", async () => {
  const real = await vi.importActual<typeof import("./course-study-entry")>("./course-study-entry");
  vi.mocked(openCourseStudy).mockImplementation(real.openCourseStudy);
  const taskId = "77777777-7777-4777-8777-777777777777";
  const api = { listTasks: vi.fn(async () => ({ tasks: [{ id: taskId, courseId: data.course.id, title: "继续任务", minutes: 20, priority: 1, dueAt: null, status: "pending", teachingContinuation: { activityId: data.activity.id, courseId: data.course.id } }] })),
    createTeachingActivity: vi.fn(async () => data.activity), getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } })) } as unknown as OpeningApi;
  // Route admission is the existing unmanaged task path, not a new route start.
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ managed: false }), { status: 200 })));
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} taskId={taskId} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(api.createTeachingActivity).not.toHaveBeenCalled(); expect(api.getTeachingResume).not.toHaveBeenCalled();
  await click("开始新一节");
  expect(api.createTeachingActivity).toHaveBeenCalledOnce();
  expect(api.createTeachingActivity).toHaveBeenCalledWith(expect.objectContaining({ continueAfterCompleted: true, createIntent: expect.objectContaining({ expectedTail: data.activity.id, taskId }) }));
  expect(api.getTeachingResume).toHaveBeenCalledExactlyOnceWith(data.activity.id);
  vi.mocked(openCourseStudy).mockImplementation(async () => ({ kind: "activity", activity: data.activity }));
});
it("keeps fallback practice and teaching surfaces mounted while the lesson is not ready", async () => {
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } })) } as unknown as OpeningApi;
  await act(async () => root.render(createElement(CourseStudyWorkspace, { courseId: data.course.id, teachingEnabled: true,
    teachingCompileEnabled: true, sourceIds: [], timeZone: "Asia/Shanghai", api })));
  const original = host.querySelector<HTMLTextAreaElement>('[aria-label="讲解原答"]')!;
  original.value = "尚未提交的讲解答案";
  expect(data.teachingMount).toHaveBeenCalledOnce();
  expect(data.practiceMount).not.toHaveBeenCalled();
  await click("独立练习");
  const practice = host.querySelector<HTMLTextAreaElement>('[aria-label="练习原答"]')!;
  practice.value = "我的新解答";
  expect(original.closest("[hidden]")).not.toBeNull();
  await click("返回讲解");
  expect(host.querySelector('[aria-label="讲解原答"]')).toBe(original);
  expect(original.value).toBe("尚未提交的讲解答案");
  expect(practice.closest("[hidden]")).not.toBeNull();
  await click("独立练习");
  expect(host.querySelector('[aria-label="练习原答"]')).toBe(practice);
  expect(practice.value).toBe("我的新解答");
  expect(data.teachingMount).toHaveBeenCalledOnce();
  expect(data.practiceMount).toHaveBeenCalledOnce();
  expect(api.getTeachingResume).toHaveBeenCalledOnce();
});

it("opens the current attempt from practice and releases its tutoring context when returning to the lesson", async () => {
  const original = window.location.href;
  window.history.replaceState(null, "", `/opening/courses/${data.course.id}/study`);
  data.attempt = { id: data.activity.id, courseId: data.course.id } as LearningAttempt;
  const api = { getTeachingResume: vi.fn(async () => fullResume({ generateStatus: "ready" })) } as unknown as OpeningApi;
  try {
    await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled
      originalConversationId="55555555-5555-4555-8555-555555555555" sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
    await click("独立练习");
    await click("问本题");
    const editor = host.querySelector('[data-bound]');
    expect(editor?.getAttribute("data-bound")).toBe(data.attempt.id);
    expect(editor?.closest("[hidden],[inert]")).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭学习工具"]')!.click());
    await click("返回讲解");
    expect(host.querySelector('[data-bound]')).toBeNull();
  } finally { window.history.replaceState(null, "", original); }
});

it("passes the original conversation into the route next control", async () => {
  const conversation = "66666666-6666-4666-8666-666666666666";
  vi.mocked(openCourseStudy).mockResolvedValueOnce({ kind: "activity", activity: { ...data.activity, routeManaged: true } });
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} activityId={data.activity.id} originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(host.querySelector("[data-route-conversation]")?.getAttribute("data-route-conversation")).toBe(conversation);
});

it.each([false, true])("renders one course-route control for a completed activity (task lookup fails: %s)", async taskLookupFails => {
  const conversation = "66666666-6666-4666-8666-666666666666";
  const activity = { ...data.activity, status: "completed" as const, routeManaged: true };
  vi.mocked(openCourseStudy).mockResolvedValueOnce({ kind: "activity", activity });
  const taskId = "33333333-3333-4333-8333-333333333333";
  const linkedTask = { id: taskId, title: "关联练习", status: "pending", version: 1 };
  const listTasks = vi.fn().mockResolvedValue({ tasks: [linkedTask] });
  if (taskLookupFails) listTasks.mockRejectedValueOnce(new Error("任务暂时无法读取"));
  const api = { getTeachingResume: vi.fn(async () => fullResume({
    status: "completed", gates: { permission: "owned", materials: "unavailable", unavailableSourceIds: [], job: "ready" },
  })), listTasks } as unknown as OpeningApi;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    coveredBlockIds: [], skippedBlockIds: [], attempts: { total: 0, correct: 0, incorrect: 0, unverified: 0 },
    openQuestions: [], taskId,
  })));
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} activityId={activity.id}
    originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(listTasks).toHaveBeenCalledOnce();
  const controls = host.querySelectorAll("[data-route-conversation]");
  expect(controls).toHaveLength(1);
  expect(controls[0]?.getAttribute("data-route-conversation")).toBe(conversation);
  expect(controls[0]?.closest('[aria-label="本次学习小结"]')).not.toBeNull();
});

it("keeps the completed activity summary and route action available while resume can be retried", async () => {
  const activity = { ...data.activity, status: "completed" as const, routeManaged: true };
  vi.mocked(openCourseStudy).mockResolvedValueOnce({ kind: "activity", activity });
  const api = { getTeachingResume: vi.fn().mockRejectedValue(new Error("学习位置暂时无法读取，请重试。")) } as unknown as OpeningApi;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    coveredBlockIds: [], skippedBlockIds: [], attempts: { total: 0, correct: 0, incorrect: 0, unverified: 0 },
    openQuestions: [], taskId: null,
  })));
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} activityId={activity.id}
    teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(host.textContent).toContain("学习位置暂时无法读取");
  expect([...host.querySelectorAll("button")].some(button => button.textContent === "重新读取")).toBe(true);
  const summary = host.querySelector('[aria-label="本次学习小结"]');
  expect(summary?.querySelector("[data-route-conversation]")).toBeTruthy();
});

it("carries the original conversation from a read-only retest to its learning records", async () => {
  const conversation = "66666666-6666-4666-8666-666666666666";
  const courseId = data.course.id, activityId = data.activity.id;
  vi.mocked(openCourseStudy).mockResolvedValueOnce({
    kind: "retest-review",
    task: {
      id: activityId, title: "补测记录", minutes: 15, dueAt: null, priority: 1, status: "done",
      retest: { candidateId: activityId, activityId, courseId, skillLabel: "矩阵", prompt: "原补测题干", recommendedAt: null },
    },
  });
  const api = {} as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={courseId} originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  const link = [...host.querySelectorAll("a")].find(item => item.textContent === "查看学习记录");
  expect(link?.getAttribute("href")).toBe("/opening/courses/" + courseId + "?conversation=" + conversation + "#course-learning-records");
  expect(host.textContent).toContain("补测已完成 · 只读回顾");
});

it("carries the original conversation from study admission back to the route choice", async () => {
  const conversation = "66666666-6666-4666-8666-666666666666";
  const courseId = data.course.id;
  vi.mocked(openCourseStudy).mockResolvedValueOnce({
    kind: "route-choice",
    choice: { kind: "choice", reason: "scope_unconfirmed", message: "请核对课程路线", courseId,
      href: "/opening/courses/" + courseId + "#course-learning-route", requirementIds: [] },
  });
  const api = {} as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={courseId} originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  const link = [...host.querySelectorAll("a")].find(item => item.textContent === "核对课程路线");
  expect(link?.getAttribute("href")).toBe("/opening/courses/" + courseId + "?conversation=" + conversation + "#course-learning-route");
});

it("waits for task admission before requesting the bound activity checkpoint", async () => {
  let admit!: () => void;
  vi.mocked(openCourseStudy).mockImplementationOnce(() => new Promise(resolve => {
    admit = () => resolve({ kind: "activity", activity: data.activity });
  }));
  const getTeachingResume = vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready",
    contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } }));
  const api = { getTeachingResume } as unknown as OpeningApi;
  const taskId = "33333333-3333-4333-8333-333333333333";
  await act(async () => root.render(createElement(CourseStudyWorkspace, { courseId: data.course.id, activityId: data.activity.id,
    taskId, teachingEnabled: true, teachingCompileEnabled: false, sourceIds: [], timeZone: "Asia/Shanghai", api })));
  expect(openCourseStudy).toHaveBeenCalledWith(api, expect.objectContaining({ activityId: data.activity.id, taskId }), expect.objectContaining({ task: expect.any(Function), start: expect.any(Function) }));
  expect(getTeachingResume).not.toHaveBeenCalled();
  expect(data.teachingMount).not.toHaveBeenCalled();
  await act(async () => admit());
  expect(getTeachingResume).toHaveBeenCalledExactlyOnceWith(data.activity.id);
  expect(data.teachingMount).toHaveBeenCalledOnce();
});

it("does not request a checkpoint or mount teaching after task admission fails", async () => {
  vi.mocked(openCourseStudy).mockRejectedValueOnce(new Error("任务目标已变化"));
  const getTeachingResume = vi.fn();
  await act(async () => root.render(createElement(CourseStudyWorkspace, { courseId: data.course.id, activityId: data.activity.id,
    taskId: "33333333-3333-4333-8333-333333333333", teachingEnabled: true, teachingCompileEnabled: true,
    sourceIds: [], timeZone: "Asia/Shanghai", api: { getTeachingResume } as unknown as OpeningApi })));
  expect(host.textContent).toContain("任务目标已变化");
  expect(getTeachingResume).not.toHaveBeenCalled();
  expect(data.teachingMount).not.toHaveBeenCalled();
  expect(data.practiceMount).not.toHaveBeenCalled();
});

it("keeps a pre-lesson editor alive through late workspace readiness and restores only that tool", async () => {
  let release!: (value: unknown) => void;
  const api = { getTeachingResume: vi.fn(() => new Promise(resolve => { release = resolve; })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  await click("工具");
  const original = host.querySelector<HTMLTextAreaElement>('[aria-label="课前工具草稿"]')!;
  expect(original).not.toBeNull(); original.value = "保留这段原始草稿";
  await act(async () => release({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } }));
  await click("讲义已就绪");
  expect(original.isConnected).toBe(true);
  expect(original.closest("[hidden]")).not.toBeNull();
  await click("返回课前工具");
  expect(host.querySelector('[aria-label="课前工具草稿"]')).toBe(original);
  expect(original.value).toBe("保留这段原始草稿");
  expect(original.closest("[hidden]")).toBeNull();
  const close = host.querySelector<HTMLButtonElement>('[aria-label="关闭学习工具"]')!;
  await act(async () => close.click());
  expect(original.isConnected).toBe(true);
  expect(original.closest("[hidden]")).not.toBeNull();
});

it("keeps the outer return and tools available when material access blocks teaching", async () => {
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "unavailable" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  await click("讲义已就绪");
  expect(host.querySelector('[aria-label="课程学习顶栏"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="返回课程"]')).not.toBeNull();
});

it("renders ConversationCompanionTabs in panes.assistant when originalConversationId is present", async () => {
  const conversation = "66666666-6666-4666-8666-666666666666";
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  await click("工具");
  expect(host.querySelector(`[data-original-conversation="${conversation}"]`)).not.toBeNull();
  expect(host.querySelector('[role="group"][aria-label="对话来源"]')).not.toBeNull();
  await click("本课对话");
  expect(host.querySelector('[aria-label="课前工具草稿"]')).not.toBeNull();
});

it("only toggles overflow-hidden on readyTeaching so entry and practice states never clip vertically", async () => {
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace key="study" courseId={data.course.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  const main = () => host.querySelector("#main")!;
  expect(main().querySelector('[class*="overflow-y-auto"]')).not.toBeNull();
  expect(main().querySelector('[class*="overflow-hidden"]')).toBeNull();
  await click("讲义已就绪");
  expect(main().querySelector('[class*="flex flex-col overflow-hidden"]')).not.toBeNull();
  expect(main().querySelector('[class*="overflow-y-auto"]')).toBeNull();
  await act(async () => root.render(<CourseStudyWorkspace key="practice" courseId={data.course.id} initialMode="practice" teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(main().querySelector('[class*="overflow-y-auto"]')).not.toBeNull();
  expect(main().querySelector('[class*="overflow-hidden"]')).toBeNull();
});

it.each([
  { label: "route-choice", mockEntry: { kind: "route-choice" as const, choice: { kind: "choice" as const, reason: "scope_unconfirmed" as const, message: "请核对课程路线", courseId: data.course.id, href: `/opening/courses/${data.course.id}#course-learning-route`, requirementIds: [] } } },
  { label: "cards", mockEntry: { kind: "cards" as const, task: { id: "88888888-8888-4888-8888-888888888888", courseId: data.course.id, title: "卡片复习", minutes: 10, dueAt: null, priority: 1, status: "pending" as const } } },
  { label: "completed activity", mockEntry: { kind: "activity" as const, activity: { ...data.activity, status: "completed" as const } } },
  { label: "skipped activity", mockEntry: { kind: "activity" as const, activity: { ...data.activity, status: "skipped" as const } } },
])("excludes $label from the waiting alternatives banner", async ({ mockEntry }) => {
  vi.mocked(openCourseStudy).mockResolvedValueOnce(mockEntry as never);
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: mockEntry.kind === "activity" ? mockEntry.activity.status : "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(host.querySelector("[data-study-alternatives]")).toBeNull();
});

it.each([
  { name: "failed", generateStatus: "failed" as const, compileEnabled: true, attr: "failed", text: "本次讲解生成未完成" },
  { name: "disabled", generateStatus: "ready" as const, compileEnabled: false, attr: "disabled", text: "当前未开启自动生成讲解" },
  { name: "queued", generateStatus: "queued" as const, compileEnabled: true, attr: "waiting", text: "讲解准备好之前，可以先做这些" },
])("distinguishes $name state in the alternatives banner", async ({ generateStatus, compileEnabled, attr, text }) => {
  vi.mocked(openCourseStudy).mockResolvedValueOnce({ kind: "activity", activity: { ...data.activity, generateStatus, contentVersion: 0 } });
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus, contentVersion: 0, pathVersion: 1, clientInit: null, gates: { materials: "available", job: generateStatus === "queued" ? "in_flight" : "ready" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled={compileEnabled} sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  const banner = host.querySelector("[data-study-alternatives]");
  expect(banner?.getAttribute("data-study-alternatives")).toBe(attr);
  expect(banner?.textContent).toContain(text);
});

it("preserves originalConversationId on archived, materialsHref, and cards links", async () => {
  const conversation = "66666666-6666-4666-8666-666666666666";
  data.course.archivedAt = "2026-11-01T00:00:00.000Z";
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={{} as OpeningApi} />));
  expect(host.querySelector('a[href*="#course-settings-heading"]')?.getAttribute("href")).toBe(`/opening/courses/${data.course.id}?tab=materials&conversation=${conversation}#course-settings-heading`);

  data.course.archivedAt = null;
  vi.mocked(openCourseStudy).mockResolvedValueOnce({ kind: "cards", task: { id: "88888888-8888-4888-8888-888888888888", courseId: data.course.id, title: "卡片复习", minutes: 10, dueAt: null, priority: 1, status: "pending" } });
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={{} as OpeningApi} />));
  expect(host.querySelector('a[href^="/opening/review?tab=cards"]')?.getAttribute("href")).toBe(`/opening/review?tab=cards&conversation=${conversation}`);

  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "partial" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} activityId={data.activity.id} originalConversationId={conversation} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  expect(data.materialsProps).toHaveBeenCalledWith(expect.objectContaining({ materialsHref: `/opening/library?tab=materials&courseId=${data.course.id}&conversation=${conversation}` }));
});

it("passes learnerFocus from the active TeachingActivity as initialFocus when opening practice", async () => {
  vi.mocked(openCourseStudy).mockResolvedValueOnce({
    kind: "activity",
    activity: {
      ...data.activity,
      learnerFocus: {
        skillLabel: "线性无关",
        requirementKey: "span:linear-combination:v1",
        activityKind: "targeted_explain",
        reasonCode: "needs_practice",
        focusObservationId: null,
        recentAssistance: [],
        strategyVersion: "v1",
      },
    },
  });
  const api = { getTeachingResume: vi.fn(async () => ({ activityId: data.activity.id, status: "active", generateStatus: "ready", contentVersion: 1, pathVersion: 1, clientInit: null, gates: { materials: "available" } })) } as unknown as OpeningApi;
  await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
  await click("独立练习");
  expect(data.practiceProps).toHaveBeenCalledWith(expect.objectContaining({ initialFocus: { skillLabel: "线性无关", requirementKey: "span:linear-combination:v1" } }));
});

function fullResume(overrides: Partial<LearningResume>): LearningResume {
  return {
    activityId: data.activity.id,
    status: "active",
    generateStatus: "queued",
    contentVersion: 0,
    pathVersion: 1,
    clientInit: null,
    thoughtTrain: { currentBlockId: null, skippedBlockIds: [], branchStack: [], commandLog: [] },
    drafts: [],
    interactionParams: {},
    actualAttempts: [],
    helpDelivered: [],
    openProblems: [],
    gates: { permission: "owned", materials: "available", unavailableSourceIds: [], job: "in_flight" },
    continuableActions: ["wait_job"],
    summary: { status: "skipped" },
    ...overrides,
  };
}

it.each(["failed", "ready"] as const)("syncs live LearningResume when an in-flight job transitions to %s while on the entry card", async outcome => {
  vi.useFakeTimers();
  data.useRealContinueEntry = true;
  const blockId = "77777777-7777-4777-8777-777777777777";
  const readyInit: ActivitySpecClientInit = {
    id: "88888888-8888-4888-8888-888888888888",
    activityId: data.activity.id,
    teachingUnitId: "99999999-9999-4999-8999-999999999999",
    documentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    revisionNumber: 1,
    blockOrder: [{ blockId, position: 0, blockType: "text", role: "teach" }],
    sourceRefs: [],
    goals: [{ goalId: "g1", statement: "矩阵基础" }],
    verificationStatus: "structure_ok",
    generationConfig: {},
    version: 1,
    createdAt: "2026-10-23T00:00:00.000Z",
    updatedAt: "2026-10-23T00:00:00.000Z",
    blocks: [{ blockId, position: 0, blockType: "text", role: "teach", content: { text: "矩阵定义" } }],
    contentVersion: 1,
    checkpointJson: {},
  };
  const queuedActivity: TeachingActivity = { ...data.activity, generateStatus: "queued", contentVersion: 0 };
  const queuedResume = fullResume({ generateStatus: "queued", contentVersion: 0, clientInit: null, gates: { permission: "owned", materials: "available", unavailableSourceIds: [], job: "in_flight" } });
  const nextResume = outcome === "failed"
    ? fullResume({ generateStatus: "failed", contentVersion: 0, clientInit: null, gates: { permission: "owned", materials: "available", unavailableSourceIds: [], job: "unknown" } })
    : fullResume({ generateStatus: "ready", contentVersion: 1, clientInit: readyInit, gates: { permission: "owned", materials: "available", unavailableSourceIds: [], job: "ready" } });

  vi.mocked(openCourseStudy).mockResolvedValueOnce({ kind: "activity", activity: queuedActivity });
  const getTeachingResume = vi.fn().mockResolvedValueOnce(queuedResume).mockResolvedValueOnce(nextResume);
  const api = { getTeachingResume } as unknown as OpeningApi;

  try {
    await act(async () => root.render(<CourseStudyWorkspace courseId={data.course.id} teachingEnabled teachingCompileEnabled sourceIds={[]} timeZone="Asia/Shanghai" api={api} />));
    expect(host.querySelector("[data-study-alternatives]")?.getAttribute("data-study-alternatives")).toBe("waiting");

    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(getTeachingResume).toHaveBeenCalledTimes(2);
    if (outcome === "failed") {
      expect(host.querySelector("[data-study-alternatives]")?.getAttribute("data-study-alternatives")).toBe("failed");
      expect(host.querySelector("[data-study-alternatives]")?.textContent).toContain("本次讲解生成未完成");
    } else {
      expect(host.querySelector("[data-study-alternatives]")).toBeNull();
    }
  } finally {
    vi.useRealTimers();
  }
});
