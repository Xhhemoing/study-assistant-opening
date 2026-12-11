import type { NormalizedCropRect } from "./workbench-contract";

/**
 * Dual-gate <80% stop-loss evaluator (02 §3.2 + Wave 4A P1 #2):
 * Gate 1: Stratified cohort 95% one-sided Wilson lower confidence bound >= 0.80 & IoU >= 0.50.
 * Gate 2: Per-image 5-point geometric & provenance registration check.
 * Strictly separates:
 * - "paper" (draw vermilion open-arc on proportional same-origin SVG)
 * - "step-list" (proven unique first error, photo uncalibrated -> vermilion row in step list)
 * - "neutral-unknown" (prior unknown barrier or unordered parallel errors -> ZERO vermilion)
 */

export type CohortStratumMetrics = Readonly<{
  stratumId: string;
  sampleCount: number;
  localizedHits: number;
  medianIoU: number;
  falsePositiveOnCorrectCount: number;
}>;

export type PerImageRegistrationInput = Readonly<{
  expectedImageHash: string;
  actualImageHash: string;
  expectedTransformVersion: number;
  actualTransformVersion: number;
  expectedRevision: number;
  actualRevision: number;
  untokenizedStepCount: number;
  readingOrderAmbiguous: boolean;
  targetBbox: NormalizedCropRect | null;
  maxNeighborIoU: number;
  hasUniqueProvenFirstError: boolean;
  hasPriorUnknownBarrier: boolean;
  keySymbolConfidence: number;
  calibratedThreshold?: number;
}>;

export type OverlayGateDecision =
  | Readonly<{ mode: "paper"; cohortLcb: number }>
  | Readonly<{ mode: "step-list"; reason: string; cohortLcb: number }>
  | Readonly<{ mode: "neutral-unknown"; reason: string }>;

/** One-sided 95% Wilson score lower bound (z = 1.6448536). */
export function wilsonLowerBound95(hits: number, total: number): number {
  if (total <= 0 || hits <= 0) return 0;
  const p = Math.min(1, hits / total);
  const z = 1.6448536269514722;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (center - margin) / denom);
}

export function normalizedBboxAreaRatio(rect: NormalizedCropRect): number {
  const w = Math.max(0, Math.min(1000, rect.x1) - Math.max(0, rect.x0));
  const h = Math.max(0, Math.min(1000, rect.y1) - Math.max(0, rect.y0));
  return (w * h) / 1_000_000;
}

export function evaluateDraftOverlayGate(
  cohort: CohortStratumMetrics,
  image: PerImageRegistrationInput,
): OverlayGateDecision {
  // Separation rule (Dot P1 #2): never emit a vermilion mark when root cause is not uniquely proven.
  if (image.hasPriorUnknownBarrier || !image.hasUniqueProvenFirstError) {
    return {
      mode: "neutral-unknown",
      reason: image.hasPriorUnknownBarrier
        ? "前序步骤暂无法自动核对，不标红错"
        : "未证明唯一根因错步，转冷静核对态",
    };
  }

  const cohortLcb = wilsonLowerBound95(cohort.localizedHits, cohort.sampleCount);
  if (cohort.falsePositiveOnCorrectCount > 0) {
    return { mode: "step-list", reason: "该版式存在正确稿误圈记录，已熔断退回步骤列表", cohortLcb };
  }
  if (cohortLcb < 0.8 || cohort.medianIoU < 0.5) {
    return { mode: "step-list", reason: "该草稿版式定位准确率未达 80% 标准，已切为步骤列表", cohortLcb };
  }

  if (
    image.expectedImageHash !== image.actualImageHash ||
    image.expectedTransformVersion !== image.actualTransformVersion ||
    image.expectedRevision !== image.actualRevision
  ) {
    return { mode: "step-list", reason: "原图版本已变更，退回步骤列表避免框位漂移", cohortLcb };
  }
  if (image.untokenizedStepCount > 0) {
    return { mode: "step-list", reason: "存在未完整切分的手写行，退回步骤列表", cohortLcb };
  }
  if (image.readingOrderAmbiguous || !image.targetBbox) {
    return { mode: "step-list", reason: "草稿行序或行框不明确，退回步骤列表", cohortLcb };
  }
  const area = normalizedBboxAreaRatio(image.targetBbox);
  if (area < 0.004 || area > 0.62 || image.maxNeighborIoU > 0.36) {
    return { mode: "step-list", reason: "目标行框比例或与邻行重叠超限，退回步骤列表", cohortLcb };
  }
  const threshold = image.calibratedThreshold ?? 0.88;
  if (image.keySymbolConfidence < threshold) {
    return { mode: "step-list", reason: "关键符号识别置信不足，退回步骤列表并保留改字", cohortLcb };
  }
  return { mode: "paper", cohortLcb };
}
