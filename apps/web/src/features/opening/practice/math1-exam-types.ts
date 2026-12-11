import type { Math1MasteryOutcome, Math1TrapMatcher, Math1VerifierKind } from "@aistudy/domain";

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
}>;

export type Math1DiagnosticQuestion = Readonly<{
  id: string;
  sourceLabel: string;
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
  estimatedMcqScore: number;
  topicBreakdown: readonly Readonly<{
    topicId: Math1TopicId;
    titleZh: string;
    correct: number;
    total: number;
    accuracyPct: number;
  }>[];
  weakAtomIds: readonly string[];
  strongAtomIds: readonly string[];
  sprintPlan: readonly Readonly<{
    priority: number;
    atomId: string;
    titleZh: string;
    reasonZh: string;
    recommendedProblemId: string;
  }>[];
}>;

export type Math1LedgerRecord = Readonly<{
  itemId: string;
  atomId: string;
  outcome: Math1MasteryOutcome;
  usedHint: boolean;
  justifyComplete: boolean;
  updatedAt: number;
}>;
