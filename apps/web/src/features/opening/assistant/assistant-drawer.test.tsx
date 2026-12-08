// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentStudyContext } from "./current-study-context";
import { openAssistantDrawer } from "./assistant-entry";

let pathname = "/opening/today";
const query = new URLSearchParams();
let bound: (CurrentStudyContext & { pathname: string }) | null = null;
const reports = vi.hoisted(() => new Map<string, ((id: string | null) => void) | undefined>());
vi.mock("./current-study-context", () => ({ useCurrentStudyContext: () => bound }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useSearchParams: () => query }));
vi.mock("./assistant-view", () => ({ AssistantView: ({ studyContext, studyContextError, implicitResumeVersion, promptRequest, startFresh, initialConversationId, onConversationChange }: { studyContext?: { fragment?: string }; studyContextError?: string; implicitResumeVersion?: number; startFresh?: boolean; promptRequest?: { id: string; text: string; autoSend?: boolean }; initialConversationId?: string | null; onConversationChange?: (id: string | null) => void }) => {
  const [draft, setDraft] = useState("");
  reports.set(studyContext?.fragment ?? initialConversationId ?? "ordinary", onConversationChange);
  if (studyContextError) return <p role="alert">{studyContextError}</p>;
  return <><p data-prompt={promptRequest?.id} data-autosend={String(Boolean(promptRequest?.autoSend))} data-fresh={String(startFresh)}>{promptRequest?.text}</p><p>{studyContext?.fragment ?? "自由交流"}</p><button data-draft data-resume-version={implicitResumeVersion} type="button" onClick={() => setDraft(value => value + "保留")}>{draft || "空草稿"}</button></>;
} }));
import { AssistantDrawer } from "./assistant-drawer";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  pathname = "/opening/today";
  bound = null;
  reports.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => (element as HTMLElement).click());
}
async function render() { await act(async () => root.render(<AssistantDrawer />)); }
async function settle() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); }

describe("global assistant drawer lifetime", () => {
  const idA = "11111111-1111-4111-8111-111111111111";
  const idB = "22222222-2222-4222-8222-222222222222";
  const fullPageHref = () => document.querySelector('[aria-label="在助理全页中打开"]')?.getAttribute("href");
  it("tracks restored, newly created and cleared conversation reports from its session", async () => {
    await render();
    await act(async () => openAssistantDrawer());
    expect(fullPageHref()).toBe("/opening/agent");
    await act(async () => reports.get("ordinary")?.(idA));
    expect(fullPageHref()).toBe(`/opening/agent?conversation=${idA}`);
    await act(async () => reports.get("ordinary")?.(idB));
    expect(fullPageHref()).toBe(`/opening/agent?conversation=${idB}`);
    await act(async () => reports.get("ordinary")?.(null));
    expect(fullPageHref()).toBe("/opening/agent");
  });
  it("starts with an explicit conversation identity before any session callback", async () => {
    await render();
    await act(async () => openAssistantDrawer(`/opening/assistant?conversation=${idA}`));
    expect(fullPageHref()).toBe(`/opening/agent?conversation=${idA}`);
    await act(async () => reports.get(idA)?.(null));
    expect(fullPageHref()).toBe("/opening/agent");
  });
  it("keeps a late background session report from replacing the active session link", async () => {
    await render();
    await act(async () => openAssistantDrawer(`/opening/assistant?conversation=${idA}`));
    const reportA = reports.get(idA);
    await act(async () => openAssistantDrawer(`/opening/assistant?conversation=${idB}`));
    await act(async () => reports.get(idB)?.(idB));
    await act(async () => reportA?.(idA));
    expect(fullPageHref()).toBe(`/opening/agent?conversation=${idB}`);
    // 会话切换是紧凑胶囊按钮组（不再是原生 <select>），保留键盘可达与 aria-pressed 状态。
    const pills = Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="切换本次提问"] button'));
    expect(pills).toHaveLength(2);
    await click(pills[0]!);
    expect(fullPageHref()).toBe(`/opening/agent?conversation=${idA}`);
  });
  it("does not put an invalid conversation id in the full-page link", async () => {
    await render();
    await act(async () => openAssistantDrawer("/opening/assistant?conversation=invalid"));
    expect(fullPageHref()).toBe("/opening/agent");
  });
  it("carries the exact study context alongside the current conversation into the full page", async () => {
    await render();
    await act(async () => openAssistantDrawer(`/opening/assistant?courseId=${idA}&activityId=${idA}&blockId=${idB}&contentVersion=2&label=本题&returnTo=%2Fopening%2Ftoday`));
    await act(async () => reports.get("ordinary")?.(idA));
    const target = new URL(fullPageHref()!, "https://study.invalid");
    expect(target.pathname).toBe("/opening/agent");
    expect(Object.fromEntries(target.searchParams)).toEqual({ courseId: idA, activityId: idA, blockId: idB, contentVersion: "2", label: "本题", returnTo: "/opening/today", conversation: idA });
  });
  it("keeps a blocked context blocked at the full-page entry", async () => {
    await render();
    await act(async () => openAssistantDrawer("/opening/assistant?attemptId=invalid"));
    expect(new URL(fullPageHref()!, "https://study.invalid").searchParams.get("contextError")).toBe("1");
  });
  it("retains the same draft after closing and navigation, with no hidden dialog in the document", async () => {
    await render();
    await act(async () => openAssistantDrawer());
    expect(document.querySelector("[data-draft]")?.getAttribute("data-resume-version")).toBe("1");
    await click(document.querySelector("[data-draft]"));
    await click(document.querySelector('[aria-label="关闭抽屉"]'));
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    pathname = "/opening/courses";
    await render();
    await act(async () => openAssistantDrawer());
    expect(document.querySelector("[data-draft]")?.textContent).toBe("保留");
    expect(document.querySelector("[data-draft]")?.getAttribute("data-resume-version")).toBe("2");
  });
  it("keeps different selected contexts and their drafts when switching questions", async () => {
    await render();
    await act(async () => openAssistantDrawer("/opening/assistant?fragment=first"));
    await click(document.querySelector("[data-draft]"));
    await act(async () => openAssistantDrawer("/opening/assistant?fragment=second"));
    const pills = Array.from(document.querySelectorAll<HTMLButtonElement>('[aria-label="切换本次提问"] button'));
    expect(pills).toHaveLength(2);
    expect(pills.map(pill => pill.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    const oldQuestion = Array.from(document.querySelectorAll("[data-draft]")).find(button => button.textContent === "保留")!;
    expect(oldQuestion.closest("[inert]")).not.toBeNull();
    await click(pills[0]!);
    expect(oldQuestion.closest("[inert]")).toBeNull();
  });
  it("protects an unsubmitted question registered on Today and hides previous session switching", async () => {
    await render();
    await act(async () => openAssistantDrawer("/opening/assistant?fragment=previous"));
    await act(async () => openAssistantDrawer("/opening/assistant?fragment=another"));
    bound = { pathname, context: { courseId: "11111111-1111-4111-8111-111111111111", activityId: "22222222-2222-4222-8222-222222222222", blockId: "33333333-3333-4333-8333-333333333333", contentVersion: 1, label: "当前题" }, isQuestion: true, blockedReason: "先保存自己的原答案" };
    await render();
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => openAssistantDrawer());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("先保存自己的原答案");
    expect(document.querySelector('[aria-label="切换本次提问"]')).toBeNull();
    expect(document.querySelector('[role="dialog"] [data-draft]:not([hidden])')?.closest('[inert]')).not.toBeNull();
  });
  it("silently follows a non-blocked Today step change without nagging drift banners", async () => {
    bound = { pathname, context: { courseId: "11111111-1111-4111-8111-111111111111", fragment: "first lecture", label: "第一步" }, isQuestion: false };
    await render();
    await act(async () => openAssistantDrawer());
    await click(document.querySelector("[data-draft]"));
    bound = { ...bound, context: { ...bound.context, fragment: "second lecture", label: "第二步" } };
    await render(); await settle();
    const dialog = document.querySelector('[role="dialog"]');
    expect(document.querySelector('[data-context-drift="true"]')).toBeNull();
    expect(dialog?.querySelector('[inert]')?.textContent).toContain("保留");
    expect(dialog?.textContent).toContain("第二步");
    expect(document.querySelector('[aria-label="切换本次提问"]')).toBeNull();
  });

  it("silently follows route changes without pin buttons or drift banners, and allows explicit new chat", async () => {
    pathname = `/opening/courses/${idA}`;
    await render();
    await act(async () => openAssistantDrawer());
    expect(document.querySelector('[aria-label="取消钉住侧栏"]')).toBeNull();
    expect(document.querySelector('[data-context-chip="bound"]')?.textContent).toContain("课程提问");
    // Navigating to another route silently updates to the new page context without a drift banner
    pathname = "/opening/library";
    await render(); await settle();
    expect(document.querySelector('[data-context-drift="true"]')).toBeNull();
    expect(document.querySelector('[data-context-chip="free"]')?.textContent).toContain("自由提问");
    // Explicit 新对话 starts a fresh session
    await click(document.querySelector('[aria-label="新对话"]'));
    const activeFresh = Array.from(document.querySelectorAll("[data-fresh]")).find(el => !el.closest("[inert]"));
    expect(activeFresh?.getAttribute("data-fresh")).toBe("true");
  });

  it("replaces side-by-side context buttons with a single removable context chip and lightweight rebind trigger", async () => {
    pathname = `/opening/courses/${idA}`;
    await render();
    await act(async () => openAssistantDrawer());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain("围绕当前页面提问");
    expect(dialog.querySelector('[data-context-chip="bound"]')?.textContent).toContain("课程提问");
    await click(dialog.querySelector('[aria-label="移除提问背景"]'));
    expect(dialog.querySelector('[data-context-chip="free"]')?.textContent).toContain("自由提问");
    const bindBtn = Array.from(dialog.querySelectorAll("button")).find(btn => btn.textContent?.includes("绑定当前页"))!;
    expect(bindBtn).toBeDefined();
    await click(bindBtn);
    expect(dialog.querySelector('[data-context-chip="bound"]')?.textContent).toContain("课程提问");
  });
  it("checks implicit course recovery but leaves explicitly selected history alone", async () => {
    await render();
    await act(async () => openAssistantDrawer("/opening/assistant?courseId=11111111-1111-4111-8111-111111111111"));
    expect(document.querySelector("[data-draft]")?.getAttribute("data-resume-version")).toBe("1");
    await act(async () => openAssistantDrawer("/opening/assistant?conversation=11111111-1111-4111-8111-111111111111"));
    const active = Array.from(document.querySelectorAll("[data-draft]")).find(button => !button.closest("[inert]"));
    expect(active?.getAttribute("data-resume-version")).toBeNull();
  });  it("leaves ordinary assistant history links to normal navigation", async () => {
    await render();
    const link = document.createElement("a"); link.href = "/opening/assistant?conversation=saved"; host.appendChild(link);
    let intercepted = true;
    link.addEventListener("click", event => { intercepted = event.defaultPrevented; event.preventDefault(); });
    await act(async () => { link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
    expect(intercepted).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("passes repeated Today questions to the same active session without forcing a fresh reset", async () => {
    await render();
    await act(async () => openAssistantDrawer("/opening/assistant", "第一问"));
    expect(document.querySelector("[data-prompt]")?.textContent).toBe("第一问");
    expect(document.querySelector("[data-prompt]")?.getAttribute("data-autosend")).toBe("true");
    expect(document.querySelector("[data-prompt]")?.getAttribute("data-fresh")).toBe("false");
    const firstRequest = document.querySelector("[data-prompt]")?.getAttribute("data-prompt");
    await click(document.querySelector("[data-draft]"));
    await click(document.querySelector('[aria-label="关闭抽屉"]'));
    await act(async () => openAssistantDrawer("/opening/assistant", "第二问"));
    expect(document.querySelector("[data-prompt]")?.textContent).toBe("第二问");
    expect(document.querySelector("[data-prompt]")?.getAttribute("data-prompt")).not.toBe(firstRequest);
    expect(document.querySelector("[data-draft]")?.textContent).toBe("保留");
  });
  it("routes a free Today prompt to the free conversation without forcing a fresh reset", async () => {
    await render();
    await act(async () => openAssistantDrawer("/opening/assistant?courseId=11111111-1111-4111-8111-111111111111"));
    await click(document.querySelector("[data-draft]"));
    await click(document.querySelector('[aria-label="关闭抽屉"]'));
    await act(async () => openAssistantDrawer("/opening/assistant", "独立的新问题"));
    const activePrompt = Array.from(document.querySelectorAll("[data-prompt]")).find(el => !el.closest("[inert]"));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("自由提问");
    expect(activePrompt?.getAttribute("data-fresh")).toBe("false");
    expect(document.querySelector('[aria-label="切换本次提问"]')).not.toBeNull();
  });
  it.each([{ isComposing: true }, { altKey: true }, { shiftKey: true }])("does not consume protected Ctrl J: %j", async protection => {
    await render();
    const shortcut = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "j", ctrlKey: true, ...protection });
    await act(async () => document.dispatchEvent(shortcut));
    expect(shortcut.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("opens the assistant with Ctrl J without registering a second navigation entry", async () => {
    await render();
    const shortcut = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "j", ctrlKey: true });
    await act(async () => { document.dispatchEvent(shortcut); });
    expect(shortcut.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});
