import { renderToStaticMarkup } from "react-dom/server";
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { SpanLessonSnapshot } from "@aistudy/contracts";
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as Array<() => void> }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useMemo: (factory: () => unknown) => factory(),
  useState: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = typeof initial === "function" ? initial() : initial; return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === "function" ? next(hooks.values[i]) : next; }]; },
  useRef: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = { current: initial }; return hooks.values[i]; },
  useCallback: (callback: unknown, deps: unknown[]) => { const i = hooks.cursor++, previous = hooks.values[i] as { value: unknown; deps: unknown[] } | undefined; if (!previous || deps.some((dep, n) => !Object.is(dep, previous.deps[n]))) hooks.values[i] = { value: callback, deps }; return (hooks.values[i] as { value: unknown }).value; },
  useEffect: (effect: () => unknown, deps: unknown[]) => { const i = hooks.cursor++, previous = hooks.values[i] as { deps: unknown[]; cleanup?: () => void } | undefined; if (!previous || deps.some((dep, n) => !Object.is(dep, previous.deps[n]))) hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[i] = { deps, cleanup: effect() }; }); },
}));
const mocks = vi.hoisted(() => ({ request: vi.fn(), replaceState: vi.fn() }));
vi.mock("./span-session-client", async original => ({ ...await original<typeof import("./span-session-client")>(), spanLessonRequest: mocks.request }));
vi.mock("../../capabilities/capabilities-provider", () => ({ useOpeningCapabilities: () => ({ studySessionV2: false }) }));
import { SpanLessonSession } from "./span-lesson-session";
import { SpanLesson } from "./span-lesson";
import { TransitionLink as Link } from "../../v3/motion/view-transition";
import type { LearningAttempt } from "@aistudy/contracts";
const id = "11111111-1111-4111-8111-111111111111", sourceId = "22222222-2222-4222-8222-222222222222";
const conversationId = "33333333-3333-4333-8333-333333333333";
const snapshot: SpanLessonSnapshot = { activityId: id, sessionId: id, courseId: id, sourceIds: [sourceId], intent: { purpose: "self_study", timeBudgetMinutes: 20, pace: "normal", language: "zh", continuous: true, selfReportedFatigue: "unknown" }, moveId: "self-example", status: "active", revision: 1, retestId: null, createdAt: "2026-10-21T00:00:00Z", updatedAt: "2026-10-21T00:00:00Z" };
const details = (session: SpanLessonSnapshot | null) => ({ session, attempts: [], observations: [], assistance: {}, hintLevels: {}, intentEvent: null });
const props = { courseId: id, sourceIds: [id], sourceLoadError: false };
function find(node: ReactNode, match: (element: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map(value => find(value, match)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return match(node) ? node : find(node.props.children as ReactNode, match);
}
function findAll(node: ReactNode, match: (element: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(value => findAll(value, match));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [...(match(node) ? [node] : []), ...findAll(node.props.children as ReactNode, match)];
}
function render(extraProps: Partial<ComponentProps<typeof SpanLessonSession>> = {}) { hooks.cursor = 0; const tree = SpanLessonSession({ ...props, ...extraProps }); hooks.effects.splice(0).forEach(effect => effect()); return tree; }
function lesson() { return find(render(), element => element.type === SpanLesson)! as ReactElement<ComponentProps<typeof SpanLesson>>; }
function unmount() { for (const value of hooks.values) (value as { cleanup?: () => void } | null)?.cleanup?.(); }
const settle = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };
beforeEach(() => { unmount(); hooks.values = []; hooks.effects = []; vi.clearAllMocks(); mocks.request.mockReset(); mocks.request.mockResolvedValue(details(snapshot)); vi.stubGlobal("window", { location: { href: `http://example.test/opening/courses/${id}/study/span` }, history: { state: null, replaceState: mocks.replaceState } }); });
it.each([null, snapshot])("never auto-creates an unavailable B lesson with session %j", async session => {
  mocks.request.mockResolvedValue({ ...details(session), executionUnavailable: { reasonCode: "SPAN_PREREQUISITE_PLAN_UNSUPPORTED", message: "仅可读取历史" } });
  render(); await settle(); render(); await settle();
  const tree = render();
  expect(mocks.request).toHaveBeenCalledTimes(1);
  expect(mocks.request.mock.calls.every(call => !call[2])).toBe(true);
  expect(find(tree, element => element.type === SpanLesson)).toBeUndefined();
  expect(mocks.replaceState).not.toHaveBeenCalled();
});
it("keeps worked teaching identity when a new-evidence event filters earlier reserved attempts", async () => {
  const attempts = ["teaching", "validation", "retest"].map(purpose => ({ id: purpose, startedAt: snapshot.createdAt,
    spanExercise: { id: `span-reserved-generated-${purpose}-independent-2d-1729-0` } } as LearningAttempt));
  mocks.request.mockResolvedValueOnce({ ...details(snapshot), attempts,
    intentEvent: { id, createdAt: "2026-10-22T00:00:00Z", signals: ["copied_answer"] } });
  render(); await settle();
  expect(lesson().props.restoredAttempts).toEqual([attempts[0]]);
});
it("passes the same details focus to the default lesson on recovery", async () => {
  const targetedFocus = "系数代入后，第3坐标没对上。";
  mocks.request.mockResolvedValueOnce({ ...details(snapshot), targetedFocus });
  render(); await settle();
  expect(lesson().props.targetedFocus).toBe(targetedFocus);
});
it("passes the persisted automatic execution phase separately from explicit intent", async () => {
  mocks.request.mockResolvedValueOnce({ ...details({ ...snapshot, moveId: "self-faded" }), executionPhase: { phase: "consolidate", source: "automatic" } });
  render(); await settle();
  expect(lesson().props.executionPhase).toEqual({ phase: "consolidate", source: "automatic" });
  expect(lesson().props.initialIntent).not.toHaveProperty("learningPhase");
});
it("keeps the paused view from the authoritative save response", async () => {
  render(); await settle();
  mocks.request.mockResolvedValueOnce({ ...snapshot, status: "paused", revision: 2 });
  await lesson().props.onProgress!(snapshot.intent, "self-independent", "paused");
  const pausedHeading = find(render(), element => element.type === "h1" && element.props.children === "本次学习已暂停");
  expect(pausedHeading).toBeDefined();
  expect(mocks.request).toHaveBeenCalledTimes(2);
});
it("applies an explicit recovery snapshot to the lesson while ordinary progress saves retain its editing tree", async () => {
  render(); await settle(); const first = lesson();
  expect(first.props.sourceIds).toEqual([sourceId]);
  mocks.request.mockResolvedValueOnce({ ...snapshot, revision: 2, moveId: "self-faded" });
  await first.props.onProgress!(snapshot.intent, "self-faded", "active");
  expect(lesson().key).toBe(first.key);
  mocks.request.mockRejectedValueOnce(new Error("另一页面已更新学习进度"));
  await lesson().props.onProgress!(snapshot.intent, "self-independent", "active");
  mocks.request.mockResolvedValueOnce(details({ ...snapshot, revision: 9, moveId: "self-independent", intent: { ...snapshot.intent, timeBudgetMinutes: 7 } }));
  const retry = find(render(), element => element.type === "button" && element.props.children === "继续加载")!;
  (retry.props.onClick as () => void)(); render(); await settle(); const restored = lesson();
  expect(restored.key).not.toBe(first.key);
  expect(restored.props.initialMoveId).toBe("self-independent"); expect(restored.props.initialIntent?.timeBudgetMinutes).toBe(7);
  expect(restored.props.session?.revision).toBe(9);
});
it.each(["start", "save"] as const)("does not let an interrupted %s request rewrite the next page's URL", async action => {
  mocks.request.mockResolvedValueOnce(details(action === "start" ? null : snapshot));
  render(); await settle();
  let resolve!: (value: SpanLessonSnapshot) => void;
  mocks.request.mockImplementationOnce(() => new Promise<SpanLessonSnapshot>(done => { resolve = done; }));
  if (action === "start") {
    render(); // A successful recovery read starts a new session without a click.
  } else void lesson().props.onProgress!(snapshot.intent, "self-faded", "active");
  unmount(); resolve({ ...snapshot, revision: 2 }); await settle();
  expect(mocks.replaceState).not.toHaveBeenCalled();
});
it("preserves originalConversationId on return link when session has not started", async () => {
  mocks.request.mockResolvedValueOnce(details(null));
  render({ originalConversationId: conversationId, sourceIds: [] });
  await settle();
  const emptyTree = render({ originalConversationId: conversationId, sourceIds: [] });
  const emptyLinks = findAll(emptyTree, el => el.type === Link).map(el => el.props.href);
  expect(emptyLinks).toContain(`/opening/courses/${id}/study?conversation=${conversationId}`);
});

it("preserves originalConversationId on course return link when session is completed while keeping today link clean", async () => {
  mocks.request.mockResolvedValueOnce(details({ ...snapshot, status: "completed" }));
  render({ originalConversationId: conversationId });
  await settle();
  const completedTree = render({ originalConversationId: conversationId });
  const completedLinks = findAll(completedTree, el => el.type === Link).map(el => el.props.href);
  expect(completedLinks).toContain("/opening/today");
  expect(completedLinks).toContain(`/opening/courses/${id}?conversation=${conversationId}`);
});

it("preserves originalConversationId on origin-change return links", async () => {
  mocks.request.mockResolvedValueOnce({ ...details(snapshot), executionUnavailable: { reasonCode: "SPAN_PREREQUISITE_PLAN_UNSUPPORTED", message: "仅可读取历史" } });
  render({ originalConversationId: conversationId });
  await settle();
  const unavailableTree = render({ originalConversationId: conversationId });
  const originEl = find(unavailableTree, el => typeof el.type === "function" && el.type.name === "SpanOriginChangeView")!;
  const originTree = (originEl.type as (p: unknown) => ReactNode)(originEl.props);
  const originLinks = findAll(originTree, el => el.type === Link).map(el => el.props.href);
  expect(originLinks).toContain(`/opening/courses/${id}?conversation=${conversationId}`);
  expect(originLinks).toContain(`/opening/courses/${id}?conversation=${conversationId}#course-learning-records`);
});

it("makes an initial read failure actionable, without continuing to claim that the lesson is loading", async () => {
 mocks.request.mockRejectedValueOnce(new Error("无法恢复本次学习。"));
 render({ initialActivityId: id }); await settle();
 const tree=render({ initialActivityId: id });
 const html = renderToStaticMarkup(tree);
 expect(html).toContain("暂时无法恢复本次学习");
 expect(html).toContain("重新读取本次学习");
 expect(html).not.toContain("正在准备这节课…");
 expect(mocks.request).toHaveBeenCalledTimes(1);
 expect(mocks.request.mock.calls.every(call=>!call[2])).toBe(true);
});
it("explains what a cold resume is reading before the saved lesson arrives", () => {
 const pending = new Promise<never>(() => undefined);
 mocks.request.mockImplementationOnce(()=>pending);
 const html=renderToStaticMarkup(render({initialActivityId:id}));
 expect(html).toContain("正在读取原题");
 expect(html).toContain("已保存作答");
 expect(html).toContain("data-study-entry-state");
 expect(html).not.toContain("继续加载");
 expect(mocks.request).toHaveBeenCalledTimes(1);
});