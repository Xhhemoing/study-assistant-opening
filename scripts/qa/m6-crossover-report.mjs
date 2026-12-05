import { lstat, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const SCHEMA_VERSION = "m6-crossover-report/v1";
export const DEFAULT_DELAYED_WINDOW_DAYS = 7;
export const SMALL_SAMPLE_THRESHOLD = 20;
export const SMALL_SAMPLE_CAVEAT =
  "Feasibility / effect-size estimate only — small sample does not certify efficacy, non-inferiority, or absence of harm.";
export const SYNTHETIC_DEMO_WATERMARK = "SYNTHETIC_DEMO_DATA — NOT REAL LEARNER EVIDENCE";

export const VALID_SEQUENCES = Object.freeze(new Set(["aistudy_first", "baseline_first"]));
export const VALID_CONDITIONS = Object.freeze(["aistudy", "baseline"]);
export const VALID_OUTCOMES = Object.freeze(
  new Set(["unaided_correct", "unaided_wrong", "assisted", "ungradable", "missing"]),
);
export const VALID_CONFIDENCES = Object.freeze(new Set(["low", "medium", "high"]));

const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const SD_ZERO_EPSILON = 1e-12;

export class M6ValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "M6ValidationError";
    this.code = code;
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeZero(value) {
  return value === 0 ? 0 : value;
}

function assertNonEmptyString(value, fieldPath) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new M6ValidationError(
      "INVALID_SCHEMA",
      `${fieldPath} must be a non-empty string.`,
    );
  }
  return value.trim();
}

function assertFiniteNumber(value, fieldPath, { min = -Infinity, exclusiveMin = false } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new M6ValidationError(
      "INVALID_SCHEMA",
      `${fieldPath} must be a finite number.`,
    );
  }
  if (exclusiveMin ? value <= min : value < min) {
    const comparator = exclusiveMin ? `> ${min}` : `>= ${min}`;
    throw new M6ValidationError(
      "INVALID_SCHEMA",
      `${fieldPath} must be ${comparator}.`,
    );
  }
  return value;
}

function validateItem(rawItem, fieldPath) {
  if (!isPlainObject(rawItem)) {
    throw new M6ValidationError("INVALID_SCHEMA", `${fieldPath} must be a plain object.`);
  }
  if (typeof rawItem.outcome !== "string" || !VALID_OUTCOMES.has(rawItem.outcome)) {
    throw new M6ValidationError(
      "INVALID_SCHEMA",
      `${fieldPath}.outcome must be one of: ${[...VALID_OUTCOMES].join(", ")}.`,
    );
  }

  let confidence = null;
  if (rawItem.confidence !== undefined && rawItem.confidence !== null) {
    if (typeof rawItem.confidence !== "string" || !VALID_CONFIDENCES.has(rawItem.confidence)) {
      throw new M6ValidationError(
        "INVALID_SCHEMA",
        `${fieldPath}.confidence must be one of: ${[...VALID_CONFIDENCES].join(", ")}, or null.`,
      );
    }
    confidence = rawItem.confidence;
  }

  return {
    outcome: rawItem.outcome,
    confidence,
  };
}

function validateConditionRecord(rawCondition, fieldPath, { droppedOut }) {
  if (!isPlainObject(rawCondition)) {
    throw new M6ValidationError("INVALID_SCHEMA", `${fieldPath} must be a plain object.`);
  }

  const unitId = assertNonEmptyString(rawCondition.unitId, `${fieldPath}.unitId`);

  if (!Array.isArray(rawCondition.items)) {
    throw new M6ValidationError("INVALID_SCHEMA", `${fieldPath}.items must be an array.`);
  }
  const items = rawCondition.items.map((item, idx) =>
    validateItem(item, `${fieldPath}.items[${idx}]`),
  );

  const hasAttemptedItems = items.some(
    (item) =>
      item.outcome === "unaided_correct"
      || item.outcome === "unaided_wrong"
      || item.outcome === "assisted",
  );
  const requirePositiveStudyMinutes = !droppedOut || hasAttemptedItems;
  const effectiveStudyMinutes = assertFiniteNumber(
    rawCondition.effectiveStudyMinutes,
    `${fieldPath}.effectiveStudyMinutes`,
    { min: 0, exclusiveMin: requirePositiveStudyMinutes },
  );
  const effectiveTestMinutes = assertFiniteNumber(
    rawCondition.effectiveTestMinutes,
    `${fieldPath}.effectiveTestMinutes`,
    { min: 0, exclusiveMin: false },
  );

  return {
    unitId,
    effectiveStudyMinutes,
    effectiveTestMinutes,
    items,
  };
}

function validateDataset(rawDataset) {
  if (!isPlainObject(rawDataset)) {
    throw new M6ValidationError("INVALID_SCHEMA", "Dataset root must be a JSON object.");
  }

  const studyId = assertNonEmptyString(rawDataset.studyId, "studyId");
  const domain = assertNonEmptyString(rawDataset.domain, "domain");

  let delayedWindowDays = DEFAULT_DELAYED_WINDOW_DAYS;
  if (rawDataset.delayedWindowDays !== undefined) {
    delayedWindowDays = assertFiniteNumber(rawDataset.delayedWindowDays, "delayedWindowDays", {
      min: 0,
      exclusiveMin: true,
    });
  }

  let isSynthetic = false;
  if (rawDataset.synthetic !== undefined) {
    if (typeof rawDataset.synthetic !== "boolean") {
      throw new M6ValidationError("INVALID_SCHEMA", "synthetic must be a boolean when provided.");
    }
    isSynthetic = rawDataset.synthetic;
  }

  let watermark = isSynthetic ? SYNTHETIC_DEMO_WATERMARK : null;
  if (rawDataset.watermark !== undefined && rawDataset.watermark !== null) {
    watermark = assertNonEmptyString(rawDataset.watermark, "watermark");
  }

  if (!Array.isArray(rawDataset.participants)) {
    throw new M6ValidationError("INVALID_SCHEMA", "participants must be an array.");
  }

  const seenIds = new Set();
  const participants = rawDataset.participants.map((rawParticipant, idx) => {
    const pPath = `participants[${idx}]`;
    if (!isPlainObject(rawParticipant)) {
      throw new M6ValidationError("INVALID_SCHEMA", `${pPath} must be a plain object.`);
    }

    const participantId = assertNonEmptyString(
      rawParticipant.participantId,
      `${pPath}.participantId`,
    );
    if (seenIds.has(participantId)) {
      throw new M6ValidationError(
        "DUPLICATE_PARTICIPANT",
        `Duplicate participantId "${participantId}" at ${pPath}.`,
      );
    }
    seenIds.add(participantId);

    if (
      typeof rawParticipant.sequence !== "string"
      || !VALID_SEQUENCES.has(rawParticipant.sequence)
    ) {
      throw new M6ValidationError(
        "INVALID_SCHEMA",
        `${pPath}.sequence must be "aistudy_first" or "baseline_first".`,
      );
    }

    if (typeof rawParticipant.droppedOut !== "boolean") {
      throw new M6ValidationError("INVALID_SCHEMA", `${pPath}.droppedOut must be a boolean.`);
    }

    if (!isPlainObject(rawParticipant.conditions)) {
      throw new M6ValidationError(
        "INVALID_SCHEMA",
        `${pPath}.conditions must be a plain object.`,
      );
    }

    for (const key of Object.keys(rawParticipant.conditions)) {
      if (!VALID_CONDITIONS.includes(key)) {
        throw new M6ValidationError(
          "INVALID_SCHEMA",
          `${pPath}.conditions contains unsupported condition key "${key}". Allowed: aistudy, baseline.`,
        );
      }
    }

    const aistudy =
      rawParticipant.conditions.aistudy !== undefined
      && rawParticipant.conditions.aistudy !== null
        ? validateConditionRecord(
            rawParticipant.conditions.aistudy,
            `${pPath}.conditions.aistudy`,
            { droppedOut: rawParticipant.droppedOut },
          )
        : null;

    const baseline =
      rawParticipant.conditions.baseline !== undefined
      && rawParticipant.conditions.baseline !== null
        ? validateConditionRecord(
            rawParticipant.conditions.baseline,
            `${pPath}.conditions.baseline`,
            { droppedOut: rawParticipant.droppedOut },
          )
        : null;

    return {
      participantId,
      sequence: rawParticipant.sequence,
      droppedOut: rawParticipant.droppedOut,
      conditions: {
        aistudy,
        baseline,
      },
    };
  });

  return {
    studyId,
    domain,
    delayedWindowDays,
    isSynthetic,
    watermark,
    participants,
  };
}

function emptyItemCounts() {
  return {
    totalScheduledItems: 0,
    unaidedCorrect: 0,
    unaidedWrong: 0,
    unaidedGradable: 0,
    assisted: 0,
    ungradable: 0,
    missing: 0,
  };
}

function emptyConfidenceBreakdown() {
  return {
    high: { unaidedCorrect: 0, unaidedWrong: 0, total: 0, unaidedAccuracy: null },
    medium: { unaidedCorrect: 0, unaidedWrong: 0, total: 0, unaidedAccuracy: null },
    low: { unaidedCorrect: 0, unaidedWrong: 0, total: 0, unaidedAccuracy: null },
    unreported: { unaidedCorrect: 0, unaidedWrong: 0, total: 0, unaidedAccuracy: null },
  };
}

function finalizeConfidenceBreakdown(breakdown) {
  for (const tier of Object.values(breakdown)) {
    tier.total = tier.unaidedCorrect + tier.unaidedWrong;
    tier.unaidedAccuracy = tier.total > 0 ? normalizeZero(tier.unaidedCorrect / tier.total) : null;
  }
  return breakdown;
}

function summarizeParticipantCondition(condition) {
  const counts = emptyItemCounts();
  const confidenceBreakdown = emptyConfidenceBreakdown();

  for (const item of condition.items) {
    counts.totalScheduledItems += 1;
    switch (item.outcome) {
      case "unaided_correct": {
        counts.unaidedCorrect += 1;
        counts.unaidedGradable += 1;
        const tierKey = item.confidence ?? "unreported";
        confidenceBreakdown[tierKey].unaidedCorrect += 1;
        break;
      }
      case "unaided_wrong": {
        counts.unaidedWrong += 1;
        counts.unaidedGradable += 1;
        const tierKey = item.confidence ?? "unreported";
        confidenceBreakdown[tierKey].unaidedWrong += 1;
        break;
      }
      case "assisted":
        counts.assisted += 1;
        break;
      case "ungradable":
        counts.ungradable += 1;
        break;
      case "missing":
        counts.missing += 1;
        break;
    }
  }

  finalizeConfidenceBreakdown(confidenceBreakdown);

  const unaidedAccuracy =
    counts.unaidedGradable > 0
      ? normalizeZero(counts.unaidedCorrect / counts.unaidedGradable)
      : null;

  const studyHours = condition.effectiveStudyMinutes / 60;
  const testHours = condition.effectiveTestMinutes / 60;

  // Never fill unknown (zero gradable unaided items) as 0 in time-normalized capability metrics.
  const unaidedCorrectPerStudyHour =
    counts.unaidedGradable > 0 && studyHours > 0
      ? normalizeZero(counts.unaidedCorrect / studyHours)
      : null;

  const unaidedAccuracyPerTestHour =
    unaidedAccuracy !== null && testHours > 0
      ? normalizeZero(unaidedAccuracy / testHours)
      : null;

  const highTier = confidenceBreakdown.high;
  const overconfidence = {
    highConfidenceWrong: highTier.unaidedWrong,
    highConfidenceTotal: highTier.total,
    highConfidenceWrongRate:
      highTier.total > 0 ? normalizeZero(highTier.unaidedWrong / highTier.total) : null,
  };

  return {
    unitId: condition.unitId,
    effectiveStudyMinutes: condition.effectiveStudyMinutes,
    effectiveTestMinutes: condition.effectiveTestMinutes,
    counts,
    unaidedAccuracy,
    unaidedCorrectPerStudyHour,
    unaidedAccuracyPerTestHour,
    overconfidence,
    confidenceBreakdown,
  };
}

function computeMean(values) {
  if (values.length === 0) return null;
  const total = values.reduce((acc, value) => acc + value, 0);
  return normalizeZero(total / values.length);
}

function computeMedian(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return normalizeZero(sorted[mid]);
  }
  return normalizeZero((sorted[mid - 1] + sorted[mid]) / 2);
}

function computeSampleSd(values, mean) {
  if (values.length < 2 || mean === null) return null;
  const sumSquaredDiffs = values.reduce((acc, value) => {
    const diff = value - mean;
    return acc + diff * diff;
  }, 0);
  const variance = sumSquaredDiffs / (values.length - 1);
  const sd = Math.sqrt(variance);
  return sd <= SD_ZERO_EPSILON ? 0 : sd;
}

// Two-sided 95% Student-t critical values for df = 1..30 (alpha = 0.05).
const STUDENT_T_95_CRITICAL = Object.freeze([
  0,
  12.706205, 4.302653, 3.182446, 2.776445, 2.570582,
  2.446912, 2.364624, 2.306004, 2.262157, 2.228139,
  2.200985, 2.178813, 2.160369, 2.144787, 2.131450,
  2.119905, 2.109816, 2.100922, 2.093024, 2.085963,
  2.079614, 2.073873, 2.068658, 2.063899, 2.059539,
  2.055529, 2.051831, 2.048407, 2.045230, 2.042272,
]);

function studentT95Critical(df) {
  if (df <= 0) return null;
  if (df < STUDENT_T_95_CRITICAL.length) return STUDENT_T_95_CRITICAL[df];
  // 4-term Cornish-Fisher expansion for two-sided 95% Student-t quantile (error < 1e-6 for df >= 31).
  const z = 1.959963984540054;
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  const g1 = (z3 + z) / 4;
  const g2 = (5 * z5 + 16 * z3 + 3 * z) / 96;
  const g3 = (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / 384;
  return z + g1 / df + g2 / (df * df) + g3 / (df * df * df);
}

function summarizePairedDeltas(deltas) {
  const pairedN = deltas.length;
  if (pairedN === 0) {
    return {
      pairedN: 0,
      mean: null,
      median: null,
      sd: null,
      cohensDz: null,
      ci95: null,
    };
  }
  const mean = computeMean(deltas);
  const median = computeMedian(deltas);
  const sd = computeSampleSd(deltas, mean);
  const cohensDz =
    pairedN >= 2 && sd !== null && sd > 0 ? normalizeZero(mean / sd) : null;
  let ci95 = null;
  if (pairedN >= 2 && mean !== null && sd !== null) {
    const tCrit = studentT95Critical(pairedN - 1);
    const halfWidth = tCrit * (sd / Math.sqrt(pairedN));
    ci95 = {
      lower: normalizeZero(mean - halfWidth),
      upper: normalizeZero(mean + halfWidth),
    };
  }

  return {
    pairedN,
    mean,
    median,
    sd,
    cohensDz,
    ci95,
  };
}

function aggregateCondition(participantSummaries, conditionKey) {
  const counts = emptyItemCounts();
  const confidenceBreakdown = emptyConfidenceBreakdown();

  const accuracies = [];
  const studyMinutesList = [];
  const testMinutesList = [];
  const correctPerStudyHourList = [];
  const accuracyPerTestHourList = [];

  let participantCount = 0;
  let validUnaidedParticipantCount = 0;

  for (const participant of participantSummaries) {
    const summary = participant.conditions[conditionKey];
    if (!summary) continue;

    participantCount += 1;
    studyMinutesList.push(summary.effectiveStudyMinutes);
    testMinutesList.push(summary.effectiveTestMinutes);

    counts.totalScheduledItems += summary.counts.totalScheduledItems;
    counts.unaidedCorrect += summary.counts.unaidedCorrect;
    counts.unaidedWrong += summary.counts.unaidedWrong;
    counts.unaidedGradable += summary.counts.unaidedGradable;
    counts.assisted += summary.counts.assisted;
    counts.ungradable += summary.counts.ungradable;
    counts.missing += summary.counts.missing;

    for (const tierKey of Object.keys(confidenceBreakdown)) {
      confidenceBreakdown[tierKey].unaidedCorrect +=
        summary.confidenceBreakdown[tierKey].unaidedCorrect;
      confidenceBreakdown[tierKey].unaidedWrong +=
        summary.confidenceBreakdown[tierKey].unaidedWrong;
    }

    if (summary.unaidedAccuracy !== null) {
      validUnaidedParticipantCount += 1;
      accuracies.push(summary.unaidedAccuracy);
    }
    if (summary.unaidedCorrectPerStudyHour !== null) {
      correctPerStudyHourList.push(summary.unaidedCorrectPerStudyHour);
    }
    if (summary.unaidedAccuracyPerTestHour !== null) {
      accuracyPerTestHourList.push(summary.unaidedAccuracyPerTestHour);
    }
  }

  finalizeConfidenceBreakdown(confidenceBreakdown);

  const pooledUnaidedAccuracy =
    counts.unaidedGradable > 0
      ? normalizeZero(counts.unaidedCorrect / counts.unaidedGradable)
      : null;

  const highTier = confidenceBreakdown.high;
  const overconfidence = {
    highConfidenceWrong: highTier.unaidedWrong,
    highConfidenceTotal: highTier.total,
    highConfidenceWrongRate:
      highTier.total > 0 ? normalizeZero(highTier.unaidedWrong / highTier.total) : null,
  };

  const omittedConditionParticipantCount = participantSummaries.length - participantCount;
  const scheduledItemsDenominatorComplete = omittedConditionParticipantCount === 0;

  return {
    participantCount,
    omittedConditionParticipantCount,
    scheduledItemsDenominatorComplete,
    validUnaidedParticipantCount,
    counts,
    pooledUnaidedAccuracy,
    meanParticipantUnaidedAccuracy: computeMean(accuracies),
    medianParticipantUnaidedAccuracy: computeMedian(accuracies),
    meanEffectiveStudyMinutes: computeMean(studyMinutesList),
    meanEffectiveTestMinutes: computeMean(testMinutesList),
    meanUnaidedCorrectPerStudyHour: computeMean(correctPerStudyHourList),
    medianUnaidedCorrectPerStudyHour: computeMedian(correctPerStudyHourList),
    meanUnaidedAccuracyPerTestHour: computeMean(accuracyPerTestHourList),
    medianUnaidedAccuracyPerTestHour: computeMedian(accuracyPerTestHourList),
    overconfidence,
    confidenceBreakdown,
  };
}

/**
 * Evaluate an M6 7-day delayed unaided within-subject crossover dataset.
 * Fails closed with M6ValidationError on malformed inputs.
 */
export function evaluateM6Crossover(rawDataset) {
  const dataset = validateDataset(rawDataset);

  let completedBothCount = 0;
  let droppedOutCount = 0;
  let incompleteNonDropoutCount = 0;
  const sequenceBalance = {
    aistudy_first: 0,
    baseline_first: 0,
    completedBoth: {
      aistudy_first: 0,
      baseline_first: 0,
    },
    isBalanced: false,
  };

  const participantSummaries = [];
  const pairedByParticipant = [];
  const accuracyDeltas = [];
  const correctPerStudyHourDeltas = [];
  const accuracyPerTestHourDeltas = [];

  for (const participant of dataset.participants) {
    sequenceBalance[participant.sequence] += 1;

    const aistudySummary = participant.conditions.aistudy
      ? summarizeParticipantCondition(participant.conditions.aistudy)
      : null;
    const baselineSummary = participant.conditions.baseline
      ? summarizeParticipantCondition(participant.conditions.baseline)
      : null;

    const completedBoth =
      !participant.droppedOut && aistudySummary !== null && baselineSummary !== null;

    if (participant.droppedOut) {
      droppedOutCount += 1;
    } else if (completedBoth) {
      completedBothCount += 1;
      sequenceBalance.completedBoth[participant.sequence] += 1;
    } else {
      incompleteNonDropoutCount += 1;
    }

    const pairedEligible =
      completedBoth
      && aistudySummary.counts.unaidedGradable > 0
      && baselineSummary.counts.unaidedGradable > 0;

    if (pairedEligible) {
      const unaidedAccuracyDelta = normalizeZero(
        aistudySummary.unaidedAccuracy - baselineSummary.unaidedAccuracy,
      );
      accuracyDeltas.push(unaidedAccuracyDelta);

      let unaidedCorrectPerStudyHourDelta = null;
      if (
        aistudySummary.unaidedCorrectPerStudyHour !== null
        && baselineSummary.unaidedCorrectPerStudyHour !== null
      ) {
        unaidedCorrectPerStudyHourDelta = normalizeZero(
          aistudySummary.unaidedCorrectPerStudyHour
            - baselineSummary.unaidedCorrectPerStudyHour,
        );
        correctPerStudyHourDeltas.push(unaidedCorrectPerStudyHourDelta);
      }

      let unaidedAccuracyPerTestHourDelta = null;
      if (
        aistudySummary.unaidedAccuracyPerTestHour !== null
        && baselineSummary.unaidedAccuracyPerTestHour !== null
      ) {
        unaidedAccuracyPerTestHourDelta = normalizeZero(
          aistudySummary.unaidedAccuracyPerTestHour
            - baselineSummary.unaidedAccuracyPerTestHour,
        );
        accuracyPerTestHourDeltas.push(unaidedAccuracyPerTestHourDelta);
      }

      pairedByParticipant.push({
        participantId: participant.participantId,
        sequence: participant.sequence,
        unaidedAccuracyDelta,
        unaidedCorrectPerStudyHourDelta,
        unaidedAccuracyPerTestHourDelta,
      });
    }

    participantSummaries.push({
      participantId: participant.participantId,
      sequence: participant.sequence,
      droppedOut: participant.droppedOut,
      completedBoth,
      pairedEligible,
      conditions: {
        aistudy: aistudySummary,
        baseline: baselineSummary,
      },
    });
  }

  const enrolledCount = dataset.participants.length;
  sequenceBalance.isBalanced =
    sequenceBalance.aistudy_first === sequenceBalance.baseline_first;

  const pairedN = accuracyDeltas.length;
  const isSmallSample = pairedN < SMALL_SAMPLE_THRESHOLD;

  return {
    schemaVersion: SCHEMA_VERSION,
    studyId: dataset.studyId,
    domain: dataset.domain,
    delayedWindowDays: dataset.delayedWindowDays,
    isSynthetic: dataset.isSynthetic,
    watermark: dataset.watermark,
    funnel: {
      enrolledCount,
      completedBothCount,
      droppedOutCount,
      incompleteNonDropoutCount,
      completionRate: enrolledCount > 0 ? normalizeZero(completedBothCount / enrolledCount) : null,
      dropoutRate: enrolledCount > 0 ? normalizeZero(droppedOutCount / enrolledCount) : null,
      sequenceBalance,
    },
    conditions: {
      aistudy: aggregateCondition(participantSummaries, "aistudy"),
      baseline: aggregateCondition(participantSummaries, "baseline"),
    },
    paired: {
      pairedN,
      smallSampleThreshold: SMALL_SAMPLE_THRESHOLD,
      isSmallSample,
      smallSampleCaveat: isSmallSample ? SMALL_SAMPLE_CAVEAT : null,
      unaidedAccuracyDelta: summarizePairedDeltas(accuracyDeltas),
      unaidedCorrectPerStudyHourDelta: summarizePairedDeltas(correctPerStudyHourDeltas),
      unaidedAccuracyPerTestHourDelta: summarizePairedDeltas(accuracyPerTestHourDeltas),
      byParticipant: pairedByParticipant,
    },
    participants: participantSummaries,
  };
}

function fmtPercent(value, { signed = false } = {}) {
  if (value === null || value === undefined) return "N/A (null)";
  const pct = value * 100;
  const sign = signed && pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

function fmtNumber(value, decimals = 2, { signed = false } = {}) {
  if (value === null || value === undefined) return "N/A (null)";
  const sign = signed && value > 0 ? "+" : "";
  return `${sign}${value.toFixed(decimals)}`;
}

function fmtFraction(numerator, denominator, rate) {
  if (denominator === 0 || rate === null) {
    return `${numerator}/${denominator} (null)`;
  }
  return `${numerator}/${denominator} (${fmtPercent(rate)})`;
}

function escapeMdCell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/**
 * Render an evaluated M6 crossover report as deterministic Markdown.
 */
export function formatM6MarkdownReport(report) {
  const lines = [];

  lines.push(`# M6 Delayed Unaided Crossover Efficacy Report — ${escapeMdCell(report.studyId)}`);
  lines.push("");

  if (report.isSynthetic || report.watermark) {
    lines.push(`> **WATERMARK:** ${report.watermark ?? SYNTHETIC_DEMO_WATERMARK}`);
    lines.push("");
  }

  if (report.paired.smallSampleCaveat) {
    lines.push(`> **SMALL-SAMPLE CAVEAT (pairedN = ${report.paired.pairedN} < ${report.paired.smallSampleThreshold}):** ${report.paired.smallSampleCaveat}`);
    lines.push("");
  }

  lines.push("## Study Metadata");
  lines.push("");
  lines.push(`- **Study ID:** \`${escapeMdCell(report.studyId)}\``);
  lines.push(`- **Domain:** \`${escapeMdCell(report.domain)}\``);
  lines.push(`- **Delayed Window:** ${report.delayedWindowDays} days (unaided unseen items)`);
  lines.push(`- **Schema Version:** \`${report.schemaVersion}\``);
  lines.push("");

  const { funnel, conditions, paired } = report;

  lines.push("## Cohort Funnel & Crossover Balance");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(`| Enrolled Participants | ${funnel.enrolledCount} |`);
  lines.push(
    `| Completed Both Conditions | ${funnel.completedBothCount} (${fmtPercent(funnel.completionRate)}) |`,
  );
  lines.push(
    `| Dropped Out (never hidden) | ${funnel.droppedOutCount} (${fmtPercent(funnel.dropoutRate)}) |`,
  );
  lines.push(`| Incomplete (non-dropout) | ${funnel.incompleteNonDropoutCount} |`);
  lines.push(`| Paired Eligible (\`pairedN\`) | ${paired.pairedN} |`);
  lines.push(
    `| Sequence Balance (Enrolled) | \`aistudy_first\`: ${funnel.sequenceBalance.aistudy_first} vs \`baseline_first\`: ${funnel.sequenceBalance.baseline_first} (${funnel.sequenceBalance.isBalanced ? "balanced" : "imbalanced"}) |`,
  );
  lines.push(
    `| Sequence Balance (Completed Both) | \`aistudy_first\`: ${funnel.sequenceBalance.completedBoth.aistudy_first} vs \`baseline_first\`: ${funnel.sequenceBalance.completedBoth.baseline_first} |`,
  );
  lines.push("");

  lines.push("## Item-Level Outcome Denominators by Condition");
  lines.push("");
  lines.push(
    "Denominator rule (`DECISIONS.md` L574): `unaidedGradable = unaidedCorrect + unaidedWrong`. `assisted`, `ungradable`, and `missing` are reported separately and NEVER treated as `0` (wrong); zero denominator returns `null`.",
  );
  lines.push("");
  lines.push(
    "| Condition | Recorded Arms | Omitted Arms (Unknown Items) | Scheduled (Recorded) | Unaided Correct | Unaided Wrong | Unaided Gradable | Assisted | Ungradable | Missing | Pooled Unaided Accuracy |",
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const key of VALID_CONDITIONS) {
    const cond = conditions[key];
    const c = cond.counts;
    lines.push(
      `| \`${key}\` | ${cond.participantCount} | ${cond.omittedConditionParticipantCount} | ${c.totalScheduledItems} | ${c.unaidedCorrect} | ${c.unaidedWrong} | ${c.unaidedGradable} | ${c.assisted} | ${c.ungradable} | ${c.missing} | ${fmtFraction(c.unaidedCorrect, c.unaidedGradable, cond.pooledUnaidedAccuracy)} |`,
    );
  }
  if (
    !conditions.aistudy.scheduledItemsDenominatorComplete
    || !conditions.baseline.scheduledItemsDenominatorComplete
  ) {
    lines.push("");
    lines.push(
      `> **UNKNOWN UNRECORDED-ARM DENOMINATOR:** Enrolled participants without a condition record (\`aistudy\` omitted: ${conditions.aistudy.omittedConditionParticipantCount}, \`baseline\` omitted: ${conditions.baseline.omittedConditionParticipantCount}) have unknown scheduled/missing item counts; the item totals above cover recorded arms only.`,
    );
  }
  lines.push("");

  lines.push("## Condition Performance & Time-Normalized Metrics");
  lines.push("");
  lines.push(
    "Both time-normalized formulas are reported separately and never conflated (`DECISIONS.md` L574): `unaidedCorrectPerStudyHour` = `unaidedCorrect / (effectiveStudyMinutes / 60)`; `unaidedAccuracyPerTestHour` = `unaidedAccuracy / (effectiveTestMinutes / 60)`.",
  );
  lines.push("");
  lines.push(
    "| Condition | Valid Unaided N | Mean Accuracy | Median Accuracy | Mean Study Min | Mean Test Min | Mean Unaided Correct / Study Hr | Median Unaided Correct / Study Hr | Mean Unaided Accuracy / Test Hr | Median Unaided Accuracy / Test Hr |",
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const key of VALID_CONDITIONS) {
    const cond = conditions[key];
    lines.push(
      `| \`${key}\` | ${cond.validUnaidedParticipantCount} | ${fmtPercent(cond.meanParticipantUnaidedAccuracy)} | ${fmtPercent(cond.medianParticipantUnaidedAccuracy)} | ${fmtNumber(cond.meanEffectiveStudyMinutes, 1)} | ${fmtNumber(cond.meanEffectiveTestMinutes, 1)} | ${fmtNumber(cond.meanUnaidedCorrectPerStudyHour, 3)} | ${fmtNumber(cond.medianUnaidedCorrectPerStudyHour, 3)} | ${fmtNumber(cond.meanUnaidedAccuracyPerTestHour, 3)} | ${fmtNumber(cond.medianUnaidedAccuracyPerTestHour, 3)} |`,
    );
  }
  lines.push("");

  const fmtPercentInterval = (ci) =>
    ci ? `[${fmtPercent(ci.lower, { signed: true })}, ${fmtPercent(ci.upper, { signed: true })}]` : "N/A";
  const fmtNumberInterval = (ci, digits = 3) =>
    ci ? `[${fmtNumber(ci.lower, digits, { signed: true })}, ${fmtNumber(ci.upper, digits, { signed: true })}]` : "N/A";

  lines.push("## Paired Within-Subject Deltas (`aistudy - baseline`)");
  lines.push("");
  lines.push("| Metric | Paired N | Mean Delta | 95% CI (Paired t) | Median Delta | SD of Deltas | Cohen's dz |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  lines.push(
    `| \`unaidedAccuracy\` | ${paired.unaidedAccuracyDelta.pairedN} | ${fmtPercent(paired.unaidedAccuracyDelta.mean, { signed: true })} | ${fmtPercentInterval(paired.unaidedAccuracyDelta.ci95)} | ${fmtPercent(paired.unaidedAccuracyDelta.median, { signed: true })} | ${fmtPercent(paired.unaidedAccuracyDelta.sd)} | ${fmtNumber(paired.unaidedAccuracyDelta.cohensDz, 3, { signed: true })} |`,
  );
  lines.push(
    `| \`unaidedCorrectPerStudyHour\` | ${paired.unaidedCorrectPerStudyHourDelta.pairedN} | ${fmtNumber(paired.unaidedCorrectPerStudyHourDelta.mean, 3, { signed: true })} | ${fmtNumberInterval(paired.unaidedCorrectPerStudyHourDelta.ci95, 3)} | ${fmtNumber(paired.unaidedCorrectPerStudyHourDelta.median, 3, { signed: true })} | ${fmtNumber(paired.unaidedCorrectPerStudyHourDelta.sd, 3)} | ${fmtNumber(paired.unaidedCorrectPerStudyHourDelta.cohensDz, 3, { signed: true })} |`,
  );
  lines.push(
    `| \`unaidedAccuracyPerTestHour\` | ${paired.unaidedAccuracyPerTestHourDelta.pairedN} | ${fmtNumber(paired.unaidedAccuracyPerTestHourDelta.mean, 3, { signed: true })} | ${fmtNumberInterval(paired.unaidedAccuracyPerTestHourDelta.ci95, 3)} | ${fmtNumber(paired.unaidedAccuracyPerTestHourDelta.median, 3, { signed: true })} | ${fmtNumber(paired.unaidedAccuracyPerTestHourDelta.sd, 3)} | ${fmtNumber(paired.unaidedAccuracyPerTestHourDelta.cohensDz, 3, { signed: true })} |`,
  );
  lines.push("");

  lines.push("## Overconfidence Trap Metric (R8)");
  lines.push("");
  lines.push(
    "Computed strictly over `unaidedGradable` items (`unaided_correct` + `unaided_wrong`) with pre-grading `confidence === \"high\"`: `highConfidenceWrongRate = highConfidenceWrong / highConfidenceTotal`.",
  );
  lines.push("");
  lines.push(
    "| Condition | High-Confidence Wrong / Total (`highConfidenceWrongRate`) | High Acc | Medium Acc | Low Acc | Unreported Acc |",
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const key of VALID_CONDITIONS) {
    const cond = conditions[key];
    const oc = cond.overconfidence;
    const cb = cond.confidenceBreakdown;
    lines.push(
      `| \`${key}\` | ${fmtFraction(oc.highConfidenceWrong, oc.highConfidenceTotal, oc.highConfidenceWrongRate)} | ${fmtFraction(cb.high.unaidedCorrect, cb.high.total, cb.high.unaidedAccuracy)} | ${fmtFraction(cb.medium.unaidedCorrect, cb.medium.total, cb.medium.unaidedAccuracy)} | ${fmtFraction(cb.low.unaidedCorrect, cb.low.total, cb.low.unaidedAccuracy)} | ${fmtFraction(cb.unreported.unaidedCorrect, cb.unreported.total, cb.unreported.unaidedAccuracy)} |`,
    );
  }
  lines.push("");

  lines.push("## Per-Participant Breakdown (All Enrolled Learners)");
  lines.push("");
  lines.push(
    "| Participant | Sequence | Dropped Out | Paired | AIstudy Acc (c/g) | AIstudy Study/Test Min | AIstudy Correct/StudyHr | AIstudy Acc/TestHr | Baseline Acc (c/g) | Baseline Study/Test Min | Baseline Correct/StudyHr | Baseline Acc/TestHr |",
  );
  lines.push(
    "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );

  for (const p of report.participants) {
    const a = p.conditions.aistudy;
    const b = p.conditions.baseline;
    const fmtCondAcc = (s) =>
      s ? fmtFraction(s.counts.unaidedCorrect, s.counts.unaidedGradable, s.unaidedAccuracy) : "—";
    const fmtCondMin = (s) =>
      s ? `${fmtNumber(s.effectiveStudyMinutes, 0)}m / ${fmtNumber(s.effectiveTestMinutes, 0)}m` : "—";
    const fmtCondCpsh = (s) => (s ? fmtNumber(s.unaidedCorrectPerStudyHour, 2) : "—");
    const fmtCondApth = (s) => (s ? fmtNumber(s.unaidedAccuracyPerTestHour, 2) : "—");

    lines.push(
      `| \`${escapeMdCell(p.participantId)}\` | \`${p.sequence}\` | ${p.droppedOut ? "yes" : "no"} | ${p.pairedEligible ? "yes" : "no"} | ${fmtCondAcc(a)} | ${fmtCondMin(a)} | ${fmtCondCpsh(a)} | ${fmtCondApth(a)} | ${fmtCondAcc(b)} | ${fmtCondMin(b)} | ${fmtCondCpsh(b)} | ${fmtCondApth(b)} |`,
    );
  }
  lines.push("");

  return lines.join("\n");
}

function makeItems(specs) {
  return specs.map(([outcome, confidence = null]) => ({ outcome, confidence }));
}

/**
 * Create a realistic, deterministic synthetic 12-participant 408 crossover dataset
 * watermarked clearly as non-real demo data.
 */
export function createDemoM6Dataset() {
  return {
    studyId: "m6-408-crossover-demo-v1",
    domain: "408",
    delayedWindowDays: 7,
    synthetic: true,
    watermark: SYNTHETIC_DEMO_WATERMARK,
    participants: [
      {
        participantId: "SYN-P01",
        sequence: "aistudy_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-ds-tree-traversal",
            effectiveStudyMinutes: 55,
            effectiveTestMinutes: 24,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "medium"],
            ]),
          },
          baseline: {
            unitId: "408-os-page-replacement",
            effectiveStudyMinutes: 60,
            effectiveTestMinutes: 26,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["unaided_wrong", "low"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P02",
        sequence: "baseline_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-os-page-replacement",
            effectiveStudyMinutes: 50,
            effectiveTestMinutes: 22,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "low"],
              ["unaided_wrong", "medium"],
            ]),
          },
          baseline: {
            unitId: "408-ds-tree-traversal",
            effectiveStudyMinutes: 65,
            effectiveTestMinutes: 28,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["ungradable", "low"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P03",
        sequence: "aistudy_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-co-cache-mapping",
            effectiveStudyMinutes: 60,
            effectiveTestMinutes: 25,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
            ]),
          },
          baseline: {
            unitId: "408-cn-tcp-congestion",
            effectiveStudyMinutes: 70,
            effectiveTestMinutes: 30,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P04",
        sequence: "baseline_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-cn-tcp-congestion",
            effectiveStudyMinutes: 48,
            effectiveTestMinutes: 20,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "low"],
              ["assisted", "low"],
            ]),
          },
          baseline: {
            unitId: "408-co-cache-mapping",
            effectiveStudyMinutes: 55,
            effectiveTestMinutes: 25,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["unaided_wrong", "low"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P05",
        sequence: "aistudy_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-ds-tree-traversal",
            effectiveStudyMinutes: 52,
            effectiveTestMinutes: 21,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "medium"],
              ["ungradable", "medium"],
            ]),
          },
          baseline: {
            unitId: "408-os-page-replacement",
            effectiveStudyMinutes: 58,
            effectiveTestMinutes: 24,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["missing", null],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P06",
        sequence: "baseline_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-os-page-replacement",
            effectiveStudyMinutes: 64,
            effectiveTestMinutes: 27,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["unaided_wrong", "low"],
            ]),
          },
          baseline: {
            unitId: "408-ds-tree-traversal",
            effectiveStudyMinutes: 60,
            effectiveTestMinutes: 26,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "low"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P07",
        sequence: "aistudy_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-co-cache-mapping",
            effectiveStudyMinutes: 54,
            effectiveTestMinutes: 23,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "low"],
            ]),
          },
          baseline: {
            unitId: "408-cn-tcp-congestion",
            effectiveStudyMinutes: 62,
            effectiveTestMinutes: 27,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["assisted", "low"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P08",
        sequence: "baseline_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-cn-tcp-congestion",
            effectiveStudyMinutes: 58,
            effectiveTestMinutes: 22,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "medium"],
              ["unaided_wrong", "low"],
            ]),
          },
          baseline: {
            unitId: "408-co-cache-mapping",
            effectiveStudyMinutes: 66,
            effectiveTestMinutes: 29,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["unaided_wrong", "medium"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P09",
        sequence: "aistudy_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-ds-tree-traversal",
            effectiveStudyMinutes: 46,
            effectiveTestMinutes: 19,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "low"],
              ["missing", null],
            ]),
          },
          baseline: {
            unitId: "408-os-page-replacement",
            effectiveStudyMinutes: 56,
            effectiveTestMinutes: 25,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["unaided_wrong", "low"],
              ["unaided_wrong", "low"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P10",
        sequence: "baseline_first",
        droppedOut: false,
        conditions: {
          aistudy: {
            unitId: "408-os-page-replacement",
            effectiveStudyMinutes: 50,
            effectiveTestMinutes: 21,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "high"],
            ]),
          },
          baseline: {
            unitId: "408-ds-tree-traversal",
            effectiveStudyMinutes: 60,
            effectiveTestMinutes: 26,
            items: makeItems([
              ["unaided_correct", "high"],
              ["unaided_correct", "medium"],
              ["unaided_correct", "medium"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["ungradable", "low"],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P11",
        sequence: "aistudy_first",
        droppedOut: true,
        conditions: {
          aistudy: {
            unitId: "408-co-cache-mapping",
            effectiveStudyMinutes: 52,
            effectiveTestMinutes: 24,
            items: makeItems([
              ["unaided_correct", "medium"],
              ["unaided_correct", "low"],
              ["unaided_wrong", "high"],
              ["unaided_wrong", "medium"],
              ["missing", null],
              ["missing", null],
            ]),
          },
        },
      },
      {
        participantId: "SYN-P12",
        sequence: "baseline_first",
        droppedOut: true,
        conditions: {
          baseline: {
            unitId: "408-cn-tcp-congestion",
            effectiveStudyMinutes: 0,
            effectiveTestMinutes: 0,
            items: makeItems([
              ["missing", null],
              ["missing", null],
              ["missing", null],
              ["missing", null],
              ["missing", null],
              ["missing", null],
            ]),
          },
        },
      },
    ],
  };
}

async function resolveCanonicalPath(targetPath) {
  const abs = resolve(targetPath);
  try {
    return await realpath(abs);
  } catch {
    const parent = await realpath(dirname(abs)).catch(() => dirname(abs));
    return resolve(parent, abs.slice(dirname(abs).length).replace(/^[/\\]+/, ""));
  }
}

async function readJsonFileStrict(inputPath) {
  let info;
  try {
    info = await stat(inputPath);
  } catch {
    throw new M6ValidationError("INPUT_NOT_FOUND", `Input file not found: ${inputPath}`);
  }
  if (!info.isFile()) {
    throw new M6ValidationError("INVALID_INPUT", "Input path must be a regular file.");
  }
  if (info.size > MAX_INPUT_BYTES) {
    throw new M6ValidationError(
      "INPUT_TOO_LARGE",
      `Input file exceeds ${MAX_INPUT_BYTES} byte limit.`,
    );
  }
  const text = await readFile(inputPath, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new M6ValidationError(
      "INVALID_JSON",
      `Input file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function usageText() {
  return [
    "Usage:",
    "  node scripts/qa/m6-crossover-report.mjs --demo [--format markdown|json] [--output <path>]",
    "  node scripts/qa/m6-crossover-report.mjs --input <path> [--format markdown|json] [--output <path>]",
    "",
    "Options:",
    "  --demo              Run on built-in synthetic 12-participant 408 demo dataset",
    "  --input <path>      Path to anonymized M6 crossover JSON dataset",
    "  --format <fmt>      Output format: markdown (default) or json",
    "  --output <path>     Write report to file instead of stdout",
    "  -h, --help          Show this help text",
  ].join("\n");
}

export async function runM6Cli(argv = process.argv.slice(2)) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        demo: { type: "boolean", default: false },
        input: { type: "string" },
        format: { type: "string", default: "markdown" },
        output: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (error) {
    throw new M6ValidationError(
      "INVALID_ARGS",
      `${error instanceof Error ? error.message : "Invalid CLI arguments."}\n${usageText()}`,
    );
  }

  if (values.help) {
    process.stdout.write(`${usageText()}\n`);
    return 0;
  }

  if (values.demo && values.input) {
    throw new M6ValidationError(
      "INVALID_ARGS",
      "Specify either --demo or --input, not both.",
    );
  }

  if (!values.demo && !values.input) {
    throw new M6ValidationError(
      "MISSING_INPUT",
      `Either --demo or --input <path> is required.\n${usageText()}`,
    );
  }

  const format = values.format.trim().toLowerCase();
  if (format !== "markdown" && format !== "json") {
    throw new M6ValidationError(
      "INVALID_FORMAT",
      `Unsupported --format "${values.format}". Expected "markdown" or "json".`,
    );
  }

  if (values.input && values.output) {
    const [canonIn, canonOut] = await Promise.all([
      resolveCanonicalPath(values.input),
      resolveCanonicalPath(values.output),
    ]);
    const same =
      process.platform === "win32"
        ? canonIn.toLowerCase() === canonOut.toLowerCase()
        : canonIn === canonOut;
    if (same) {
      throw new M6ValidationError(
        "INVALID_OUTPUT",
        "--output must not point to the same file as --input.",
      );
    }
  }

  const rawDataset = values.demo
    ? createDemoM6Dataset()
    : await readJsonFileStrict(values.input);

  const report = evaluateM6Crossover(rawDataset);
  const rendered =
    format === "json"
      ? `${JSON.stringify(report, null, 2)}\n`
      : formatM6MarkdownReport(report);

  if (values.output) {
    const existing = await lstat(values.output, { bigint: true }).catch(() => null);
    if (existing && existing.isSymbolicLink()) {
      throw new M6ValidationError(
        "INVALID_OUTPUT",
        "--output must not be a symbolic link.",
      );
    }
    if (values.input && existing) {
      const inputStat = await stat(values.input, { bigint: true }).catch(() => null);
      if (
        inputStat
        && inputStat.ino !== 0n
        && existing.ino !== 0n
        && inputStat.dev === existing.dev
        && inputStat.ino === existing.ino
      ) {
        throw new M6ValidationError(
          "INVALID_OUTPUT",
          "--output must not point to the same underlying file as --input.",
        );
      }
    }
    await writeFile(values.output, rendered, "utf8");
  } else {
    process.stdout.write(rendered);
  }

  return 0;
}

function isMainModule(importUrl) {
  if (!process.argv[1]) return false;
  const entryPath = resolve(process.argv[1]);
  const modulePath = resolve(fileURLToPath(importUrl));
  return process.platform === "win32"
    ? entryPath.toLowerCase() === modulePath.toLowerCase()
    : entryPath === modulePath;
}

if (isMainModule(import.meta.url)) {
  runM6Cli(process.argv.slice(2))
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      const message =
        error instanceof M6ValidationError
          ? `${error.code}: ${error.message}`
          : `RUN_FAILED: ${error instanceof Error ? error.message : String(error)}`;
      process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    });
}
