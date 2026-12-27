export const DATABASE_PACKAGE = "@aistudy/database" as const;
export { createOpeningMaterialImportBindingsRepository, type OpeningMaterialImportBindingsRepository,
  type OpeningMaterialImportBinding, type OpeningMaterialImportReceipt } from "./repositories/opening-material-import-bindings";
export { saveOpeningReservedCandidates, admitOpeningReservedCandidate, type OpeningReservedCandidate, type OpeningReservedPinnedContext,
  type OpeningReservedExposureInput, type OpeningReservedExposureResult, type OpeningReservedExposureReader, type OpeningReservedPorts } from "./repositories/opening-course-reserved-selection";
export * from "./schema/library";
export * from "./schema/courses";
export * from "./schema/goals";
export * from "./schema/learning-links";
export * from "./schema/identity";
export * from "./schema/preferences";
export * from "./schema/explorations";
export * from "./repositories/library";
export {
  hasForgedOrProtectedBlock,
  PROTECTED_ANSWER_BLOCK_ERROR_MESSAGE,
} from "./repositories/library-protected-blocks";
export * from "./repositories/course-membership";
export * from "./repositories/identity";
export * from "./repositories/preferences";
export * from "./repositories/opening-learning-preferences";
export * from "./repositories/explorations";
export * from "./migrate";
export * from "./schema/promotions";
export * from "./repositories/promotions";
export * from "./schema/revision-proposals";
export * from "./repositories/revision-proposals";
export * from "./schema/learning-events";
export * from "./repositories/learning-events";
export * from "./schema/cards";
export * from "./repositories/cards";
export * from "./schema/practice-content";
export * from "./repositories/practice-content";
export * from "./repositories/practice-sessions";
export * from "./repositories/backup-restore";
export * from "./migration-preflight";
export * from "./schema/opening-sources";
export * from "./schema/opening-source-chunks";
export * from "./repositories/opening-sources";
export { reserveOpeningSourceQuota } from "./repositories/opening-source-quota";
export { readOpeningMaterialOrganization } from "./repositories/opening-material-organization";
export { createOpeningCourseExamRepository, type CourseExamContext } from "./repositories/opening-course-exam";
export { createOpeningCardVariantRepository } from "./repositories/opening-card-variants";
export {
  listReadySourceIdsForCourse,
  createOpeningCourseReadySourcesRepository,
  READY_COURSE_SOURCE_IDS_CAP,
  type OpeningCourseReadySourcesRepository,
} from "./repositories/opening-course-ready-sources";
export { readOpeningSourceContent } from "./repositories/opening-source-content";
export * from "./repositories/opening-source-actions";
export { createOpeningEphemeralProvenanceRepository, EphemeralProvenanceError, type EphemeralProvenanceRepository } from "./repositories/opening-ephemeral-provenance";
export { createOpeningNoteRepository, OpeningNoteError, type SnippetNoteBlock } from "./repositories/opening-note-provenance";
export * from "./repositories/opening-source-chunks";
export * from "./schema/opening-learning";
export * from "./repositories/opening-learning";
export * from "./repositories/opening-conversations";
export * from "./repositories/opening-conversation-canvas";
export * from "./repositories/opening-handout-retests";
export * from "./repositories/opening-conversation-selection";
export * from "./schema/opening-jobs";
export * from "./schema/opening-budget";
export * from "./repositories/opening-jobs";
export { createOpeningAgentRunRepository, lockAgentRun, OpeningAgentRunError, syncAgentRunStatus } from "./repositories/opening-agent-runs";
export type * from "./repositories/opening-agent-runs";
export * from "./repositories/opening-budget";
export {
  authorizeMonthlyFirewallInTx,
  createOpeningMonthlyFirewallRepository,
  resolveLedgerRowBucket,
  type MonthlyFirewallAuthorizeContext,
  type MonthlyFirewallAuthorizeInput,
  type MonthlyFirewallAuthorizeResult,
  type OpeningMonthlyFirewallRepository,
  type PinnedParentBudgetSpec,
} from "./repositories/opening-monthly-firewall";
export * from "./storage/opening-s3";
export { magicMatchesMime } from "./storage/magic";
export {
  DOCX_MIME,
  PPTX_MIME,
  FAST_LANE_MAX_BYTES,
  isFastLaneMime,
  extractDocxText,
  extractPptxSlides,
  extractIpynbMarkdown,
  extractLatexMarkdown,
  extractFastTextChunks,
} from "./storage/fast-text-extract";

export * from "./schema/opening-assistant-candidates";
export * from "./repositories/opening-candidates";
export * from "./repositories/opening-tutor-jobs";
export {
  advanceOpeningWorkspacePrivacyEpoch, hasAttemptedFallbackStreamSeal,
  isUnconfirmedStreamSealError, markFallbackStreamSealAttempted, markUnconfirmedStreamSeal,
  openingRedisConnectionOptions, openingRedisDatabase, openingRedisEndpoint,
  runWithNestedTutorStreamFences, sealOpeningTutorStream, TUTOR_STREAM_TTL_SECONDS,
  tutorStreamAttemptHeadKey, tutorStreamEpochKey, tutorStreamKey, tutorStreamPreAnswerHeadKey,
  UnconfirmedStreamSealError, withOpeningTutorStreamFenceCommit,
} from "./repositories/opening-tutor-stream-fence";
export * from "./repositories/opening-context-provenance";

export * from "./schema/opening-memory";
export * from "./repositories/opening-memory";
export * from "./repositories/opening-memory-replace";

export * from "./repositories/opening-privacy";
export * from "./repositories/opening-dataset";
export * from "./repositories/opening-retests";
export * from "./schema/opening-planning";
export * from "./schema/opening-plan-feedback";
export { readOpeningPlanFeedbackSummary } from "./repositories/opening-plan-feedback";
export { readOpeningSprintBudgetConstraints } from "./repositories/opening-sprint-budget";
export * from "./repositories/opening-plans";
export { createOpeningFirstLearningRepository, type OpeningFirstLearningRepository, type FirstLearningDaySeed,
  type FirstLearningInitializationInput, type FirstLearningInitializationResult } from "./repositories/opening-first-learning";
export * from "./repositories/opening-reminders";
export * from "./repositories/opening-connections";
export * from "./schema/opening-imports";
export * from "./repositories/opening-imports";
export {
  createOpeningImportChunksRepository,
  listAuthorizedImportChunks,
  channelFromConnectionKind,
  type OpeningImportChunksRepository,
} from "./repositories/opening-import-chunks";
export * from "./repositories/opening-model-providers";
export * from "./schema/opening-connections";
export * from "./storage/opening-credential-vault";
export * from "./repositories/opening-review-candidates";
export * from "./schema/opening-retest-activities";
export * from "./repositories/opening-retest-activities";

export * from "./repositories/opening-learning-evidence-context";
export * from "./repositories/opening-learning-attempts";
export * from "./repositories/opening-learning-read";
export * from "./repositories/opening-learner-snapshot-read";
export {
  mapLearningObservation,
  probeLearningSourcesAvailability,
} from "./repositories/opening-learning-facts";
export * from "./schema/opening-learning-attempts";
export * from "./repositories/opening-observation-revisions";

export { createOpeningAiSettingsRepository, setOpeningAiSettingsInTx } from "./repositories/opening-ai-settings";
export {
  createOpeningProtocolBridgeRepository,
  decryptProtocolBridgeToken,
  encryptProtocolBridgeToken,
  parseProtocolBridgePat,
  ProtocolBridgeRepoError,
  verifyTokenSecret,
  type ParsedProtocolBridgePat,
  type VerifiedProtocolBridgeToken,
} from "./repositories/opening-protocol-bridge";
export { createScopedOpeningSystemQueryReader, type SystemQueryPublicSettings } from "./repositories/opening-system-query";
export { readOpeningSystemQueryAuthorization, SystemQueryPermissionError } from "./repositories/opening-system-query-admission";
export * from "./schema/opening-query-provenance";
export { createOpeningPlanningSettingsRepository } from "./repositories/opening-planning-settings";
export { createOpeningAdaptivePrefsRepository, type OpeningAdaptivePrefsRepository } from "./repositories/opening-adaptive-prefs";
export { createOpeningInterventionSettingsRepository } from "./repositories/opening-intervention-settings";
export { DEFAULT_OPENING_PLANNING_SETTINGS } from "@aistudy/contracts";
export { readOpeningCourseLearningHistory } from "./repositories/opening-learning-history-read";
export * from "./repositories/opening-learning-eligibility";
export { readOpeningCourseLearningSummary } from "./repositories/opening-learning-summary-read";

export * from "./schema/opening-knowledge";
export {
  createOpeningKnowledgeRepository,
  knowledgeChunkDigests,
  OpeningKnowledgeError,
  type OpeningKnowledgeRepository,
  type OpeningKnowledgeRecord,
  type AuthorizedKnowledgeChunk,
  type ReplaceKnowledgeInput,
} from "./repositories/opening-knowledge";

export * from "./schema/opening-skill-evidence";
export {
  createOpeningSkillEvidenceRepository,
  linkOpeningSkillEvidenceInTx,
  type OpeningSkillEvidenceRepository,
  type LinkSkillEvidenceInput,
  type SkillEvidenceRecord,
  type NodeSkillEvidenceFlags,
  type SkillEvidenceDimension,
} from "./repositories/opening-skill-evidence";


export * from "./schema/opening-teaching-activities";
export { assertPublicTeachingActivityIntent, readOpeningSpanCourseBinding } from "./repositories/opening-span-course-binding";
export * from "./schema/opening-teaching-content";
export { openingCourseReservedQuestions, openingCourseQuestionExposures, openingCourseQuestionExposureCoverage } from "./schema/opening-course-reserved-questions";
export {
  createOpeningTeachingContentRepository,
  redactBlocksForClientInit,
  sameActivitySpecGraph,
  sanitizeCheckpointForRestore,
  type OpeningTeachingContentRepository,
} from "./repositories/opening-teaching-content";

export {
  createOpeningTeachingActivitiesRepository,
  assertOwnedActivity,
  ensureCourseContinueActivity,
  type OpeningTeachingActivitiesRepository,
} from "./repositories/opening-teaching-activities";
export {
  repairOpeningLatexEscapes,
  type LatexRepairOptions,
  type LatexRepairReport,
  type LatexRepairTableReport,
} from "./repositories/opening-latex-escape-repair";
export {
  decideTeachingGenerateReconcile,
  reconcileStaleTeachingGenerations,
  reconcileTeachingGenerate,
  type TeachingGenerateReconcileDecision,
  type TeachingGenerateReconcileInput,
  type TeachingGenerateReconcileResult,
} from "./repositories/opening-teaching-generate-reconcile";
export { readOpeningTeachingTaskFocus, readOpeningTeachingCompilerFocus, type TeachingCompilerFocus } from "./repositories/opening-teaching-focus";
export { readOpeningCourseRouteEvidenceRefs } from "./repositories/opening-course-route-origin";

export {
  createOpeningTeachingCommandsRepository,
  sameCommandIntent,
  classifySkipSideEffects,
  type OpeningTeachingCommandsRepository,
} from "./repositories/opening-teaching-commands";

export { listDeliveredHelpByActivity } from "./repositories/opening-learning-help";
export { listObservationHeadsByActivity } from "./repositories/opening-learning-observations";

export * from "./schema/opening-action-digest-decisions";
export {
  createOpeningActionDigestDecisionsRepository,
  type OpeningActionDigestDecisionsRepository,
  type ActionCandidateStore,
  type RecordActionDigestDecisionInput,
  type ActionDigestDecisionStatus,
} from "./repositories/opening-action-digest-decisions";

export {
  exportOpeningBackup,
  publishOpeningBackupArchive,
  previewOpeningRestore,
  applyOpeningRestore,
  executeOpeningRestoreApply,
  createMemoryOpeningRestoreObjectPut,
  createOpeningS3RestoreObjectPut,
  parseOpeningRestoreObjectVersion,
  resolveOpeningRestoreCliLiveDeps,
  OpeningBackupExportError,
  assembleOpeningBackupDraft,
  prepareOpeningSourceBackup,
  readOpeningBackupRecords,
  OPENING_BACKUP_TABLES,
  OPENING_RESTORE_APPLY_ORDER,
  OPENING_RESTORE_ROW_COLUMNS,
  validateOpeningRestore,
  writeOpeningBackupArchive,
  encryptOpeningArchive,
  decryptOpeningArchive,
  snapshotOpeningBackupSources,
  verifyOpeningBackupObjects,
  createOpeningBackupReader,
  evaluateOpeningRestoreEmptyNamespace,
  readOpeningRestoreNamespaceCounts,
  isOpeningRestoreNeverTable,
  OPENING_RESTORE_NEVER_TABLES,
  type OpeningBackupRecordSnapshot,
  type OpeningBackupTable,
  type OpeningSourceStaging,
  type PublishOpeningBackupArchiveOptions,
  type OpeningRestoreApplyArgs,
  type OpeningRestoreApplyResult,
  type OpeningRestoreApplyGuarantees,
  type OpeningRestoreApplyPlan,
  type OpeningBackupSource,
  type OpeningRestoreNamespaceCounts,
  type OpeningRestoreEmptyNamespaceResult,
  type OpeningRestoreObjectPut,
  type OpeningRestoreObjectStorage,
  type OpeningRestoreExecuteArgs,
  type OpeningRestoreExecuteResult,
  type OpeningRestoreCliLiveDepsResult,
  type OpeningRestoreCliLiveDepsOk,
  type OpeningRestoreCliLiveDepsMissing,
  planOpeningRestoreApply,
} from "./repositories/opening-backup";
export { createOpeningTranscriptionCheckpointsRepository, type TranscriptionChunkIdentity, type TranscriptionChunkReceipt } from "./repositories/opening-transcription-checkpoints";

export { readOpeningLoopMetrics } from "./repositories/opening-loop-metrics";
export { readOpeningUsageFunnel, type OpeningUsageFunnelReport } from "./repositories/opening-usage-funnel";
export { recordOpeningLearningExperience } from "./repositories/opening-learning-experience";
export * from "./schema/opening-learning-experience";

export { proposeOpeningLocalPlan, type LocalPlanOptions, type LocalPlanAdditional } from "./repositories/opening-local-replan";

export * from "./repositories/opening-conversation-plan";
export * from "./repositories/opening-suggestion-feedback";

export * from "./schema/opening-suggestion-feedback";

export { acceptOpeningPlan } from "./repositories/opening-plan-accept";
export * from "./repositories/opening-coach-plans";

export * from "./repositories/opening-conversation-planning-context";

export * from "./schema/opening-measurement";
export { createOpeningMeasurementRepository, type OpeningMeasurementRepository } from "./repositories/opening-measurement";
export { openingJobScope, lockOpeningJobExecution, type OpeningJobScope } from "./repositories/opening-job-execution";

export * from "./schema/opening-exam-sprint";
export { createOpeningExamSprintRepository, OpeningExamSprintRepositoryError, type OpeningExamSprintRepository, type OpeningExamSprintExport } from "./repositories/opening-exam-sprint";
export * from "./schema/opening-exam-integration";
export { createOpeningExamIntegrationRepository } from "./repositories/opening-exam-integration";
export { createOpeningAiGradingRepository, type OpeningAiGradingContext } from "./repositories/opening-ai-grading";
export { createOpeningTeachingExamplesRepository, teachingExampleJobPayloadSchema, type TeachingExampleJobPayload } from "./repositories/opening-teaching-examples";
export * from "./schema/opening-explicit-regrade-requests";
export { createOpeningExplicitRegradeRequestRepository } from "./repositories/opening-explicit-regrade-requests";
export { createOpeningAiGradingJobRepository, readOpeningAttemptGradingUsesVision, readOpeningObservationGradingUsesVision } from "./repositories/opening-ai-grading-jobs";
export { createOpeningParserHealthRepository, parseParserOcrHealth, PARSER_OCR_FILES, PARSER_HEALTH_TTL_MS,
  type ParserOcrHealth, type ParserOcrObservation, type ParserOcrStatus } from "./repositories/opening-parser-health";
export { createOpeningPdfSegmentsRepository, validatePdfSegmentPages, type OpeningPdfSegmentsRepository,
  type PdfSegmentPage, type PdfSegmentIdentity, type PdfSegment } from "./repositories/opening-pdf-segments";
export { createOpeningExamReviewsRepository } from "./repositories/opening-exam-reviews";
export {
  assertPhotoAndReferencePageAvailable,
  assertWorkspacePrivacyEpoch,
  materialEpochExpiredError,
} from "./repositories/opening-material-guards";
export * from "./schema/opening-exam-forecast";
export { createOpeningExamForecastRepository } from "./repositories/opening-exam-forecast";
export { readOpeningExamPublicSource } from "./repositories/opening-exam-public-source";

export * from "./repositories/opening-study-context";

export * from "./repositories/opening-learner-state-read";

export * from "./repositories/opening-learning-decisions";
export * from "./repositories/opening-learning-agenda";
export * from "./repositories/opening-current-learning-activity";

export * from "./schema/opening-learning-decisions";

export * from "./repositories/opening-study-exposure";
export * from "./repositories/opening-study-intent-events";
export * from "./schema/opening-study-intent-events";

export * from "./repositories/opening-learner-shadow-predictions";

export * from "./repositories/opening-assistant-proposals";

export { lockWorkspaceLearningHistory, nextWorkspaceLearningHistoryRevision } from "./repositories/opening-learning-facts";

export * from "./repositories/opening-content-delivery";

export * from "./schema/opening-assistant-proposals";

export * from "./repositories/opening-teaching-hints";
export * from "./repositories/opening-today-courses";

export * from "./repositories/opening-span-session";
export * from "./repositories/opening-span-repair";
export { readOpeningSpanPrerequisiteRepair } from "./repositories/opening-span-prerequisite-runtime";

export { openingSourceEmbeddings } from "./schema/opening-source-embeddings";
export { createOpeningSourceEmbeddingsRepository, enqueueOpeningSourceIndex, type OpeningSourceEmbeddingsRepository, type SourceIndexSnapshot } from "./repositories/opening-source-embeddings";

export { createOpeningTutorLearnerContextRepository } from "./repositories/opening-tutor-learner-context";

export { gradeCardVariant } from "./repositories/opening-card-variant-grade";
export { createOpeningPhotoRecognitionRepository } from "./repositories/opening-photo-recognition";
export { loadOpeningRouting } from "./repositories/opening-model-routing";
export { checkOpeningAutoGradeBudget, readOpeningAutoGradeSkip, type OpeningAutoGradePolicy } from "./repositories/opening-auto-grade-policy";
export { recordOpeningTutorTiming, type OpeningTutorTimingInput } from "./repositories/opening-tutor-timing";
export * from "./repositories/opening-span-tutor-grant";
export * from "./repositories/opening-span-tutor-budget";
export * from "./repositories/opening-span-tutor-context";
export * from "./repositories/opening-span-reserved-selection";
export * from "./repositories/opening-span-tutor-next";
export * from "./repositories/opening-span-tutor-origin";

export * from "./repositories/opening-learning-goals";
export * from "./repositories/opening-learning-goal-bridge";
export * from "./repositories/opening-learning-goal-repository";
export * from "./repositories/opening-learning-capacity";
export * from "./repositories/opening-long-term-planning";
export * from "./repositories/opening-long-term-card-session";
export * from "./repositories/opening-course-route";
export * from "./repositories/opening-course-route-retest";
export * from "./repositories/opening-course-route-verification";
export * from "./repositories/opening-course-route-origin";
export * from "./repositories/opening-course-shared-skill";
export * from "./repositories/opening-learning-asset-links";
export * from "./repositories/opening-study-notes";
export * from "./repositories/opening-answer-interpretation";
export * from "./repositories/opening-source-visual-recognitions";
export { createOpeningLearningAdviceContextRepository } from './repositories/opening-learning-advice-context';
export {
  createOpeningAssetGraphRepository,
  OpeningAssetGraphError,
  type OpeningAssetGraphErrorCode,
  type OpeningAssetGraphOptions,
  type OpeningAssetGraphRepository,
} from "./repositories/opening-asset-graph";
export {
  createOpeningWritingWorkspaceRepository,
  OpeningWritingError,
  type OpeningWritingErrorCode,
  type OpeningWritingWorkspaceRepository,
  type WritingCommandResult,
} from "./repositories/opening-writing-workspace";
export {
  createOpeningDayAdjustmentRepository,
  computeDayAdjustmentConfirmPayloadHash,
  type DayAdjustmentFaultStage,
  type OpeningDayAdjustmentOptions,
} from "./repositories/opening-day-adjustment";

export * from "./schema/v3-bitemporal-memory";
export * from "./repositories/v3-bitemporal-misconception-memory";
export {
  createOpeningTutorEscalationsRepository,
  OpeningTutorEscalationError,
  type OpeningTutorEscalationErrorCode,
  type OpeningTutorEscalationsListFilter,
  type OpeningTutorEscalationsRepository,
} from "./repositories/opening-tutor-escalations";
