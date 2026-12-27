// @vitest-environment jsdom

import { act, createElement, useEffect, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({ pathname: "/opening/today", search: "", chatMounts: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => data.pathname,
  useSearchParams: () => new URLSearchParams(data.search),
  useRouter: () => ({ push: data.push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/link", () => ({ default: ({ children, ...props }: ComponentProps<"a">) => createElement("a", props, children) }));
vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({ children, ...props }: ComponentProps<"a">) => createElement("a", props, children),
  ViewTransitionBoundary: () => null,
  runViewTransition: (update: () => void) => update(),
}));
vi.mock("../search/command-palette", () => ({ CommandPalette: ({ open }: { open: boolean }) => open ? <div role="dialog">全局搜索已打开</div> : null }));
vi.mock("../assistant/assistant-view", () => ({ AssistantView: () => {
  useEffect(() => { data.chatMounts(); }, []);
  return <textarea aria-label="对话草稿" defaultValue="" />;
} }));
vi.mock("../inbox/citation-reader-host", () => ({ CitationReaderHost: () => null }));
vi.mock("./account-menu", () => ({ OpeningAccountMenu: ({ pendingCount, focusMode, onToggleFocus }: {
  pendingCount: number | null; focusMode: boolean; onToggleFocus: () => void;
}) => <button type="button" aria-label="账户切换专注" aria-pressed={focusMode} onClick={onToggleFocus}>建议 {pendingCount}</button> }));
vi.mock("./review-count", async importOriginal => ({
  ...await importOriginal<typeof import("./review-count")>(),
  useShellDueReviewCount: () => 7,
}));

import { CLOSED_CAPABILITIES } from "@aistudy/config/public";
import { OpeningCapabilitiesContext } from "../capabilities/capabilities-provider";
import { ConversationSurface } from "../assistant/conversation-companion";
import { PageHeader } from "../v3/shell/page-header";
import { useStudyAssistantContext, type CurrentStudyContext } from "../assistant/current-study-context";
import { OpeningStudioShell } from "./opening-studio-shell";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { ACTIVE_OPENING_CONTEXT_KEY, buildOpeningNavHref, extractActiveOpeningContext, isValidContextUuid, readStoredActiveContext, useWorkspaceLayout } from "./workspace-layout-context";
import { PublicTopBar } from "../public-try/public-top-bar";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resetOpeningLocale();
  window.sessionStorage.clear();
  vi.clearAllMocks(); data.pathname = "/opening/today"; data.search = "";
  vi.stubGlobal("fetch", vi.fn(async input => String(input).startsWith("/api/opening/reviews")
    ? Response.json({ total: 3 }) : Response.json({ user: { displayName: "学生" } })));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); resetOpeningLocale(); vi.unstubAllGlobals(); });

async function render(children: ReactNode = <PageHeader title="学习" />) {
  await act(async () => root.render(<OpeningStudioShell>{children}</OpeningStudioShell>));
}
function desktopNavigation() { return host.querySelector('nav[aria-label="学习工作台导航"]')!; }

describe("signed-in workspace navigation and tools", () => {
  it("binds the toolbar, navigation and Ctrl+J to only the current question, never its private text", async () => {
    const courseId = "11111111-1111-4111-8111-111111111111", firstId = "22222222-2222-4222-8222-222222222222";
    const itemVersionId = "33333333-3333-4333-8333-333333333333";
    function Register({ item }: { item: CurrentStudyContext }) {
      useStudyAssistantContext(item);
      return null;
    }
    const binding = (id: string): CurrentStudyContext => ({
      isQuestion: true, learningAttempt: { id, courseId, itemVersionId } as CurrentStudyContext["learningAttempt"],
      context: { courseId, attemptId: id, itemVersionId, fragment: "private paragraph", returnTo: "/opening/today" },
    });
    const links = () => [...host.querySelectorAll<HTMLAnchorElement>('nav a[href^="/opening/agent"],[data-testid="active-context-agent-link"]')];
    data.search = `?courseId=${courseId}`;
    window.history.replaceState(null, "", "/opening/today");
    await render(<Register item={binding(firstId)} />);
    expect(links().length).toBeGreaterThanOrEqual(3);
    for (const link of links()) {
      const query = new URL(link.href).searchParams;
      expect(query.get("attemptId")).toBe(firstId);
      expect(query.get("itemVersionId")).toBe(itemVersionId);
      expect(query.get("returnTo")).toBe("/opening/today");
      expect(query.has("fragment")).toBe(false);
    }
    for (const modifier of [{ isComposing: true }, { altKey: true }, { shiftKey: true }]) {
      const event = new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true, ...modifier });
      await act(async () => { document.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
    }
    const dialog = document.createElement("dialog");
    dialog.open = true;
    document.body.append(dialog);
    try {
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, cancelable: true })); });
      expect(data.push).not.toHaveBeenCalled();
    } finally { dialog.remove(); }
    const key = new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => { document.dispatchEvent(key); });
    expect(key.defaultPrevented).toBe(true);
    expect(data.push).toHaveBeenCalledWith(links()[0]!.getAttribute("href"));
    await render(<Register item={{ ...binding(firstId), learningAttempt: null }} />);
    expect(links().every(link => link.search === "?contextError=1")).toBe(true);
    await render(<Register item={binding(itemVersionId)} />);
    expect(links().every(link => new URL(link.href).searchParams.get("attemptId") === itemVersionId)).toBe(true);
    data.pathname = "/opening/review"; await render(<Register item={binding(firstId)} />);
    expect(links().every(link => !link.search.includes("attemptId"))).toBe(true);
  });

  it("keeps the five equal entries on desktop and mobile regardless of studySessionV2", async () => {
    data.pathname = "/opening/courses/course-a";
    const expected = [
      ["/opening/today", "今日"],
      ["/opening/courses", "课程"],
      ["/opening/agent", "AI 助手"],
      ["/opening/library", "资料库"],
      ["/opening/review", "复习"],
    ] as const;
    for (const studySessionV2 of [false, true, false]) {
      await act(async () => root.render(
        <OpeningCapabilitiesContext.Provider value={{ ...CLOSED_CAPABILITIES, studySessionV2 }}>
          <OpeningStudioShell><p>课程课堂</p></OpeningStudioShell>
        </OpeningCapabilitiesContext.Provider>,
      ));
      for (const label of ["学习工作台导航", "学习工作台导航（移动端）"]) {
        const nav = host.querySelector(`nav[aria-label="${label}"]`)!;
        const links = [...nav.querySelectorAll("a[href]")];
        expect(links.map(link => link.getAttribute("href"))).toEqual(expected.map(([href]) => href));
        links.forEach((link, index) => {
          expect(link.textContent).toContain(expected[index]![1]);
          expect(link.getAttribute("aria-current")).toBe(index === 1 ? "page" : null);
        });
      }
    }
  });

  it.each(["/opening/agent", "/opening/assistant"])("selects Explore for %s on desktop and mobile", async pathname => {
    data.pathname = pathname;
    await act(async () => root.render(
      <OpeningCapabilitiesContext.Provider value={{ ...CLOSED_CAPABILITIES, studySessionV2: true }}>
        <OpeningStudioShell><p>探索工作区</p></OpeningStudioShell>
      </OpeningCapabilitiesContext.Provider>,
    ));
    for (const label of ["学习工作台导航", "学习工作台导航（移动端）"]) {
      const selected = host.querySelectorAll(`nav[aria-label="${label}"] a[aria-current="page"]`);
      expect([...selected].map(link => link.getAttribute("href"))).toEqual(["/opening/agent"]);
    }
  });

  it("retains navigation collapse without exposing width adjustment", async () => {
    await render();
    expect(host.querySelector('[aria-label="调整导航宽度"]')).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--layout-nav")).toBe("");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="收起导航"]')!.click());
    expect(host.querySelector('nav[data-compact="true"]')).not.toBeNull();
    await act(async () => root.render(null));
    await render();
    expect(desktopNavigation().getAttribute("data-compact")).toBe("true");
    expect(desktopNavigation().querySelectorAll("a[href]")).toHaveLength(5);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="展开导航"]')!.click());
    expect(host.querySelector('nav[data-compact="false"]')).not.toBeNull();
  });
  it.each([
    ["/opening/today", "", "/opening/today"],
    ["/opening/agent", "", "/opening/agent"],
    ["/opening/review", "", "/opening/review"],
    ["/opening/review", "tab=cards", "/opening/review"],
    ["/opening/courses/course-a", "mode=sprint", "/opening/courses"],
    ["/opening/assistant", "", "/opening/agent"],
    ["/opening/suggestions", "", "/opening/agent"],
    ["/opening/settings/export", "", null],
  ])("selects exactly one destination for %s?%s", async (pathname, search, expected) => {
    data.pathname = pathname; data.search = search; await render();
    const nav = desktopNavigation();
    const destinations = [...nav.querySelectorAll("a[href]")].map(link => link.getAttribute("href"));
    expect(new Set(destinations).size).toBe(destinations.length);
    const selected = nav.querySelectorAll('a[aria-current="page"]');
    expect(selected).toHaveLength(expected ? 1 : 0);
    if (expected) expect(selected[0]?.getAttribute("href")).toBe(expected);
    expect(destinations).toEqual(["/opening/today", "/opening/courses", "/opening/agent", "/opening/library", "/opening/review"]);
  });

  it("shows pending suggestions count without adding conversation links to nav", async () => {
    await render();
    expect(desktopNavigation().querySelector('a[href="/opening/today"]')?.textContent).toContain("3项待确认建议");
    expect(host.querySelector('nav[aria-label="学习工作台导航（移动端）"] a[href="/opening/today"]')?.textContent).toContain("3项待确认建议");
    expect(host.querySelector('[aria-label="账户切换专注"]')?.textContent).toBe("建议 3");
    expect(desktopNavigation().querySelector('a[href*="conversation="]')).toBeNull();
  });

  it("opens one command palette from the responsive header without repeating navigation in More", async () => {
    await render();
    const searches = host.querySelectorAll<HTMLButtonElement>('[aria-label="打开全局搜索"]');
    expect(searches).toHaveLength(1);
    await act(async () => searches[0]!.click());
    await act(async () => vi.dynamicImportSettled());
    expect(host.textContent).toContain("全局搜索已打开");
    expect(host.querySelectorAll('a[href="/opening/agent"]')).toHaveLength(2);
  });
  it("leaves the Agent command shortcut to its own palette", async () => {
    data.pathname = "/opening/agent";
    await render();
    const key = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true, bubbles: true });
    await act(async () => document.dispatchEvent(key));
    await act(async () => vi.dynamicImportSettled());
    expect(key.defaultPrevented).toBe(false);
    expect(host.textContent).not.toContain("全局搜索已打开");
  });
  it("shares focus state with the mounted workspace and ignores composition Escape", async () => {
    function Workspace() {
      const layout = useWorkspaceLayout();
      return <button type="button" onClick={layout.toggleFocusMode}>课堂专注 {String(layout.focusMode)}</button>;
    }
    await render(<Workspace />);
    const trigger = [...host.querySelectorAll("button")].find(button => button.textContent === "课堂专注 false")!;
    await act(async () => trigger.click());
    expect(host.querySelector("[data-app-shell]")?.getAttribute("data-focus")).toBe("true");
    expect(host.textContent).toContain("课堂专注 true");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true })));
    expect(host.querySelector("[data-app-shell]")?.getAttribute("data-focus")).toBe("true");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(host.querySelector("[data-app-shell]")?.getAttribute("data-focus")).toBe("false");
  });

  it("retains the original conversation editor across route changes", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    data.pathname = "/opening/assistant";
    await render(<ConversationSurface initialConversationId={id} />);
    const original = host.querySelector<HTMLTextAreaElement>('[aria-label="对话草稿"]')!;
    original.value = "我的未发送推导";
    data.pathname = "/opening/courses/course-a"; await render(<p>课程空间</p>);
    expect(original.closest("[hidden]")).not.toBeNull();
    data.pathname = "/opening/assistant"; await render(<ConversationSurface initialConversationId={id} />);
    expect(host.querySelector('[aria-label="对话草稿"]')).toBe(original);
    expect(original.value).toBe("我的未发送推导");
    expect(data.chatMounts).toHaveBeenCalledOnce();
  });

  it("renders rich page titles with a readable fallback toolbar label", async () => {
    await render(<PageHeader title={<span>线性代数 <strong>第一课</strong></span>} />);
    expect(host.querySelector("h1")?.textContent).toBe("线性代数 第一课");
    expect(host.querySelector('header[aria-label="页面顶栏"]')).not.toBeNull();
    expect(host.innerHTML).not.toContain("[object Object]");
  });

  it("honors the language carried by a signed-in workspace link", async () => {
    data.search = "lang=en";
    await render();
    expect(host.querySelector('nav[aria-label="Study workspace navigation"]')).not.toBeNull();
    expect(document.documentElement.lang).toBe("en");
  });
  it("updates desktop and mobile shell navigation live when switching locale without dropping mounted drafts", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    data.pathname = "/opening/assistant";
    await render(<ConversationSurface initialConversationId={id} />);
    const draft = host.querySelector<HTMLTextAreaElement>('[aria-label="对话草稿"]')!;
    draft.value = "未发送草稿";

    await act(async () => {
      setOpeningLocale("en");
    });

    const expected = [
      ["/opening/today", "Today"],
      ["/opening/courses", "Courses"],
      ["/opening/agent", "Assistant"],
      ["/opening/library", "Library"],
      ["/opening/review", "Review"],
    ] as const;
    for (const label of ["Study workspace navigation", "Study workspace navigation (mobile)"]) {
      const nav = host.querySelector(`nav[aria-label="${label}"]`)!;
      expect(nav).not.toBeNull();
      const links = [...nav.querySelectorAll("a[href]")];
      expect(links.map(link => link.getAttribute("href"))).toEqual(expected.map(([href]) => href));
      links.forEach((link, index) => expect(link.textContent).toContain(expected[index]![1]));
    }
    expect(host.querySelector('[aria-label="对话草稿"]')).toBe(draft);
    expect(draft.value).toBe("未发送草稿");
    expect(host.querySelector('[aria-label="Page feedback"]')).not.toBeNull();
  });

  it("opens and closes the zero-network page feedback drawer from the shell entry button", async () => {
    await render();
    const fetchMock = vi.mocked(fetch);
    const callsBeforeOpen = fetchMock.mock.calls.length;

    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="反馈此页"]')!;
    expect(trigger).not.toBeNull();
    await act(async () => trigger.click());

    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const labelledBy = dialog?.getAttribute("aria-labelledby");
    expect(document.getElementById(labelledBy!)?.textContent).toBe("反馈此页");
    expect(dialog?.textContent).toContain("/opening/today");
    expect(fetchMock.mock.calls.length).toBe(callsBeforeOpen);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("closes PageFeedbackDrawer on first Escape while keeping focusMode active, then exits focusMode on second Escape", async () => {
    function Workspace() {
      const layout = useWorkspaceLayout();
      return <button type="button" onClick={layout.toggleFocusMode}>课堂专注 {String(layout.focusMode)}</button>;
    }
    await render(<Workspace />);
    const focusTrigger = [...host.querySelectorAll("button")].find(button => button.textContent === "课堂专注 false")!;
    await act(async () => focusTrigger.click());
    expect(host.querySelector("[data-app-shell]")?.getAttribute("data-focus")).toBe("true");

    const feedbackTrigger = host.querySelector<HTMLButtonElement>('[aria-label="反馈此页"]')!;
    await act(async () => feedbackTrigger.click());
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();

    // First Escape closes PageFeedbackDrawer without exiting focusMode.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector("[data-app-shell]")?.getAttribute("data-focus")).toBe("true");

    // Second Escape exits focusMode.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(host.querySelector("[data-app-shell]")?.getAttribute("data-focus")).toBe("false");
  });

  it("keeps the shell banner uncluttered without stacking unsolicited shortcut hints on first load", async () => {
    await render();
    expect(host.textContent).not.toContain("Ctrl / ⌘ K 搜索，Ctrl / ⌘ J 打开助理");
    expect(host.querySelector('[role="note"]')).toBeNull();
    expect(host.querySelector('header button[aria-label="打开全局搜索"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="反馈此页"]')).not.toBeNull();
  });

  it("OpeningStudioShell renders all 5 primary destinations on desktop and mobile and hides mobile tabbar on immersive /opening/practice", async () => {
    data.pathname = "/opening/today";
    await act(async () => root.render(<OpeningStudioShell initialBootstrap={{ userLabel: "学生", dueCount: 7 }}><p>通用今日主页</p></OpeningStudioShell>));
    const desktopLinks = [...host.querySelectorAll('nav[aria-label="学习工作台导航"] a[href]')].map(a => a.getAttribute("href"));
    const mobileLinks = [...host.querySelectorAll('nav[aria-label="学习工作台导航（移动端）"] a[href]')].map(a => a.getAttribute("href"));
    const expectedHrefs = ["/opening/today", "/opening/courses", "/opening/agent", "/opening/library", "/opening/review"];
    expect(desktopLinks).toEqual(expectedHrefs);
    expect(mobileLinks).toEqual(expectedHrefs);
    expect(host.querySelector('nav[aria-label="学习工作台导航"] a[aria-current="page"]')?.getAttribute("href")).toBe("/opening/today");

    data.pathname = "/opening/practice";
    for (data.search of ["", "?import=1", "?view=warmup", "?sourceId=photo&view=studio"]) {
      await render();
      expect(host.querySelectorAll('nav[aria-label="学习工作台导航（移动端）"] a')).toHaveLength(5);
    }
    for (data.search of ["?discipline=math", "?discipline=cs408", "?sync=example", "?view=studio", "?view=closed-book"]) {
      await render();
      expect(desktopNavigation()).not.toBeNull();
      expect(host.querySelector('nav[aria-label="学习工作台导航（移动端）"]')).toBeNull();
      expect(host.querySelector('a[href="/opening/today"]')?.textContent).toContain("返回今日");
    }
  });

  it("resumes the live question from global review and library without replaying actions or carrying it to another course", async () => {
    const course = "11111111-1111-4111-8111-111111111111", source = "22222222-2222-4222-8222-222222222222";
    const study = `/opening/courses/${course}/study`;
    const query = `mode=matrix&exercise=multiplication&variant=2&sourceId=${source}&sourceVersion=4`;
    const anchor = `${study}?activity=${source}&block=${course}&contentVersion=3`;
    expect(extractActiveOpeningContext(study, new URLSearchParams({ task: course }), anchor).studyHref).toBe(`${anchor}&task=${course}`);
    expect(extractActiveOpeningContext(study, new URLSearchParams({ after: source }), "https://example.org/").studyHref).toBeUndefined();
    expect(extractActiveOpeningContext(study, new URLSearchParams(`${query}&variant=8`)).studyHref).toBeUndefined();
    const release = publishVerifiedSessionIdentity({ id: "student", workspaceId: "ws" });
    try {
      data.pathname = study;
      data.search = `?${query}&submit=1&token=private&fragment=private`;
      await render();
      expect(desktopNavigation().querySelector('a[href="/opening/review"]')).not.toBeNull();
      expect(desktopNavigation().querySelector(`a[href="/opening/library?courseId=${course}"]`)).not.toBeNull();
      expect(readStoredActiveContext().studyHref).toBe(`${study}?${query}`);
      for (data.pathname of ["/opening/review", "/opening/library"]) {
        data.search = data.pathname.endsWith("library") ? `?courseId=${course}` : "";
        await render();
        expect(host.querySelector('[data-testid="active-context-course-link"]')?.getAttribute("href")).toBe(`${study}?${query}`);
      }
      data.pathname = `/opening/courses/${source}`; data.search = "";
      await render();
      expect(readStoredActiveContext()).toEqual({ courseId: source });
      expect(host.querySelector('[data-testid="topbar-agent-link"]')?.getAttribute("href")).toBe(`/opening/agent?courseId=${source}`);
    } finally { release(); }
  });

  it("threads active course/source context across tabs, keeps desktop menu on /study, and leaves cold-load href exact", async () => {
    const courseId = "11111111-1111-4111-8111-111111111111";
    const sourceId = "22222222-2222-4222-8222-222222222222";

    // Cold load: exact /opening/agent href and no active-context bar
    data.pathname = "/opening/today";
    await act(async () => root.render(<OpeningStudioShell initialBootstrap={{ userLabel: "学生", dueCount: 3 }}><p>今日</p></OpeningStudioShell>));
    expect(host.querySelector('[data-testid="topbar-agent-link"]')?.getAttribute("href")).toBe("/opening/agent");
    expect(host.querySelector('[data-testid="active-context-bar"]')).toBeNull();

    // Non-UUID course/library subroutes must never pollute context
    expect(extractActiveOpeningContext("/opening/courses/new", new URLSearchParams())).toEqual({});
    expect(extractActiveOpeningContext("/opening/courses/cartridges", new URLSearchParams())).toEqual({});
    expect(extractActiveOpeningContext("/opening/library/new", new URLSearchParams())).toEqual({});

    // Visiting course study keeps desktop 5-item menu visible and threads courseId
    data.pathname = `/opening/courses/${courseId}/study`;
    await act(async () => root.render(<OpeningStudioShell initialBootstrap={{ userLabel: "学生", dueCount: 3 }}><p>课堂</p></OpeningStudioShell>));
    expect(host.querySelectorAll('nav[aria-label="学习工作台导航"] a[href]')).toHaveLength(5);
    expect(host.querySelector('[data-testid="studio-mobile-tab-bar"]')).toBeNull();
    expect(host.querySelector('[data-testid="topbar-agent-link"]')?.getAttribute("href")).toBe(`/opening/agent?courseId=${courseId}`);
    expect(host.querySelector('[data-testid="active-context-bar"]')).toBeNull();

    // Switching to review preserves courseId, shows 1-click return bar, and supports clearing
    data.pathname = "/opening/review";
    await act(async () => root.render(<OpeningStudioShell initialBootstrap={{ userLabel: "学生", dueCount: 3 }}><p>复习</p></OpeningStudioShell>));
    expect(host.querySelector('[data-testid="active-context-course-link"]')?.getAttribute("href")).toBe(`/opening/courses/${courseId}`);
    expect(host.querySelector('[data-testid="topbar-agent-link"]')?.getAttribute("href")).toBe(`/opening/agent?courseId=${courseId}`);
    expect(buildOpeningNavHref("/opening/agent", { courseId, sourceId })).toBe(`/opening/agent?courseId=${courseId}&source=${sourceId}`);

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="active-context-clear-btn"]')!.click());
    expect(host.querySelector('[data-testid="active-context-bar"]')).toBeNull();
    expect(host.querySelector('[data-testid="topbar-agent-link"]')?.getAttribute("href")).toBe("/opening/agent");
  });

  it("PublicTopBar exposes all 5 studio destinations on desktop and mobile with locale preservation", async () => {
    await act(async () => root.render(<PublicTopBar entry="/register" locale="en" />));
    const expected = ["today", "courses", "agent", "library", "review"].map(tab => `/opening/${tab}?lang=en`);
    const desktop = [...host.querySelectorAll('[data-testid="public-top-bar-menu"] a[href]')].map(a => a.getAttribute("href"));
    const mobile = [...host.querySelectorAll('[data-testid="public-top-bar-menu-mobile"] a[href]')].map(a => a.getAttribute("href"));
    expect(desktop).toEqual(expected);
    expect(mobile).toEqual(expected);
  });

  it("isolates stored active context per verified session identity and enforces RFC UUID variant", async () => {
    const courseA = "11111111-1111-4111-8111-111111111111";
    const badVariant = "11111111-1111-4111-0111-111111111111";
    expect(isValidContextUuid(courseA)).toBe(true);
    expect(isValidContextUuid(badVariant)).toBe(false);
    expect(extractActiveOpeningContext(`/opening/courses/${badVariant}`, new URLSearchParams())).toEqual({});

    window.sessionStorage.setItem(ACTIVE_OPENING_CONTEXT_KEY, JSON.stringify({ courseId: courseA }));
    expect(readStoredActiveContext()).toEqual({});

    const releaseA = publishVerifiedSessionIdentity({ id: "user-a", workspaceId: "ws-a" });
    try {
      data.pathname = `/opening/courses/${courseA}/study`;
      await act(async () => root.render(<OpeningStudioShell initialBootstrap={{ userLabel: "A", dueCount: 1 }}><p>A</p></OpeningStudioShell>));
      data.pathname = "/opening/review";
      await act(async () => root.render(<OpeningStudioShell initialBootstrap={{ userLabel: "A", dueCount: 1 }}><p>R</p></OpeningStudioShell>));
      expect(host.querySelector('[data-testid="active-context-course-link"]')?.getAttribute("href")).toBe(`/opening/courses/${courseA}`);
    } finally {
      releaseA();
    }

    const releaseB = publishVerifiedSessionIdentity({ id: "user-b", workspaceId: "ws-b" });
    try {
      data.pathname = "/opening/review";
      await act(async () => root.render(<OpeningStudioShell initialBootstrap={{ userLabel: "B", dueCount: 1 }}><p>B</p></OpeningStudioShell>));
      expect(host.querySelector('[data-testid="active-context-bar"]')).toBeNull();
      expect(host.querySelector('[data-testid="topbar-agent-link"]')?.getAttribute("href")).toBe("/opening/agent");
    } finally {
      releaseB();
    }
  });

  it("shows one honest offline strip in the shell and clears it on reconnect without replaying requests", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    try {
      await render();
      const callsBefore = vi.mocked(fetch).mock.calls.length;
      online.mockReturnValue(false);
      await act(async () => { window.dispatchEvent(new Event("offline")); });
      const offlineNotices = [...host.querySelectorAll('[role="status"]')].filter(n => n.textContent?.includes("离线"));
      expect(offlineNotices).toHaveLength(1);
      expect(offlineNotices[0]?.textContent).toContain("当前离线");
      expect(offlineNotices[0]?.textContent).not.toMatch(/自动同步|暂存本机/);
      online.mockReturnValue(true);
      await act(async () => { window.dispatchEvent(new Event("online")); });
      expect([...host.querySelectorAll('[role="status"]')].filter(n => n.textContent?.includes("离线"))).toHaveLength(0);
      expect(vi.mocked(fetch).mock.calls.length).toBe(callsBefore);
    } finally { online.mockRestore(); }
  });
});
