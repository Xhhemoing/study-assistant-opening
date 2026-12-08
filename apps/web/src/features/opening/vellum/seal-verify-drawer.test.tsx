// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RubricCheckPoint } from "@aistudy/contracts";
import {
  SEAL_SESSION_HEADERS,
  SealVerifyDrawer,
  withSealSessionHeaders,
  type SealVerifySubmissionResult,
} from "./seal-verify-drawer";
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const RUBRIC_2_OF_3: RubricCheckPoint[] = [
  {
    id: "core_mechanism",
    passed: true,
    label: "Core Mechanism",
    explanation: "Correctly stated singularity excision.",
    evidenceQuote: "绕原点挖去半径 ε 的小圆",
  },
  {
    id: "boundary_condition",
    passed: false,
    label: "Boundary Condition",
    explanation: "Missing check on continuous partial derivatives on the annulus.",
  },
  {
    id: "intuitive_explanation",
    passed: true,
    label: "Intuitive Explanation",
    explanation: "Connected zero curl to outer/inner circulation equivalence.",
    evidenceQuote: "环域旋度为零",
  },
];

const RUBRIC_3_OF_3: RubricCheckPoint[] = [
  RUBRIC_2_OF_3[0]!,
  {
    id: "boundary_condition",
    passed: true,
    label: "Boundary Condition",
    explanation: "Verified continuous partial derivatives on the excised annulus.",
    evidenceQuote: "挖去奇点后区域内一阶偏导连续",
  },
  RUBRIC_2_OF_3[2]!,
];

describe("SealVerifyDrawer shared Vellum primitive", () => {
  it("exports X-Seal-Session: 1 header helper and immediately invokes onAbortCompanionStream upon opening", async () => {
    expect(SEAL_SESSION_HEADERS).toEqual({ "X-Seal-Session": "1" });
    const merged = withSealSessionHeaders({ Authorization: "Bearer test" });
    expect(merged.get("X-Seal-Session")).toBe("1");
    expect(merged.get("Authorization")).toBe("Bearer test");

    const controller = new AbortController();
    const onAbortCompanionStream = vi.fn(() => controller.abort());

    await act(async () =>
      root.render(
        createElement(SealVerifyDrawer, {
          open: true,
          promptTitle: "格林公式奇点挖洞法",
          promptBody: "请闭卷讲清楚为何不能直接对含原点区域套用格林公式。",
          onAbortCompanionStream,
          onSubmitAnswer: vi.fn(),
          onClose: vi.fn(),
        }),
      ),
    );

    expect(onAbortCompanionStream).toHaveBeenCalledTimes(1);
    expect(controller.signal.aborted).toBe(true);
    expect(host.querySelector('[data-seal-companion-paused="true"]')?.textContent).toContain(
      "合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。",
    );
    expect(host.querySelectorAll("[style]").length).toBe(0);
    expect(findForbiddenJargon(host.textContent ?? "")).toEqual([]);
  });

  it("renders 3-point rubric, 15s targeted micro-followup upgrade, 300ms GPU seal stamp, Exam-48h amber toggle, and 10s gentle undo bar", async () => {
    const onSubmitAnswer = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "micro_followup",
        sealState: "unverified",
        checkpoints: RUBRIC_2_OF_3,
        microFollowup: {
          missingPoint: "boundary_condition",
          windowSeconds: 15,
          promptHint: "核心机制已抓准！只差一步边界前提：若此处奇点在域内还成立吗？",
        },
        undoToken: null,
      } satisfies SealVerifySubmissionResult)
      .mockResolvedValueOnce({
        outcome: "sealed",
        sealState: "verified_celadon",
        checkpoints: RUBRIC_3_OF_3,
        microFollowup: null,
        undoToken: "undo-token-42",
      } satisfies SealVerifySubmissionResult);

    const onUndoGrade = vi.fn(async () => ({ undone: true }));
    const onToggleExam = vi.fn();

    await act(async () =>
      root.render(
        createElement(SealVerifyDrawer, {
          open: true,
          promptTitle: "格林公式奇点挖洞法",
          promptBody: "请闭卷复述核心机制与前提。",
          onToggleExam48hEmergencyMode: onToggleExam,
          onAbortCompanionStream: vi.fn(),
          onSubmitAnswer,
          onUndoGrade,
          onClose: vi.fn(),
        }),
      ),
    );

    // Toggle Exam-48h emergency amber mode
    const examBtn = host.querySelector<HTMLButtonElement>('[data-exam-48h-toggle="true"]')!;
    await act(async () => examBtn.click());
    expect(onToggleExam).toHaveBeenCalledWith(true);
    expect(host.querySelector('[data-exam-48h-badge="true"]')?.textContent).toContain(
      "热态通关 · 考场作答把握已就绪",
    );

    // Fill primary answer and submit -> receives X-Seal-Session: 1 header & triggers 15s micro-followup
    const textarea = host.querySelector<HTMLTextAreaElement>('[data-seal-answer-input="true"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(textarea, "绕原点挖小圆，环域旋度为零");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const submitBtn = host.querySelector<HTMLButtonElement>('[data-seal-submit="true"]')!;
    await act(async () => submitBtn.click());

    expect(onSubmitAnswer).toHaveBeenCalledWith({
      answerText: "绕原点挖小圆，环域旋度为零",
      isMicroFollowup: false,
      exam48hEmergencyMode: true,
      headers: SEAL_SESSION_HEADERS,
    });

    // Rubric badges + quoted evidence + 15s micro-followup rendered
    expect(host.querySelectorAll("[data-rubric-point]").length).toBe(3);
    expect(host.querySelector('[data-rubric-quote="core_mechanism"]')?.textContent).toContain(
      "绕原点挖去半径 ε 的小圆",
    );
    expect(host.querySelector('[data-micro-followup-box="true"]')?.textContent).toContain(
      "15 秒定向微追问",
    );

    // Answer the 15s micro-followup -> upgrades to verified_celadon seal + 10s undo bar
    const followupInput = host.querySelector<HTMLInputElement>(
      '[data-micro-followup-input="true"]',
    )!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(followupInput, "挖去奇点后环域内一阶偏导连续");
      followupInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const followupSubmit = host.querySelector<HTMLButtonElement>(
      '[data-micro-followup-submit="true"]',
    )!;
    await act(async () => followupSubmit.click());

    expect(onSubmitAnswer).toHaveBeenLastCalledWith({
      answerText: "挖去奇点后环域内一阶偏导连续",
      isMicroFollowup: true,
      exam48hEmergencyMode: true,
      headers: SEAL_SESSION_HEADERS,
    });

    const stamp = host.querySelector('[data-seal-stamp="verified_celadon"]')!;
    expect(stamp).not.toBeNull();
    expect(stamp.className).toContain("duration-300");
    expect(stamp.className).toContain("motion-reduce:animate-none");

    // Trigger 10s gentle undo
    const undoBtn = host.querySelector<HTMLButtonElement>('[data-seal-undo-button="true"]')!;
    await act(async () => undoBtn.click());
    expect(onUndoGrade).toHaveBeenCalledWith("undo-token-42");
    expect(host.querySelector('[data-seal-undo-bar="true"]')?.getAttribute("data-undo-state")).toBe(
      "undone",
    );
    expect(host.querySelectorAll("[style]").length).toBe(0);
  });

  it("closes on capture-phase Esc while respecting IME composition guard", async () => {
    const onClose = vi.fn();
    const outerKeyListener = vi.fn();
    document.addEventListener("keydown", outerKeyListener);

    await act(async () =>
      root.render(
        createElement(SealVerifyDrawer, {
          open: true,
          promptTitle: "Transformer Eq.(1)",
          promptBody: "Why divide QK^T by sqrt(d_k)?",
          locale: "en",
          onAbortCompanionStream: vi.fn(),
          onSubmitAnswer: vi.fn(),
          onClose,
        }),
      ),
    );

    // IME composing Escape -> MUST NOT close
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      const evt229 = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(evt229, "keyCode", { value: 229 });
      document.dispatchEvent(evt229);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Clean Escape -> closes drawer and stops propagation to outer shell
    outerKeyListener.mockClear();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(outerKeyListener).not.toHaveBeenCalled();

    document.removeEventListener("keydown", outerKeyListener);
  });
});
