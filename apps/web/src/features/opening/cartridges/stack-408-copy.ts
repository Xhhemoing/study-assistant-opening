import type { OpeningLocale } from "../opening-copy";
import type {
  Stack408EvaluationResult,
  Stack408Manifest,
  Stack408RequirementKey,
  Stack408SanitizedProbe,
  Stack408Summary,
} from "./stack-408-client";

export type Stack408ProbeStatus = "unanswered" | "passed" | "needs_fix";

export type Stack408SubmitError =
  | { kind: "invalid_final_top" }
  | { kind: "final_top_min" }
  | { kind: "missing_verdict" }
  | { kind: "invalid_violation_index" }
  | { kind: "violation_index_range"; maxIndex: number }
  | { kind: "submit_fallback" }
  | {
    kind: "request_error";
    status?: number;
    code?: string;
    probeKind: "trace" | "feasibility";
    message: string;
  }
  | { kind: "message"; message: string };

export type Stack408LoadError =
  | { kind: "fallback" }
  | { kind: "request_error"; status?: number; code?: string; message: string }
  | { kind: "message"; message: string };

export type LocalizedStack408Evaluation = {
  heading: string;
  feedback: string;
  misconceptionLabel: string | null;
  misconceptionDescription: string | null;
};

const EN_MANIFEST_TITLES: Readonly<Record<string, string>> = {
  "408.stack.v1": "CS 408 Data Structures: Stack State Tracing",
};

const EN_REQUIREMENT_LABELS: Readonly<Record<Stack408RequirementKey, string>> = {
  "408.ds.stack.lifo-trace": "LIFO State Tracing",
  "408.ds.stack.pointer-convention": "Top Pointer Convention",
  "408.ds.stack.pop-sequence-feasibility": "Pop Sequence Feasibility",
};

const EN_MASTERY_NOTICE =
  "This practice tracks your step progress; mastery is confirmed through later independent re-checks.";

const STACK_408_UI_COPY = {
  zh: {
    workbenchTitle: "408 栈探针工作台",
    backToPracticeSets: "返回专项练习",
    loadingLabel: "正在加载 408 栈探针工作台…",
    loadErrorFallback: "暂时无法加载 408 栈工作台，请稍后重试。",
    emptyLoadErrorFallback: "未能加载 408 栈探针数据，请重试。",
    retryLabel: "重新读取",
    progressSectionAria: "练习检查点进度",
    progressBarAria: "408 栈检查点完成进度",
    checkpointCount: (completed: number, total: number) => `已完成 ${completed}/${total} 个检查点`,
    checkpointSegmentAria: (index: number, requirementLabel: string) =>
      `检查点 ${index + 1}：${requirementLabel}`,
    tabListAria: "408 栈探针切换",
    probeNumber: (index: number) => `探针 ${String(index + 1).padStart(2, "0")}`,
    statusLabels: {
      passed: "已通过",
      needs_fix: "待修正",
      unanswered: "未作答",
    } as const satisfies Record<Stack408ProbeStatus, string>,
    probeKindTabLabels: {
      trace: "顺序栈状态追踪",
      feasibility: "出栈序列可行性判定",
    } as const,
    probeKindBadgeLabels: {
      trace: "状态追踪探针",
      feasibility: "可行性判定探针",
    } as const,
    traceCapacity: (capacity: number) => `容量 capacity = ${capacity}`,
    traceInitialTop: "初始 top = -1",
    traceConvention: "入栈 data[++top] = x · 出栈 x = data[top--]",
    traceOpsAria: "栈操作序列",
    pushOrderHeading: "入栈顺序（pushOrder）",
    pushOrderAria: "入栈顺序",
    candidatePopsHeading: "候选出栈序列（candidatePops，下标从 0 开始）",
    candidatePopsAria: "候选出栈序列",
    outputsLabel: "输出序列（按逗号或空格分隔）",
    outputsPlaceholder: "按顺序输入，用逗号分隔",
    quickInsertPrefix: "快捷插入：",
    quickTokens: [
      { token: "UNDERFLOW", label: "UNDERFLOW（下溢）" },
      { token: "OVERFLOW", label: "OVERFLOW（上溢）" },
      { token: "UNINITIALIZED", label: "UNINITIALIZED（未初始化）" },
    ] as const,
    parsedPreviewPrefix: (count: number) => `已解析 ${count} 项：`,
    finalTopLabel: "最终栈顶指针（finalTop）",
    finalTopPlaceholder: "空栈填 -1",
    feasibilityVerdictLabel: "可行性结论",
    feasibilityOptions: [
      {
        value: "feasible",
        title: "可行 (feasible)",
        hint: "存在合法的入栈/出栈交替操作生成该序列",
      },
      {
        value: "infeasible",
        title: "不可行 (infeasible)",
        hint: "序列违背后进先出约束，需标出首个冲突下标",
      },
    ] as const,
    violationIndexLabel: "首个冲突下标（0-based）",
    violationIndexHint: "0 表示候选序列中的第 1 个出栈元素（idx 0）。",
    validationErrors: {
      invalidFinalTop: "请填写合法的整数最终栈顶指针（finalTop，例如 -1、0、1）。",
      finalTopMin: "最终栈顶指针 finalTop 必须为不小于 -1 的整数。",
      missingVerdict: "请先选择候选出栈序列是否可行。",
      invalidViolationIndex: "选择「不可行」时，请填写 0 开始的非负整数首个冲突下标。",
      violationIndexRange: (maxIndex: number) => `首个冲突下标需在 0 到 ${maxIndex} 之间。`,
      submitFallback: "提交判定失败，请重试。",
    },
    submitButton: "提交判定",
    submittingButton: "正在判定…",
    resetButton: "重置本题",
    nextProbeButton: "下一探针",
    outcomeHeadings: {
      correct: "判定通过",
      misconception: "识别到典型误区",
      needsRevision: "结果待修正",
    },
    misconceptionNotePrefix: "误区说明：",
  },
  en: {
    workbenchTitle: "CS 408 Stack Probe Workbench",
    backToPracticeSets: "Back to Practice Sets",
    loadingLabel: "Loading CS 408 Stack Probe Workbench…",
    loadErrorFallback: "Unable to load the CS 408 Stack Probe Workbench right now. Please try again later.",
    emptyLoadErrorFallback: "Could not load CS 408 stack probe data. Please retry.",
    retryLabel: "Retry",
    progressSectionAria: "Practice checkpoint progress",
    progressBarAria: "CS 408 stack checkpoint progress",
    checkpointCount: (completed: number, total: number) => `Completed ${completed}/${total} checkpoints`,
    checkpointSegmentAria: (index: number, requirementLabel: string) =>
      `Checkpoint ${index + 1}: ${requirementLabel}`,
    tabListAria: "CS 408 stack probe tabs",
    probeNumber: (index: number) => `Probe ${String(index + 1).padStart(2, "0")}`,
    statusLabels: {
      passed: "Passed",
      needs_fix: "Needs fix",
      unanswered: "Not answered",
    } as const satisfies Record<Stack408ProbeStatus, string>,
    probeKindTabLabels: {
      trace: "Sequential stack trace",
      feasibility: "Pop sequence feasibility",
    } as const,
    probeKindBadgeLabels: {
      trace: "Sequential stack trace",
      feasibility: "Pop sequence feasibility",
    } as const,
    traceCapacity: (capacity: number) => `capacity = ${capacity}`,
    traceInitialTop: "initial top = -1",
    traceConvention: "push: data[++top] = x · pop: x = data[top--]",
    traceOpsAria: "Stack operation sequence",
    pushOrderHeading: "Push order (pushOrder)",
    pushOrderAria: "Push order",
    candidatePopsHeading: "Candidate pop sequence (candidatePops, 0-based)",
    candidatePopsAria: "Candidate pop sequence",
    outputsLabel: "Output sequence (comma- or space-separated)",
    outputsPlaceholder: "Enter outputs in order, separated by commas",
    quickInsertPrefix: "Quick insert:",
    quickTokens: [
      { token: "UNDERFLOW", label: "UNDERFLOW" },
      { token: "OVERFLOW", label: "OVERFLOW" },
      { token: "UNINITIALIZED", label: "UNINITIALIZED" },
    ] as const,
    parsedPreviewPrefix: (count: number) => `Parsed ${count} items:`,
    finalTopLabel: "Final top pointer (finalTop)",
    finalTopPlaceholder: "-1 for an empty stack",
    feasibilityVerdictLabel: "Feasibility verdict",
    feasibilityOptions: [
      {
        value: "feasible",
        title: "Feasible",
        hint: "A valid sequence of push and pop operations can produce this output",
      },
      {
        value: "infeasible",
        title: "Infeasible",
        hint: "The sequence violates LIFO order; specify the 0-based first conflict index",
      },
    ] as const,
    violationIndexLabel: "First conflict index (0-based)",
    violationIndexHint: "0 refers to the first popped element in the candidate sequence (idx 0).",
    validationErrors: {
      invalidFinalTop: "Enter a valid integer for the final top pointer (finalTop, e.g., -1, 0, or 1).",
      finalTopMin: "The final top pointer (finalTop) must be an integer greater than or equal to -1.",
      missingVerdict: "Select whether the candidate pop sequence is feasible.",
      invalidViolationIndex:
        "When choosing Infeasible, enter a non-negative 0-based integer for the first conflict index.",
      violationIndexRange: (maxIndex: number) =>
        `The first conflict index must be between 0 and ${maxIndex}.`,
      submitFallback: "Evaluation failed. Please try again.",
    },
    submitButton: "Submit Check",
    submittingButton: "Checking…",
    resetButton: "Reset",
    nextProbeButton: "Next Probe",
    outcomeHeadings: {
      correct: "Check Passed",
      misconception: "Typical Misconception Identified",
      needsRevision: "Needs Revision",
    },
    misconceptionNotePrefix: "Misconception note: ",
  },
} as const;

export type Stack408Copy = (typeof STACK_408_UI_COPY)[OpeningLocale];

export function getStack408Copy(locale: OpeningLocale): Stack408Copy {
  return STACK_408_UI_COPY[locale === "en" ? "en" : "zh"];
}

export function localizeStack408ManifestTitle(locale: OpeningLocale, manifest: Stack408Manifest): string {
  if (locale !== "en") return manifest.title;
  return EN_MANIFEST_TITLES[manifest.id] ?? manifest.title;
}

export function localizeStack408RequirementLabel(
  locale: OpeningLocale,
  requirementKey: Stack408RequirementKey | string,
  fallbackLabel: string,
): string {
  if (locale !== "en") return fallbackLabel;
  return EN_REQUIREMENT_LABELS[requirementKey as Stack408RequirementKey] ?? fallbackLabel;
}

export function localizeStack408SummaryHeadline(locale: OpeningLocale, summary: Stack408Summary): string {
  if (locale !== "en") return summary.headline;
  if (summary.nextRequirementKey) {
    const nextLabel = localizeStack408RequirementLabel(
      "en",
      summary.nextRequirementKey,
      summary.nextRequirementLabel ?? summary.nextRequirementKey,
    );
    return `Stack: completed ${summary.completedSteps}/${summary.totalSteps} checkpoints · Next: ${nextLabel}`;
  }
  if (summary.nextRequirementLabel) {
    return `Stack: completed ${summary.completedSteps}/${summary.totalSteps} checkpoints · Next: ${summary.nextRequirementLabel}`;
  }
  return `Stack: all ${summary.totalSteps}/${summary.totalSteps} checkpoints passed · Ready for review`;
}

export function localizeStack408MasteryNotice(locale: OpeningLocale, serverNotice: string): string {
  return locale === "en" ? EN_MASTERY_NOTICE : serverNotice;
}

export function localizeStack408ProbePrompt(locale: OpeningLocale, probe: Stack408SanitizedProbe): string {
  if (locale !== "en") return probe.prompt;
  if (probe.kind === "trace") {
    const opsText = probe.input.ops
      .map(step => (step.op === "push" ? `push ${step.value}` : "pop"))
      .join(", ");
    if (probe.requirementKey === "408.ds.stack.pointer-convention") {
      return `A sequential stack of capacity ${probe.input.capacity} (initial top = -1, push: data[++top] = x, pop: x = data[top--]) executes ${opsText} in order. Enter the output sequence (write OVERFLOW on a full push, UNDERFLOW on an empty pop) and the final top value.`;
    }
    return `A sequential stack of capacity ${probe.input.capacity} (initial top = -1) executes ${opsText} in order. Enter each pop output in order (write UNDERFLOW on an empty pop, OVERFLOW on a full push) and the final top value.`;
  }
  const pushText = probe.input.pushOrder.join(", ");
  const popText = probe.input.candidatePops.join(", ");
  return `Given push order ${pushText} (elements may be popped at any valid time), determine whether the candidate pop sequence ${popText} is feasible. If infeasible, provide the 0-based index of the first conflict.`;
}

const HAS_CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/u;

function resolveEnglishRequestError(
  context: "load" | "trace_submit" | "feasibility_submit",
  error: { status?: number; code?: string; message: string },
  fallback: string,
): string {
  const code = error.code?.toUpperCase();
  if (error.status === 401 || code === "UNAUTHORIZED") {
    return "Your session has expired. Please sign in again to continue practicing.";
  }
  if (error.status === 400 || code === "VALIDATION" || code === "INVALID_INPUT") {
    if (context === "trace_submit") {
      return "Invalid output sequence or answer format. Enter integers or UNDERFLOW / OVERFLOW / UNINITIALIZED, and check finalTop.";
    }
    if (context === "feasibility_submit") {
      return "Invalid feasibility answer format. Check your verdict and 0-based conflict index, then try again.";
    }
    return "Unable to load the CS 408 stack workbench due to an invalid request. Please try again.";
  }
  if (error.status === 429 || code === "RATE_LIMITED") {
    return "Too many requests. Please wait a moment and try again.";
  }
  if (code === "CONFIGURATION_ERROR" || (typeof error.status === "number" && error.status >= 500)) {
    return context === "load"
      ? "The CS 408 stack workbench is temporarily unavailable. Please try again later."
      : "The evaluation service is temporarily unavailable. Please try again later.";
  }
  if (error.message && !HAS_CJK_RE.test(error.message)) {
    return error.message;
  }
  return fallback;
}

export function resolveStack408LoadError(locale: OpeningLocale, error: Stack408LoadError | null): string {
  const copy = getStack408Copy(locale);
  if (!error) return copy.emptyLoadErrorFallback;
  if (error.kind === "request_error") {
    if (locale !== "en") return error.message || copy.loadErrorFallback;
    return resolveEnglishRequestError("load", error, copy.loadErrorFallback);
  }
  if (error.kind === "message") {
    if (locale === "en" && HAS_CJK_RE.test(error.message)) return copy.loadErrorFallback;
    return error.message || copy.emptyLoadErrorFallback;
  }
  return copy.loadErrorFallback;
}

export function resolveStack408SubmitError(locale: OpeningLocale, error: Stack408SubmitError | null): string {
  if (!error) return "";
  const copy = getStack408Copy(locale);
  switch (error.kind) {
    case "invalid_final_top":
      return copy.validationErrors.invalidFinalTop;
    case "final_top_min":
      return copy.validationErrors.finalTopMin;
    case "missing_verdict":
      return copy.validationErrors.missingVerdict;
    case "invalid_violation_index":
      return copy.validationErrors.invalidViolationIndex;
    case "violation_index_range":
      return copy.validationErrors.violationIndexRange(error.maxIndex);
    case "submit_fallback":
      return copy.validationErrors.submitFallback;
    case "request_error":
      if (locale !== "en") return error.message || copy.validationErrors.submitFallback;
      return resolveEnglishRequestError(
        error.probeKind === "trace" ? "trace_submit" : "feasibility_submit",
        error,
        copy.validationErrors.submitFallback,
      );
    case "message":
      if (locale === "en" && HAS_CJK_RE.test(error.message)) return copy.validationErrors.submitFallback;
      return error.message || copy.validationErrors.submitFallback;
  }
}

export function localizeStack408Evaluation(
  locale: OpeningLocale,
  kind: "trace" | "feasibility",
  evaluation: Stack408EvaluationResult,
): LocalizedStack408Evaluation {
  const copy = getStack408Copy(locale);
  const heading = evaluation.outcome === "correct"
    ? copy.outcomeHeadings.correct
    : evaluation.diagnosis === "misconception"
      ? copy.outcomeHeadings.misconception
      : copy.outcomeHeadings.needsRevision;

  if (locale !== "en") {
    return {
      heading,
      feedback: evaluation.feedback,
      misconceptionLabel: evaluation.misconceptionLabel,
      misconceptionDescription: evaluation.misconceptionDescription,
    };
  }

  if (evaluation.outcome === "correct") {
    return {
      heading,
      feedback: kind === "trace"
        ? "Check passed: your output sequence and final top match the standard sequential stack model (initial top = -1, push: data[++top] = x, pop: x = data[top--])."
        : "Check passed: your feasibility verdict and first conflict index match a strict LIFO stack simulation.",
      misconceptionLabel: null,
      misconceptionDescription: null,
    };
  }

  if (evaluation.diagnosis === "misconception" && evaluation.matchedHypothesisId) {
    switch (evaluation.matchedHypothesisId) {
      case "H_FIFO_QUEUE_CONFUSION":
        return {
          heading,
          misconceptionLabel: "Queue (FIFO) Confusion",
          misconceptionDescription:
            "Treats the stack like a queue by popping the earliest pushed element first.",
          feedback:
            "Typical misconception identified (Queue (FIFO) Confusion): your answer popped the earliest pushed element first (FIFO). A stack follows LIFO—each pop() removes only the most recently pushed element still on the stack.",
        };
      case "H_TOP_POINTER_OFF_BY_ONE":
        if (kind === "trace") {
          return {
            heading,
            misconceptionLabel: "top++ vs ++top Confusion",
            misconceptionDescription:
              "Confuses the pointer update order by using data[top++] = x when top starts at -1.",
            feedback:
              "Typical misconception identified (top++ vs ++top Confusion): with initial top = -1, writing data[top++] = x writes to the previous slot before incrementing, causing an uninitialized read or shifted index. Re-trace with data[++top] = x on push and x = data[top--] on pop.",
          };
        }
        return {
          heading,
          misconceptionLabel: "Off-by-One Top Read",
          misconceptionDescription:
            "Checks the element below the top (top - 1) instead of the current stack top when matching pops.",
          feedback:
            "Typical misconception identified (Off-by-One Top Read): when checking which element can pop next, you read one slot below the top (top - 1) instead of the current top. Track the stack contents after each push and match only the current top element.",
        };
      case "H_BYPASS_LIFO_ORDER":
        return {
          heading,
          misconceptionLabel: "Bypassing LIFO Order",
          misconceptionDescription:
            "Assumes any pushed element can be popped directly, treating every permutation as feasible.",
          feedback:
            "Typical misconception identified (Bypassing LIFO Order): not every permutation of the same elements can be produced by a stack. Once a later-pushed element is popped, earlier elements remaining on the stack must pop in reverse order. Re-check the 0-based index of the first LIFO conflict.",
        };
      default: {
        const label = evaluation.misconceptionLabel ?? evaluation.matchedHypothesisId;
        return {
          heading,
          misconceptionLabel: label,
          misconceptionDescription: evaluation.misconceptionDescription,
          feedback: `Typical misconception identified (${label}): review your trace step by step against LIFO and top-pointer rules.`,
        };
      }
    }
  }

  return {
    heading,
    misconceptionLabel: null,
    misconceptionDescription: null,
    feedback: kind === "trace"
      ? "Needs revision: your output sequence or final top does not match the standard sequential stack trace. Check each push/pop step, capacity boundaries (UNDERFLOW / OVERFLOW), and the final top value."
      : "Needs revision: your feasibility verdict or first conflict index does not match a strict LIFO stack simulation. Simulate pushing in order and locate the first 0-based index that cannot be popped from the current top.",
  };
}
