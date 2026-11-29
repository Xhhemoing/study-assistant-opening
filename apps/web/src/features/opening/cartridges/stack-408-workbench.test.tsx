// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ObjectConversationContext } from "../assistant/conversation-object-context";
import type {
  Stack408Client,
  Stack408EvaluateResponse,
  Stack408WorkbenchPayload,
} from "./stack-408-client";
import { Stack408Workbench } from "./stack-408-workbench";

const TRACE_PROBE = "stack-408-probe-1";
const POINTER_PROBE = "stack-408-probe-2";
const FEASIBILITY_PROBE = "stack-408-probe-3";

const initialPayload: Stack408WorkbenchPayload = {
  manifest: {
    id: "408.stack.v1",
    version: "1.0.0",
    domain: "cs408.data-structures",
    title: "408 数据结构：栈的状态追踪",
  },
  requirements: [
    { key: "408.ds.stack.lifo-trace", label: "LIFO 状态追踪", description: "追踪入栈与出栈。" },
    { key: "408.ds.stack.pointer-convention", label: "栈顶指针约定", description: "区分 top++ 与 ++top。" },
    { key: "408.ds.stack.pop-sequence-feasibility", label: "出栈序列可行性", description: "判断合法出栈序列。" },
  ],
  probes: [
    {
      probeId: TRACE_PROBE,
      requirementKey: "408.ds.stack.lifo-trace",
      requirementLabel: "LIFO 状态追踪",
      kind: "trace",
      prompt: "容量为 4 的顺序栈依次执行 push 1, push 2, pop, push 3, pop, pop, pop。",
      input: {
        capacity: 4,
        ops: [
          { op: "push", value: 1 },
          { op: "push", value: 2 },
          { op: "pop" },
          { op: "push", value: 3 },
          { op: "pop" },
          { op: "pop" },
          { op: "pop" },
        ],
      },
    },
    {
      probeId: POINTER_PROBE,
      requirementKey: "408.ds.stack.pointer-convention",
      requirementLabel: "栈顶指针约定",
      kind: "trace",
      prompt: "容量为 3 的顺序栈依次执行 push 5, push 7, push 9, push 11, pop。",
      input: {
        capacity: 3,
        ops: [
          { op: "push", value: 5 },
          { op: "push", value: 7 },
          { op: "push", value: 9 },
          { op: "push", value: 11 },
          { op: "pop" },
        ],
      },
    },
    {
      probeId: FEASIBILITY_PROBE,
      requirementKey: "408.ds.stack.pop-sequence-feasibility",
      requirementLabel: "出栈序列可行性",
      kind: "feasibility",
      prompt: "入栈顺序为 1, 2, 3, 4，判断出栈序列 2, 4, 1, 3 是否可行。",
      input: { pushOrder: [1, 2, 3, 4], candidatePops: [2, 4, 1, 3] },
    },
  ],
  summary: {
    cartridgeId: "408.stack.v1",
    cartridgeVersion: "1.0.0",
    headline: "栈：已完成 0/3 个检查点，继续「LIFO 状态追踪」",
    completedSteps: 0,
    totalSteps: 3,
    nextRequirementKey: "408.ds.stack.lifo-trace",
    nextRequirementLabel: "LIFO 状态追踪",
  },
  masteryNotice: "本次练习记录答题进度，掌握情况需通过后续复测确认。",
};

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Stack408Workbench", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it("renders loaded workbench, keeps all tab aria-controls mounted, preserves server continuity token across reset, and handles trace evaluation", async () => {
    const token1 = "s408.v2.payload-step-1.sig-1";
    const token2 = "s408.v2.payload-step-2.sig-2";
    const load = vi.fn<Stack408Client["load"]>().mockResolvedValue(initialPayload);
    const evaluate = vi.fn<Stack408Client["evaluate"]>()
      .mockResolvedValueOnce({
        evaluation: {
          probeId: TRACE_PROBE,
          requirementKey: "408.ds.stack.lifo-trace",
          requirementLabel: "LIFO 状态追踪",
          outcome: "correct",
          diagnosis: "correct_model",
          matchedHypothesisId: null,
          matchedHypothesisLabel: null,
          misconceptionLabel: null,
          misconceptionDescription: null,
          feedback: "判定通过：输出序列与最终 top 值完全一致。",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 1,
          headline: "栈：已完成 1/3 个检查点，继续「栈顶指针约定」",
          nextRequirementKey: "408.ds.stack.pointer-convention",
          nextRequirementLabel: "栈顶指针约定",
        },
        continuityState: token1,
        evaluatedAt: "2026-11-28T10:00:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      .mockResolvedValueOnce({
        evaluation: {
          probeId: POINTER_PROBE,
          requirementKey: "408.ds.stack.pointer-convention",
          requirementLabel: "栈顶指针约定",
          outcome: "correct",
          diagnosis: "correct_model",
          matchedHypothesisId: null,
          matchedHypothesisLabel: null,
          misconceptionLabel: null,
          misconceptionDescription: null,
          feedback: "判定通过。",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 2,
          headline: "栈：已完成 2/3 个检查点，继续「出栈序列可行性」",
          nextRequirementKey: "408.ds.stack.pop-sequence-feasibility",
          nextRequirementLabel: "出栈序列可行性",
        },
        continuityState: token2,
        evaluatedAt: "2026-11-28T10:01:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      });

    const convId = "11111111-2222-4333-8444-555555555555";
    await act(async () => {
      root.render(
        <ObjectConversationContext.Provider value={convId}>
          <Stack408Workbench client={{ load, evaluate }} />
        </ObjectConversationContext.Provider>,
      );
    });

    expect(host.textContent).toContain("408 数据结构：栈的状态追踪");
    expect(host.textContent).toContain("已完成 0/3 个检查点");
    expect(host.textContent).toContain("后续复测");
    expect(host.textContent).not.toContain("L4_EVIDENCE");
    expect(host.textContent).not.toContain(TRACE_PROBE);

    // Every tab's aria-controls must resolve to a real mounted role="tabpanel" DOM element.
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) {
      const controlsId = tab.getAttribute("aria-controls");
      expect(controlsId).toBeTruthy();
      const panel = document.getElementById(controlsId!);
      expect(panel).not.toBeNull();
      expect(panel?.getAttribute("role")).toBe("tabpanel");
      expect(panel?.getAttribute("aria-labelledby")).toBe(tab.id);
      const selected = tab.getAttribute("aria-selected") === "true";
      expect(panel?.hidden).toBe(!selected);
    }

    const backLink = host.querySelector('a[href*="/opening/courses/cartridges"]');
    expect(backLink?.getAttribute("href")).toBe(`/opening/courses/cartridges?conversation=${convId}`);
    expect(backLink?.textContent).toContain("返回专项练习");

    const outputsInput = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    expect(outputsInput.placeholder).toBe("按顺序输入，用逗号分隔");
    const finalTopInput = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;

    await act(async () => {
      setInputValue(outputsInput, "2, 3, 1");
    });

    const underflowChip = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("UNDERFLOW"),
    )!;
    await act(async () => {
      underflowChip.click();
    });
    expect(outputsInput.value).toBe("2, 3, 1, UNDERFLOW");

    await act(async () => {
      setInputValue(finalTopInput, "-1");
    });

    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(evaluate).toHaveBeenNthCalledWith(
      1,
      {
        probeId: TRACE_PROBE,
        response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
      },
      expect.any(AbortSignal),
    );

    expect(host.querySelector('[role="status"]')?.textContent).toContain("判定通过");
    expect(host.textContent).toContain("已完成 1/3 个检查点");
    expect(host.textContent).toContain("下一探针");

    const resetButton = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("重置本题"),
    )!;
    await act(async () => {
      resetButton.click();
    });
    expect(outputsInput.value).toBe("");
    expect(finalTopInput.value).toBe("");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("");
    // Reset clears draft & feedback, while keeping the checkpoint badge, total, and server continuity token.
    const firstTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${TRACE_PROBE}"]`)!;
    expect(firstTab.textContent).toContain("已通过");
    expect(host.textContent).toContain("已完成 1/3 个检查点");

    // Keyboard arrow navigation updates roving tabIndex and moves focus.
    const secondTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${POINTER_PROBE}"]`)!;
    expect(firstTab.tabIndex).toBe(0);
    expect(secondTab.tabIndex).toBe(-1);
    await act(async () => {
      firstTab.focus();
      firstTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(secondTab.getAttribute("aria-selected")).toBe("true");
    expect(secondTab.tabIndex).toBe(0);
    expect(firstTab.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(secondTab);

    // Submitting probe 2 after resetting probe 1 still carries the server-signed continuityState token.
    const secondOutputs = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    const secondTop = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;
    await act(async () => {
      setInputValue(secondOutputs, "OVERFLOW, 9");
      setInputValue(secondTop, "1");
    });
    const secondForm = host.querySelector("form")!;
    await act(async () => {
      secondForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(evaluate).toHaveBeenNthCalledWith(
      2,
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        continuityState: token1,
      },
      expect.any(AbortSignal),
    );

    // Activating "下一探针" moves selection and keyboard focus directly to the target tab.
    const nextProbeButton = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(btn =>
      btn.textContent?.includes("下一探针"),
    )!;
    const thirdTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${FEASIBILITY_PROBE}"]`)!;
    await act(async () => {
      nextProbeButton.focus();
      nextProbeButton.click();
    });
    expect(thirdTab.getAttribute("aria-selected")).toBe("true");
    expect(thirdTab.tabIndex).toBe(0);
    expect(document.activeElement).toBe(thirdTab);
  });

  it("aborts in-flight evaluation on edit and forwards the latest server continuityState token", async () => {
    const load = vi.fn<Stack408Client["load"]>().mockResolvedValue(initialPayload);
    let capturedSignal: AbortSignal | undefined;
    let resolveFirst!: (value: Stack408EvaluateResponse) => void;
    const okResponse = (evaluatedAt: string, continuityState: string): Stack408EvaluateResponse => ({
      evaluation: {
        probeId: TRACE_PROBE,
        requirementKey: "408.ds.stack.lifo-trace",
        requirementLabel: "LIFO 状态追踪",
        outcome: "correct",
        diagnosis: "correct_model",
        matchedHypothesisId: null,
        matchedHypothesisLabel: null,
        misconceptionLabel: null,
        misconceptionDescription: null,
        feedback: "判定通过。",
      },
      summary: { ...initialPayload.summary, completedSteps: 1 },
      continuityState,
      evaluatedAt,
      masteryNotice: initialPayload.masteryNotice,
    });
    const evaluate = vi.fn<Stack408Client["evaluate"]>()
      .mockImplementationOnce((_req, signal) => {
        capturedSignal = signal;
        return new Promise<Stack408EvaluateResponse>(resolve => {
          resolveFirst = resolve;
        });
      })
      .mockResolvedValueOnce(okResponse("2026-11-28T10:01:00.000Z", "s408.v2.second.sig2"))
      .mockResolvedValueOnce(okResponse("2026-11-28T10:02:00.000Z", "s408.v2.third.sig3"));

    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} />);
    });

    const outputsInput = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    const finalTopInput = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;
    const form = host.querySelector("form")!;

    await act(async () => {
      setInputValue(outputsInput, "2, 3, 1, UNDERFLOW");
      setInputValue(finalTopInput, "-1");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    // Editing while request is in flight aborts the pending submission.
    await act(async () => {
      setInputValue(outputsInput, "9");
    });
    expect(capturedSignal?.aborted).toBe(true);
    await act(async () => {
      resolveFirst(okResponse("2026-11-28T10:00:00.000Z", "s408.v2.stale.sig1"));
      await Promise.resolve();
    });
    expect(host.querySelector('[role="status"]')?.textContent).toBe("");

    // Re-submitting forwards only the latest non-aborted server continuityState token.
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(evaluate).toHaveBeenNthCalledWith(
      2,
      {
        probeId: TRACE_PROBE,
        response: { outputs: ["9"], finalTop: -1 },
      },
      expect.any(AbortSignal),
    );
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(evaluate).toHaveBeenNthCalledWith(
      3,
      {
        probeId: TRACE_PROBE,
        response: { outputs: ["9"], finalTop: -1 },
        continuityState: "s408.v2.second.sig2",
      },
      expect.any(AbortSignal),
    );
  });

  it("supports feasibility radiogroup, conditional violation index input, and misconception display", async () => {
    const load = vi.fn<Stack408Client["load"]>().mockResolvedValue(initialPayload);
    const evaluate = vi.fn<Stack408Client["evaluate"]>().mockResolvedValue({
      evaluation: {
        probeId: FEASIBILITY_PROBE,
        requirementKey: "408.ds.stack.pop-sequence-feasibility",
        requirementLabel: "出栈序列可行性",
        outcome: "incorrect",
        diagnosis: "misconception",
        matchedHypothesisId: "H_FIFO_QUEUE_CONFUSION",
        matchedHypothesisLabel: "队列混淆",
        misconceptionLabel: "队列混淆",
        misconceptionDescription: "把栈当作队列：出栈取最早入栈的元素。",
        feedback: "识别到典型误区「队列混淆」。",
      },
      summary: initialPayload.summary,
      continuityState: "s408.v2.misconception.sig",
      evaluatedAt: "2026-11-28T10:05:00.000Z",
      masteryNotice: initialPayload.masteryNotice,
    });

    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} />);
    });

    const feasibilityTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${FEASIBILITY_PROBE}"]`)!;
    await act(async () => {
      feasibilityTab.click();
    });

    expect(host.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(host.querySelector("#stack-feasibility-violation-index")).toBeNull();

    const infeasibleRadio = host.querySelector<HTMLInputElement>('input[type="radio"][value="infeasible"]')!;
    await act(async () => {
      infeasibleRadio.click();
    });

    const indexInput = host.querySelector<HTMLInputElement>("#stack-feasibility-violation-index")!;
    expect(indexInput).not.toBeNull();

    await act(async () => {
      setInputValue(indexInput, "0");
    });

    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(evaluate).toHaveBeenCalledWith(
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 0 },
      },
      expect.any(AbortSignal),
    );
    expect(host.querySelector('[role="status"]')?.textContent).toContain("队列混淆");
    expect(feasibilityTab.textContent).toContain("待修正");
  });

  it("ignores stale evaluation responses when the learner switches probes mid-flight", async () => {
    const load = vi.fn<Stack408Client["load"]>().mockResolvedValue(initialPayload);
    let resolveEvaluate!: (value: Stack408EvaluateResponse) => void;
    const evaluate = vi.fn<Stack408Client["evaluate"]>().mockImplementation(
      () => new Promise(resolve => {
        resolveEvaluate = resolve;
      }),
    );

    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} />);
    });

    const outputsInput = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    const finalTopInput = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;
    await act(async () => {
      setInputValue(outputsInput, "2, 3, 1, UNDERFLOW");
      setInputValue(finalTopInput, "-1");
    });

    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    // Switch to probe 2 before probe 1 finishes evaluating.
    const pointerTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${POINTER_PROBE}"]`)!;
    await act(async () => {
      pointerTab.click();
    });

    await act(async () => {
      resolveEvaluate({
        evaluation: {
          probeId: TRACE_PROBE,
          requirementKey: "408.ds.stack.lifo-trace",
          requirementLabel: "LIFO 状态追踪",
          outcome: "correct",
          diagnosis: "correct_model",
          matchedHypothesisId: null,
          matchedHypothesisLabel: null,
          misconceptionLabel: null,
          misconceptionDescription: null,
          feedback: "来自旧探针的延迟响应",
        },
        summary: { ...initialPayload.summary, completedSteps: 1 },
        continuityState: "s408.v2.stale.sig",
        evaluatedAt: "2026-11-28T10:10:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      });
    });

    expect(host.querySelector('[role="status"]')?.textContent).not.toContain("来自旧探针的延迟响应");
    expect(host.textContent).toContain("已完成 0/3 个检查点");
  });

  it("recovers cleanly from initial load failure on retry", async () => {
    const load = vi.fn<Stack408Client["load"]>()
      .mockRejectedValueOnce(new Error("网络异常"))
      .mockResolvedValueOnce(initialPayload);
    const evaluate = vi.fn<Stack408Client["evaluate"]>();

    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} />);
    });

    expect(host.textContent).toContain("网络异常");
    const retryButton = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("重新读取"),
    )!;
    await act(async () => {
      retryButton.click();
    });

    expect(load).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("408 数据结构：栈的状态追踪");
  });
});
