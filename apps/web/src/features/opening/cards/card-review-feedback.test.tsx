// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GradeReviewResponse, ReviewQueueItem } from "@aistudy/contracts";
import { ASSISTANT_OPEN_EVENT, type AssistantOpenRequest } from "../assistant/assistant-entry";
import type { OpeningCardsClient } from "./cards-client";

vi.mock("../teaching/learner-state-card", () => ({ LearnerStateCard: () => null }));
vi.mock("./card-variant-review", () => ({ CardVariantReview: ({ cardId, client, onComplete, onBusyChange }: {
  cardId: string; client: OpeningCardsClient; onComplete(result: GradeReviewResponse): void; onBusyChange?(busy: boolean): void;
}) => createElement("button", { onClick: async () => {
  onBusyChange?.(true);
  const result = await client.completeVariant(cardId, "observation");
  onComplete(result); onBusyChange?.(false);
} }, "保存变式复习") }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: { children: React.ReactNode; href: string }) => createElement("a", props, children) }));
import { CardReviewView } from "./card-review-view";

function item(id: string): ReviewQueueItem {
  const at = "2026-10-15T00:00:00.000Z";
  return { card: { id, ownerUserId: "owner", front: `题目 ${id}`, back: `答案 ${id}`, sourceDocumentId: null, syllabusPointId: null, courseId: null, skillLabel: null, tags: ["review:concept"], archived: false, contentVersion: 1, pausedUntil: null, maintainUntil: null, excludeFromAssessment: false, createdAt: at },
    state: { cardId: id, ease: 2.5, intervalDays: 1, dueAt: at, reps: 0, lapses: 0, lastGrade: null, updatedAt: at }, goalPriority: 0 };
}
const result = { evidence: "recorded" } as GradeReviewResponse;
const vibrate = vi.fn();
let container: HTMLDivElement;
let root: Root;
let grade: ReturnType<typeof vi.fn<OpeningCardsClient["grade"]>>;
let client: OpeningCardsClient;
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.documentElement.dataset.motion = "full";
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  vi.stubGlobal("navigator", { vibrate });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vibrate.mockReset().mockReturnValue(true);
  grade = vi.fn<OpeningCardsClient["grade"]>().mockResolvedValue(result);
  client = { listDue: vi.fn().mockResolvedValue([item("a"), item("b")]), grade } as unknown as OpeningCardsClient;
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); delete document.documentElement.dataset.motion;
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function render(next = client) { await act(async () => root.render(createElement(CardReviewView, { client: next }))); }
function card() { return container.querySelector<HTMLButtonElement>('button[aria-pressed]')!; }
function visibleFace() { return container.querySelector<HTMLElement>('.card-face[aria-hidden="false"]')!; }
function gradeButton() { return Array.from(container.querySelectorAll("button")).find(button => button.textContent === "记得")!; }
async function reveal() { await act(async () => card().click()); }

it("renders Markdown and math on the card faces and mounts the answer only after reveal", async () => {
  const rich = item("rich");
  rich.card.front = "求 **平方** $x^2$";
  rich.card.back = "用 $x \\cdot x$。\n\n```ts\nconst square = x * x;\n```";
  await render({ ...client, listDue: vi.fn().mockResolvedValue([rich]) });
  expect(container.querySelector(".card-face strong")?.textContent).toBe("平方");
  expect(container.querySelectorAll(".card-face .katex")).toHaveLength(1);
  expect(container.querySelector(".card-face pre")).toBeNull();
  await reveal();
  expect(card().getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector(".card-face[aria-hidden=false] .katex")).not.toBeNull();
  expect(container.querySelector(".card-face[aria-hidden=false] pre code")?.textContent).toBe("const square = x * x;\n");
});

it("asks for one sentence about the revealed card, then still lets 2 grade it", async () => {
  const dispatch = vi.spyOn(window, "dispatchEvent");
  const explain = () => Array.from(container.querySelectorAll("a")).find(link => link.textContent === "1句话点破");
  await render();
  expect(explain()).toBeUndefined();
  await reveal();
  expect(explain()).toBeDefined();
  const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
  await act(async () => { explain()!.dispatchEvent(space); });
  expect(space.defaultPrevented).toBe(true);
  expect(card().getAttribute("aria-pressed")).toBe("false");
  await reveal();
  await act(async () => explain()!.click());
  const event = dispatch.mock.calls.map(([arg]) => arg).find(arg => arg.type === ASSISTANT_OPEN_EVENT) as CustomEvent<AssistantOpenRequest>;
  const url = new URL(event.detail.href, window.location.origin);
  expect(url.pathname).toBe("/opening/assistant");
  expect(url.searchParams.get("purpose")).toBe("card_answer");
  expect(url.searchParams.get("fragment")).toBe("题目 a\n参考内容：答案 a");
  expect(url.searchParams.get("returnTo")).toBe("/opening/review?tab=cards");
  expect(event.detail.promptRequest.text).toContain("一句话");
  expect(grade).not.toHaveBeenCalled();
  await act(async () => explain()!.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true })));
  expect(grade).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: "a", grade: "hard" }));
});

it("optimistically advances on global keyboard shortcut without requiring card focus, and submits once in background", async () => {
  let confirm!: (value: GradeReviewResponse) => void;
  grade.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  await render();
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
  });
  expect(visibleFace().textContent).toContain("答案 a");
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true }));
  });
  expect(grade).toHaveBeenCalledTimes(1);
  expect(vibrate).toHaveBeenCalledExactlyOnceWith(8);
  expect(visibleFace().textContent).toContain("题目 b");
  expect(card().disabled).toBe(false);
  await act(async () => confirm(result));
  expect(grade).toHaveBeenCalledTimes(1);
});

it("re-enqueues a failed optimistic grade to the tail with non-blocking error and preserves the same idempotencyKey on retry", async () => {
  grade.mockRejectedValueOnce(new Error("offline"));
  await render(); await reveal();
  await act(async () => gradeButton().click());
  expect(container.textContent).toContain("评分保存失败");
  expect(visibleFace().textContent).toContain("题目 b");
  await reveal();
  await act(async () => gradeButton().click());
  expect(visibleFace().textContent).toContain("题目 a");
  await reveal();
  await act(async () => gradeButton().click());
  expect(grade).toHaveBeenCalledTimes(3);
  expect(grade.mock.calls[2]?.[0]).toEqual(grade.mock.calls[0]?.[0]);
});

it.each(["user", "system"])("advances immediately without haptics or an exit transition under %s reduced motion", async preference => {
  if (preference === "user") document.documentElement.dataset.motion = "reduce";
  else vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
  await render(); await reveal();
  await act(async () => gradeButton().click());
  expect(visibleFace().textContent).toContain("题目 b");
  expect(card().disabled).toBe(false);
  expect(container.querySelector('[data-card-transition="exit"]')).toBeNull();
  expect(vibrate).not.toHaveBeenCalled();
});

it("ignores a late grade result from a superseded queue without affecting the new queue", async () => {
  let confirm!: (value: GradeReviewResponse) => void;
  grade.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  const onGraded = vi.fn();
  await act(async () => root.render(createElement(CardReviewView, { client, onGraded })));
  await reveal();
  await act(async () => gradeButton().click());
  await act(async () => root.render(createElement(CardReviewView, { client: { ...client, listDue: vi.fn().mockResolvedValue([item("replacement")]) }, onGraded })));
  await act(async () => confirm(result));
  expect(visibleFace().textContent).toContain("题目 replacement");
  expect(onGraded).not.toHaveBeenCalled();
});

it("finishes the last card optimistically and offers one-click replay for cards marked 重来", async () => {
  await render({ ...client, listDue: vi.fn().mockResolvedValue([item("last")]) });
  await reveal();
  const again = Array.from(container.querySelectorAll("button")).find(button => button.textContent === "重来")!;
  await act(async () => again.click());
  expect(container.textContent).toContain("这组记忆卡片已经处理完毕");
  const replayBtn = Array.from(container.querySelectorAll("button")).find(button => button.textContent?.includes("巩固本次重来卡"))!;
  expect(replayBtn).toBeDefined();
  await act(async () => replayBtn.click());
  expect(visibleFace().textContent).toContain("题目 last");
});

it("notifies the mixed queue only after a saved grade and releases busy flag on settlement", async () => {
  let resolveSecond!: (value: GradeReviewResponse) => void;
  const onGraded = vi.fn();
  const onBusyChange = vi.fn();
  grade.mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() => new Promise(r => { resolveSecond = r; }));
  await act(async () => root.render(createElement(CardReviewView, { client, onGraded, onBusyChange })));
  await reveal();
  await act(async () => gradeButton().click());
  expect(onGraded).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  await reveal();
  await act(async () => gradeButton().click());
  expect(onGraded).not.toHaveBeenCalled();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  await act(async () => resolveSecond(result));
  expect(onGraded).toHaveBeenCalledExactlyOnceWith("b", result);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
});

it("locks reload during variant completion and ignores its late result after a replacement queue", async () => {
  let confirm!: (value: GradeReviewResponse) => void;
  const question = item("question"); question.card.tags = ["review:question"];
  const completeVariant = vi.fn(() => new Promise<GradeReviewResponse>(resolve => { confirm = resolve; }));
  const onGraded = vi.fn();
  await act(async () => root.render(createElement(CardReviewView, { client: { ...client, completeVariant,
    listDue: vi.fn().mockResolvedValue([question]) }, onGraded })));
  const save = Array.from(container.querySelectorAll("button")).find(button => button.textContent === "保存变式复习")!;
  await act(async () => save.click());
  const refresh = container.querySelector<HTMLButtonElement>('button[aria-label="重新读取"]')!;
  expect(refresh.disabled).toBe(true);
  expect(completeVariant).toHaveBeenCalledTimes(1);
  await render({ ...client, listDue: vi.fn().mockResolvedValue([item("replacement")]) });
  await act(async () => confirm(result));
  expect(visibleFace().textContent).toContain("题目 replacement");
  expect(card().disabled).toBe(false);
  expect(onGraded).not.toHaveBeenCalled();
});
