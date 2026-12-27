import type { Math1TrapMatcher, Math1VerifierKind } from "@aistudy/domain";
import { z } from "zod";

export type Math1TopicId = "topic1_calc" | "topic2_lebesgue" | "topic3_vector";

export type Math1FourAngles = Readonly<{
  intuition: string;
  formal: string;
  mistake: string;
  examStrategy: string;
}>;

export type Math1KnowledgeAtom = Readonly<{
  id: string;
  unit: string;
  topicId: Math1TopicId;
  topicLabel: string;
  titleZh: string;
  titleEn: string;
  examWeight: "critical" | "high" | "core";
  examPointsHint: string;
  prerequisites: readonly string[];
  coreFormula: string;
  theoremStatementEn: string;
  hypothesesChecklist: readonly string[];
  commonTraps: readonly string[];
  fourAngles: Math1FourAngles;
  linkedProblemIds: readonly string[];
  linkedSubpartIds: readonly string[];
}>;

export type Math1DiagnosticQuestion = Readonly<{
  id: string;
  sourceLabel: string;
  official: boolean;
  distractors: Readonly<Partial<Record<"a" | "b" | "c" | "d", string>>>;
  topicId: Math1TopicId;
  atomId: string;
  promptEn: string;
  promptZh: string;
  options: readonly Readonly<{ key: "a" | "b" | "c" | "d"; text: string }>[];
  correctOption: "a" | "b" | "c" | "d";
  explanationZh: string;
  trapNote: string;
}>;

export type Math1Subpart = Readonly<{
  id: string;
  label: string;
  points: number;
  atomId: string;
  promptEn: string;
  promptZh: string;
  justifyChecklist: readonly Readonly<{ id: string; textEn: string; textZh: string }>[];
  l1Hint: string;
  l2Hint: string;
  l3Hint: string;
  fullSolutionEn: string;
  fullSolutionZh: string;
  verifierKind: Math1VerifierKind;
  expectedAnswerExpr: string;
  expectedNumeric?: number;
  acceptedEquivalents?: readonly string[];
  requireUnitVector?: boolean;
  commonTraps?: readonly Math1TrapMatcher[];
  inputPlaceholder: string;
  trapNote: string;
}>;

export type Math1MockProblem = Readonly<{
  id: string;
  numberLabel: string;
  titleEn: string;
  titleZh: string;
  topicId: Math1TopicId;
  atomId: string;
  totalPoints: number;
  stemEn: string;
  stemZh: string;
  subparts: readonly Math1Subpart[];
}>;

export type Math1VariantProblem = Readonly<{
  id: string;
  parentProblemId: string;
  linkedAtomId: string;
  topicId: Math1TopicId;
  difficulty: "core" | "challenge";
  titleZh: string;
  twistNote: string;
  promptEn: string;
  promptZh: string;
  justifyChecklist: readonly Readonly<{ id: string; textEn: string; textZh: string }>[];
  l1Hint: string;
  l2Hint: string;
  l3Hint: string;
  fullSolutionEn: string;
  fullSolutionZh: string;
  verifierKind: Math1VerifierKind;
  expectedAnswerExpr: string;
  expectedNumeric?: number;
  acceptedEquivalents?: readonly string[];
  requireUnitVector?: boolean;
  commonTraps?: readonly Math1TrapMatcher[];
  inputPlaceholder: string;
}>;

export type Math1TheoremCard = Readonly<{
  id: string;
  atomId: string;
  unit: string;
  nameEn: string;
  nameZh: string;
  statementEn: string;
  hypotheses: readonly string[];
  memoryHookZh: string;
  examUsageZh: string;
}>;

export type Math1CurriculumPayload = Readonly<{
  courseTitleEn: string;
  courseTitleZh: string;
  examRuleWarningZh: string;
  topics: readonly Readonly<{
    id: Math1TopicId;
    units: string;
    titleEn: string;
    titleZh: string;
    mcqWeight: number;
    problemWeight: number;
  }>[];
  atoms: readonly Math1KnowledgeAtom[];
  diagnosticQuestions: readonly Math1DiagnosticQuestion[];
  mockProblems: readonly Math1MockProblem[];
  variantProblems: readonly Math1VariantProblem[];
  theoremVault: readonly Math1TheoremCard[];
}>;

export type Math1DiagnosticReport = Readonly<{
  totalQuestions: number;
  correctCount: number;
  answeredCount: number;
  mcqAnswered: number;
  mcqCorrect: number;
  estimatedMcqScore: number;
  extraCorrect: number;
  topicBreakdown: readonly Readonly<{
    topicId: Math1TopicId;
    titleZh: string;
    correct: number;
    total: number;
    accuracyPct: number;
  }>[];
  weakAtomIds: readonly string[];
  strongAtomIds: readonly string[];
  untestedAtomIds: readonly string[];
  sprintPlan: readonly Readonly<{
    priority: number;
    atomId: string;
    titleZh: string;
    reasonZh: string;
    target?: Math1PracticeTarget;
  }>[];
}>;

export type Math1PracticeTarget =
  | { problemId: string; subpartId: string }
  | { variantId: string };

const ledgerRecordSchema = z.object({
  itemId: z.string().min(1).max(48),
  atomId: z.string().min(1).max(48),
  outcome: z.enum(["solid", "hollow", "retry"]),
  capability: z.enum(["step_verified", "final_only", "ai_review_pending", "self_check_only"]).optional(),
  mathCorrect: z.boolean().optional(),
  usedHint: z.boolean(),
  justifyComplete: z.boolean(),
  updatedAt: z.number().finite(),
  firstResult: z.enum(["wrong", "assisted", "calculated", "self_check"]).optional(),
  firstSubmittedAt: z.number().finite().optional(),
  submissions: z.number().int().positive().optional(),
  attemptStartedAt: z.number().finite().optional(),
  lastError: z.string().max(400).optional(),
});

const attemptEventSchema = z.object({
  itemId: z.string().min(1).max(48),
  atomId: z.string().min(1).max(48),
  mathCorrect: z.boolean(),
  justifyComplete: z.boolean(),
  usedHint: z.boolean(),
  masteryOutcome: z.enum(["solid", "hollow", "retry"]),
  timestamp: z.number().finite(),
});

const choices = z.record(z.string().max(32), z.enum(["a", "b", "c", "d"]));
const draftSchema = z.object({
  answer: z.string().max(8000),
  reasoning: z.string().max(400).optional(),
  checked: z.array(z.string().max(48)).max(20),
  assisted: z.boolean(),
  verifiedAt: z.number().finite().optional(),
  updatedAt: z.number().finite(),
});

const lessonSchema = z.object({
  steps: z.number().int().min(1).max(30),
  furthest: z.number().int().min(1).max(30),
  first: z.enum(["a", "b", "c"]).optional(),
  picked: z.enum(["a", "b", "c"]).optional(),
  firstAt: z.number().finite().optional(),
  updatedAt: z.number().finite(),
});
export type Math1LessonProgress = z.infer<typeof lessonSchema>;

export const math1PersistedStateSchema = z.object({
  version: z.literal(1),
  diagnosticAnswers: choices,
  diagnosticSubmitted: z.boolean(),
  firstAnswers: choices.optional(),
  firstAnswerAt: z.record(z.string().max(32), z.number().finite()).optional(),
  submittedPaper: z.object({ answers: choices, submittedAt: z.number().finite() }).optional(),
  practiceItemId: z.string().max(32).optional(),
  drafts: z.record(z.string().max(32), draftSchema).optional(),
  ledger: z.record(z.string().max(48), ledgerRecordSchema),
  activeTab: z.enum(["diagnostic", "knowledge", "learn", "practice", "theorems"]),
  activeAtomId: z.string().min(1).max(48),
  activeProblemId: z.string().min(1).max(48),
  memorizedTheoremIds: z.array(z.string().max(48)).max(64),
  completedLessonIds: z.array(z.string().max(48)).max(64),
  lessons: z.record(z.string().max(32), lessonSchema).optional(),
  attemptEvents: z.array(attemptEventSchema).max(60),
  theoremPeekCount: z.number().int().min(0).max(100_000),
  pinTheoremDrawer: z.boolean(),
  disabledOptRules: z.array(z.string().max(64)).max(64),
  updatedAt: z.number().finite().optional(),
});

export type Math1Draft = z.infer<typeof draftSchema>;
export type Math1LedgerRecord = Readonly<z.infer<typeof ledgerRecordSchema> & {
  // Derived for practice planning only, never persisted as evidence.
  coveredByReview?: boolean;
}>;
export type Math1SprintPersistedState = z.infer<typeof math1PersistedStateSchema>;

const atomId = z.string().regex(/^A(0[1-9]|1[0-2])$/);
export const math1ReviewSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("schedule"), atomIds: z.array(atomId).max(12),
    latestMiss: z.record(atomId, z.number().finite()).optional(),
  }).strict(),
  z.object({ type: z.literal("begin"), atomId }).strict(),
  z.object({ type: z.literal("warmup"), atomId }).strict(),
  z.object({ type: z.literal("abandon"), atomId, attemptId: z.string().max(48) }).strict(),
  z.object({
    type: z.literal("answer"), atomId, attemptId: z.string().max(48),
    value: z.string().max(120), choice: z.number().int().min(0).max(2),
  }).strict(),
]);
export type Math1ReviewRequest = z.infer<typeof math1ReviewSchema>;
export type Math1ReviewReply = {
  now: number;
  reviews: {
    atomId: string;
    dueAt: number | null;
    updatedAt: number;
    warmup?: "ready" | "passed" | "retry";
    longTermMastered?: boolean;
    lastPassedAt?: number;
    sprintPassed?: boolean;
  }[];
  question?: { atomId: string; attemptId: string; prompt: string; choices: string[]; warmup?: boolean };
  result?: { passed: boolean; explanation: string; warmup: boolean; calculation: boolean; concept: boolean };
  error?: string;
};
