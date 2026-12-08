// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatServerTemplatedDiffSummary, InkDiffCard } from "./ink-diff-card";
import { findForbiddenJargon } from "./vellum-copy";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("InkDiffCard shared Vellum primitive", () => {
  it("renders strictly server-templated diff summary with accessible + / - / 待校 markers and zero inline style props", async () => {
    const summary = formatServerTemplatedDiffSummary({
      targetKind: "note",
      targetLabel: "格林公式笔记",
      addedCount: 3,
      removedCount: 1,
      pendingReviewCount: 2,
    });
    expect(summary).toBe("候选更新正式笔记「格林公式笔记」：新增 +3 / 删减 -1 · 待校 2 处");

    await act(async () =>
      root.render(
        createElement(InkDiffCard, {
          proposalId: "prop-1",
          targetKind: "note",
          targetLabel: "格林公式笔记",
          addedCount: 3,
          removedCount: 1,
          pendingReviewCount: 2,
          lines: [
            { id: "l1", kind: "added", text: "绕奇点挖去半径 ε 的小圆" },
            { id: "l2", kind: "removed", text: "直接套用单连通公式" },
            { id: "l3", kind: "pending", text: "核对环域边界定向" },
          ],
          onAccept: vi.fn(),
          onReject: vi.fn(),
          onUndo: vi.fn(),
        }),
      ),
    );

    expect(host.querySelector('[data-ink-diff-summary="true"]')?.textContent).toBe(summary);
    expect(
      host.querySelector('[data-ink-diff-added-badge="true"]')?.getAttribute("aria-label"),
    ).toBe("新增 3 处");
    expect(
      host.querySelector('[data-ink-diff-removed-badge="true"]')?.getAttribute("aria-label"),
    ).toBe("删减 1 处");
    expect(
      host.querySelector('[data-ink-diff-pending-badge="true"]')?.getAttribute("aria-label"),
    ).toBe("待校 2 项");
    expect(host.querySelectorAll("[style]").length).toBe(0);
    expect(findForbiddenJargon(host.textContent ?? "")).toEqual([]);
  });

  it("is strictly idempotent against rapid double-click on Accept and supports single Cmd/Ctrl+Z undo before human edit", async () => {
    let resolveAccept!: () => void;
    const onAccept = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAccept = resolve;
        }),
    );
    const onUndo = vi.fn();

    await act(async () =>
      root.render(
        createElement(InkDiffCard, {
          proposalId: "prop-double-click",
          targetKind: "card",
          addedCount: 2,
          removedCount: 0,
          onAccept,
          onReject: vi.fn(),
          onUndo,
        }),
      ),
    );

    const acceptBtn = host.querySelector<HTMLButtonElement>('[data-ink-diff-accept="true"]')!;
    await act(async () => {
      acceptBtn.click();
      acceptBtn.click();
    });
    expect(onAccept).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAccept();
    });

    const card = host.querySelector('[data-ink-diff-card="true"]')!;
    expect(card.getAttribute("data-ink-diff-state")).toBe("accepted");
    expect(card.className).toContain("vellum-celadon");

    // Cmd/Ctrl+Z triggers single sovereign undo
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onUndo).toHaveBeenCalledWith("prop-double-click");
  });

  it("locks human sovereignty and disables undo + Cmd/Ctrl+Z when userEditedAfterApply === true", async () => {
    const onUndo = vi.fn();

    await act(async () =>
      root.render(
        createElement(InkDiffCard, {
          proposalId: "prop-sovereign",
          targetKind: "note",
          addedCount: 1,
          removedCount: 1,
          status: "accepted",
          userEditedAfterApply: true,
          onAccept: vi.fn(),
          onReject: vi.fn(),
          onUndo,
        }),
      ),
    );

    const undoBtn = host.querySelector<HTMLButtonElement>('[data-ink-diff-undo="true"]')!;
    expect(undoBtn.disabled).toBe(true);
    expect(host.querySelector('[data-sovereignty-lock="true"]')?.textContent).toContain(
      "主权已锁定",
    );

    await act(async () => {
      undoBtn.click();
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("collapses to a single-line footer micro-pill in immersive mode and expands on key A respecting IME guard", async () => {
    await act(async () =>
      root.render(
        createElement(InkDiffCard, {
          proposalId: "prop-immersive",
          targetKind: "note",
          addedCount: 4,
          removedCount: 2,
          immersive: true,
          onAccept: vi.fn(),
          onReject: vi.fn(),
        }),
      ),
    );

    expect(host.querySelector('[data-ink-diff-pill="true"]')).not.toBeNull();
    expect(host.querySelector('[data-ink-diff-card="true"]')).toBeNull();

    // IME composing "a" must NOT expand
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "a",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(host.querySelector('[data-ink-diff-card="true"]')).toBeNull();

    // Clean "A" expands the full InkDiffCard
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }),
      );
    });
    expect(host.querySelector('[data-ink-diff-card="true"]')).not.toBeNull();
    expect(host.querySelectorAll("[style]").length).toBe(0);
  });
});
