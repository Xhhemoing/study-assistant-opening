import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  STACK_408_CARTRIDGE_ID,
  STACK_408_CARTRIDGE_VERSION,
  STACK_408_REQUIREMENTS,
  createInitialStack408State,
  recordStack408ProbeAttempt,
  stack408Cartridge,
  type CartridgeProbeEvaluation,
  type DistinguishableProbeSpec,
  type Stack408RequirementKey,
  type Stack408State,
  type StackFeasibilityInput,
  type StackTraceInput,
} from "@aistudy/domain/opening/cartridges";
import { z } from "zod";
import type {
  Stack408EvaluateResponse,
  Stack408EvaluationResult,
  Stack408FeasibilityResponseInput,
  Stack408SanitizedProbe,
  Stack408Summary,
  Stack408TraceResponseInput,
  Stack408WorkbenchPayload,
} from "./stack-408-client";

export class Stack408ValidationError extends Error {
  readonly code = "VALIDATION" as const;

  constructor(message: string) {
    super(message);
    this.name = "Stack408ValidationError";
  }
}

export class Stack408ConfigError extends Error {
  readonly code = "CONFIGURATION_ERROR" as const;

  constructor(
    message = "AUTH_SECRET must be a non-placeholder high-entropy secret of at least 32 characters",
  ) {
    super(message);
    this.name = "Stack408ConfigError";
  }
}

export type Stack408ContinuityScope = {
  userId: string;
  workspaceId: string;
};

export type EvaluateStack408Options = {
  scope?: Stack408ContinuityScope;
  now?: Date;
  secret?: string;
};

export const STACK_408_MASTERY_NOTICE =
  "本次练习记录答题进度，掌握情况需通过后续复测确认。";
export const STACK_408_KEY_DERIVATION_CONTEXT = "opening:stack-408-continuity:v1";
export const STACK_408_AUTH_SECRET_MIN_LENGTH = 32;
export const STACK_408_AUTH_SECRET_MIN_UNIQUE_CHARS = 8;

const CONTINUITY_TOKEN_PREFIX = "s408.v2.";
const MAX_CONTINUITY_TOKEN_LENGTH = 8_192;
const HMAC_SHA256_BYTES = 32;
const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const PLACEHOLDER_SECRET_PATTERN =
  /(?:change[-_ ]?me|replace[-_ ]?(?:me|with)|your[-_ ]?secret|example|placeholder|default[-_ ]?secret|dummy[-_ ]?secret|insert[-_ ]?secret)/i;
const DEFAULT_CONTINUITY_SCOPE: Stack408ContinuityScope = {
  userId: "local-default-user",
  workspaceId: "local-default-workspace",
};

const PUBLIC_PROBE_RECORDS = stack408Cartridge.listProbes().map((probe, index) => ({
  publicId: `stack-408-probe-${index + 1}`,
  domainId: probe.probeId,
  probe,
}));

const PUBLIC_TO_PROBE_RECORD = new Map(
  PUBLIC_PROBE_RECORDS.map(record => [record.publicId, record] as const),
);
const DOMAIN_TO_PUBLIC_PROBE_ID = new Map(
  PUBLIC_PROBE_RECORDS.map(record => [record.domainId, record.publicId] as const),
);

export const STACK_408_REQUIREMENT_META: Readonly<
  Record<Stack408RequirementKey, { label: string; description: string }>
> = {
  "408.ds.stack.lifo-trace": {
    label: "LIFO 状态追踪",
    description: "按后进先出规则追踪入栈、出栈与空栈下溢（UNDERFLOW）输出。",
  },
  "408.ds.stack.pointer-convention": {
    label: "栈顶指针约定",
    description: "准确区分 top 初值 -1 时 data[++top] 与 data[top++] 及栈满上溢（OVERFLOW）行为。",
  },
  "408.ds.stack.pop-sequence-feasibility": {
    label: "出栈序列可行性",
    description: "结合进栈顺序判断候选出栈序列是否合法，并在不可行时定位首个冲突下标（0-based）。",
  },
};

function isTraceInput(input: unknown): input is StackTraceInput {
  return Boolean(
    input
    && typeof input === "object"
    && "capacity" in input
    && "ops" in input
    && Array.isArray((input as StackTraceInput).ops),
  );
}

function isFeasibilityInput(input: unknown): input is StackFeasibilityInput {
  return Boolean(
    input
    && typeof input === "object"
    && "pushOrder" in input
    && "candidatePops" in input
    && Array.isArray((input as StackFeasibilityInput).pushOrder)
    && Array.isArray((input as StackFeasibilityInput).candidatePops),
  );
}

function requirementLabel(key: Stack408RequirementKey): string {
  return STACK_408_REQUIREMENT_META[key].label;
}

/** Strictly project a probe into a browser-safe payload with neutral IDs and zero answer or model leakage. */
function sanitizeProbe(probe: DistinguishableProbeSpec<unknown, unknown>): Stack408SanitizedProbe {
  const publicId = DOMAIN_TO_PUBLIC_PROBE_ID.get(probe.probeId);
  if (!publicId) {
    throw new Stack408ValidationError(`未知的探针映射：${probe.probeId}`);
  }
  const reqKey = probe.requirementKey as Stack408RequirementKey;
  if (isTraceInput(probe.input)) {
    return {
      probeId: publicId,
      requirementKey: reqKey,
      requirementLabel: requirementLabel(reqKey),
      kind: "trace",
      prompt: probe.prompt,
      input: {
        capacity: probe.input.capacity,
        ops: probe.input.ops.map(op =>
          op.op === "push" ? { op: "push" as const, value: op.value } : { op: "pop" as const },
        ),
      },
    };
  }
  if (isFeasibilityInput(probe.input)) {
    return {
      probeId: publicId,
      requirementKey: reqKey,
      requirementLabel: requirementLabel(reqKey),
      kind: "feasibility",
      prompt: probe.prompt,
      input: {
        pushOrder: [...probe.input.pushOrder],
        candidatePops: [...probe.input.candidatePops],
      },
    };
  }
  throw new Stack408ValidationError(`不支持的探针输入类型：${publicId}`);
}

function formatSummary(state: Stack408State): Stack408Summary {
  const domainSummary = stack408Cartridge.buildResumeSummary(state);
  const nextKey = (domainSummary.nextRequirementKey as Stack408RequirementKey | null) ?? null;
  const nextLabel = nextKey ? requirementLabel(nextKey) : null;
  const totalSteps = domainSummary.totalSteps ?? STACK_408_REQUIREMENTS.length;
  const headline = nextLabel
    ? `栈：已完成 ${domainSummary.completedSteps}/${totalSteps} 个检查点，继续「${nextLabel}」`
    : `栈：全部 ${totalSteps}/${totalSteps} 个检查点已通过，可进入巩固复习`;
  return {
    cartridgeId: domainSummary.cartridgeId,
    cartridgeVersion: domainSummary.cartridgeVersion,
    headline,
    completedSteps: domainSummary.completedSteps,
    totalSteps,
    nextRequirementKey: nextKey,
    nextRequirementLabel: nextLabel,
  };
}

export function getStack408WorkbenchPayload(): Stack408WorkbenchPayload {
  const { manifest } = stack408Cartridge;
  const initialState = createInitialStack408State();
  return {
    manifest: {
      id: manifest.id,
      version: manifest.version,
      domain: manifest.domain,
      title: manifest.title,
    },
    requirements: STACK_408_REQUIREMENTS.map(key => ({
      key,
      label: STACK_408_REQUIREMENT_META[key].label,
      description: STACK_408_REQUIREMENT_META[key].description,
    })),
    probes: stack408Cartridge.listProbes().map(sanitizeProbe),
    summary: formatSummary(initialState),
    masteryNotice: STACK_408_MASTERY_NOTICE,
  };
}

const traceResponseSchema = z.object({
  outputs: z.array(z.string().trim().min(1).max(32)).max(64),
  finalTop: z.number().int().min(-1).max(1000),
}).strict();

const feasibilityResponseSchema = z.object({
  verdict: z.enum(["feasible", "infeasible"]),
  firstViolationIndex: z.number().int().min(0).max(1000).nullable(),
}).strict();

const evaluateRequestEnvelopeSchema = z.object({
  probeId: z.string().min(1).max(128),
  response: z.unknown(),
  continuityState: z.string().min(1).max(MAX_CONTINUITY_TOKEN_LENGTH).optional(),
}).strict();

type StoredProbeAttempt = {
  probeId: string;
  response: Stack408TraceResponseInput | Stack408FeasibilityResponseInput;
  at: string;
};

type ProbeRecord = (typeof PUBLIC_PROBE_RECORDS)[number];

const continuityTokenV2AttemptSchema = z.object({
  probeId: z.string().min(1).max(128),
  response: z.unknown(),
  at: z.iso.datetime(),
}).strict();

const continuityTokenV2PayloadSchema = z.object({
  schemaVersion: z.literal(2),
  cartridgeId: z.literal(STACK_408_CARTRIDGE_ID),
  cartridgeVersion: z.literal(STACK_408_CARTRIDGE_VERSION),
  scope: z.object({
    userId: z.string().min(1),
    workspaceId: z.string().min(1),
  }).strict(),
  issuedAt: z.iso.datetime(),
  attempts: z.array(continuityTokenV2AttemptSchema).max(PUBLIC_PROBE_RECORDS.length),
}).strict();

/**
 * Derive a domain-separated 256-bit HMAC signing key from AUTH_SECRET.
 * Refuses to proceed if AUTH_SECRET is absent, shorter than 32 characters,
 * low-entropy (< 8 distinct characters), or matches common example placeholders.
 */
export function deriveStack408SigningKey(explicitSecret?: string): Buffer {
  const secret = explicitSecret ?? process.env.AUTH_SECRET;
  if (typeof secret !== "string") {
    throw new Stack408ConfigError();
  }
  const trimmed = secret.trim();
  if (
    secret.length < STACK_408_AUTH_SECRET_MIN_LENGTH
    || trimmed.length < STACK_408_AUTH_SECRET_MIN_LENGTH
  ) {
    throw new Stack408ConfigError();
  }
  if (new Set([...trimmed]).size < STACK_408_AUTH_SECRET_MIN_UNIQUE_CHARS) {
    throw new Stack408ConfigError();
  }
  if (PLACEHOLDER_SECRET_PATTERN.test(trimmed)) {
    throw new Stack408ConfigError();
  }
  return createHmac("sha256", secret)
    .update(STACK_408_KEY_DERIVATION_CONTEXT)
    .digest();
}

function decodeCanonicalBase64Url(segment: string): Buffer | null {
  if (!segment || !BASE64URL_SEGMENT_RE.test(segment)) {
    return null;
  }
  const decoded = Buffer.from(segment, "base64url");
  if (decoded.byteLength === 0 || decoded.toString("base64url") !== segment) {
    return null;
  }
  return decoded;
}

function resolveContinuityScope(scope?: Stack408ContinuityScope): Stack408ContinuityScope {
  const resolved = scope ?? DEFAULT_CONTINUITY_SCOPE;
  if (!resolved.userId.trim() || !resolved.workspaceId.trim()) {
    throw new Stack408ValidationError("缺少有效的用户身份作用域。");
  }
  return resolved;
}

function canonicalIsoTimestamp(raw: string): string {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) {
    throw new Stack408ValidationError("作答时间格式无效。");
  }
  return new Date(ms).toISOString();
}

function validateAndEvaluateProbe(
  probeRecord: ProbeRecord,
  response: unknown,
): {
  kind: "trace" | "feasibility";
  validatedResponse: Stack408TraceResponseInput | Stack408FeasibilityResponseInput;
  domainEval: CartridgeProbeEvaluation;
} {
  const { probe } = probeRecord;
  const kind: "trace" | "feasibility" = isTraceInput(probe.input) ? "trace" : "feasibility";
  let validatedResponse: Stack408TraceResponseInput | Stack408FeasibilityResponseInput;

  if (kind === "trace") {
    const parsedTrace = traceResponseSchema.safeParse(response);
    if (!parsedTrace.success) {
      throw new Stack408ValidationError(
        "状态追踪作答格式无效：请提供非空输出序列数组（或空数组）以及不小于 -1 的整数 finalTop。",
      );
    }
    validatedResponse = parsedTrace.data;
  } else {
    const parsedFeasibility = feasibilityResponseSchema.safeParse(response);
    if (!parsedFeasibility.success) {
      throw new Stack408ValidationError(
        "可行性作答格式无效：请选择 feasible/infeasible 并填写合法的冲突下标。",
      );
    }
    const candidateLen = (probe.input as StackFeasibilityInput).candidatePops.length;
    if (parsedFeasibility.data.verdict === "feasible" && parsedFeasibility.data.firstViolationIndex !== null) {
      throw new Stack408ValidationError("判定为可行（feasible）时，首个冲突下标必须为 null。");
    }
    if (
      parsedFeasibility.data.verdict === "infeasible"
      && (
        parsedFeasibility.data.firstViolationIndex === null
        || parsedFeasibility.data.firstViolationIndex < 0
        || parsedFeasibility.data.firstViolationIndex >= candidateLen
      )
    ) {
      throw new Stack408ValidationError(
        `判定为不可行（infeasible）时，首个冲突下标必须为 0 到 ${Math.max(0, candidateLen - 1)} 之间的整数。`,
      );
    }
    validatedResponse = parsedFeasibility.data;
  }

  const domainEval = stack408Cartridge.evaluateProbeResponse(probe.probeId, validatedResponse);
  if (domainEval.diagnosis === "invalid_response") {
    throw new Stack408ValidationError(
      kind === "trace"
        ? "输出序列包含无法识别的标记：仅支持整数或 UNDERFLOW / OVERFLOW / UNINITIALIZED（及中文别名）。"
        : "可行性作答未能通过域模型解析校验，请检查输入格式。",
    );
  }

  return { kind, validatedResponse, domainEval };
}

function mergeLatestAttempts(
  priorAttempts: readonly StoredProbeAttempt[],
  currentAttempt: StoredProbeAttempt,
): StoredProbeAttempt[] {
  // Keep only the latest raw submission per probe using timestamp + later-entry tie-break
  // so tokens stay compact (<= 3 unique probes) and never carry static judgment enums.
  const latestByProbe = new Map<string, { attempt: StoredProbeAttempt; ts: number }>();
  for (const entry of [...priorAttempts, currentAttempt]) {
    const at = canonicalIsoTimestamp(entry.at);
    const ts = Date.parse(at);
    const existing = latestByProbe.get(entry.probeId);
    if (!existing || ts >= existing.ts) {
      latestByProbe.set(entry.probeId, {
        attempt: { probeId: entry.probeId, response: entry.response, at },
        ts,
      });
    }
  }
  return [...latestByProbe.values()].map(item => item.attempt);
}

function signContinuityPayload(
  payloadBase64Url: string,
  scope: Stack408ContinuityScope,
  signingKey: Buffer,
): Buffer {
  const signingInput = `${CONTINUITY_TOKEN_PREFIX}${encodeURIComponent(scope.userId)}:${encodeURIComponent(scope.workspaceId)}.${payloadBase64Url}`;
  return createHmac("sha256", signingKey).update(signingInput, "utf8").digest();
}

function issueSignedContinuityToken(
  attempts: readonly StoredProbeAttempt[],
  scope: Stack408ContinuityScope,
  issuedAt: string,
  signingKey: Buffer,
): string {
  const payload = continuityTokenV2PayloadSchema.parse({
    schemaVersion: 2,
    cartridgeId: STACK_408_CARTRIDGE_ID,
    cartridgeVersion: STACK_408_CARTRIDGE_VERSION,
    scope: {
      userId: scope.userId,
      workspaceId: scope.workspaceId,
    },
    issuedAt: canonicalIsoTimestamp(issuedAt),
    attempts: attempts.map(item => ({
      probeId: item.probeId,
      response: item.response,
      at: canonicalIsoTimestamp(item.at),
    })),
  });
  const payloadBase64Url = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigBase64Url = signContinuityPayload(payloadBase64Url, scope, signingKey).toString("base64url");
  const token = `${CONTINUITY_TOKEN_PREFIX}${payloadBase64Url}.${sigBase64Url}`;
  if (token.length > MAX_CONTINUITY_TOKEN_LENGTH) {
    throw new Stack408ValidationError("连续进度令牌超出长度上限。");
  }
  return token;
}

function verifyAndRestoreContinuityState(
  token: string | undefined,
  scope: Stack408ContinuityScope,
  signingKey: Buffer,
): { state: Stack408State; attempts: StoredProbeAttempt[] } {
  if (token === undefined) {
    return { state: createInitialStack408State(), attempts: [] };
  }
  if (token.length > MAX_CONTINUITY_TOKEN_LENGTH || !token.startsWith(CONTINUITY_TOKEN_PREFIX)) {
    throw new Stack408ValidationError("连续进度令牌无效或签名校验失败。");
  }
  const remainder = token.slice(CONTINUITY_TOKEN_PREFIX.length);
  const dotIndex = remainder.indexOf(".");
  if (dotIndex <= 0 || dotIndex !== remainder.lastIndexOf(".") || dotIndex === remainder.length - 1) {
    throw new Stack408ValidationError("连续进度令牌无效或签名校验失败。");
  }
  const payloadBase64Url = remainder.slice(0, dotIndex);
  const sigBase64Url = remainder.slice(dotIndex + 1);

  const providedSig = decodeCanonicalBase64Url(sigBase64Url);
  if (!providedSig || providedSig.byteLength !== HMAC_SHA256_BYTES) {
    throw new Stack408ValidationError("连续进度令牌无效或签名校验失败。");
  }
  const payloadBytes = decodeCanonicalBase64Url(payloadBase64Url);
  if (!payloadBytes) {
    throw new Stack408ValidationError("连续进度令牌无效或签名校验失败。");
  }

  const expectedSig = signContinuityPayload(payloadBase64Url, scope, signingKey);
  if (
    expectedSig.byteLength !== HMAC_SHA256_BYTES
    || !timingSafeEqual(providedSig, expectedSig)
  ) {
    throw new Stack408ValidationError("连续进度令牌无效或签名校验失败。");
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(payloadBytes.toString("utf8"));
  } catch {
    throw new Stack408ValidationError("连续进度状态格式无效，无法恢复检查点进度。");
  }

  const parsed = continuityTokenV2PayloadSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new Stack408ValidationError("连续进度状态格式无效，无法恢复检查点进度。");
  }

  if (
    parsed.data.scope.userId !== scope.userId
    || parsed.data.scope.workspaceId !== scope.workspaceId
  ) {
    throw new Stack408ValidationError("连续进度令牌无效或签名校验失败。");
  }

  let state = createInitialStack408State();
  const seenProbeIds = new Set<string>();
  const restoredAttempts: StoredProbeAttempt[] = [];

  for (const attempt of parsed.data.attempts) {
    if (seenProbeIds.has(attempt.probeId)) {
      throw new Stack408ValidationError("连续进度状态包含重复的探针记录。");
    }
    const probeRecord = PUBLIC_TO_PROBE_RECORD.get(attempt.probeId);
    if (!probeRecord) {
      throw new Stack408ValidationError(`连续进度状态包含未知的探针标识：${attempt.probeId}`);
    }
    seenProbeIds.add(attempt.probeId);

    // Re-evaluate every historical raw response through the authoritative domain cartridge;
    // never trust static outcome/diagnosis enums from token payloads.
    let reevaluated: ReturnType<typeof validateAndEvaluateProbe>;
    try {
      reevaluated = validateAndEvaluateProbe(probeRecord, attempt.response);
    } catch {
      throw new Stack408ValidationError("连续进度状态包含无效的历史作答，无法恢复检查点进度。");
    }
    const canonicalAt = canonicalIsoTimestamp(attempt.at);
    state = recordStack408ProbeAttempt(state, reevaluated.domainEval, canonicalAt);
    restoredAttempts.push({
      probeId: probeRecord.publicId,
      response: reevaluated.validatedResponse,
      at: canonicalAt,
    });
  }

  return { state, attempts: restoredAttempts };
}

function buildDiagnosticFeedback(
  kind: "trace" | "feasibility",
  evaluation: CartridgeProbeEvaluation,
  matchedHypothesisLabel: string | null,
): string {
  if (evaluation.outcome === "correct") {
    return kind === "trace"
      ? "判定通过：输出序列与最终 top 值与顺序栈标准模型（top 初值 -1，data[++top] = x，x = data[top--]）完全一致。"
      : "判定通过：出栈序列可行性结论及首个冲突位置与严格 LIFO 栈模拟完全一致。";
  }

  if (evaluation.diagnosis === "misconception" && evaluation.matchedHypothesisId) {
    switch (evaluation.matchedHypothesisId) {
      case "H_FIFO_QUEUE_CONFUSION":
        return `识别到典型误区「${matchedHypothesisLabel ?? "队列混淆"}」：你的作答按先进先出（FIFO）顺序出队了最早入栈的元素。栈遵循后进先出（LIFO），每次 pop() 只能弹出最近入栈且尚未弹出的元素。`;
      case "H_TOP_POINTER_OFF_BY_ONE":
        return kind === "trace"
          ? `识别到典型误区「${matchedHypothesisLabel ?? "top++ / ++top 混淆"}」：在 top 初值为 -1 的约定下，若误写为 data[top++] = x 会先写入旧下标再自增，导致读取到未初始化槽位或位置偏移。请按先自增 ++top 再写入 data[top]、出栈先读 data[top] 再 top-- 重新推演。`
          : `识别到典型误区「${matchedHypothesisLabel ?? "栈顶读取错位"}」：你在判断可出栈元素时错读了次顶（top - 1）位置而非当前栈顶。建议逐步列出每次入栈后的栈内元素，并只从栈顶匹配目标元素。`;
      case "H_BYPASS_LIFO_ORDER":
        return `识别到典型误区「${matchedHypothesisLabel ?? "绕过 LIFO"}」：并非包含相同元素的任意排列都可由栈生成。当晚入栈的元素先于早入栈的元素弹出时，被压在栈内的较早元素必须按逆序依次弹出，请重新定位第一个违背 LIFO 约束的 0-based 下标。`;
      default:
        return `识别到典型误区「${matchedHypothesisLabel ?? evaluation.matchedHypothesisId}」：请对照顺序栈 LIFO 与栈顶指针规则逐步复核。`;
    }
  }

  return kind === "trace"
    ? "结果暂未通过：输出序列或最终 top 与标准顺序栈推演不一致，且未落入已知典型误区模式。请按操作顺序逐一核对每次 push/pop、容量上下溢（UNDERFLOW / OVERFLOW）以及最终 top 值。"
    : "结果暂未通过：可行性结论或首个冲突下标与标准 LIFO 栈模拟不一致。请按入栈顺序逐步模拟压栈与弹栈，核对第一个无法从当前栈顶弹出的 0-based 下标。";
}

export function evaluateStack408Submission(
  rawBody: unknown,
  options: EvaluateStack408Options = {},
): Stack408EvaluateResponse {
  const signingKey = deriveStack408SigningKey(options.secret);

  const envelope = evaluateRequestEnvelopeSchema.safeParse(rawBody);
  if (!envelope.success) {
    throw new Stack408ValidationError("请求参数格式无效，请提供有效的探针标识与作答数据。");
  }

  const { probeId, response, continuityState } = envelope.data;
  const probeRecord = PUBLIC_TO_PROBE_RECORD.get(probeId);
  if (!probeRecord) {
    throw new Stack408ValidationError(`未找到指定的 408 栈探针：${probeId}`);
  }
  const { probe, publicId } = probeRecord;
  const { kind, validatedResponse, domainEval } = validateAndEvaluateProbe(probeRecord, response);

  const scope = resolveContinuityScope(options.scope);
  const now = options.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Stack408ValidationError("服务端时钟无效。");
  }
  const evaluatedAt = now.toISOString();

  const { state: priorState, attempts: priorAttempts } = verifyAndRestoreContinuityState(
    continuityState,
    scope,
    signingKey,
  );
  const nextState = recordStack408ProbeAttempt(priorState, domainEval, evaluatedAt);
  const mergedAttempts = mergeLatestAttempts(priorAttempts, {
    probeId: publicId,
    response: validatedResponse,
    at: evaluatedAt,
  });
  const signedToken = issueSignedContinuityToken(mergedAttempts, scope, evaluatedAt, signingKey);
  const summary = formatSummary(nextState);

  const matchedHypothesis = domainEval.matchedHypothesisId
    ? probe.hypotheses.find(h => h.id === domainEval.matchedHypothesisId) ?? null
    : null;
  const matchedHypothesisLabel = matchedHypothesis?.label ?? null;
  const reqKey = domainEval.requirementKey as Stack408RequirementKey;

  const evaluation: Stack408EvaluationResult = {
    probeId: publicId,
    requirementKey: reqKey,
    requirementLabel: requirementLabel(reqKey),
    outcome: domainEval.outcome,
    diagnosis: domainEval.diagnosis,
    matchedHypothesisId: domainEval.matchedHypothesisId,
    matchedHypothesisLabel,
    misconceptionLabel: domainEval.diagnosis === "misconception" ? matchedHypothesisLabel : null,
    misconceptionDescription:
      domainEval.diagnosis === "misconception" ? (matchedHypothesis?.description ?? null) : null,
    feedback: buildDiagnosticFeedback(kind, domainEval, matchedHypothesisLabel),
  };

  return {
    evaluation,
    summary,
    continuityState: signedToken,
    evaluatedAt,
    masteryNotice: STACK_408_MASTERY_NOTICE,
  };
}

export { STACK_408_CARTRIDGE_ID, STACK_408_CARTRIDGE_VERSION };
