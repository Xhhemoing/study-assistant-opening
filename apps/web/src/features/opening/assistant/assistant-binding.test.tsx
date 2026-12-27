// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { useActiveStudy, useEmbeddedStudyConversation, useStudyAssistantContext, type CurrentStudyContext } from "./current-study-context";
import { assistantEntry } from "./assistant-entry";

const courseId = "11111111-1111-4111-8111-111111111111";
const activityId = "22222222-2222-4222-8222-222222222222";
const first = "33333333-3333-4333-8333-333333333333";
const second = "44444444-4444-4444-8444-444444444444";

it("only exposes the live study binding, without losing a saved session when the item is blocked", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState({}, "", "/opening/today");
  const lesson = { courseId, activityId, blockId: second, contentVersion: 2, label: "当前主题", returnTo: "/opening/today" };
  const snapshots: string[] = [];
  function App({ context, id }: { context: CurrentStudyContext | null; id: string | null }) {
    useStudyAssistantContext(context);
    useEmbeddedStudyConversation(lesson, id);
    const study = useActiveStudy("/opening/today");
    const href = study?.href ?? "/opening/agent";
    useLayoutEffect(() => { snapshots.push(href); }, [href]);
    return <a href={href}>助手</a>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = async (context: CurrentStudyContext | null, id: string | null) => {
    await act(async () => root.render(<App context={context} id={id} />));
    return host.querySelector("a")!.getAttribute("href")!;
  };
  try {
    const active = { context: { ...lesson, fragment: "课内原文" }, isQuestion: false };
    expect(await render(null, first)).toBe("/opening/agent");
    const blocked = { ...active, isQuestion: true, blockedReason: "请先保存原答" };
    expect(await render(blocked, first)).toBe("/opening/agent?contextError=1");
    expect(snapshots).toEqual(["/opening/agent", "/opening/agent?contextError=1"]);
    expect(assistantEntry(await render(active, first))).toMatchObject({ conversation: first, context: lesson });
    expect(assistantEntry(await render({ ...active, context: { ...lesson, contentVersion: 3 } }, first)).conversation).toBeNull();
    expect(assistantEntry(await render(active, second)).conversation).toBe(second);
    expect(assistantEntry(await render(active, "invalid")).conversation).toBeNull();
    expect(assistantEntry(await render(active, null)).conversation).toBeNull();
    expect(snapshots.every(href => !href.includes("fragment"))).toBe(true);
    expect(await render(null, second)).toBe("/opening/agent");
  } finally { await act(async () => root.unmount()); }
});
