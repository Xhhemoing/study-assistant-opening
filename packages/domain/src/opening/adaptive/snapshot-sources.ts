import type { CourseGoal, LearningActivityKind, TaskItem, TeachingLearnerFocus } from "@aistudy/contracts";
import type { EvidenceEligibilityValue } from "../evidence-eligibility";
import type { Assistance, SkillStatus } from "./types";
import type { RemediationCycleSummary } from "../remediation-cycle";
import type { DrilldownStateSnapshot, SkillPlacementRoute } from "../../diagnostic-placement";
import type { ConfidenceRouteDecision, MurphyBrierReceipt, PreAnswerConfidence } from "../../metacognition/types";

/** Outcome of reading one data source. "unavailable" is a failure and never means "empty". */
export type SnapshotDataStatus = "available" | "not_configured" | "unavailable";

/**
 * One effective observation head (revised and retracted rows already excluded),
 * judged by evaluateEvidenceEligibility. `verifiedCorrect: "no"` is valid negative
 * evidence; only `"unknown"` means the result could not be confirmed.
 */
export type SnapshotObservation = {
  id: string;
  skillLabel: string;
  requirementKey?: string | null;
  itemVersionId?: string | null;
  /** Original attempt time (ISO); a revision keeps the attempt's time. */
  attemptedAt: string;
  /** Explicit server submission timestamp (ISO); never falls back to occurredAt. */
  submittedAt?: string | null;
  /** Time this head was recorded, when available. */
  recordedAt?: string | null;
  assistance: Assistance;
  verifiedCorrect: EvidenceEligibilityValue;
  independentAttempt: EvidenceEligibilityValue;
  /** Missing historical qualification never means current evidence. */
  usableForCurrentVersion?: EvidenceEligibilityValue;
  problemId: string | null;
  errors?: TeachingLearnerFocus["recentErrors"];
  /** Trusted pre-answer and item lineage facts. Absence must not imply confirmation. */
  familyKey?: string | null;
  preAnswerConfidence?: PreAnswerConfidence;
  hasValidIntermediateSteps?: boolean;
  isFirstSubmission?: boolean;
  isMultiDraft?: boolean;
};

export type MetacognitiveConfidenceContext = {
  /** Pre-answer confidence attached to the selected skill's effective observation IDs. */
  byObservationId: ReadonlyMap<string, Pick<SnapshotObservation,
    "preAnswerConfidence" | "hasValidIntermediateSteps" | "isFirstSubmission" | "isMultiDraft">>;
};

/** One summarizeObservations row over the course's full evidence (not the HTTP projection). */
export type SnapshotSkillSummary = {
  skillLabel: string;
  requirementKey?: string | null;
  status: SkillStatus;
  lastObservedAt: string | null;
};

export type SnapshotKnowledgeNode = {
  id: string;
  title: string;
  prerequisiteIds: readonly string[];
};

export type SnapshotCourseSource = {
  courseId: string;
  title: string;
  goal: CourseGoal | null;
  /** At least one course material is parsed and usable for questions. */
  hasUsableMaterials: boolean;
  /** When not "available", the course stays in the snapshot with no skills or next skills. */
  evidenceStatus: SnapshotDataStatus;
  /** May hold several rows for one skill label (one per requirement). */
  summaries: readonly SnapshotSkillSummary[];
  /** Any order. */
  observations: readonly SnapshotObservation[];
  /** In study (outline) order. */
  knowledgeNodes: readonly SnapshotKnowledgeNode[];
};

/** A stored task with the fields TaskItem does not expose. */
export type SnapshotTaskRow = {
  /** Planner suggestions use `planner:<date>:<identity>` (see suggestionKey). */
  clientKey: string | null;
  status: TaskItem["status"];
  closeSource?: "learner" | "system";
  minutes: number;
  courseId: string | null;
  /** Stored display label lets legacy suggestion keys match whitespace/case aliases. */
  skillLabel?: string | null;
  requirementKey?: string | null;
  /** Local YYYY-MM-DD on which the task became done or skipped; null while pending. */
  closedLocalDate: string | null;
};

/**
 * Everything the server reads for one local day, before assembly into a LearnerSnapshot.
 * Courses are the workspace's unarchived courses; scope is resolved by the caller.
 */
export type LearnerSnapshotSources = {
  /** Local YYYY-MM-DD being planned. */
  date: string;
  timeZone: string;
  courses: readonly SnapshotCourseSource[];
  tasks: readonly SnapshotTaskRow[];
  dueCardCount: number;
};

export type NextStepReasonCode =
  | "due_retest"
  | "remediation_limit"
  | "requested_consolidate"
  | "self_check_continue"
  | "requested_full"
  | "no_evidence"
  | "unverified_only"
  | "verified_incorrect"
  | "repeated_assisted_error"
  | "assisted_success"
  | "assistance_dependent"
  | "independent"
  | "correct_needs_independent_check"
  | "needs_check";

export type LearningPhase = "explore" | "new_learning" | "consolidate" | "maintain";
export type LearningPhaseSource = "automatic" | "explicit";

export type NextLearningStepInput = {
  /** Planning status of the skill from the assembled snapshot. */
  status: SkillStatus;
  /** Effective heads for this skill, newest first. */
  observations: readonly SnapshotObservation[];
  /** The learner explicitly asked for a full explanation in this activity. */
  wantsFullExplanation: boolean;
  /** Optional phase controls are additive and keep legacy callers unchanged. */
  learningPhase?: LearningPhase;
  phaseSource?: LearningPhaseSource;
  dueRetest?: boolean;
  /** Trusted repository projection, never client/model supplied. */
  remediationCycles?: RemediationCycleSummary;
  placementRoute?: SkillPlacementRoute;
  drilldownSnapshot?: DrilldownStateSnapshot;
  metacognitiveConfidence?: MetacognitiveConfidenceContext;
};

export type NextLearningStep = {
  activityKind: LearningActivityKind;
  /** The verified-incorrect attempt to explain against; null when there is none. */
  focusObservationId: string | null;
  reasonCode: NextStepReasonCode;
  phase?: LearningPhase;
  phaseSource?: LearningPhaseSource;
  placementRoute?: SkillPlacementRoute["route"];
  holdoutVerificationRequired?: boolean;
  metacognitiveRoute?: ConfidenceRouteDecision["route"];
  allowMasteryAdvance?: ConfidenceRouteDecision["allowMasteryAdvance"];
  productiveFailureRecognized?: ConfidenceRouteDecision["productiveFailureRecognized"];
  effectiveFrustrationStreak?: ConfidenceRouteDecision["effectiveFrustrationStreak"];
  pedagogicalDirective?: ConfidenceRouteDecision["directive"];
  murphyBrier?: MurphyBrierReceipt;
  /** Present only when expertise-reversal withdrawal (PUSH_LIMIT >= 5 & >80%) is active. */
  scaffoldMode?: "push_limit";
};
