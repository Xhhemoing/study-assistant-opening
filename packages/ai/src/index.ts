export const AI_CANDIDATE_ONLY = true as const;

export {
  createOpeningProvider,
  OpeningProviderError,
  readGradingDiagnostic,
  recordGradingDiagnostic,
  copyGradingDiagnostic,
  type SafeGradingDiagnostic,
  type OpeningProviderOptions,
  type ProviderTextDelta,
} from "./opening/provider";
export { onFailedResponseUsage, type FailedResponseUsage } from "./opening/provider-stream";
export { assertOpeningProviderEndpoint, OpeningProviderEndpointError } from "./opening/provider-network";
export {
  assertProtocolBridgeEndpoint,
  discoverA2aAgent,
  probeAndListMcp,
  ProtocolBridgeNetworkError,
  readMcpMaterial,
  sendA2aMaterialTask,
  type A2aAgentCardSummary,
  type McpProbeResult,
  type McpResourceSummary,
  type McpToolSummary,
  type ProtocolBridgeClientOptions,
  type ProtocolBridgeFetch,
} from "./opening/protocol-bridge-client";
export { classifyProviderFailure, type ProviderFailure } from "./opening/errors";
export { buildTutorMetadataInput, tutorCitationsFromMarkdown } from "./opening/tutor-metadata";
export {
  actualCentsForOutput,
  estimateUsage,
  extractUsage,
  parseProviderUsage,
  reservationCentsForInput,
  usageFromOutput,
  type OpeningPricing,
  type OpeningUsage,
  type ParsedProviderUsage,
} from "./opening/usage";

export { ROLE_POLICIES, getRolePolicy, type RolePolicy } from "./roles";
export {
  AIProviderResponseValidationError,
  createProviderRequest,
  validateProviderResponse,
  type AIProvider,
  type AIProviderRequest,
} from "./providers/provider";

export { renderContext, selectContext, keywordOverlapScore } from "./opening/context";
export {
  DEFAULT_PICK_SOURCES_K,
  MIN_PICK_SOURCES_K,
  MAX_PICK_SOURCES_K,
  clampPickSourcesK,
  pickSourceIds,
  shouldAutoPickSources,
} from "./opening/pick-sources";
export { renumberInlineCitations, resolveCitations, tutorCitationParagraphs } from "./opening/citations";
export {
  assertEphemeralInput,
  canProposeTask,
  ConversationPolicyError,
  EPHEMERAL_HISTORY_MAX_CHARS,
  EPHEMERAL_HISTORY_MAX_TURNS,
  stripEphemeralCandidates,
} from "./opening/conversation-policy";

export {
  selectedOpeningModelId, selectedModelIdForTask, selectedFallbackModelIdForTask, resolveOpeningModel,
  resolveModelForTask, resolveFallbackModelForTask, openingModelSnapshot, OpeningModelRoutingError,
} from "./opening/model-routing";
export { solveTeachingBlind, independentTeachingSolver, teachingBlindSolveMatchesCurrent, type TeachingBlindSolveConfig, type TeachingBlindSolveIdentity, type TeachingBlindSolveReceipt, type TeachingModelIdentity } from "./opening/teaching-blind-solve";
export { MODEL_TASKS, modelTaskSpec, tutorModelTask, type ModelInputKind, type ModelTaskGroup, type ModelTaskKey, type ModelTaskSpec } from "./opening/model-tasks";
export {
  buildAnswerGradingInput,
  FOLLOW_UP_GENERATION_CONSTRAINTS_EN,
  inferGradingResponseLocale,
  type GradingResponseLocale,
} from "./opening/answer-grading";
export { buildWorkedExampleProviderInput, parseWorkedExampleOutput, type WorkedExampleProducerInput } from "./opening/worked-example-producer";
export { createOpeningAiGradingService, type OpeningAiGradingServiceDeps } from "./opening/ai-grading-service";
export * from "./opening/rubric-grading-bridge";
export * from "./opening/multimodal-grading-bridge";
export * from "./opening/margin-routing-bridge";
export * from "./cartridge-compiler";
export * from "./rubric-calibration";
export { runSystemQuery, renderSystemQuery, SYSTEM_QUERY_TOOLS, SYSTEM_QUERY_LIMITS, type SystemQueryReader, type SystemQueryService, type SystemQueryFocus, type SystemQueryClock, type SystemQueryPlanner } from "./opening/system-query-agent";
export * from "./opening/super-agent-router";
export * from "./opening/super-agent-executor";
export * from "./opening/agent-app-tools";
export {
  createModelGateway,
  isMonthlyFirewallError,
  isNotSentFailure,
  OpeningMonthlyFirewallError,
  reservationTerms,
  withModelFallback,
  type GatewayFirewallCheckContext,
  type GatewayFirewallChecker,
  type ReservationTerms,
  type GatewayScope,
  type ModelGateway,
  type ModelGatewayCallOptions,
  type ResolvedTaskModel,
} from "./opening/model-gateway";
export {
  BudgetReplayError,
  BudgetedCallError,
  isBudgetReplayError,
  ledgerActionForProviderError,
  replayDisposition,
  runBudgetedCall,
  isPostProviderFailure,
  runBudgetedCallWithReceipt,
  settleCentsForActual,
  type BudgetCallOutcomeCode,
  type BudgetReplayDisposition,
  type BudgetedCallOptions,
  type BudgetedProvider,
  type BudgetedRepository,
  type BudgetedReservation,
  type LedgerAction,
  type OverageAudit,
} from "./opening/budgeted-call";
export { mergeOpeningCatalog, resolveMergedDefaultModelId, type WorkspaceCatalogModel } from "./opening/catalog-merge";
export { resolveEffectiveDailyCap, resolveOpeningDailyQuota, OPENING_PERSONAL_DAILY_CAP_CEILING_CENTS, type ResolveEffectiveDailyCapInput, type EffectiveDailyCap } from "./opening/effective-cap";
export {
  DEFAULT_BUDGET_TIME_ZONE,
  resolveBudgetTimeZone,
  resolveBudgetLocalDay,
  isInstantOnBudgetLocalDay,
  type BudgetLocalDay,
} from "./opening/budget-local-day";

export {
  AI_READINESS_SOFT_KEYS,
  aiReadinessSeverityForKey,
  buildAiReadinessItems,
  hasAiReadinessHardBlockers,
  isAiReadinessHardBlocker,
  type AiReadinessFacts,
  type AiReadinessItem,
  type AiReadinessSeverity,
} from "./opening/ai-readiness";

export {
  assembleTeachingEvidencePack,
  assertNoHeldOutLeak,
  classifyClaimSupport,
  formatProviderContext,
  type TeachingEvidencePack,
  type TeachingEvidenceDenylist,
  type AssembleTeachingEvidencePackInput,
} from "./opening/teaching-evidence";

export {
  proposeTeachingOutline,
  compileCurrentActivity,
  buildCompileProviderInput,
  projectClientSafeLibraryBlocks,
  createCompilerBuildPublishInput,
  createCompilerProviderInput,
  parseCompileModelOutput,
  applyModelItemTitles,
  TeachingCompileOutputError,
  COMPILE_MODEL_BLOCK_TYPES,
  isTeachingCompilerEnabled,
  type CompileModelBlock,
  type CompileModelOutput,
  type ProposeOutlineInput,
  type CompileCurrentInput,
  type CompileCurrentResult,
  type CompileLibraryBlock,
  type BuildCompilerPublishInputOptions,
} from "./opening/teaching-compiler";

export {
  verifyTeachingContent,
  verifyTutorTurnOutput,
  scanInjectionRisks,
  detectAuthoritySpoof,
  isTeachingValidationEnabled,
  createTeachingValidationAfterPublish,
  type VerifyTeachingInput,
  type VerifyTeachingKeyClaim,
  type VerifyTutorOutputInput,
  type TeachingValidationPromotion,
  type CreateTeachingValidationAfterPublishOptions,
} from "./opening/teaching-verifiers";

export {
  ANSWER_STYLE_BUDGETS,
  scoreAnswerStyle,
  scoreExplanationCompliance,
  summarizeAnswerStyle,
  type AnswerStyleScore,
  type AnswerStyleScoreInput,
  type AnswerStyleSummary,
} from "./opening/answer-style-eval";
export {
  ANSWER_STYLE_SAMPLES,
  type AnswerStyleCategory,
  type AnswerStyleSample,
} from "./opening/answer-style-samples";

export * from "./opening/parent-interaction-budget";

export * from "./opening/system-query-delivery";

export * from "./opening/assistant-proposal-agent";
export * from "./opening/material-retrieval-evaluation";
export * from "./opening/embedding";
export * from "./opening/hybrid-retrieval";
export * from "./opening/latex-json";
export * from "./opening/source-visual-recognition";
export {
  verifyChain,
  verifyStep,
  verifyStepJSON,
  scalar,
  derivative,
  limitAt,
  pageTrace,
  tcpTrace,
  verifyProbe,
  firstBroken,
  priorState as createAntiSycophancyState,
  update as updateAntiSycophancyState,
  decide as decideAntiSycophancyAction,
  type StepProbe,
  type Domain as SymbolicDomain,
  type Result as SymbolicStepResult,
  type PageRow,
  type TcpRow,
  type TcpState,
  type Evidence as AntiSycophancyEvidence,
  type Outcome as AntiSycophancyOutcome,
  type Revision as AntiSycophancyRevision,
  type Verdict as AntiSycophancyVerdict,
} from "./opening/verifiers";
