// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { cardKeyboardBlocked, resolveCardShortcut } from "./card-shortcuts";
import { CardStack } from "./card-stack";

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
});
