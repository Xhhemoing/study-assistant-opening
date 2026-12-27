// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GradeReviewResponse, ReviewQueueItem } from "@aistudy/contracts";
import { cardKeyboardBlocked, resolveCardShortcut } from "./card-shortcuts";
import { CardStack } from "./card-stack";
import {
  advanceGradedCard,
  CardReviewView,
  cardRecallHint,
  findAdjacentUngradedIndex,
} from "./card-review-view";
import type { OpeningCardsClient } from "./cards-client";

vi.mock("../teaching/learner-state-card", () => ({ LearnerStateCard: () => null }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode; href: string }) => createElement("a", props, children),
}));

function makeQueueItem(
  id: string,
  overrides: {
    front?: string;
    back?: string;
    skillLabel?: string | null;
    tags?: string[];
    reps?: number;
  } = {},
): ReviewQueueItem {
  const at = "2026-10-15T00:00:00.000Z";
  return {
    card: {
      id,
      ownerUserId: "owner",
      front: overrides.front ?? `题目 ${id}`,
      back: overrides.back ?? `答案 ${id}`,
      sourceDocumentId: null,
      syllabusPointId: null,
      courseId: null,
      skillLabel: overrides.skillLabel ?? null,
      tags: overrides.tags ?? ["review:concept"],
      archived: false,
      contentVersion: 1,
      pausedUntil: null,
      maintainUntil: null,
      excludeFromAssessment: false,
      createdAt: at,
    },
    state: {
      cardId: id,
      ease: 2.5,
      intervalDays: 1,
      dueAt: at,
      reps: overrides.reps ?? 0,
      lapses: 0,
      lastGrade: null,
      updatedAt: at,
    },
    goalPriority: 0,
  };
}

describe("card review shortcuts", () => {
  const ready = { flipped: true, disabled: false };

  it("flips with space or enter and enables the four grades only after reveal", () => {
    expect(resolveCardShortcut({ key: " " }, { ...ready, flipped: false })).toEqual({ kind: "flip" });
    expect(resolveCardShortcut({ key: "Enter" }, { ...ready, flipped: false })).toEqual({ kind: "flip" });
    expect(resolveCardShortcut({ key: "Enter" }, ready)).toEqual({ kind: "flip" });
    for (const [key, grade] of [["1", "again"], ["2", "hard"], ["3", "good"], ["4", "easy"]]) {
      expect(resolveCardShortcut({ key: key! }, ready)).toEqual({ kind: "grade", grade });
      expect(resolveCardShortcut({ key: key! }, { ...ready, flipped: false })).toBeNull();
    }
  });

  it("supports H hint toggle and J/K card navigation when available", () => {
    expect(resolveCardShortcut({ key: "h" }, { ...ready, flipped: false, hasHint: true })).toEqual({ kind: "hint" });
    expect(resolveCardShortcut({ key: "H" }, { ...ready, flipped: false, hasHint: true })).toEqual({ kind: "hint" });
    expect(resolveCardShortcut({ key: "h" }, { ...ready, flipped: false, hasHint: false })).toBeNull();

    expect(resolveCardShortcut({ key: "j" }, { ...ready, canNext: true })).toEqual({ kind: "navigate", direction: "next" });
    expect(resolveCardShortcut({ key: "J" }, { ...ready, canNext: true })).toEqual({ kind: "navigate", direction: "next" });
    expect(resolveCardShortcut({ key: "j" }, { ...ready, canNext: false })).toBeNull();

    expect(resolveCardShortcut({ key: "k" }, { ...ready, canPrev: true })).toEqual({ kind: "navigate", direction: "prev" });
    expect(resolveCardShortcut({ key: "K" }, { ...ready, canPrev: true })).toEqual({ kind: "navigate", direction: "prev" });
    expect(resolveCardShortcut({ key: "k" }, { ...ready, canPrev: false })).toBeNull();
  });

  it("ignores composition, held keys, shortcuts in another surface and modifier keys", () => {
    for (const patch of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      for (const key of ["1", " ", "Enter", "h", "j", "k"]) {
        expect(resolveCardShortcut({ key, ...patch }, ready)).toBeNull();
      }
    }
    expect(resolveCardShortcut({ key: "1" }, { ...ready, blocked: true })).toBeNull();
    expect(resolveCardShortcut({ key: "1" }, { ...ready, disabled: true })).toBeNull();
    expect(resolveCardShortcut({ key: " " }, { ...ready, disabled: true })).toBeNull();
    expect(resolveCardShortcut({ key: "h" }, { ...ready, disabled: true })).toBeNull();
    expect(resolveCardShortcut({ key: "j" }, { ...ready, disabled: true })).toBeNull();
    expect(resolveCardShortcut({ key: "k" }, { ...ready, disabled: true })).toBeNull();
    expect(resolveCardShortcut({ key: "x" }, ready)).toBeNull();
  });

  it("blocks shortcuts in editable fields, open modals, or unrelated buttons for activation keys", () => {
    const card = document.createElement("button");
    const input = document.createElement("input");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const otherButton = document.createElement("button");
    const modal = document.createElement("div");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    document.body.append(card, input, editable, otherButton);

    try {
      expect(cardKeyboardBlocked(card, document.body, { key: " " })).toBe(false);
      expect(cardKeyboardBlocked(card, card, { key: "Enter" })).toBe(false);
      expect(cardKeyboardBlocked(card, input, { key: "j" })).toBe(true);
      expect(cardKeyboardBlocked(card, editable, { key: "h" })).toBe(true);
      expect(cardKeyboardBlocked(card, otherButton, { key: "Enter" })).toBe(true);
      expect(cardKeyboardBlocked(card, otherButton, { key: " " })).toBe(true);
      expect(cardKeyboardBlocked(card, otherButton, { key: "3" })).toBe(false);

      document.body.append(modal);
      expect(cardKeyboardBlocked(card, document.body, { key: " " })).toBe(true);
    } finally {
      card.remove();
      input.remove();
      editable.remove();
      otherButton.remove();
      modal.remove();
    }
  });

  it("uses a disabled native button while saving, declares shortcuts/live region, and never renders the concealed answer", () => {
    const html = renderToStaticMarkup(createElement(CardStack, {
      front: "问题",
      back: "隐藏答案",
      flipped: false,
      disabled: true,
      remaining: 2,
      hint: "线索 · 矩阵秩",
      hintVisible: true,
      canNext: true,
      canPrev: true,
      announcement: "已展开线索提示。",
      onFlip: () => undefined,
      onGrade: () => undefined,
      onToggleHint: () => undefined,
      onNavigate: () => undefined,
    }));
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain("问题");
    expect(html).toContain("线索 · 矩阵秩");
    expect(html).not.toContain("隐藏答案");
    expect(html).toContain('aria-keyshortcuts="Space Enter H J K"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("已展开线索提示。");
  });

  it("handles window-level Space/Enter/H/J/K/1-4 shortcuts once and yields to editable inputs or open dialogs", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    const input = document.createElement("input");
    document.body.append(host, input);
    const root = createRoot(host);
    const onFlip = vi.fn();
    const onGrade = vi.fn();
    const onToggleHint = vi.fn();
    const onNavigate = vi.fn();

    try {
      await act(async () => root.render(createElement(CardStack, {
        front: "正面",
        back: "背面",
        flipped: false,
        disabled: false,
        remaining: 3,
        hint: "线索 · 极限",
        canPrev: true,
        canNext: true,
        onFlip,
        onGrade,
        onToggleHint,
        onNavigate,
      })));

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
      });
      expect(onToggleHint).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenNthCalledWith(1, "next");
      expect(onNavigate).toHaveBeenNthCalledWith(2, "prev");
      expect(onFlip).toHaveBeenCalledTimes(1);
      expect(onGrade).not.toHaveBeenCalled();

      // Editable input must receive keys undisturbed.
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true, cancelable: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }));
      });
      expect(onFlip).toHaveBeenCalledTimes(1);
      expect(onToggleHint).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledTimes(2);

      // Card-targeted Enter fires once (no double dispatch via window bubble).
      const cardButton = host.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
      await act(async () => {
        cardButton.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(onFlip).toHaveBeenCalledTimes(2);

      // After flip, 1-4 submits grade once and Ctrl+1 is ignored.
      await act(async () => root.render(createElement(CardStack, {
        front: "正面",
        back: "背面",
        flipped: true,
        disabled: false,
        remaining: 3,
        hint: "线索 · 极限",
        canPrev: true,
        canNext: true,
        onFlip,
        onGrade,
        onToggleHint,
        onNavigate,
      })));
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", ctrlKey: true, bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true, cancelable: true }));
      });
      expect(onGrade).toHaveBeenCalledExactlyOnceWith("easy");
    } finally {
      await act(async () => root.unmount());
      host.remove();
      input.remove();
    }
  });

  it("blocks keyboard grading shortcuts when CardStack has canGrade disabled", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onGrade = vi.fn();

    try {
      await act(async () => root.render(createElement(CardStack, {
        front: "正面",
        back: "背面",
        flipped: true,
        disabled: false,
        remaining: 1,
        canGrade: false,
        onFlip: () => undefined,
        onGrade,
      })));

      const cardButton = host.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
      expect(cardButton.getAttribute("aria-keyshortcuts")).toBe("Space Enter");

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true }));
      });
      expect(onGrade).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});

describe("card review graded tracking and J/K navigation (P1-1)", () => {
  it("tracks gradedByCardId, wraps back to skipped ungraded cards, and skips graded cards in J/K", () => {
    const items = [makeQueueItem("a"), makeQueueItem("b"), makeQueueItem("c")];
    // User skipped a (index 0) and graded c (index 2): must wrap back to a (index 0), not finish.
    const afterC = advanceGradedCard(
      { kind: "ready", items, index: 2, flipped: true, gradedByCardId: {} },
      "c",
      1,
      1,
      "good",
    );
    expect(afterC).toEqual({
      kind: "ready",
      items,
      index: 0,
      flipped: false,
      gradedByCardId: { c: "good" },
    });

    // From b (index 1), next skips already-graded c -> -1; prev finds ungraded a -> 0.
    expect(findAdjacentUngradedIndex(items, 1, { c: "good" }, "next")).toBe(-1);
    expect(findAdjacentUngradedIndex(items, 1, { c: "good" }, "prev")).toBe(0);

    // From c (index 2) when b is graded, prev skips b directly to a -> 0.
    expect(findAdjacentUngradedIndex(items, 2, { b: "hard" }, "prev")).toBe(0);

    // Grading a then b completes the queue only once all cards are graded.
    const afterA = advanceGradedCard(afterC, "a", 1, 1, "easy");
    expect(afterA).toEqual({
      kind: "ready",
      items,
      index: 1,
      flipped: false,
      gradedByCardId: { c: "good", a: "easy" },
    });
    const afterB = advanceGradedCard(afterA, "b", 1, 1, "hard");
    expect(afterB).toEqual({
      kind: "ready",
      items,
      index: 3,
      flipped: false,
      gradedByCardId: { c: "good", a: "easy", b: "hard" },
    });
  });

  it("never finishes early when skipping card 1 with J and grading card 2, and prevents re-grading graded cards", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    document.documentElement.dataset.motion = "reduce";
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const remainingHistory: Array<number | null> = [];
    const grade = vi.fn<OpeningCardsClient["grade"]>().mockResolvedValue({ evidence: "recorded" } as GradeReviewResponse);
    const client = {
      listDue: vi.fn().mockResolvedValue([makeQueueItem("card-1"), makeQueueItem("card-2")]),
      grade,
    } as unknown as OpeningCardsClient;

    try {
      await act(async () => root.render(createElement(CardReviewView, {
        client,
        onRemainingChange: remaining => remainingHistory.push(remaining),
      })));

      const cardButton = () => host.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
      const progress = () => host.querySelector<HTMLProgressElement>("progress")!;
      expect(cardButton().textContent).toContain("题目 card-1");
      expect(progress().value).toBe(0);
      expect(remainingHistory.at(-1)).toBe(2);

      // Press J to skip card-1 and view card-2; remaining & progress must not falsely advance.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }));
      });
      expect(cardButton().textContent).toContain("题目 card-2");
      expect(progress().value).toBe(0);
      expect(remainingHistory.at(-1)).toBe(2);

      // Flip and grade card-2: must wrap back to ungraded card-1 instead of finishing early!
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
      });
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true }));
      });
      expect(grade).toHaveBeenCalledTimes(0);
      await act(async () => host.querySelector<HTMLButtonElement>("[data-primary-action]")!.click());
      expect(grade).toHaveBeenCalledTimes(1);
      expect(grade).toHaveBeenCalledWith(expect.objectContaining({ cardId: "card-2", grade: "good" }));
      expect(host.textContent).not.toContain("这组记忆卡片已经处理完毕");
      expect(cardButton().textContent).toContain("题目 card-1");
      expect(progress().value).toBe(1);
      expect(remainingHistory.at(-1)).toBe(1);

      // J/K cannot jump back to already-graded card-2.
      const prevBtn = host.querySelector<HTMLButtonElement>('button[aria-label="上一张卡片"]')!;
      const nextBtn = host.querySelector<HTMLButtonElement>('button[aria-label="下一张卡片"]')!;
      expect(prevBtn.disabled).toBe(true);
      expect(nextBtn.disabled).toBe(true);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true }));
      });
      expect(cardButton().textContent).toContain("题目 card-1");

      // Flip and grade card-1: now all 2 cards are graded and completion summary appears.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
      });
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true, cancelable: true }));
      });
      expect(grade).toHaveBeenCalledTimes(1);
      await act(async () => host.querySelector<HTMLButtonElement>("[data-primary-action]")!.click());
      expect(grade).toHaveBeenCalledTimes(2);
      expect(grade).toHaveBeenLastCalledWith(expect.objectContaining({ cardId: "card-1", grade: "easy" }));
      expect(host.textContent).toContain("这组记忆卡片已经处理完毕");
      expect(host.textContent).toContain("本次完成 2 张");
      expect(remainingHistory.at(-1)).toBe(0);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      delete document.documentElement.dataset.motion;
    }
  });
});

describe("zero-spoiler recall hints before flip (P1-2)", () => {
  it("emits only enum/numeric structured cues and never interpolates free-text skillLabel or tags", () => {
    const directSpoiler = makeQueueItem("spoiler-1", {
      front: "瞬时变化率叫什么？",
      back: "导数",
      skillLabel: "导数",
      tags: ["review:concept", "导数", "求导"],
      reps: 0,
    });
    const hint = cardRecallHint(directSpoiler);
    expect(hint).not.toContain("导数");
    expect(hint).not.toContain("求导");
    expect(hint).toContain("概念回忆");
    expect(hint).toContain("答案形态：简短单句或结论");
    expect(hint).toContain("首次复习");

    const formulaSpoiler = makeQueueItem("spoiler-2", {
      front: "牛顿第二定律表达式？",
      back: "F = m * a",
      skillLabel: "F=ma",
      tags: ["review:concept", "力学", "F=ma"],
      reps: 2,
    });
    const formulaHint = cardRecallHint(formulaSpoiler);
    expect(formulaHint).not.toContain("F=ma");
    expect(formulaHint).not.toContain("F = m * a");
    expect(formulaHint).not.toContain("力学");
    expect(formulaHint).toContain("答案形态：包含数学符号或公式");
    expect(formulaHint).toContain("已复习 2 次");

    const multiPointSafe = makeQueueItem("safe-1", {
      front: "简述 TCP 三次握手步骤",
      back: "1. 发送 SYN\n2. 回复 SYN-ACK\n3. 确认 ACK",
      skillLabel: "计算机网络",
      tags: ["review:concept", "传输层", "SYN-ACK"],
      reps: 1,
    });
    const multiHint = cardRecallHint(multiPointSafe);
    expect(multiHint).not.toContain("计算机网络");
    expect(multiHint).not.toContain("传输层");
    expect(multiHint).not.toContain("SYN");
    expect(multiHint).not.toContain("ACK");
    expect(multiHint).toContain("答案形态：共 3 条要点");
    expect(multiHint).toContain("已复习 1 次");
  });

  it("never leaks mathematical symbols or free-text metadata such as ∅ before flip", () => {
    const mathSymbolCard = makeQueueItem("math-empty-set", {
      front: "空集的标准数学记号是什么？",
      back: "空集记作 ∅。",
      skillLabel: "符号 ∅",
      tags: ["符号 ∅"],
      reps: 0,
    });
    const hint = cardRecallHint(mathSymbolCard);
    expect(hint).not.toContain("∅");
    expect(hint).not.toContain("符号 ∅");
    expect(hint).not.toContain("空集");
    expect(hint).toBe("线索 · 记忆卡片 · 答案形态：包含数学符号或公式 · 首次复习，先试着自己复述再翻面。");
  });

  it("never exposes free-text skillLabel or tags in the DOM or ask link before flipping", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    document.documentElement.dataset.motion = "reduce";
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = {
      listDue: vi.fn().mockResolvedValue([
        makeQueueItem("hint-card", {
          front: "空集的标准记号是什么？",
          back: "空集记作 ∅。",
          skillLabel: "符号 ∅",
          tags: ["review:concept", "符号 ∅"],
        }),
      ]),
      grade: vi.fn(),
    } as unknown as OpeningCardsClient;

    try {
      await act(async () => root.render(createElement(CardReviewView, { client })));
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true, cancelable: true }));
      });
      const hintRegion = host.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="H"]');
      expect(hintRegion?.getAttribute("aria-expanded")).toBe("true");
      const hintText = document.getElementById(hintRegion!.getAttribute("aria-controls")!)?.textContent ?? "";
      expect(hintText).toContain("概念回忆");
      expect(hintText).toContain("答案形态：包含数学符号或公式");
      expect(hintText).not.toContain("∅");
      expect(hintText).not.toContain("符号 ∅");
      expect(host.textContent).not.toContain("∅");
      expect(host.innerHTML).not.toContain("∅");
      expect(host.innerHTML).not.toContain(encodeURIComponent("∅"));
      expect(host.innerHTML).not.toContain(encodeURIComponent("符号 ∅"));
    } finally {
      await act(async () => root.unmount());
      host.remove();
      delete document.documentElement.dataset.motion;
    }
  });
});
