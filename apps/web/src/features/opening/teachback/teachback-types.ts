import { z } from "zod";

export const TEACHBACK_SKILL_LABEL = "讲给我听 · 二分查找边界更新";
export const DEFAULT_TEACHBACK_REQUIREMENT_KEY = "closed-interval-binary-search";

export type TeachbackVerdict =
  | "full_rebuttal_verified"
  | "symptom_step_trapped"
  | "right_step_wrong_repair"
  | "missed_flaw";

export type TeachbackAssistance = "independent" | "hinted";

export type TeachbackDerivationStep = {
  readonly stepId: string;
  readonly text: string;
};

export type TeachbackChoice = {
  readonly id: string;
  readonly text: string;
};

export type TeachbackChallengeView = {
  readonly version: string;
  readonly challengeId: string;
  readonly prompt: string;
  readonly steps: readonly TeachbackDerivationStep[];
  readonly repairs: readonly TeachbackChoice[];
  readonly invariantRules: readonly TeachbackChoice[];
};

export type TeachbackFeedback = {
  verdictLabel: string;
  summary: string;
  nextHint: string;
};

export type TeachbackDiagnosisSubmissionPayload = {
  challengeId: string;
  stepId?: string;
  stepIndex?: number;
  selectedRepairId: string;
  invariantRuleId: string;
};

export type TeachbackDiagnosisRecord = {
  version: string;
  challengeId: string;
  submission: TeachbackDiagnosisSubmissionPayload;
  evaluatedAt: string;
  verdict: TeachbackVerdict;
};

export type TeachbackLatestDiagnosis = {
  observationId: string;
  result: TeachbackDiagnosisRecord;
  feedback: TeachbackFeedback;
  assistance: TeachbackAssistance;
};

export type TeachbackLaunchResponse = {
  courseId: string;
  courseTitle: string;
  challenge: TeachbackChallengeView;
  latestDiagnosis?: TeachbackLatestDiagnosis | null;
};

export type TeachbackDiagnosisEvidence = {
  observationId: string;
  assistance: TeachbackAssistance;
  requirementKey: string;
  masteryEstablished: false;
};

export type TeachbackDiagnosisResponse = {
  result: TeachbackDiagnosisRecord;
  feedback: TeachbackFeedback;
  evidence: TeachbackDiagnosisEvidence;
};

export type TeachbackConflictErrorBody = {
  code: "ACTIVE_RETEST_WINDOW_CONFLICT";
  message: string;
  retryAfter: number | null;
};

export function normalizeRequirementKey(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function extractRequirementKeyFromBody(body: unknown): string | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const raw = (body as Record<string, unknown>).requirementKey;
  return typeof raw === "string" ? normalizeRequirementKey(raw) : null;
}

export const teachbackSubmitRequestSchema = z
  .object({
    challengeId: z.string().trim().min(1),
    stepId: z.string().trim().min(1).optional(),
    stepIndex: z.number().int().min(0).optional(),
    selectedRepairId: z.string().trim().min(1),
    invariantRuleId: z.string().trim().min(1),
    requirementKey: z.union([z.string(), z.null()]).optional(),
    clientKey: z.string().trim().min(8).max(200).optional(),
    nodeId: z.string().uuid().optional(),
  })
  .refine((data) => data.stepId !== undefined || data.stepIndex !== undefined, {
    message: "必须指定出错步骤（stepId 或 stepIndex）。",
    path: ["stepId"],
  });

export type TeachbackSubmitRequest = z.infer<typeof teachbackSubmitRequestSchema>;

const TEACHBACK_FEEDBACK_BY_VERDICT: Record<TeachbackVerdict, TeachbackFeedback> = {
  full_rebuttal_verified: {
    verdictLabel: "完整反驳已确认",
    summary: "你准确定位了第一次出错的推导步骤，并给出了匹配的修复方法与成立理由。",
    nextHint: "本次诊断记录为讲解与纠错表达证据，不直接替代延迟复测的掌握度评估；你可以继续复盘其他步骤或返回课程学习。",
  },
  symptom_step_trapped: {
    verdictLabel: "停留在后续症状步骤",
    summary: "你选中的是后续出现症状的步骤。再往前看，哪一次更新使候选区间停止缩小？",
    nextHint: "沿推导顺序往前追溯一步，找出第一次让搜索区间停滞不前的更新动作。",
  },
  right_step_wrong_repair: {
    verdictLabel: "找对出错步，修复或理由不匹配",
    summary: "你准确指出了第一次出错的步骤，但所选的修复方法与成立理由还没有成对支撑该修复。",
    nextHint: "对照成立条件再检视一次：未命中比较后应怎样更新边界，才能保证目标不丢失且区间严格缩小？",
  },
  missed_flaw: {
    verdictLabel: "尚未命中出错步骤",
    summary: "你选中的步骤本身尚未引入首次推导错误，真正的问题出现在更新候选范围的环节。",
    nextHint: "把数组 [2, 5] 和目标值 5 逐行代入每一步，观察区间 [lo, hi] 与中点 mid 是在哪一步停止推进的。",
  },
};

export function buildTeachbackFeedback(verdict: TeachbackVerdict): TeachbackFeedback {
  return { ...TEACHBACK_FEEDBACK_BY_VERDICT[verdict] };
}
