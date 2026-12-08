import { createHash } from "node:crypto";

export const SEAL_SESSION_HEADER = "x-seal-session";
export const SEAL_SESSION_COMPANION_PAUSED_MESSAGE =
  "合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。";
export const MAX_REMOTE_MCP_QUERY_LENGTH = 100;

export type InkDiffSummaryInput = {
  targetKind?: "note" | "card" | "task" | "course" | "memory" | "material";
  beforeText?: string;
  afterText?: string;
  addedChars?: number;
  removedChars?: number;
  addedLines?: number;
  removedLines?: number;
  cardCount?: number;
  /** Any untrusted LLM free-text summary passed here is intentionally ignored. */
  llmSummary?: string;
  locale?: "zh" | "en";
};

export type InkDiffStats = {
  addedLines: number;
  removedLines: number;
  addedChars: number;
  removedChars: number;
};

function splitNonEmptyLines(value: string): string[] {
  if (!value) return [];
  return value.split(/\r?\n/u);
}

export function computeInkDiffStats(diff: InkDiffSummaryInput): InkDiffStats {
  const before = diff.beforeText ?? "";
  const after = diff.afterText ?? "";

  if (
    diff.addedChars !== undefined &&
    diff.removedChars !== undefined &&
    diff.addedLines !== undefined &&
    diff.removedLines !== undefined
  ) {
    return {
      addedLines: Math.max(0, Math.trunc(diff.addedLines)),
      removedLines: Math.max(0, Math.trunc(diff.removedLines)),
      addedChars: Math.max(0, Math.trunc(diff.addedChars)),
      removedChars: Math.max(0, Math.trunc(diff.removedChars)),
    };
  }

  const beforeLines = splitNonEmptyLines(before);
  const afterLines = splitNonEmptyLines(after);

  // Multiset line difference with common prefix/suffix peel for deterministic O(N) counts.
  let prefix = 0;
  while (
    prefix < beforeLines.length &&
    prefix < afterLines.length &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix += 1;
  }
  let beforeEnd = beforeLines.length;
  let afterEnd = afterLines.length;
  while (
    beforeEnd > prefix &&
    afterEnd > prefix &&
    beforeLines[beforeEnd - 1] === afterLines[afterEnd - 1]
  ) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }

  const remainingBeforeCounts = new Map<string, number>();
  for (let i = prefix; i < beforeEnd; i++) {
    const line = beforeLines[i]!;
    remainingBeforeCounts.set(line, (remainingBeforeCounts.get(line) ?? 0) + 1);
  }

  let addedLines = 0;
  let matchedCharsInMiddle = 0;
  for (let i = prefix; i < afterEnd; i++) {
    const line = afterLines[i]!;
    const avail = remainingBeforeCounts.get(line) ?? 0;
    if (avail > 0) {
      remainingBeforeCounts.set(line, avail - 1);
      matchedCharsInMiddle += Array.from(line).length;
    } else {
      addedLines += 1;
    }
  }
  let removedLines = 0;
  for (const count of remainingBeforeCounts.values()) {
    removedLines += count;
  }

  let commonEdgeChars = 0;
  for (let i = 0; i < prefix; i++) {
    commonEdgeChars += Array.from(beforeLines[i]!).length;
  }
  for (let i = beforeEnd; i < beforeLines.length; i++) {
    commonEdgeChars += Array.from(beforeLines[i]!).length;
  }

  // Character-level common prefix/suffix inside single-line edits when lines changed.
  const beforeCodePoints = Array.from(before);
  const afterCodePoints = Array.from(after);
  let charCommon = commonEdgeChars + matchedCharsInMiddle;
  if (charCommon === 0 && beforeCodePoints.length > 0 && afterCodePoints.length > 0) {
    let cpPrefix = 0;
    while (
      cpPrefix < beforeCodePoints.length &&
      cpPrefix < afterCodePoints.length &&
      beforeCodePoints[cpPrefix] === afterCodePoints[cpPrefix]
    ) {
      cpPrefix += 1;
    }
    let cpBeforeEnd = beforeCodePoints.length;
    let cpAfterEnd = afterCodePoints.length;
    while (
      cpBeforeEnd > cpPrefix &&
      cpAfterEnd > cpPrefix &&
      beforeCodePoints[cpBeforeEnd - 1] === afterCodePoints[cpAfterEnd - 1]
    ) {
      cpBeforeEnd -= 1;
      cpAfterEnd -= 1;
    }
    charCommon = cpPrefix + (beforeCodePoints.length - cpBeforeEnd);
  }

  const computedAddedChars = Math.max(0, afterCodePoints.length - charCommon);
  const computedRemovedChars = Math.max(0, beforeCodePoints.length - charCommon);

  return {
    addedLines: diff.addedLines !== undefined ? Math.max(0, Math.trunc(diff.addedLines)) : addedLines,
    removedLines:
      diff.removedLines !== undefined ? Math.max(0, Math.trunc(diff.removedLines)) : removedLines,
    addedChars:
      diff.addedChars !== undefined ? Math.max(0, Math.trunc(diff.addedChars)) : computedAddedChars,
    removedChars:
      diff.removedChars !== undefined
        ? Math.max(0, Math.trunc(diff.removedChars))
        : computedRemovedChars,
  };
}

/**
 * Deterministic server-side template summary computed strictly from actual added/removed
 * line and character counts. NEVER echoes LLM free-text summaries or raw document text,
 * physically neutralizing PDF prompt-injection spoofing of `InkDiffCard`.
 */
export function buildServerInkDiffSummary(diff: InkDiffSummaryInput): string {
  const stats = computeInkDiffStats(diff);
  const locale = diff.locale ?? "zh";
  const kindLabelZh: Record<NonNullable<InkDiffSummaryInput["targetKind"]>, string> = {
    note: "笔记",
    card: "复习卡",
    task: "学习任务",
    course: "课程",
    memory: "学习记忆",
    material: "学习资料",
  };
  const kindLabelEn: Record<NonNullable<InkDiffSummaryInput["targetKind"]>, string> = {
    note: "note",
    card: "flashcards",
    task: "task",
    course: "course",
    memory: "memory",
    material: "material",
  };

  if (locale === "en") {
    const target = diff.targetKind ? ` (${kindLabelEn[diff.targetKind]})` : "";
    const cards =
      diff.cardCount !== undefined && diff.cardCount > 0
        ? `, ${Math.trunc(diff.cardCount)} cards`
        : "";
    return `Server-verified diff${target}: +${stats.addedLines} / -${stats.removedLines} lines (+${stats.addedChars} / -${stats.removedChars} chars${cards})`;
  }

  const target = diff.targetKind ? `（${kindLabelZh[diff.targetKind]}）` : "";
  const cards =
    diff.cardCount !== undefined && diff.cardCount > 0
      ? `，共 ${Math.trunc(diff.cardCount)} 张`
      : "";
  return `服务端核验变更${target}：+${stats.addedLines} 行 / -${stats.removedLines} 行（+${stats.addedChars} 字 / -${stats.removedChars} 字${cards}）`;
}

export type SafeOpenRouteValidation =
  | { ok: true; valid: true; href: string }
  | {
      ok: false;
      valid: false;
      reason:
        | "EMPTY_OR_TOO_LONG"
        | "CONTROL_OR_WHITESPACE"
        | "PROTOCOL_OR_EXTERNAL_URL"
        | "PATH_TRAVERSAL"
        | "OUTSIDE_OPENING_NAMESPACE";
    };

const ENCODED_TRAVERSAL_OR_SLASH_RE = /%(?:2e|2f|5c|00|0a|0d|25(?:2e|2f|5c))/iu;

/**
 * Strict navigation whitelist allowing ONLY `/opening/*` relative paths.
 * Blocks external URLs, `javascript:`/`data:`, protocol-relative `//`, backslashes, and `..` traversal.
 */
export function validateSafeOpenRoute(route: unknown): SafeOpenRouteValidation {
  if (typeof route !== "string") {
    return { ok: false, valid: false, reason: "EMPTY_OR_TOO_LONG" };
  }
  const trimmed = route.trim();
  if (!trimmed || trimmed.length > 500) {
    return { ok: false, valid: false, reason: "EMPTY_OR_TOO_LONG" };
  }
  if (/[\u0000-\u001F\u007F\s\\]/u.test(trimmed)) {
    return { ok: false, valid: false, reason: "CONTROL_OR_WHITESPACE" };
  }
  if (trimmed.startsWith("//") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(trimmed)) {
    return { ok: false, valid: false, reason: "PROTOCOL_OR_EXTERNAL_URL" };
  }
  if (ENCODED_TRAVERSAL_OR_SLASH_RE.test(trimmed)) {
    return { ok: false, valid: false, reason: "PATH_TRAVERSAL" };
  }

  const rawPathPart = trimmed.split(/[?#]/u, 1)[0] ?? "";
  const rawSegments = rawPathPart.split("/");
  // Segment 0 is empty because of leading `/`; reject empty double-slash segments `/opening//evil` or `.` / `..`.
  if (
    rawSegments[0] !== "" ||
    rawSegments.slice(1).some((seg) => seg === "" || seg === "." || seg === "..")
  ) {
    if (!trimmed.startsWith("/opening/")) {
      return { ok: false, valid: false, reason: "OUTSIDE_OPENING_NAMESPACE" };
    }
    return {
      ok: false,
      valid: false,
      reason: rawSegments.includes("..") || rawSegments.includes(".") ? "PATH_TRAVERSAL" : "OUTSIDE_OPENING_NAMESPACE",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://opening.invalid");
  } catch {
    return { ok: false, valid: false, reason: "PROTOCOL_OR_EXTERNAL_URL" };
  }

  if (parsed.origin !== "https://opening.invalid") {
    return { ok: false, valid: false, reason: "PROTOCOL_OR_EXTERNAL_URL" };
  }
  if (!parsed.pathname.startsWith("/opening/") || parsed.pathname.length <= "/opening/".length) {
    return { ok: false, valid: false, reason: "OUTSIDE_OPENING_NAMESPACE" };
  }
  if (parsed.pathname.split("/").some((seg) => seg === "." || seg === "..")) {
    return { ok: false, valid: false, reason: "PATH_TRAVERSAL" };
  }

  return { ok: true, valid: true, href: trimmed };
}

export type RemoteMcpExecutionPolicy = "auto" | "confirm_required" | "disabled";

export type EvaluateRemoteMcpPolicyInput = {
  hasPrivateContext: boolean;
  isWhitelistedServer: boolean;
  query: string;
  basePolicy?: RemoteMcpExecutionPolicy;
};

export type RemoteMcpPolicyEvaluation = {
  policy: RemoteMcpExecutionPolicy;
  allowed: boolean;
  requiresConfirmation: boolean;
  downgraded: boolean;
  queryExceededLimit: boolean;
  sanitizedQuery: string;
  reason: "OK" | "DOWNGRADED_PRIVATE_CONTEXT" | "QUERY_TOO_LONG" | "DISABLED_BY_POLICY";
};

/**
 * Enforces Remote MCP safety: downgrades non-whitelisted Remote MCP servers to
 * `"confirm_required"` whenever private workspace context is active, and caps
 * `query.length <= 100` to block prompt-injection data exfiltration.
 */
export function evaluateRemoteMcpPolicy(
  input: EvaluateRemoteMcpPolicyInput,
): RemoteMcpPolicyEvaluation {
  const basePolicy = input.basePolicy ?? "auto";
  const codePoints = Array.from(input.query);
  const queryExceededLimit =
    input.query.length > MAX_REMOTE_MCP_QUERY_LENGTH ||
    codePoints.length > MAX_REMOTE_MCP_QUERY_LENGTH;
  const sanitizedQuery = codePoints.slice(0, MAX_REMOTE_MCP_QUERY_LENGTH).join("");

  if (basePolicy === "disabled") {
    return {
      policy: "disabled",
      allowed: false,
      requiresConfirmation: false,
      downgraded: false,
      queryExceededLimit,
      sanitizedQuery,
      reason: "DISABLED_BY_POLICY",
    };
  }

  const needsDowngrade = input.hasPrivateContext && !input.isWhitelistedServer;
  const effectivePolicy: RemoteMcpExecutionPolicy = needsDowngrade
    ? "confirm_required"
    : basePolicy;

  if (queryExceededLimit) {
    return {
      policy: effectivePolicy,
      allowed: false,
      requiresConfirmation: true,
      downgraded: needsDowngrade && basePolicy === "auto",
      queryExceededLimit: true,
      sanitizedQuery,
      reason: "QUERY_TOO_LONG",
    };
  }

  return {
    policy: effectivePolicy,
    allowed: true,
    requiresConfirmation: effectivePolicy === "confirm_required",
    downgraded: needsDowngrade && basePolicy === "auto",
    queryExceededLimit: false,
    sanitizedQuery,
    reason: needsDowngrade && basePolicy === "auto" ? "DOWNGRADED_PRIVATE_CONTEXT" : "OK",
  };
}

export type OrderedAgentSseFrame = {
  seq: number;
  type: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
};

/**
 * Subscribe-before-read filter: retains strictly `frame.seq > snapshotLastFlushedSeq`,
 * eliminates duplicate `seq` frames, and orders monotonically ascending.
 */
export function dedupeOrderedSseFrames<T extends OrderedAgentSseFrame>(
  snapshotLastFlushedSeq: number,
  bufferedFrames: ReadonlyArray<T>,
): T[] {
  const baseline = Number.isInteger(snapshotLastFlushedSeq) ? snapshotLastFlushedSeq : 0;
  const bySeq = new Map<number, T>();
  for (const frame of bufferedFrames) {
    if (!Number.isInteger(frame.seq) || frame.seq <= baseline) continue;
    if (!bySeq.has(frame.seq)) {
      bySeq.set(frame.seq, frame);
    }
  }
  return [...bySeq.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, frame]) => frame);
}

export function createMonotonicSseSeqGate(initialLastFlushedSeq: number) {
  let highWaterSeq = Number.isInteger(initialLastFlushedSeq) ? initialLastFlushedSeq : 0;
  return {
    highWaterSeq: () => highWaterSeq,
    accept(seq: number): boolean {
      if (!Number.isInteger(seq) || seq <= highWaterSeq) return false;
      highWaterSeq = seq;
      return true;
    },
  };
}

export type AgentApprovalGate = {
  jobId: string;
  stepKey: string;
  revision: number;
  toolCallId?: string;
  toolName: string;
  argsSummary: string;
  status: "awaiting_approval" | "approved" | "rejected";
  requestedAt: string;
};

export type ApprovalStepSettlementItem = {
  jobId: string;
  stepKey: string;
  completed: boolean;
  settled: boolean;
  costDcu: number;
};

export type RunApprovalTransitionState = {
  runId: string;
  revision: number;
  status?: string;
  usedDcu: number;
  reservedDcu: number;
  steps: ReadonlyArray<ApprovalStepSettlementItem>;
  gateRequest: {
    jobId: string;
    stepKey: string;
    toolCallId?: string;
    toolName: string;
    diff: InkDiffSummaryInput;
    requestedAt?: string;
  };
  contextJson?: Record<string, unknown>;
};

export type RunApprovalTransitionResult = {
  status: "awaiting_approval";
  usedDcu: number;
  reservedDcu: 0;
  newlySettledDcu: number;
  releasedReservedDcu: number;
  steps: ApprovalStepSettlementItem[];
  approvalGate: AgentApprovalGate;
  contextJson: Record<string, unknown>;
};

/**
 * Transitions a run step into durable `awaiting_approval`, immediately settling
 * completed steps and zeroing `reservedDcu` so human review time holds 0 zombie quota.
 */
export function transitionToAwaitingApproval(
  state: RunApprovalTransitionState,
): RunApprovalTransitionResult {
  let newlySettledDcu = 0;
  const nextSteps = state.steps.map((step) => {
    if (step.completed && !step.settled) {
      const charge = Math.max(0, Math.trunc(step.costDcu));
      newlySettledDcu += charge;
      return { ...step, settled: true };
    }
    return { ...step };
  });

  const approvalGate: AgentApprovalGate = {
    jobId: state.gateRequest.jobId,
    stepKey: state.gateRequest.stepKey,
    revision: state.revision,
    ...(state.gateRequest.toolCallId ? { toolCallId: state.gateRequest.toolCallId } : {}),
    toolName: state.gateRequest.toolName,
    argsSummary: buildServerInkDiffSummary(state.gateRequest.diff),
    status: "awaiting_approval",
    requestedAt: state.gateRequest.requestedAt ?? new Date().toISOString(),
  };

  return {
    status: "awaiting_approval",
    usedDcu: Math.max(0, Math.trunc(state.usedDcu)) + newlySettledDcu,
    reservedDcu: 0,
    newlySettledDcu,
    releasedReservedDcu: Math.max(0, Math.trunc(state.reservedDcu)),
    steps: nextSteps,
    approvalGate,
    contextJson: {
      ...(state.contextJson ?? {}),
      approvalGate,
    },
  };
}

export function computeSovereignContentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export type InkDiffInversePatch = {
  proposalId: string;
  targetKind: "note" | "card";
  targetId: string;
  appliedRev: number;
  inverseOps: ReadonlyArray<{ op: "restore" | "delete"; prevText?: string }>;
};

export type SovereignProposalRecord = {
  proposalId: string;
  targetKind: "note" | "card";
  targetId: string;
  status: "accepted" | "draft";
  appliedRev: number;
  appliedContentHash: string;
  previousDraftText?: string;
  inversePatch?: InkDiffInversePatch;
};

export type SovereignUndoResult =
  | {
      reverted: true;
      nextStatus: "draft";
      targetKind: "note" | "card";
      targetId: string;
      restoredText: string;
      inversePatch?: InkDiffInversePatch;
    }
  | {
      reverted: false;
      reason: "USER_MODIFIED_AFTER_APPLY" | "CONFLICT";
    };

/**
 * Reverts an accepted proposal back to `draft` ONLY if `currentContentHash === record.appliedContentHash`
 * and `expectedAppliedRev === record.appliedRev`. Editing even 1 character after apply locks human
 * sovereignty (`USER_MODIFIED_AFTER_APPLY`) and refuses rollback.
 */
export function applySovereignUndo(
  record: SovereignProposalRecord,
  check: { expectedAppliedRev: number; currentContentHash: string },
): SovereignUndoResult {
  if (check.currentContentHash !== record.appliedContentHash) {
    return {
      reverted: false,
      reason: "USER_MODIFIED_AFTER_APPLY",
    };
  }
  if (record.status !== "accepted" || check.expectedAppliedRev !== record.appliedRev) {
    return {
      reverted: false,
      reason: "CONFLICT",
    };
  }

  const restoredFromPatch = record.inversePatch?.inverseOps.find(
    (op) => op.op === "restore" && typeof op.prevText === "string",
  )?.prevText;

  return {
    reverted: true,
    nextStatus: "draft",
    targetKind: record.targetKind,
    targetId: record.targetId,
    restoredText: record.previousDraftText ?? restoredFromPatch ?? "",
    ...(record.inversePatch ? { inversePatch: record.inversePatch } : {}),
  };
}

export function isSealSessionRequest(
  headersOrRequest:
    | Request
    | Headers
    | Readonly<Record<string, string | readonly string[] | undefined>>
    | null
    | undefined,
): boolean {
  if (!headersOrRequest) return false;
  const headers =
    typeof Request !== "undefined" && headersOrRequest instanceof Request
      ? headersOrRequest.headers
      : headersOrRequest;

  let rawValue: string | readonly string[] | null | undefined;
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    rawValue = headers.get(SEAL_SESSION_HEADER);
  } else if (typeof (headers as { get?: unknown }).get === "function") {
    rawValue = (headers as { get(name: string): string | null }).get(SEAL_SESSION_HEADER);
  } else {
    const map = headers as Readonly<Record<string, string | readonly string[] | undefined>>;
    for (const [key, val] of Object.entries(map)) {
      if (key.toLowerCase() === SEAL_SESSION_HEADER) {
        rawValue = val;
        break;
      }
    }
  }

  if (typeof rawValue === "string") {
    return rawValue
      .split(",")
      .some((part) => part.trim() === "1");
  }
  if (Array.isArray(rawValue)) {
    return rawValue.some((entry) =>
      String(entry)
        .split(",")
        .some((part) => part.trim() === "1"),
    );
  }
  return false;
}
