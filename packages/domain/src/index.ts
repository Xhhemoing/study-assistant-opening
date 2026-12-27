/**
 * Pure domain package — no UI/DB/Redis imports.
 * Workspace smoke symbol used by monorepo quality gates.
 */
export const PLATFORM_NAME = "AIstudy" as const;
export * from "./opening/current-learning-activity";
export { compareCourseQuestionIdentity, type ResolvedCourseQuestion, type CourseQuestionComparison } from "./opening/course-question-identity";

export type SummaryBand = "stable" | "usable" | "weak" | "untested";

export function isSummaryBand(value: string): value is SummaryBand {
  return (
    value === "stable" ||
    value === "usable" ||
    value === "weak" ||
    value === "untested"
  );
}

export { SRS_VERSION, createInitialState, scheduleReview, migrateReviewHistory } from "./srs/scheduler";
export {
  buildReviewQueue,
  isCardEligibleForMode,
  reviewEligibilityForMode,
  type ReviewEligibility,
  type ReviewQueueItem,
} from "./srs/eligibility";
export {
  ASSESSMENT_VERSION,
  ASSESSMENT_MODEL_VERSION,
  deriveStatus,
  reviewGradeToEvidence,
  type AssessmentOptions,
  type AssessmentSlice,
  type EvidenceEvent,
  type EvidenceSource,
  type StatusCorrection,
} from "./assessment/status";
export { evidenceFromLearningEvent, correctionFromLearningEvent } from "./assessment/from-events";
export { disabledSlicesFromWeights } from "./assessment/slices";
export {
  PLANNER_VERSION,
  buildTodayPlan,
  type PlannerInput,
  type PlannerPointInput,
  type PlannerGoalInput,
} from "./planning/planner";
export { applyPlanOption, needsOptionChoice } from "./planning/choice";
export { availableTimeSlots } from "./opening/planning-time";
export { assembleLearningAgenda, type LearningAgendaAssemblyInput } from "./opening/learning-agenda";
export {
  carryOverTaskIds,
  planDay,
  taskNotBeforeAt,
  type DayPlanResult,
  type PlanDayOptions,
  type PreferredTaskOrder,
  type UnscheduledReasonCode,
  type UnscheduledTask,
} from "./opening/day-planner";
export {
  expandWeekSessions,
  normalizeWeekSessions,
} from "./opening/timetable";
export { courseSprintBackupStateSchema, courseSprintBlockKey, courseSprintDaySchema, courseSprintSelectedBlocksSchema,
  courseSprintSelectionSchema, courseSprintTaskSchema, type CourseSprintBlock,
  forecastSprintBudget, parseCourseSprintBackup, privateCourseSprintBackupError, resolveSprintChecklistWindow,
  strictCourseSprintPlanSchema } from "./opening/sprint-budget";
export { deriveDayBlocks } from "./opening/day-blocks";
export {
  resolveLocalDayBounds,
  isInstantOnLocalDay,
  zonedLocalInstant,
  assertValidLocalDate,
  DEFAULT_WORKSPACE_TIME_ZONE,
  resolveWorkspaceTimeZone,
  type LocalDayBounds,
} from "./opening/local-day-bounds";
export {
  buildDailyDraftInput,
  dailyDraftClientKey,
  localDateKeyInZone,
  addLocalDays,
  type BuildDailyDraftInputArgs,
  type BuildDailyDraftInputResult,
  type DailyDraftReason,
  type DailyDraftReasonCode,
} from "./opening/daily-draft";
export {
  buildActionDigest,
  applySourceRevision,
  blockerToDigestCandidate,
  compareDigestCandidates,
  resolveDedupeGroup,
  assertDigestHasNoMasteryPercentage,
  deltaTaskIdsForRevision,
  type DigestActionCandidate,
  type DigestActionStatus,
  type ActionDigestView,
} from "./opening/action-digest";
export type { TimeBlock, WeekSession } from "@aistudy/contracts";
export { scenarioToGoalKind } from "./planning/kinds";
export { rankResults, type SearchDoc, type SearchHit } from "./search/query";
export { gradePracticeAnswer, isPracticeAnswerCorrect, normalizeAnswer } from "./practice/grading";
export {
  INTERVENTION_VERSION,
  actionForCause,
  classifyError,
  planIntervention,
  type InterventionAction,
  type InterventionHint,
  type InterventionPlan,
  type InterventionPriority,
} from "./practice/intervention";
export {
  generateInterventionContent,
  generateReviewCard,
  generateStepGuide,
  generateVariant,
  type GeneratedIntervention,
  type GeneratedReviewCard,
  type GeneratedStepGuide,
  type GeneratedVariant,
} from "./practice/intervention-content";
export {
  assertNonEmptyRevisionBlocks,
  diffRevisionBlocks,
  selectProposalBlocks,
  preserveBothBlocks,
} from "./revisions/proposals";
export {
  REQUIREMENT_PROFILE_VERSION,
  REQUIREMENT_PROFILES,
  REQUIREMENT_PROFILES_BY_KIND,
  getRequirementProfile,
  resolveRequirementProfile,
  listRequirementProfileKinds,
  isAssessmentEnabled,
  validateAbilityWeights,
  normalizeAbilityWeights,
  type RequirementPreset,
} from "./courses/requirements";
export {
  EFFECTIVE_REQUIREMENTS_VERSION,
  defaultGoalAbilities,
  computeEffectiveRequirements,
  type GoalKind,
  type GoalRequirement,
  type TimeWindow,
  type TimeWindowPhase,
  type UserOverride,
  type EffectiveRequirements,
} from "./goals/effective-requirements";
export {
  exportMarkdown,
  exportMarkdownBundle,
  importMarkdown,
  libraryDocumentToPortable,
  blockMarker,
  type PortableBlock,
  type PortableDocument,
  type PortableSourceFile,
  type MarkdownDocumentExport,
  type MarkdownImportResult,
} from "./portability/markdown";
export { exportAnkiDeck, type AnkiDeckInput, type AnkiSourceCard } from "./portability/anki";
export { NATIVE_BACKUP_TABLES, RESTORE_TOPOLOGY } from "./portability/native/types";
export { NativeBackupError } from "./portability/native/errors";
export type {
  ExistingBackupIds,
  NativeBackupFileInput,
  NativeBackupRecord,
  NativeBackupSnapshot,
  RestoreCollection,
} from "./portability/native/types";
export type { NativeRestorePlan } from "./portability/native/restore";
export {
  GUIDANCE_POLICY_VERSION,
  getGuidancePolicy,
  canReorderTask,
  slotsOverlap,
  canScheduleIntoSlot,
  reserveProtectedSlot,
  type GuidanceMode,
  type GuidancePolicy,
  type ReorderTarget,
  type TimeSlot,
} from "./guidance/guidance";

export {
  resolveAssistance,
  resolveAssistanceFromExposures,
  qualifyObservationAssistance,
  PUSH_LIMIT,
  SCAFFOLD_WITHDRAWAL_MIN_ACCURACY_EXCLUSIVE,
  evaluateScaffoldWithdrawal,
  resolveRuntimeScaffoldPolicy,
  toTeachingScaffoldPolicy,
  evaluateDualMasteryAttempt,
  type DualMasteryEvaluation,
  type DualMasteryHelpRelease,
  type DualMasteryAttemptSubmission,
  type AssistanceLevel,
  type HelpExposureLevel,
  type KindedHelpExposureLevel,
  type ObservationOutcome,
  type RuntimeScaffoldObservation,
  type RuntimeScaffoldPolicy,
  type ScaffoldWithdrawalEvaluation,
} from "./opening/assistance";

export {
  makeTutorInstruction,
  recommendTutorAction,
  recommendAdaptiveTutorAction,
  isAdaptiveTutorRecommendInput,
  exposureLevelForMode as exposureLevelForDeepenMode,
  normalizeDeepenMode,
  assertCitationsForPage,
  preferCitationsForPage,
  assertNoMasteryPercentage,
  freshRetestExposure,
  variantProblemRef,
  PageCitationError,
  PageCitationClarifyError,
  PAGE_CITATION_CLARIFY_MESSAGE,
  type DeepenTutorMode,
  type ThinTutorAction,
  type ThinTutorActionKind,
  type RecommendTutorActionInput,
  type AdaptiveTutorRecommendInput,
  type AdaptiveTutorActionKind,
} from "./opening/tutor-policy";
export { tutorFailureForDisplay, TUTOR_FAILURE_MESSAGE, TUTOR_UNKNOWN_MESSAGE, TUTOR_CANCELLED_MESSAGE, TUTOR_MODEL_SETUP_MESSAGE, TUTOR_STALE_MESSAGE } from "./opening/tutor-failure";
export {
  nodeIdForSkillLabel,
  prepareRetestSkillLink,
  shouldAppendRetestEvidence,
  type RetestCloseAssistance,
  type RetestCloseDimension,
  type RetestCloseOutcome,
  type RetestSkillLinkFields,
} from "./opening/retest-close-evidence";
export {
  assertActivityCompleteDoesNotUpgradeMastery,
  assertNoUnevidencedIndependence,
  assertNoUnevidencedRead,
  classifyTutorHelpKind,
  exposureAffectsItemAssistance,
  exposuresAffectingItemAssistance,
  mapPmUnknownOutcome,
  readHelpExposureKind,
  type ActivityCompleteSideEffects,
  type ClassifyTutorHelpKindInput,
  type IndependenceEvidence,
  type ReadEvidence,
  type TutorHelpMode,
} from "./opening/teaching-exposure";
export {
  endOfLocalDayIso,
  extractStudyActionCandidates,
  resolveCandidateDueAt,
  type DueResolution,
  type ExtractStudyActionsOptions,
  type ExtractableImportChunk,
} from "./opening/extract-study-actions";
export {
  DEFAULT_STRATEGY_TEMPLATE_ID,
  getStrategyTemplate,
  listStrategyTemplates,
  resolveStrategyTemplate,
  strategyTemplateSchema,
  type StrategyTemplate,
} from "./opening/strategy-registry";


export {
  isMemoryEligible,
  memoriesForContext,
  memoriesForReview,
  memoryCardMeta,
  instructionWithMemories,
} from "./opening/memory-policy";

export { summarizeObservations, type SummarizeOptions, type ObservationEligibilityInput, type CourseEvidence, type QualifiedLearningSummary, type RetestEvidenceIdentity } from "./opening/learning-summary";
export {
  suggestRetestAt,
  buildRetestCandidates,
  DEFAULT_RETEST_DELAY_DAYS,
  DEFAULT_RETEST_BATCH_LIMIT,
  type BuildRetestCandidatesInput,
} from "./opening/retest-policy";
export {
  reminderDeliveryState,
  externalChannelConfigured,
  isWithinQuietHours,
  reminderIdempotencyKey,
  isQueueableDueTask,
  type ReminderChannel,
  type ReminderStatus,
  type ReminderDeliveryInput,
  type QuietHours,
  type ExternalReminderConfig,
  type DueTaskRef,
} from "./opening/reminder-policy";
export {
  isRetestActivityDue,
  reopenRetestActivity,
  transitionRetestActivity,
  RetestActivityTransitionError,
  retestSubmitTooEarly,
  assertRetestSubmitEarliestAllowed,
  RetestSubmitTooEarlyError,
  RETEST_SUBMIT_TOO_EARLY_CODE,
  RETEST_SUBMIT_TOO_EARLY_MESSAGE,
  type RetestActivityCommand,
  type RetestActivityReopenInput,
  type RetestSubmitEarliestTimes,
  type RetestSubmitTooEarlyResult,
} from "./opening/retest-activity";
export {
  composeOpeningBackupDraft,
  type OpeningBackupComposeInput,
  type OpeningBackupComposeResult,
  type OpeningBackupComposeRecords,
  type OpeningBackupComposeStaging,
} from "./opening/backup-compose";
export {
  libraryBlockSourceReferences,
  notePublicationMetadata,
  turnMemoryDependencyIds,
  turnMemoryDependencyMetadata,
  turnSourceReferences,
  unavailableBackupMemoryLineage,
} from "./opening/backup-validation";
export {
  validateOpeningRestore,
  normalizeOpeningRestoreHistory,
  type OpeningBackup,
  type OpeningBackupObject,
  type OpeningDeletionMark,
  type RestorePreview,
} from "./opening/backup-policy";
export {
  planOpeningRestoreApply,
  OPENING_RESTORE_APPLY_ORDER,
  type OpeningRestoreApplyPlan,
  type OpeningRestoreApplyPlanResult,
} from "./opening/backup-apply-plan";
export {
  type OpeningRestoreLearningState,
} from "./opening/backup-learning-state";

export * from "./opening/evidence-eligibility";
export { algorithmAuthorityRegistry } from "./opening/authority-registry";
export { AI_GRADING_MIN_CONFIDENCE, acceptedAiGradingOutcome, isAiGradedEvidence } from "./opening/ai-evaluation";
export { binomialRatio, binomialUpper95, type BinomialRatio } from "./opening/binomial-bound";
export { resolveLearningPreferences } from "./opening/learning-preferences";
export { summarizeLearningAggregate, type AggregateLearningSummary } from "./opening/learning-summary-aggregate";
export {
  buildMaterialCoverageManifest,
  classifyStudyMaterialTemplate,
  computeSelfOptimizationDirectives,
  matchMath1AtomsFromText,
  type AtomPrereqRef,
  type LearningTemplateId,
  type MaterialAdaptationDecision,
  type MaterialCoverageCapability,
  type MaterialCoverageItem,
  type MaterialCoverageManifest,
  type SelfOptAttemptEvent,
  type SelfOptimizationDirectives,
  type VerifierSlotId,
} from "./opening/adaptive-template-engine";
export {
  evaluateMathExpression,
  hasAmbiguousNumberJoin,
  verifyMath1Subpart,
  type Math1MasteryOutcome,
  type Math1TrapMatcher,
  type Math1VerificationCapability,
  type Math1VerifierKind,
  type Math1VerifyRequest,
  type Math1VerifyResult,
} from "./opening/math1-exam-verifier";
export {
  validateKnowledgeSnapshot,
  reduceKnowledgePrerequisites,
  buildKnowledgeNeighborhood,
  KnowledgeGraphError,
  type KnowledgeNeighborhood,
  type KnowledgeNeighborhoodLink,
  type KnowledgeAncestorLink,
} from "./opening/knowledge-graph";

export {
  anchorKey,
  buildCoverageTable,
  lexicalOverlapScore,
  markConflict,
  mergeCoverageStatus,
  summarizeTeachingBlockCoverage,
  type SourceAnchor,
  type CoverageStatus,
  type CoverageRow,
  type ClaimEvidenceKind,
  type CoverageCondition,
  type BuildCoverageTableInput,
} from "./opening/teaching-coverage";

export {
  ALLOWED_TEACHING_BLOCK_TYPES,
  normalizeBlockTypes,
  assertTeachingPathNotPlanDay,
  suggestPrerequisites,
  decideHistoryFreeze,
  assertOutlineHonest,
  type AllowedTeachingBlockType,
  type TeachingOutlineItem,
  type TeachingPrerequisiteSuggestion,
  type TeachingOutline,
  type HistoryFreezeDecision,
} from "./opening/teaching-plan";

export {
  structurePassed,
  factPassed,
  mayPublishVerified,
  presentationFor,
  buildValidationReport,
  assertNotAuthoritySpoof,
  denyIncompleteStreamActions,
  recheckPrivacyFreshness,
  authoritySpoofPatterns,
  isStructureLayer,
  type LayerOutcome,
  type ValidationLayerId,
  type LayerResult,
  type PresentationPolicy,
  type NextVerificationStatus,
  type ValidationReport,
} from "./opening/teaching-validation";

export {
  resolveInterventionPrefs,
  decideIntervention,
  countConsecutiveProactiveRejects,
  mergeSessionInterventionPrefs,
  appendInterventionDecision,
  readSessionInterventionPrefs,
  readInterventionDecisions,
  mayAutoRespondProactive,
  gateTutorRecommendAfterDecision,
  CONSECUTIVE_PROACTIVE_REJECT_LIMIT,
  INTERVENTION_DECISION_RING_MAX,
  type DecideInterventionContext,
  type DecideInterventionInput,
  type DecideInterventionResult,
} from "./opening/intervention-policy";

export {
  TEACHING_COMMAND_CHECKPOINT_KEYS,
  mergeCheckpointPreservingPrefs,
  readBranchStack,
  readCommandLog,
  readSkippedBlockIds,
  pushBranch,
  popBranch,
  classifySkipSideEffects,
  assertCommandAllowed,
  fingerprintCommandIntent,
  findCommandLogByClientKey,
  appendCommandLog,
  nextBlockIdAfter,
  buildStructuredRewriteBlocks,
  buildWhyAssist,
  WHY_ASSIST_AVAILABLE,
  WHY_ASSIST_UNAVAILABLE_SUMMARY,
  resolveTeachingBlockFocus,
  createBranchFrame,
  draftsSurvivingBlockIds,
  type TeachingCommandCheckpointPatch,
  type AssertCommandAllowedActivity,
  type AssertCommandAllowedResult,
  type CommandLogReplayLookup,
  type LibraryBlockLike,
  type TeachingBlockFocus,
  type TeachingBlockFocusStatus,
} from "./opening/teaching-commands";

export {
  TEACHING_RESUME_CHECKPOINT_KEYS,
  mergeCheckpointResumePatch,
  resumePatchPreservesCommandAndPrefsKeys,
  mapGenerateStatusToJobGate,
  probeMaterialsAvailability,
  deriveOpenProblems,
  listContinuableActions,
  resumeSummarySkipped,
  assertResumeIndependentOfSummary,
  readInteractionParams,
  readOpenProblemIds,
  readDraftsFromCheckpoint,
  extractThoughtTrain,
  mapAttemptRowsToSummaries,
  type TeachingResumeCheckpointPatch,
  type DeriveOpenProblemAttempt,
  type DeriveOpenProblemObservationHead,
} from "./opening/teaching-resume";


export {
  MATRIX_TRANSFORM_DISPLAY_DECIMALS,
  MATRIX_TRANSFORM_MAX_ABS,
  MATRIX_TRANSFORM_MAX_DIM,
  parseMatrixTransformParams,
  parseMatrixTransformInteractionParams,
  dimsCompatible,
  applyMap,
  applyLinearMap,
  resolveOutputVector,
  formatMatrixCells,
  formatVectorCells,
  stepPlan,
  stepApply,
  buildTextAlternative,
  staticFallbackModel,
  withinDimCaps,
  withinAbsCap,
  type Matrix,
  type MatrixTransformParams,
  type MatrixTransformInteractionParams,
  type MatrixTransformStepMode,
  type ParseMatrixTransformResult,
  type MatrixTransformStep,
  type StaticFallbackModel,
} from "./opening/teaching-math-model";

export * from "./opening/adaptive";
export * from "./epistemic";
export type { EvidenceObservation as EpistemicEvidenceObservation } from "./epistemic";
export type { EvidenceObservation } from "./opening/evidence-eligibility";
export * from "./metacognition";
export * from "./diagnostic-placement";
export * from "./remedy-clinic";
export { buildDecisionInput } from "./opening/adaptive/decision-input";
export { summarizeRemediationCycles, remediationLimitEvidence, type RemediationCycleSummary, type RemediationCycleActivity } from "./opening/remediation-cycle";

export {
  createRulesSkillStateEstimator,
  toSkillEvidence,
  type SkillEvidence as EstimatorSkillEvidence,
  type SkillStateEstimate,
  type SkillStateEstimator,
  type RulesSkillStateEstimatorOptions,
} from "./opening/estimators";

export * from "./opening/evaluation/matrix-evaluator";

export { validateBackupCourseMilestones, projectBackupCourseMilestoneReferences } from "./opening/backup-course-milestones";

export * from "./opening/conversation-planning-context";

export * from "./opening/measurement";
export * from "./opening/exam-sprint/engine";
export { reportExamBkt } from "./opening/exam-sprint/analytics";
export { forecastExamTopics } from "./opening/exam-sprint/forecast";
export * from "./opening/evaluation/exam-choice-evaluator";
export { sameKnowledgeNodeIdentity, knowledgeNodeDefinition, knowledgeDefinitionHeader, serializeKnowledgeEvidence } from "./opening/knowledge-node-identity";

export * from "./opening/span-verifier";
export * from "./opening/span-repair";
export * from "./opening/span-prerequisite-repair";

export * from "./opening/span-teaching";

export * from "./opening/span-teaching-catalog";

export * from "./opening/learner-state";

export * from "./opening/learning-decision";

export { compareLearnerShadow, predictLearnerShadow, LEARNER_PFA_PARAMETERS, LEARNER_SHADOW_ADVANCE_THRESHOLD,
  type LearnerShadowPrediction } from "./opening/learner-shadow-predictions";

export * from "./opening/evidence-transfer-eligibility";

export * from "./opening/study-language-support";
export * from "./opening/study-intent-instruction";
export * from "./opening/composer-intent";

export { matrixErrorCardReference } from "./srs/error-card";

export { tutorLearnerContextInstruction } from "./opening/tutor-learner-context";

export { checkArithmeticAnswer, corroborateArithmeticGrade } from "./opening/arithmetic-check";
export { evaluateTeachingAnswer } from "./opening/teaching-answer-check";
export * from "./opening/long-term-planning";
export * from "./opening/course-route";
export * from "./opening/course-route-retest";
export * from "./opening/backup-learning-goals";
export * from "./opening/course-shared-skill";
export * from "./opening/proof-feedback";
export * from "./opening/deidentified-dataset";
export * from "./opening/structural-variant-blind-test";
export * from "./opening/universal-study-kernel";
export * from "./opening/exam-pack-compiler";
export {
  areScalarMathExpressionsEquivalent,
  evaluatePackAttempt,
  normalizeCaseAwareMathTarget,
  normalizeMathExpr,
} from "./opening/study-packs/engine";
export * from "./opening/share/catalog";
export * from "./opening/share/try-duel-hash";
export {
  AI_CONTENT_LABEL_PROVIDER,
  AI_CONTENT_LABEL_STANDARD,
  MARKDOWN_AI_METADATA_PREFIX,
  SVG_AI_METADATA_ID,
  buildExplicitAiContentLabel,
  buildImplicitAiMetadata,
  formatMarkdownAiMetadataComment,
  formatSvgAiMetadataBlock,
  type AiContentLabelKind,
  type AiContentLabelLocale,
  type ImplicitAiMetadata,
  type ImplicitAiMetadataParams,
} from "./opening/ai-content-label";
