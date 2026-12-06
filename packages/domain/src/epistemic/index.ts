/**
 * @aistudy/domain/epistemic is 100% Closed-Core Proprietary.
 * It must never be imported by @aistudy/domain/native or cartridge-sdk-lite.
 * This entry intentionally exports browser-safe deterministic TypeScript only.
 */
export * from "./belief";
export * from "./quadrature";
export * from "./gauss-hermite";
export * from "./fire-credit";
export * from "./calibration";
export * from "./bellman-scheduler";
export * from "./fsrs-bistable-shadow";
export * from "./rolling-memory-and-week-repair";
export * as prerequisiteDagEvidence from "./prerequisite-dag-evidence";
export * as prerequisiteDagRepair from "./prerequisite-dag-repair";
export * from "./shadow-v2";
export {
  COLD_START_KT_MODEL_ID,
  COLD_START_KT_TIER_THRESHOLDS,
  assembleDualHoldoutObservations,
  classifyColdStartKtTier,
  coldStartShrinkageWeight,
  coldStartTierLabel,
  evaluateStudentTimeDualHoldout,
  predictColdStartTieredKtShadow,
  type AllLearnerShadowModelId,
  type ColdStartKtShadowPrediction,
  type ColdStartKtTier,
  type ColdStartKtTierLabel,
  type ColdStartTierComparisonRow,
  type DualHoldoutCellSummary,
  type DualHoldoutEvaluation,
  type DualHoldoutObservation,
  type DualHoldoutObservationIdentity,
  type DualHoldoutShadowReceiptFallback,
  type ExtendedLearnerShadowModelId,
  type ExtendedShadowComparisonRow,
  type ExtendedShadowModelSummary,
  type FsrsBistableShadowSummary,
} from "../opening/learner-shadow-predictions";
