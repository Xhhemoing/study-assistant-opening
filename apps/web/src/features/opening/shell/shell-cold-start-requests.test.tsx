// @vitest-environment jsdom

import { act, createElement, StrictMode, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpeningStudioShell } from "./opening-studio-shell";
import { useDueReviewCount } from "./review-count";

vi.mock("next/navigation", () => ({
  usePathname: () => "/opening/today",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: ComponentProps<"a">) => createElement("a", props, children),
}));
vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({ children, ...props }: ComponentProps<"a">) => createElement("a", props, children),
  ViewTransitionBoundary: () => null,
}));

const initialBootstrap = { userLabel: "学生", dueCount: 7 };
const reviews = "/api/opening/reviews?limit=1";
const history = "/api/opening/conversations?includeAgentRuns=1";
const summary = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "矩阵问题",
  courseId: null,
  updatedAt: "2026-11-30T00:00:00.000Z",
  lastTurnPreview: null,
};
const task = { ...summary, id: crypto.randomUUID(), agentRun: { id: crypto.randomUUID(), status: "completed" } };
const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
  switch (String(input)) {
    case reviews: return Response.json({ total: 3 });
    case history: return Response.json([summary, task]);
    case "/api/reviews/count": return Response.json({ count: 6 });
    case "/api/opening/health": return Response.json({ commit: "362cd928", builtAt: "2026-11-30T00:00:00.000Z" });
    default: return new Response(null, { status: 404 });
  }
});
const requests = () => fetchSpy.mock.calls.map(([input]) => input);

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("fetch", fetchSpy);
  fetchSpy.mockClear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  HTMLElement.prototype.scrollIntoView = vi.fn();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderShell() {
  await act(async () => root.render(
    <StrictMode><OpeningStudioShell initialBootstrap={initialBootstrap}><TodayReviewBadge /></OpeningStudioShell></StrictMode>,
  ));
}

function TodayReviewBadge() {
  const count = useDueReviewCount("/opening/today");
  return <p>待复习 {count}</p>;
}

describe("Opening shell cold start", () => {
  it("uses the server summary and makes only the pending-suggestions hydration request", async () => {
    await renderShell();
    expect(requests()).toEqual([reviews]);
    expect(host.textContent).toContain("学生");
    expect(host.textContent).toContain("3项待确认建议");
    expect(host.textContent).toContain("待复习 7");
  });

  it("refreshes the shared due-card count after a review changes", async () => {
    await renderShell();
    await act(async () => window.dispatchEvent(new Event("opening:reviews-changed")));
    expect(requests().filter(url => url === "/api/reviews/count")).toEqual(["/api/reviews/count"]);
    expect(host.textContent).toContain("待复习 6");
  });

  it("loads recent conversations when More opens", async () => {
    await renderShell();
    expect(requests()).toEqual([reviews]);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="更多"]')!.click());
    expect(requests().filter(url => String(url).startsWith("/api/opening/conversations"))).toEqual([history]);
    const recent = document.querySelector('[role="dialog"] [aria-label="最近对话"]');
    expect(recent?.querySelector(`a[href="/opening/agent?conversation=${summary.id}"]`)?.textContent).toBe(summary.title);
    expect(recent?.querySelector(`a[href="/opening/agent?conversation=${task.id}&run=${task.agentRun.id}"]`)?.textContent).toBe(`任务 · ${task.title}`);
  });

  it.each(["keyboard", "button"])("opens the command palette by %s without issuing a content search", async trigger => {
    await renderShell();
    expect(document.querySelector('dialog[open] [role="combobox"]')).toBeNull();
    await act(async () => {
      if (trigger === "keyboard") {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }));
      } else {
        host.querySelector<HTMLButtonElement>('[aria-label="打开全局搜索"]')!.click();
      }
    });
    await act(async () => vi.dynamicImportSettled());
    expect(document.querySelector('dialog[open] [aria-label="搜索页面、笔记和课程"]')).not.toBeNull();
    expect(requests()).toEqual([reviews]);
  });
});
