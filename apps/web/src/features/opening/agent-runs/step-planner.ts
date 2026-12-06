import {
  agentStepInputSchema,
  agentStepKindSchema,
  hasRecordReadDemand,
  studyContextAnchorSchema,
  type AgentStepInput,
  type AgentStepKind,
  type ComposerPurpose,
  type StudyContextAnchor,
  type TutorMode,
} from "@aistudy/contracts";

export const DEFAULT_AGENT_PARENT_PREFIX = "agent-run:";

const GOAL_SUMMARY_MAX = 2000;
const CONVERSATION_TITLE_MAX = 80;

export const AI_PROCESSING_STEP_KINDS: ReadonlySet<AgentStepKind> =
  new Set<AgentStepKind>([
    "sprint_draft",
    "blind_quiz",
    "candidate_cards",
    "cited_answer",
  ]);

const SERVER_AUTHORITATIVE_STEP_INPUT_KEYS: ReadonlySet<string> = new Set([
  "goalText",
  "steerInstruction",
  "sourceIds",
  "sourceId",
  "courseId",
  "conversationId",
  "sourceTurnId",
  "parentInteractionId",
  "workspaceId",
  "userId",
  "ownerUserId",
  "runId",
  "runRevision",
  "mode",
  "contextAnchor",
]);

export type PlanAgentStepsContext = {
  goalText: string;
  steerInstruction?: string | null;
  sourceIds?: readonly string[];
  courseId?: string | null;
  conversationId: string;
  sourceTurnId: string;
  parentInteractionId?: string | null;
  mode?: TutorMode;
  contextAnchor?: StudyContextAnchor;
  purpose?: ComposerPurpose | string;
  querySystem?: boolean;
  systemQueryEnabled?: boolean;
};

type JsonSafe =
  | string
  | number
  | boolean
  | null
  | JsonSafe[]
  | { [key: string]: JsonSafe };

function toJsonSafe(value: unknown): JsonSafe | undefined {
  if (value === undefined) return undefined;
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => toJsonSafe(item))
      .filter((item): item is JsonSafe => item !== undefined);
  }
  if (typeof value === "object") {
    const out: Record<string, JsonSafe> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const sanitized = toJsonSafe(v);
      if (sanitized !== undefined) {
        out[k] = sanitized;
      }
    }
    return out;
  }
  return undefined;
}

export function stripUndefinedJsonObject(
  input: Record<string, unknown>,
): Record<string, JsonSafe> {
  const sanitized = toJsonSafe(input);
  return sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)
    ? sanitized
    : {};
}

function sanitizeCallerStepExtra(
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  if (!extra) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extra)) {
    if (!SERVER_AUTHORITATIVE_STEP_INPUT_KEYS.has(key)) {
      out[key] = value;
    }
  }
  return out;
}

export function defaultAgentParentInteractionId(sourceTurnId: string): string {
  return `${DEFAULT_AGENT_PARENT_PREFIX}${sourceTurnId}`;
}

export function clipAgentGoalSummary(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= GOAL_SUMMARY_MAX) return trimmed;
  return trimmed.slice(0, GOAL_SUMMARY_MAX).trim();
}

export function deriveAgentConversationTitle(text: string): string {
  const collapsed = text.replace(/\s+/gu, " ").trim();
  if (!collapsed) return "超级智能体学习任务";
  return collapsed.length <= CONVERSATION_TITLE_MAX
    ? collapsed
    : collapsed.slice(0, CONVERSATION_TITLE_MAX).trim();
}

export function requiresAiProcessingSources(
  steps: readonly Pick<AgentStepInput, "stepKind">[],
): boolean {
  return steps.some((step) => AI_PROCESSING_STEP_KINDS.has(step.stepKind));
}

export function requiresModelReadiness(
  steps: readonly Pick<AgentStepInput, "stepKind">[],
): boolean {
  return steps.some((step) => step.stepKind !== "system_query");
}

export function buildAgentStepInputPayload(
  context: PlanAgentStepsContext,
  extra?: Record<string, unknown>,
): Record<string, JsonSafe> {
  const parentInteractionId =
    context.parentInteractionId?.trim() ||
    defaultAgentParentInteractionId(context.sourceTurnId);
  const uniqueSources = [...new Set(context.sourceIds ?? [])];
  const steer = context.steerInstruction?.trim() || null;
  const sanitizedExtra = sanitizeCallerStepExtra(extra);

  let resolvedAnchor = context.contextAnchor;
  if (!resolvedAnchor && extra?.contextAnchor !== undefined) {
    const parsedStepAnchor = studyContextAnchorSchema.safeParse(
      extra.contextAnchor,
    );
    if (parsedStepAnchor.success) {
      resolvedAnchor = {
        ...parsedStepAnchor.data,
        ...(context.courseId !== undefined
          ? { courseId: context.courseId }
          : {}),
      };
    }
  }

  return stripUndefinedJsonObject({
    ...sanitizedExtra,
    goalText: context.goalText.trim(),
    steerInstruction: steer,
    sourceIds: uniqueSources,
    courseId: context.courseId ?? null,
    conversationId: context.conversationId,
    sourceTurnId: context.sourceTurnId,
    parentInteractionId,
    ...(context.mode ? { mode: context.mode } : {}),
    ...(resolvedAnchor ? { contextAnchor: resolvedAnchor } : {}),
  });
}

export function normalizeExplicitAgentSteps(
  steps: readonly AgentStepInput[],
  context: PlanAgentStepsContext,
): AgentStepInput[] {
  return steps.map((step) =>
    agentStepInputSchema.parse({
      stepKey: step.stepKey.trim(),
      stepKind: step.stepKind,
      title: step.title.trim(),
      stepInput: buildAgentStepInputPayload(context, step.stepInput),
    }),
  );
}

const CLAUSE_SPLIT = /[，,。.!！?？;；\n]+/u;
const NEGATED_CLAUSE =
  /^(?:请|麻烦|先|暂时|这里|本次)?\s*(?:不要|别|不需要|不用|不必|无需|不想|取消|跳过|省去|do\s+not\b|don['’]?t\b|no\b|skip\b|without\b)/iu;
const EXCLUSIVE_STEER =
  /(?:改成|改为|换成|替换成|只(?:要|做|看|出|查|生成|保留|整理)|仅(?:要|做|看|出|查|生成|保留)?|\bswitch\s+to\b|\binstead\b|\bonly\b)/iu;

const SPRINT_PATTERN =
  /(?:冲刺|备考计划|复习计划|考前计划|学习计划|备考方案|复习安排|\bsprint\b|\bexam\s+plan\b|\bstudy\s+plan\b|\brevision\s+plan\b)/iu;
const BLIND_QUIZ_PATTERN =
  /(?:盲测|出题|出自测|出几道|出一套|出一份题|自测|小测|测验|考考我|练几道题|\bblind\s*quiz\b|\bquiz\b|\btest\s+me\b|\bself[-\s]?test\b)/iu;
const CANDIDATE_CARDS_PATTERN =
  /(?:闪卡|记忆卡|复习卡|知识卡|抽认卡|(?:生成|提炼|整理|制作|做|建).{0,10}卡片|卡片(?:整理|生成|提炼)|\bflash\s*cards?\b|\bcards?\b)/iu;
const SYSTEM_QUERY_PATTERN =
  /(?:学习进度|当前进度|完成进度|复习进度|课程进度|待复习|到期复习|今日安排|今天安排|今日任务|今天任务|今日日程|我的日程|掌握情况|薄弱点统计|\bdue\s+reviews?\b|\bstudy\s+progress\b|\bcurrent\s+status\b|\bprogress\s+status\b|\bmy\s+schedule\b|\btoday['’]?s\s+schedule\b)/iu;
const CITED_ANSWER_PATTERN =
  /(?:讲解|解释|精读|阅读|总结|梳理|分析|概括|解读|回答|解答|什么意思|为什么|如何理解|怎么理解|重点概念|核心观点|根据资料|结合资料|原文|哪一?页|\bexplain\b|\bsummarize\b|\bsummary\b|\bread\b|\bcite\b|\bwhat\s+is\b|\bwhy\b|\bhow\s+does\b)/iu;

function splitClauses(raw: string): { positive: string[]; negated: string[] } {
  const normalized = raw.normalize("NFKC").trim();
  if (!normalized) return { positive: [], negated: [] };
  const positive: string[] = [];
  const negated: string[] = [];
  for (const part of normalized.split(CLAUSE_SPLIT)) {
    const clause = part.trim();
    if (!clause) continue;
    if (NEGATED_CLAUSE.test(clause)) {
      negated.push(clause);
    } else {
      positive.push(clause);
    }
  }
  return { positive, negated };
}

function matchExplicitKinds(text: string): Set<AgentStepKind> {
  const kinds = new Set<AgentStepKind>();
  if (!text) return kinds;

  const hasSprint = SPRINT_PATTERN.test(text);
  // Strip sprint/plan phrases before checking generic record-read demand so
  // "生成复习计划" maps to sprint_draft instead of system_query unless status is also asked.
  const withoutSprintPhrases = text.replace(
    /(?:制定|规划|安排|生成|整理|创建|做).{0,12}(?:冲刺计划|备考计划|复习计划|学习计划)/gu,
    " ",
  );

  if (
    SYSTEM_QUERY_PATTERN.test(text) ||
    hasRecordReadDemand(withoutSprintPhrases)
  ) {
    kinds.add("system_query");
  }
  if (hasSprint) {
    kinds.add("sprint_draft");
  }
  if (BLIND_QUIZ_PATTERN.test(text)) {
    kinds.add("blind_quiz");
  }
  if (CANDIDATE_CARDS_PATTERN.test(text)) {
    kinds.add("candidate_cards");
  }
  if (CITED_ANSWER_PATTERN.test(text)) {
    kinds.add("cited_answer");
  }
  return kinds;
}

const STEP_CATALOG: ReadonlyArray<{
  kind: AgentStepKind;
  stepKey: string;
  title: string;
}> = [
  {
    kind: "system_query",
    stepKey: "system-query",
    title: "查看当前学习进度与日程",
  },
  {
    kind: "sprint_draft",
    stepKey: "sprint-draft",
    title: "整理备考冲刺计划",
  },
  {
    kind: "blind_quiz",
    stepKey: "blind-quiz",
    title: "生成盲测练习题",
  },
  {
    kind: "candidate_cards",
    stepKey: "candidate-cards",
    title: "提炼复习记忆卡",
  },
  {
    kind: "cited_answer",
    stepKey: "cited-answer",
    title: "结合资料梳理核心解答",
  },
];

export function planAgentSteps(context: PlanAgentStepsContext): AgentStepInput[] {
  const goalClauses = splitClauses(context.goalText);
  const steerRaw = context.steerInstruction?.trim() ?? "";
  const steerClauses = splitClauses(steerRaw);

  const goalKinds = matchExplicitKinds(goalClauses.positive.join("，"));
  const steerKinds = matchExplicitKinds(steerClauses.positive.join("，"));
  const negatedKinds = matchExplicitKinds(
    [...goalClauses.negated, ...steerClauses.negated].join("，"),
  );

  let selectedKinds: Set<AgentStepKind>;
  if (steerRaw && EXCLUSIVE_STEER.test(steerRaw) && steerKinds.size > 0) {
    selectedKinds = new Set(steerKinds);
  } else {
    selectedKinds = new Set([...goalKinds, ...steerKinds]);
    for (const removed of negatedKinds) {
      if (!steerKinds.has(removed)) {
        selectedKinds.delete(removed);
      }
    }
  }

  const explicitSystemQuery =
    context.querySystem === true ||
    context.purpose === "query" ||
    context.purpose === "explain_state";
  const suppressSystemQuery =
    context.querySystem === false ||
    context.purpose === "teach" ||
    context.purpose === "plan" ||
    context.contextAnchor?.purpose === "exam_help";

  if (context.purpose === "plan") {
    selectedKinds.add("sprint_draft");
  }
  if (explicitSystemQuery) {
    selectedKinds.add("system_query");
  } else if (suppressSystemQuery) {
    selectedKinds.delete("system_query");
  }

  if (selectedKinds.size === 0) {
    selectedKinds.add("cited_answer");
  }

  const sharedInput = buildAgentStepInputPayload(context);
  return STEP_CATALOG.filter((entry) => selectedKinds.has(entry.kind)).map(
    (entry) =>
      agentStepInputSchema.parse({
        stepKey: entry.stepKey,
        stepKind: entry.kind,
        title: entry.title,
        stepInput: sharedInput,
      }),
  );
}

export type LlmStepPlanRequest = {
  goalText: string;
  steerInstruction: string | null;
  hasSources: boolean;
  courseId: string | null;
  systemQueryEnabled: boolean;
};

export type LlmStepKindPlanner = (
  request: LlmStepPlanRequest,
) => Promise<readonly AgentStepKind[] | null>;

/**
 * Parses a strict AgentStepKind[] from an LLM tool-planning response.
 * Accepts either a raw JSON array (`["blind_quiz","cited_answer"]`) or `{ "steps": [...] }`.
 */
export function parseLlmPlannedKinds(rawText: string): AgentStepKind[] | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(trimmed)?.[1]?.trim() ?? trimmed;
  const jsonStart = fenced.search(/[[{]/u);
  if (jsonStart < 0) return null;
  const candidate = fenced.slice(jsonStart);
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && "steps" in parsed && Array.isArray((parsed as { steps: unknown }).steps)
      ? (parsed as { steps: unknown[] }).steps
      : null;
  if (!rawList || rawList.length === 0) return null;

  const valid: AgentStepKind[] = [];
  for (const item of rawList) {
    const check = agentStepKindSchema.safeParse(item);
    if (check.success && !valid.includes(check.data)) {
      valid.push(check.data);
    }
  }
  return valid.length > 0 ? valid : null;
}

/**
 * LLM-first step planner with strict server policy enforcement and fast deterministic fallback.
 * Replaces regex-only brittle routing while preserving every privacy/feature-switch invariant.
 */
export async function planAgentStepsWithLlm(
  context: PlanAgentStepsContext,
  planner?: LlmStepKindPlanner,
  preplannedKinds?: readonly AgentStepKind[],
): Promise<AgentStepInput[]> {
  const explicitSystemQuery =
    context.querySystem === true ||
    context.purpose === "query" ||
    context.purpose === "explain_state";
  const suppressSystemQuery =
    context.querySystem === false ||
    context.systemQueryEnabled === false ||
    context.purpose === "teach" ||
    context.purpose === "plan" ||
    context.contextAnchor?.purpose === "exam_help";

  const deterministicSteps = planAgentSteps(context);
  // Resolve explicit pure system_query deterministically before consulting LLM output so
  // read-only progress queries never pull in cited_answer or fail SOURCE_EXCLUDED.
  if (
    explicitSystemQuery &&
    !suppressSystemQuery &&
    deterministicSteps.length === 1 &&
    deterministicSteps[0]?.stepKind === "system_query"
  ) {
    return deterministicSteps;
  }

  let llmKinds: readonly AgentStepKind[] | null =
    preplannedKinds && preplannedKinds.length > 0 ? preplannedKinds : null;

  if (!llmKinds && planner) {
    try {
      llmKinds = await planner({
        goalText: context.goalText.trim(),
        steerInstruction: context.steerInstruction?.trim() || null,
        hasSources: (context.sourceIds?.length ?? 0) > 0,
        courseId: context.courseId ?? null,
        systemQueryEnabled: context.systemQueryEnabled !== false,
      });
    } catch {
      llmKinds = null;
    }
  }

  if (!llmKinds || llmKinds.length === 0) {
    return deterministicSteps;
  }

  const goalClauses = splitClauses(context.goalText);
  const steerRaw = context.steerInstruction?.trim() ?? "";
  const steerClauses = splitClauses(steerRaw);
  const steerKinds = matchExplicitKinds(steerClauses.positive.join("，"));
  const negatedKinds = matchExplicitKinds(
    [...goalClauses.negated, ...steerClauses.negated].join("，"),
  );

  let selectedKinds = new Set<AgentStepKind>();
  for (const kind of llmKinds) {
    const check = agentStepKindSchema.safeParse(kind);
    if (check.success) selectedKinds.add(check.data);
  }

  if (steerRaw && EXCLUSIVE_STEER.test(steerRaw) && steerKinds.size > 0) {
    selectedKinds = new Set(steerKinds);
  } else {
    for (const removed of negatedKinds) {
      if (!steerKinds.has(removed)) {
        selectedKinds.delete(removed);
      }
    }
  }

  if (context.purpose === "plan") {
    selectedKinds.add("sprint_draft");
  }
  if (explicitSystemQuery && context.systemQueryEnabled !== false) {
    selectedKinds.add("system_query");
  } else if (suppressSystemQuery) {
    selectedKinds.delete("system_query");
  }

  if (selectedKinds.size === 0) {
    return deterministicSteps;
  }

  const sharedInput = buildAgentStepInputPayload(context);
  return STEP_CATALOG.filter((entry) => selectedKinds.has(entry.kind)).map(
    (entry) =>
      agentStepInputSchema.parse({
        stepKey: entry.stepKey,
        stepKind: entry.kind,
        title: entry.title,
        stepInput: sharedInput,
      }),
  );
}
