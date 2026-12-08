// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CLOSED_CAPABILITIES } from "@aistudy/config/public";
import { OpeningCapabilitiesContext } from "../capabilities/capabilities-provider";
import { ObjectConversationContext } from "../assistant/conversation-object-context";
import { broadcastCourseMaterialsChanged } from "../inbox/global-intake-provider";
import { CourseDetail } from "./course-detail";

const data = vi.hoisted(() => ({
  replace: vi.fn(),
  mounts: vi.fn(),
  archived: false,
  fail: false,
  assets: [] as Array<Record<string, unknown>>,
}));
const conversation = "11111111-1111-4111-8111-111111111111";
const courseId = "55555555-5555-4555-8555-555555555555";
const sourceA = "22222222-2222-4222-8222-222222222222";
const sourceB = "33333333-3333-4333-8333-333333333333";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: data.replace }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("../v3/motion/view-transition", () => ({ TransitionLink: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock("./use-course-study", () => ({ useCourseStudy: () => ({ activities: [{ id: "activity-real", courseId: "55555555-5555-4555-8555-555555555555", status: "active", intentSummary: "继续矩阵" }], tasks: [], loading: false, reload: vi.fn() }) }));
vi.mock("./course-goal-form", () => ({ CourseGoalForm: () => {
  const [value, setValue] = useState("");
  return <section id="course-goals"><input aria-label="目标草稿" value={value} onChange={event => setValue(event.target.value)} /></section>;
} }));
vi.mock("../library/library-document-list", () => ({ LibraryDocumentList: () => {
  const [value, setValue] = useState("");
  return <textarea aria-label="笔记草稿" value={value} onChange={event => setValue(event.target.value)} />;
} }));
vi.mock("./course-settings-panel", () => ({ CourseSettingsPanel: () => <section><h2 id="course-settings-heading">课程设置</h2><input aria-label="设置草稿" /></section> }));
vi.mock("./course-add-materials", () => ({ CourseAddMaterials: () => null }));
vi.mock("./course-source-purpose-control", () => ({ CourseSourcePurposeControl: () => null }));
vi.mock("./course-space", () => ({ CourseSpaceHeader: () => null }));
vi.mock("./course-route-panel", () => ({ CourseRoutePanel: () => <section id="course-learning-route"><p>原章节路线</p></section> }));
vi.mock("../knowledge/course-knowledge", () => ({ CourseKnowledge: () => <div id="course-knowledge">原知识目录</div> }));
vi.mock("../exam-sprint/course-exam-progress", () => ({ CourseExamProgress: () => { data.mounts(); return <p>原考试信息</p>; } }));
vi.mock("../teaching/learner-state-card", () => ({ LearnerStateCard: () => <p>原画像</p> }));
vi.mock("../learning/course-view", () => ({ CourseLearningView: () => <p>旧学习页面</p>, CourseSummaryPanel: () => <div id="course-learning-records">原学习记录</div> }));
vi.mock("../sources/media-reader", () => ({ MediaReader: ({ sourceId }: { sourceId: string }) => <div data-inline-media-reader={sourceId}>内联阅读器 {sourceId}</div> }));
vi.mock("../settings/appearance-preferences", () => ({ useDiagnosticsEnabled: () => false }));
vi.mock("../client/api", () => ({ createOpeningApi: () => ({ listSources: async () => [] }), resolveUploadPutUrl: (url: string) => url }));
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  data.archived = false; data.fail = false; data.assets = []; vi.clearAllMocks();
  window.history.replaceState(null, "", `/opening/courses/course?conversation=${conversation}&mediaSource=source&seekMs=4000&scope=course&tab=overview`);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: !data.fail, status: data.fail ? 500 : 200, json: async () => url.endsWith("/assets") ? { assets: data.assets } : { course: { id: courseId, title: "数学", archivedAt: data.archived ? "2026-01-01" : null } } })));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
function Harness({ surface = "opening" }: { surface?: "opening" | "learn" }) {
  return <OpeningCapabilitiesContext.Provider value={{ ...CLOSED_CAPABILITIES, studySessionV2: false, teachingLoop: { ...CLOSED_CAPABILITIES.teachingLoop, api: true, ui: true } }}>
    <ObjectConversationContext.Provider value={conversation}><CourseDetail id={courseId} surface={surface} conversationId={conversation} /></ObjectConversationContext.Provider>
  </OpeningCapabilitiesContext.Provider>;
}
async function click(text: string) {
  const item = [...host.querySelectorAll<HTMLAnchorElement | HTMLButtonElement>("a,button")].find(node => node.textContent === text)!;
  await act(async () => item.click());
}
function panel(name: string) { return host.querySelector<HTMLElement>(`[data-course-tab="${name}"]`)!; }
async function visit(search: string, event = "popstate") {
  await act(async () => { window.history.replaceState(null, "", search); window.dispatchEvent(new Event(event)); });
}

it("converges the default opening course to two sections, keeps drafts mounted, preserves query scope and embeds inline intake", async () => {
  await act(async () => root.render(<Harness />));
  expect([...host.querySelectorAll('nav[aria-label="课程分区"] a')].map(node => node.textContent)).toEqual(["学习", "资料与笔记"]);
  expect(panel("practice").querySelector("details")?.open).toBe(false);
  expect(panel("units").querySelector("details")?.open).toBe(false);
  const href = `/opening/courses/${courseId}/study?activity=activity-real&conversation=${conversation}`;
  expect([...host.querySelectorAll("a")].find(node => node.textContent?.startsWith("继续学习"))?.getAttribute("href")).toBe(href);
  expect(host.querySelector('a[href*="/opening/sprint"][href*="minutes=30"]')).toBeNull();
  const goal = host.querySelector<HTMLInputElement>('[aria-label="目标草稿"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(goal, "未保存目标"); goal.dispatchEvent(new Event("input", { bubbles: true })); });
  const calls = vi.mocked(fetch).mock.calls.length;
  await click("资料与笔记");
  expect(panel("materials").hidden).toBe(false);
  expect(panel("notes").hidden).toBe(false);
  expect(panel("progress").hidden).toBe(false);
  expect(panel("overview").hidden).toBe(true);
  expect(host.querySelector('section[aria-label="课程原地上传与快速定性"]')).not.toBeNull();
  expect(host.querySelector("#course-media-heading")).toBeNull();
  const note = host.querySelector<HTMLTextAreaElement>('[aria-label="笔记草稿"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "未保存笔记"); note.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.textContent).toContain("还没有课程材料");
  await click("学习"); await click("资料与笔记");
  expect(host.querySelector('[aria-label="目标草稿"]')).toBe(goal); expect(goal.value).toBe("未保存目标");
  expect(host.querySelector('[aria-label="笔记草稿"]')).toBe(note); expect(note.value).toBe("未保存笔记");
  expect(vi.mocked(fetch).mock.calls).toHaveLength(calls);
  expect(host.querySelectorAll('[aria-label="目标草稿"]')).toHaveLength(1);
  const params = new URLSearchParams(window.location.search);
  expect(Object.fromEntries(params)).toEqual({ conversation, mediaSource: "source", seekMs: "4000", scope: "course", tab: "materials" });
});

it("opens old tabs, sections and anchors at their actual target, auto-expands Layer 2 drawers, and follows back/forward history", async () => {
  await act(async () => root.render(<Harness />));
  for (const [url, name] of [
    ["?section=library", "materials"],
    ["?tab=notes", "notes"],
    ["?tab=practice", "practice"],
    ["?section=review", "review"],
    ["?tab=materials#course-goals", "overview"],
    ["?tab=overview#course-learning-records", "progress"],
    ["?tab=overview#course-assets", "materials"],
    ["?tab=overview#course-media", "materials"],
    ["?tab=overview#course-settings-heading", "materials"],
    ["?tab=overview#course-knowledge", "units"],
    ["?tab=overview#course-units", "units"],
    ["?tab=overview#course-learning-route", "units"],
  ]) {
    await visit(url!);
    expect(panel(name!).hidden).toBe(false);
    if (name === "practice" || name === "review" || name === "units") {
      expect(panel(name).querySelector("details")?.open).toBe(true);
    }
    if (url?.endsWith("#course-learning-records")) {
      expect(host.querySelector("#course-learning-records")?.closest("details")?.open).toBe(true);
    }
    if (url?.endsWith("#course-settings-heading")) {
      expect(host.querySelector("#course-settings-heading")?.closest("details")?.open).toBe(true);
    }
  }
  await visit("?tab=overview");
  await click("资料与笔记");
  await act(async () => { await new Promise<void>(resolve => { window.addEventListener("popstate", () => resolve(), { once: true }); window.history.back(); }); });
  expect(panel("overview").hidden).toBe(false);
  await act(async () => { await new Promise<void>(resolve => { window.addEventListener("popstate", () => resolve(), { once: true }); window.history.forward(); }); });
  expect(panel("materials").hidden).toBe(false);
  expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
  await visit("?retest=original&task=task#course-practice", "hashchange");
  expect(data.replace).toHaveBeenLastCalledWith(`/opening/courses/${courseId}/study?retest=original&task=task`);
});

it("mounts at most one inline MediaReader per source row, honors mediaSource deep links, refreshes on global materials event, and shows 30m sprint when ready", async () => {
  data.assets = [
    { id: "asset-a", assetType: "source", assetId: sourceA, role: "core", sortOrder: 0, source: { id: sourceA, name: "微积分讲义.pdf" } },
    { id: "asset-b", assetType: "source", assetId: sourceB, role: "optional", sortOrder: 1, source: { id: sourceB, name: "习题讲解.mp4" } },
  ];
  window.history.replaceState(null, "", `/opening/courses/${courseId}?tab=overview`);
  await act(async () => root.render(<Harness />));
  const sprintLink = host.querySelector<HTMLAnchorElement>(`a[href="/opening/sprint?courseId=${courseId}&minutes=30&conversation=${conversation}"]`);
  expect(sprintLink?.textContent).toContain("30 分钟快速突击");

  await click("资料与笔记");
  expect(host.querySelectorAll("[data-inline-media-reader]")).toHaveLength(0);
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="阅读 微积分讲义.pdf"]')!.click();
  });
  expect(host.querySelectorAll("[data-inline-media-reader]")).toHaveLength(1);
  expect(host.querySelector(`[data-inline-media-reader="${sourceA}"]`)).not.toBeNull();

  await act(async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="阅读 习题讲解.mp4"]')!.click();
  });
  expect(host.querySelectorAll("[data-inline-media-reader]")).toHaveLength(1);
  expect(host.querySelector(`[data-inline-media-reader="${sourceB}"]`)).not.toBeNull();

  await act(async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="收起 习题讲解.mp4 阅读器"]')!.click();
  });
  expect(host.querySelectorAll("[data-inline-media-reader]")).toHaveLength(0);

  await visit(`/opening/courses/${courseId}?mediaSource=${sourceA}&seekMs=12000#course-media`);
  expect(host.querySelector(`[data-inline-media-reader="${sourceA}"]`)).not.toBeNull();
  expect(host.textContent).toContain("12s");

  const callsBeforeEvent = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/assets")).length;
  await act(async () => {
    broadcastCourseMaterialsChanged("99999999-9999-4999-8999-999999999999", [sourceA]);
  });
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/assets")).length).toBe(callsBeforeEvent);
  await act(async () => {
    broadcastCourseMaterialsChanged(courseId, [sourceA]);
  });
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/assets")).length).toBe(callsBeforeEvent + 1);
});

it("keeps archived courses from starting study or 30m sprint and exposes records through their old anchor", async () => {
  data.archived = true;
  data.assets = [
    { id: "asset-a", assetType: "source", assetId: sourceA, role: "core", sortOrder: 0, source: { id: sourceA, name: "微积分讲义.pdf" } },
  ];
  await act(async () => root.render(<Harness />));
  expect([...host.querySelectorAll("a")].some(node => node.getAttribute("href")?.includes("/study"))).toBe(false);
  expect(host.querySelector('a[href*="/opening/sprint"][href*="minutes=30"]')).toBeNull();
  expect(host.querySelector('a[href="#course-learning-records"]')).not.toBeNull();
  await visit("?tab=overview#course-learning-records", "hashchange");
  expect(panel("progress").hidden).toBe(false);
  expect(host.querySelector("#course-learning-records")?.closest("details")?.open).toBe(true);
});

it("keeps material read errors truthful instead of showing an empty course", async () => {
  data.fail = true;
  await act(async () => root.render(<Harness />));
  expect(host.textContent).toContain("课程内容加载失败");
  expect(host.textContent).not.toContain("还没有课程材料");
});

it("leaves the legacy learn surface unchanged", async () => {
  await act(async () => root.render(<Harness surface="learn" />));
  expect(host.textContent).toContain("旧学习页面");
  expect(host.querySelector('nav[aria-label="课程分区"]')).toBeNull();
  expect(host.querySelector('[aria-label="目标草稿"]')).toBeNull();
});
