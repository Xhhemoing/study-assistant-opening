// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ObjectConversationContext } from "../assistant/conversation-object-context";
import { setOpeningLocale } from "../opening-copy";
import {
  Stack408RequestError,
  type Stack408Client,
  type Stack408EvaluateResponse,
  type Stack408WorkbenchPayload,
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
    setOpeningLocale("zh");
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

  it("renders complete English localization for workbench chrome, tabs, trace prompt, quick-insert tokens, validation errors, and buttons", async () => {
    setOpeningLocale("en");
    vi.useFakeTimers();
    let resolveLoad!: (value: Stack408WorkbenchPayload) => void;
    const load = vi.fn<Stack408Client["load"]>()
      .mockImplementationOnce(() => new Promise<Stack408WorkbenchPayload>(resolve => {
        resolveLoad = resolve;
      }));
    let resolveEvaluate!: (value: Stack408EvaluateResponse) => void;
    const evaluate = vi.fn<Stack408Client["evaluate"]>()
      .mockImplementationOnce(() => new Promise<Stack408EvaluateResponse>(resolve => {
        resolveEvaluate = resolve;
      }));

    try {
      await act(async () => {
        root.render(<Stack408Workbench client={{ load, evaluate }} />);
      });
      await act(async () => {
        vi.advanceTimersByTime(300);
      });

      // Loading state in English
      expect(host.textContent).toContain("CS 408 Stack Probe Workbench");
      expect(host.textContent).toContain("Back to Practice Sets");
      expect(host.textContent).toContain("Loading CS 408 Stack Probe Workbench…");
    } finally {
      vi.useRealTimers();
    }

    await act(async () => {
      resolveLoad(initialPayload);
      await Promise.resolve();
    });

    // Header & progress overview in English
    expect(host.textContent).toContain("CS 408 Data Structures: Stack State Tracing");
    expect(host.textContent).toContain("Completed 0/3 checkpoints");
    expect(host.textContent).toContain("Stack: completed 0/3 checkpoints · Next: LIFO State Tracing");
    expect(host.textContent).toContain(
      "This practice tracks your step progress; mastery is confirmed through later independent re-checks.",
    );
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe(
      "CS 408 stack checkpoint progress",
    );
    expect(host.querySelector('[aria-label="Checkpoint 1: LIFO State Tracing"]')).not.toBeNull();

    // Tabs in English
    const tablist = host.querySelector('[role="tablist"]')!;
    expect(tablist.getAttribute("aria-label")).toBe("CS 408 stack probe tabs");
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs[0]?.textContent).toContain("Probe 01");
    expect(tabs[0]?.textContent).toContain("Not answered");
    expect(tabs[0]?.textContent).toContain("LIFO State Tracing");
    expect(tabs[0]?.textContent).toContain("Sequential stack trace");
    expect(tabs[1]?.textContent).toContain("Top Pointer Convention");
    expect(tabs[2]?.textContent).toContain("Pop Sequence Feasibility");
    expect(tabs[2]?.textContent).toContain("Pop sequence feasibility");

    // Trace prompt & structured input visualization in English
    expect(host.textContent).toContain(
      "A sequential stack of capacity 4 (initial top = -1) executes push 1, push 2, pop, push 3, pop, pop, pop in order.",
    );
    expect(host.textContent).toContain("capacity = 4");
    expect(host.textContent).toContain("initial top = -1");
    expect(host.textContent).toContain("push: data[++top] = x · pop: x = data[top--]");
    expect(host.querySelector('ol[aria-label="Stack operation sequence"]')).not.toBeNull();

    // Quick-insert tokens & parsed preview in English
    const quickButtons = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).filter(btn =>
      btn.textContent?.startsWith("+ "),
    );
    expect(quickButtons.map(btn => btn.textContent?.trim())).toEqual([
      "+ UNDERFLOW",
      "+ OVERFLOW",
      "+ UNINITIALIZED",
    ]);

    const outputsInput = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    const finalTopInput = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;
    expect(outputsInput.placeholder).toBe("Enter outputs in order, separated by commas");
    expect(finalTopInput.placeholder).toBe("-1 for an empty stack");

    await act(async () => {
      setInputValue(outputsInput, "2");
    });
    await act(async () => {
      quickButtons[0]!.click();
    });
    expect(outputsInput.value).toBe("2, UNDERFLOW");
    expect(host.textContent).toContain("Parsed 2 items:");

    // Trace client-side validation messages in English
    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Enter a valid integer for the final top pointer (finalTop, e.g., -1, 0, or 1).",
    );

    await act(async () => {
      setInputValue(finalTopInput, "-2");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "The final top pointer (finalTop) must be an integer greater than or equal to -1.",
    );

    // Action buttons in English (including in-flight "Checking…")
    expect(host.textContent).toContain("Submit Check");
    expect(host.textContent).toContain("Reset");
    await act(async () => {
      setInputValue(finalTopInput, "-1");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.textContent).toContain("Checking…");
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
          feedback: "判定通过",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 1,
          nextRequirementKey: "408.ds.stack.pointer-convention",
          nextRequirementLabel: "栈顶指针约定",
        },
        continuityState: "s408.v2.en-check.sig",
        evaluatedAt: "2026-11-28T10:20:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      });
      await Promise.resolve();
    });
    expect(host.textContent).toContain("Next Probe");

    // Feasibility validation messages in English
    const feasibilityTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${FEASIBILITY_PROBE}"]`)!;
    await act(async () => {
      feasibilityTab.click();
    });
    const feasibilityForm = host.querySelector("form")!;
    await act(async () => {
      feasibilityForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Select whether the candidate pop sequence is feasible.",
    );

    const infeasibleRadio = host.querySelector<HTMLInputElement>('input[type="radio"][value="infeasible"]')!;
    await act(async () => {
      infeasibleRadio.click();
    });
    await act(async () => {
      feasibilityForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "When choosing Infeasible, enter a non-negative 0-based integer for the first conflict index.",
    );

    const indexInput = host.querySelector<HTMLInputElement>("#stack-feasibility-violation-index")!;
    await act(async () => {
      setInputValue(indexInput, "9");
    });
    await act(async () => {
      feasibilityForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "The first conflict index must be between 0 and 3.",
    );
  });

  it("renders localized English diagnostic feedback for correct, all known misconceptions, and generic revision fallback", async () => {
    setOpeningLocale("en");
    const load = vi.fn<Stack408Client["load"]>().mockResolvedValue(initialPayload);
    const evaluate = vi.fn<Stack408Client["evaluate"]>()
      // 1. Trace: H_FIFO_QUEUE_CONFUSION
      .mockResolvedValueOnce({
        evaluation: {
          probeId: TRACE_PROBE,
          requirementKey: "408.ds.stack.lifo-trace",
          requirementLabel: "LIFO 状态追踪",
          outcome: "incorrect",
          diagnosis: "misconception",
          matchedHypothesisId: "H_FIFO_QUEUE_CONFUSION",
          matchedHypothesisLabel: "队列混淆",
          misconceptionLabel: "队列混淆",
          misconceptionDescription: "把栈当作队列：出栈取最早入栈的元素。",
          feedback: "中文反馈",
        },
        summary: initialPayload.summary,
        continuityState: "s408.v2.step1.sig",
        evaluatedAt: "2026-11-28T10:30:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      // 2. Trace: H_TOP_POINTER_OFF_BY_ONE
      .mockResolvedValueOnce({
        evaluation: {
          probeId: TRACE_PROBE,
          requirementKey: "408.ds.stack.lifo-trace",
          requirementLabel: "LIFO 状态追踪",
          outcome: "incorrect",
          diagnosis: "misconception",
          matchedHypothesisId: "H_TOP_POINTER_OFF_BY_ONE",
          matchedHypothesisLabel: "top++ / ++top 混淆",
          misconceptionLabel: "top++ / ++top 混淆",
          misconceptionDescription: "栈顶指针顺序混淆",
          feedback: "中文反馈",
        },
        summary: initialPayload.summary,
        continuityState: "s408.v2.step2.sig",
        evaluatedAt: "2026-11-28T10:31:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      // 3. Trace: unclassified generic revision fallback
      .mockResolvedValueOnce({
        evaluation: {
          probeId: TRACE_PROBE,
          requirementKey: "408.ds.stack.lifo-trace",
          requirementLabel: "LIFO 状态追踪",
          outcome: "incorrect",
          diagnosis: "unclassified",
          matchedHypothesisId: null,
          matchedHypothesisLabel: null,
          misconceptionLabel: null,
          misconceptionDescription: null,
          feedback: "中文未通过反馈",
        },
        summary: initialPayload.summary,
        continuityState: "s408.v2.step3.sig",
        evaluatedAt: "2026-11-28T10:32:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      // 4. Trace: correct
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
          feedback: "中文通过反馈",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 1,
          nextRequirementKey: "408.ds.stack.pointer-convention",
          nextRequirementLabel: "栈顶指针约定",
        },
        continuityState: "s408.v2.step4.sig",
        evaluatedAt: "2026-11-28T10:33:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      // 5. Feasibility: H_TOP_POINTER_OFF_BY_ONE (distinct from trace)
      .mockResolvedValueOnce({
        evaluation: {
          probeId: FEASIBILITY_PROBE,
          requirementKey: "408.ds.stack.pop-sequence-feasibility",
          requirementLabel: "出栈序列可行性",
          outcome: "incorrect",
          diagnosis: "misconception",
          matchedHypothesisId: "H_TOP_POINTER_OFF_BY_ONE",
          matchedHypothesisLabel: "栈顶读取错位",
          misconceptionLabel: "栈顶读取错位",
          misconceptionDescription: "栈顶指针顺序混淆",
          feedback: "中文反馈",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 1,
          nextRequirementKey: "408.ds.stack.pointer-convention",
          nextRequirementLabel: "栈顶指针约定",
        },
        continuityState: "s408.v2.step5.sig",
        evaluatedAt: "2026-11-28T10:34:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      // 6. Feasibility: H_BYPASS_LIFO_ORDER
      .mockResolvedValueOnce({
        evaluation: {
          probeId: FEASIBILITY_PROBE,
          requirementKey: "408.ds.stack.pop-sequence-feasibility",
          requirementLabel: "出栈序列可行性",
          outcome: "incorrect",
          diagnosis: "misconception",
          matchedHypothesisId: "H_BYPASS_LIFO_ORDER",
          matchedHypothesisLabel: "绕过 LIFO",
          misconceptionLabel: "绕过 LIFO",
          misconceptionDescription: "绕过后进先出约束",
          feedback: "中文反馈",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 1,
          nextRequirementKey: "408.ds.stack.pointer-convention",
          nextRequirementLabel: "栈顶指针约定",
        },
        continuityState: "s408.v2.step6.sig",
        evaluatedAt: "2026-11-28T10:35:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      // 7. Feasibility: unclassified generic revision fallback
      .mockResolvedValueOnce({
        evaluation: {
          probeId: FEASIBILITY_PROBE,
          requirementKey: "408.ds.stack.pop-sequence-feasibility",
          requirementLabel: "出栈序列可行性",
          outcome: "incorrect",
          diagnosis: "unclassified",
          matchedHypothesisId: null,
          matchedHypothesisLabel: null,
          misconceptionLabel: null,
          misconceptionDescription: null,
          feedback: "中文未通过反馈",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 1,
          nextRequirementKey: "408.ds.stack.pointer-convention",
          nextRequirementLabel: "栈顶指针约定",
        },
        continuityState: "s408.v2.step7.sig",
        evaluatedAt: "2026-11-28T10:36:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      })
      // 8. Feasibility: correct (all steps passed)
      .mockResolvedValueOnce({
        evaluation: {
          probeId: FEASIBILITY_PROBE,
          requirementKey: "408.ds.stack.pop-sequence-feasibility",
          requirementLabel: "出栈序列可行性",
          outcome: "correct",
          diagnosis: "correct_model",
          matchedHypothesisId: null,
          matchedHypothesisLabel: null,
          misconceptionLabel: null,
          misconceptionDescription: null,
          feedback: "中文通过反馈",
        },
        summary: {
          ...initialPayload.summary,
          completedSteps: 3,
          nextRequirementKey: null,
          nextRequirementLabel: null,
        },
        continuityState: "s408.v2.step8.sig",
        evaluatedAt: "2026-11-28T10:37:00.000Z",
        masteryNotice: initialPayload.masteryNotice,
      });

    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} />);
    });

    const outputsInput = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    const finalTopInput = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;
    const submitTrace = async () => {
      const form = host.querySelector("form")!;
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    };

    await act(async () => {
      setInputValue(outputsInput, "1, 2, 3, UNDERFLOW");
      setInputValue(finalTopInput, "-1");
    });

    // 1. H_FIFO_QUEUE_CONFUSION
    await submitTrace();
    const statusRegion = () => host.querySelector('[role="status"]')?.textContent ?? "";
    expect(statusRegion()).toContain("Typical Misconception Identified");
    expect(statusRegion()).toContain("Queue (FIFO) Confusion");
    expect(statusRegion()).toContain("Misconception note: ");
    expect(statusRegion()).toContain("earliest pushed element first");
    expect(host.querySelector(`[id="probe-tab-${TRACE_PROBE}"]`)?.textContent).toContain("Needs fix");

    // 2. H_TOP_POINTER_OFF_BY_ONE (trace)
    await submitTrace();
    expect(statusRegion()).toContain("Typical Misconception Identified");
    expect(statusRegion()).toContain("top++ vs ++top Confusion");
    expect(statusRegion()).toContain("data[top++] = x");

    // 3. Unclassified generic needs revision (trace)
    await submitTrace();
    expect(statusRegion()).toContain("Needs Revision");
    expect(statusRegion()).toContain("does not match the standard sequential stack trace");
    expect(statusRegion()).not.toContain("Misconception note:");

    // 4. Correct (trace)
    await submitTrace();
    expect(statusRegion()).toContain("Check Passed");
    expect(statusRegion()).toContain("match the standard sequential stack model");
    expect(host.querySelector(`[id="probe-tab-${TRACE_PROBE}"]`)?.textContent).toContain("Passed");
    expect(host.textContent).toContain("Stack: completed 1/3 checkpoints · Next: Top Pointer Convention");

    // Switch to Feasibility tab
    const feasibilityTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${FEASIBILITY_PROBE}"]`)!;
    await act(async () => {
      feasibilityTab.click();
    });

    expect(host.textContent).toContain("Push order (pushOrder)");
    expect(host.textContent).toContain("Candidate pop sequence (candidatePops, 0-based)");
    expect(host.textContent).toContain("Given push order 1, 2, 3, 4");
    expect(host.textContent).toContain("candidate pop sequence 2, 4, 1, 3 is feasible");

    const feasibleRadio = host.querySelector<HTMLInputElement>('input[type="radio"][value="feasible"]')!;
    const infeasibleRadio = host.querySelector<HTMLInputElement>('input[type="radio"][value="infeasible"]')!;
    await act(async () => {
      infeasibleRadio.click();
    });
    expect(host.textContent).toContain("0 refers to the first popped element in the candidate sequence (idx 0).");
    const indexInput = host.querySelector<HTMLInputElement>("#stack-feasibility-violation-index")!;
    await act(async () => {
      setInputValue(indexInput, "2");
    });

    const submitFeasibility = async () => {
      const form = host.querySelector("form")!;
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    };

    // 5. H_TOP_POINTER_OFF_BY_ONE (feasibility)
    await submitFeasibility();
    expect(statusRegion()).toContain("Typical Misconception Identified");
    expect(statusRegion()).toContain("Off-by-One Top Read");
    expect(statusRegion()).toContain("top - 1");

    // 6. H_BYPASS_LIFO_ORDER (feasibility)
    await act(async () => {
      feasibleRadio.click();
    });
    await submitFeasibility();
    expect(statusRegion()).toContain("Typical Misconception Identified");
    expect(statusRegion()).toContain("Bypassing LIFO Order");
    expect(statusRegion()).toContain("not every permutation");

    // 7. Unclassified generic needs revision (feasibility)
    await submitFeasibility();
    expect(statusRegion()).toContain("Needs Revision");
    expect(statusRegion()).toContain("strict LIFO stack simulation");
    expect(statusRegion()).not.toContain("Misconception note:");

    // 8. Correct (feasibility) & all passed summary
    await submitFeasibility();
    expect(statusRegion()).toContain("Check Passed");
    expect(statusRegion()).toContain("feasibility verdict and first conflict index");
    expect(host.textContent).toContain("Stack: all 3/3 checkpoints passed · Ready for review");
  });

  it("preserves unsaved trace and feasibility drafts when toggling locale dynamically", async () => {
    const load = vi.fn<Stack408Client["load"]>().mockResolvedValue(initialPayload);
    const evaluate = vi.fn<Stack408Client["evaluate"]>();

    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} />);
    });

    // Enter unsaved trace draft in zh
    const outputsInput = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    const finalTopInput = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;
    await act(async () => {
      setInputValue(outputsInput, "2, 3");
      setInputValue(finalTopInput, "0");
    });

    // Switch to feasibility probe and enter unsaved feasibility draft in zh
    const feasibilityTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${FEASIBILITY_PROBE}"]`)!;
    await act(async () => {
      feasibilityTab.click();
    });
    const infeasibleRadio = host.querySelector<HTMLInputElement>('input[type="radio"][value="infeasible"]')!;
    await act(async () => {
      infeasibleRadio.click();
    });
    const violationInput = host.querySelector<HTMLInputElement>("#stack-feasibility-violation-index")!;
    await act(async () => {
      setInputValue(violationInput, "2");
    });

    // Toggle locale to en without reloading or losing drafts
    await act(async () => {
      setOpeningLocale("en");
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("CS 408 Data Structures: Stack State Tracing");
    expect(host.textContent).toContain("First conflict index (0-based)");
    expect(host.querySelector<HTMLInputElement>('input[type="radio"][value="infeasible"]')?.checked).toBe(true);
    expect(host.querySelector<HTMLInputElement>("#stack-feasibility-violation-index")?.value).toBe("2");

    // Switch back to trace probe in en and confirm trace draft is intact
    const traceTab = host.querySelector<HTMLButtonElement>(`[id="probe-tab-${TRACE_PROBE}"]`)!;
    await act(async () => {
      traceTab.click();
    });
    expect(host.textContent).toContain("Output sequence (comma- or space-separated)");
    expect(host.textContent).toContain("Parsed 2 items:");
    expect(host.querySelector<HTMLInputElement>("#stack-trace-outputs")?.value).toBe("2, 3");
    expect(host.querySelector<HTMLInputElement>("#stack-trace-final-top")?.value).toBe("0");

    // Toggle back to zh and confirm draft and Chinese copy are intact
    await act(async () => {
      setOpeningLocale("zh");
    });
    expect(host.textContent).toContain("408 数据结构：栈的状态追踪");
    expect(host.textContent).toContain("已解析 2 项：");
    expect(host.querySelector<HTMLInputElement>("#stack-trace-outputs")?.value).toBe("2, 3");
    expect(host.querySelector<HTMLInputElement>("#stack-trace-final-top")?.value).toBe("0");
  });

  it("localizes API validation and auth failures in English while preserving Chinese messages in zh", async () => {
    setOpeningLocale("en");
    const serverTraceValidationMessage =
      "输出序列包含无法识别的标记：仅支持整数或 UNDERFLOW / OVERFLOW / UNINITIALIZED（及中文别名）。";
    const load = vi.fn<Stack408Client["load"]>()
      .mockResolvedValueOnce(initialPayload)
      .mockRejectedValueOnce(new Stack408RequestError("登录状态已过期，请重新登录后继续练习。", 401, "UNAUTHORIZED"));
    const evaluate = vi.fn<Stack408Client["evaluate"]>()
      .mockRejectedValueOnce(new Stack408RequestError(serverTraceValidationMessage, 400, "VALIDATION"));

    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} />);
    });

    const outputsInput = host.querySelector<HTMLInputElement>("#stack-trace-outputs")!;
    const finalTopInput = host.querySelector<HTMLInputElement>("#stack-trace-final-top")!;
    const form = host.querySelector("form")!;

    await act(async () => {
      setInputValue(outputsInput, "invalid_token");
      setInputValue(finalTopInput, "-1");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alertText()).toContain("Invalid output sequence or answer format");
    expect(alertText()).toContain("UNDERFLOW / OVERFLOW / UNINITIALIZED");
    expect(alertText()).not.toContain("输出序列包含无法识别的标记");

    // Switching to zh reveals the verbatim server validation message
    await act(async () => {
      setOpeningLocale("zh");
    });
    expect(alertText()).toContain(serverTraceValidationMessage);

    // Switch back to en and verify 401 load error is localized
    await act(async () => {
      setOpeningLocale("en");
    });
    await act(async () => {
      root.render(<Stack408Workbench client={{ load, evaluate }} key="reload-auth" />);
    });
    expect(host.textContent).toContain("Your session has expired. Please sign in again to continue practicing.");
    expect(host.textContent).not.toContain("登录状态已过期");
  });
});
