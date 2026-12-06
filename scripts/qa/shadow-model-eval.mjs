import { randomBytes } from "node:crypto";
import { lstat, open, readFile, realpath, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const MAX_INPUT_BYTES = 20 * 1024 * 1024;
export const MAX_ROWS = 200_000;
export const DEFAULT_BASELINE_MODEL = "rules-baseline";
export const DEFAULT_MIN_LEARNERS = 10;
export const DEFAULT_MIN_ATTEMPTS_PER_LEARNER = 5;
export const DEFAULT_MIN_BRIER_IMPROVEMENT = 0;
export const DEMO_BANNER =
  "DEMO SYNTHETIC DATASET — NOT REAL LEARNER EVIDENCE (PROMOTION BLOCKED)";

const LOG_LOSS_EPS = 1e-12;
const TIE_TOLERANCE = 1e-12;
const FORBIDDEN_MODEL_KEYS = Object.freeze(new Set(["__proto__", "constructor", "prototype"]));

// Exact two-sided 95% Student-t critical values t_{0.975, df} for df = 1..30.
const STUDENT_T_95_TABLE = Object.freeze([
  12.7062047, // df = 1
  4.3026527, // df = 2
  3.1824463, // df = 3
  2.7764451, // df = 4
  2.5705818, // df = 5
  2.4469119, // df = 6
  2.3646243, // df = 7
  2.3060041, // df = 8
  2.2621572, // df = 9
  2.2281389, // df = 10
  2.2009852, // df = 11
  2.1788128, // df = 12
  2.1603687, // df = 13
  2.1447867, // df = 14
  2.1314495, // df = 15
  2.1199053, // df = 16
  2.1098156, // df = 17
  2.100922, // df = 18
  2.0930241, // df = 19
  2.0859634, // df = 20
  2.0796138, // df = 21
  2.0738731, // df = 22
  2.0686576, // df = 23
  2.0638986, // df = 24
  2.0595386, // df = 25
  2.0555294, // df = 26
  2.0518305, // df = 27
  2.0484071, // df = 28
  2.0452296, // df = 29
  2.0422725, // df = 30
]);

const Z_975 = 1.959963984540054;
const CF_G1 = (Z_975 ** 3 + Z_975) / 4;
const CF_G2 = (5 * Z_975 ** 5 + 16 * Z_975 ** 3 + 3 * Z_975) / 96;
const CF_G3 = (3 * Z_975 ** 7 + 19 * Z_975 ** 5 + 17 * Z_975 ** 3 - 15 * Z_975) / 384;
const CF_G4 =
  (79 * Z_975 ** 9 +
    776 * Z_975 ** 7 +
    1482 * Z_975 ** 5 -
    1920 * Z_975 ** 3 -
    945 * Z_975) /
  92160;

export class ShadowModelEvalError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ShadowModelEvalError";
    this.code = code;
  }
}

export function roundMetric(value, decimals = 6) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateModelKey(key, context) {
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new ShadowModelEvalError("INVALID_MODEL_ID", `${context}: model ID must be a non-empty string.`);
  }
  if (FORBIDDEN_MODEL_KEYS.has(key)) {
    throw new ShadowModelEvalError("FORBIDDEN_MODEL_ID", `${context}: forbidden model ID "${key}".`);
  }
}

function validateProbability(value, context) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ShadowModelEvalError(
      "INVALID_PROBABILITY",
      `${context}: probability must be a finite number in [0, 1].`,
    );
  }
  return value;
}

function normalizeOutcome(value, context) {
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (value === 0 || value === 1) {
    return value;
  }
  throw new ShadowModelEvalError(
    "INVALID_OUTCOME",
    `${context}: outcome must be 0, 1, or boolean.`,
  );
}

function validateSeriesPair(probabilities, outcomes, fnName) {
  if (!Array.isArray(probabilities) || !Array.isArray(outcomes)) {
    throw new ShadowModelEvalError("INVALID_INPUT", `${fnName}: probabilities and outcomes must be arrays.`);
  }
  if (probabilities.length !== outcomes.length) {
    throw new ShadowModelEvalError(
      "INVALID_INPUT",
      `${fnName}: probabilities (${probabilities.length}) and outcomes (${outcomes.length}) must have equal length.`,
    );
  }
  const normalizedOutcomes = new Array(outcomes.length);
  for (let i = 0; i < probabilities.length; i += 1) {
    validateProbability(probabilities[i], `${fnName}[${i}]`);
    normalizedOutcomes[i] = normalizeOutcome(outcomes[i], `${fnName}[${i}]`);
  }
  return normalizedOutcomes;
}

export function computeBrierScore(probabilities, outcomes) {
  const ys = validateSeriesPair(probabilities, outcomes, "computeBrierScore");
  if (ys.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < ys.length; i += 1) {
    const diff = probabilities[i] - ys[i];
    sum += diff * diff;
  }
  return sum / ys.length;
}

export function computeLogLoss(probabilities, outcomes, eps = LOG_LOSS_EPS) {
  const ys = validateSeriesPair(probabilities, outcomes, "computeLogLoss");
  if (typeof eps !== "number" || !Number.isFinite(eps) || eps <= 0 || eps >= 0.5) {
    throw new ShadowModelEvalError("INVALID_INPUT", "computeLogLoss: eps must be in (0, 0.5).");
  }
  if (ys.length === 0) return null;
  const maxP = 1 - eps;
  let sum = 0;
  for (let i = 0; i < ys.length; i += 1) {
    const p = probabilities[i];
    if (ys[i] === 1) {
      sum += -Math.log(Math.min(maxP, Math.max(eps, p)));
    } else {
      sum += -Math.log(Math.min(maxP, Math.max(eps, 1 - p)));
    }
  }
  return sum / ys.length;
}

export function computeEce(probabilities, outcomes, numBins = 10) {
  const ys = validateSeriesPair(probabilities, outcomes, "computeEce");
  if (!Number.isInteger(numBins) || numBins < 1) {
    throw new ShadowModelEvalError("INVALID_INPUT", "computeEce: numBins must be an integer >= 1.");
  }
  if (ys.length === 0) return null;
  const sumP = new Float64Array(numBins);
  const sumY = new Float64Array(numBins);
  for (let i = 0; i < ys.length; i += 1) {
    const p = probabilities[i];
    const bin = Math.min(numBins - 1, Math.floor(p * numBins));
    sumP[bin] += p;
    sumY[bin] += ys[i];
  }
  let weightedAbsError = 0;
  for (let b = 0; b < numBins; b += 1) {
    weightedAbsError += Math.abs(sumY[b] - sumP[b]);
  }
  return weightedAbsError / ys.length;
}

export function computeAuroc(probabilities, outcomes) {
  const ys = validateSeriesPair(probabilities, outcomes, "computeAuroc");
  const n = ys.length;
  if (n === 0) return null;

  let nPos = 0;
  const pairs = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const y = ys[i];
    if (y === 1) nPos += 1;
    pairs[i] = { p: probabilities[i], y };
  }
  const nNeg = n - nPos;
  if (nPos === 0 || nNeg === 0) return null;

  pairs.sort((a, b) => a.p - b.p);

  let rankSumPos = 0;
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && pairs[j].p === pairs[i].p) {
      j += 1;
    }
    const avgRank = (i + 1 + j) / 2;
    let groupPos = 0;
    for (let k = i; k < j; k += 1) {
      if (pairs[k].y === 1) groupPos += 1;
    }
    rankSumPos += groupPos * avgRank;
    i = j;
  }

  const uStat = rankSumPos - (nPos * (nPos + 1)) / 2;
  return uStat / (nPos * nNeg);
}

export function studentTCritical95(df) {
  if (!Number.isInteger(df) || df < 1) {
    throw new ShadowModelEvalError("INVALID_INPUT", "studentTCritical95: df must be an integer >= 1.");
  }
  if (df <= STUDENT_T_95_TABLE.length) {
    return STUDENT_T_95_TABLE[df - 1];
  }
  const invDf = 1 / df;
  return (
    Z_975 +
    CF_G1 * invDf +
    CF_G2 * invDf ** 2 +
    CF_G3 * invDf ** 3 +
    CF_G4 * invDf ** 4
  );
}

export function exactTwoSidedSignPValue(positiveCount, negativeCount) {
  if (
    !Number.isInteger(positiveCount) ||
    positiveCount < 0 ||
    !Number.isInteger(negativeCount) ||
    negativeCount < 0
  ) {
    throw new ShadowModelEvalError(
      "INVALID_INPUT",
      "exactTwoSidedSignPValue: counts must be non-negative integers.",
    );
  }
  const n = positiveCount + negativeCount;
  if (n === 0) return null;
  const k = Math.min(positiveCount, negativeCount);

  // Compute log(C(n, k) * 2^-n) directly without overflow.
  let logBinom = 0;
  for (let j = 1; j <= k; j += 1) {
    logBinom += Math.log(n - k + j) - Math.log(j);
  }
  const logPk = logBinom - n * Math.LN2;

  // Sum tail probabilities from i = k down to 0 relative to P(X = k).
  let relSum = 1;
  let term = 1;
  for (let i = k - 1; i >= 0; i -= 1) {
    term *= (i + 1) / (n - i);
    relSum += term;
    if (term < 1e-18 * relSum) break;
  }

  const pValue = 2 * Math.exp(logPk) * relSum;
  return Math.min(1, pValue);
}

function validatePredictionRow(rawRow, rowIndex) {
  const ctx = `Row ${rowIndex + 1}`;
  if (!isPlainObject(rawRow)) {
    throw new ShadowModelEvalError("INVALID_ROW", `${ctx}: row must be a plain object.`);
  }
  if (typeof rawRow.learnerId !== "string" || rawRow.learnerId.trim().length === 0) {
    throw new ShadowModelEvalError("INVALID_ROW", `${ctx}: learnerId must be a non-empty string.`);
  }
  const outcome = normalizeOutcome(rawRow.outcome, ctx);

  if (!isPlainObject(rawRow.predictions)) {
    throw new ShadowModelEvalError("INVALID_ROW", `${ctx}: predictions must be a plain object.`);
  }
  const rawPredKeys = Object.getOwnPropertyNames(rawRow.predictions);
  const predictions = Object.create(null);
  for (let i = 0; i < rawPredKeys.length; i += 1) {
    const modelId = rawPredKeys[i];
    validateModelKey(modelId, `${ctx}.predictions`);
    predictions[modelId] = validateProbability(
      rawRow.predictions[modelId],
      `${ctx}.predictions["${modelId}"]`,
    );
  }

  let eligible = true;
  if (rawRow.eligible !== undefined) {
    if (typeof rawRow.eligible !== "boolean") {
      throw new ShadowModelEvalError("INVALID_ROW", `${ctx}: eligible must be a boolean.`);
    }
    eligible = rawRow.eligible;
  }

  let assisted = false;
  if (rawRow.assisted !== undefined) {
    if (typeof rawRow.assisted !== "boolean") {
      throw new ShadowModelEvalError("INVALID_ROW", `${ctx}: assisted must be a boolean.`);
    }
    assisted = rawRow.assisted;
  }

  let attemptId;
  if (rawRow.attemptId !== undefined && rawRow.attemptId !== null) {
    if (typeof rawRow.attemptId !== "string" || rawRow.attemptId.trim().length === 0) {
      throw new ShadowModelEvalError("INVALID_ROW", `${ctx}: attemptId must be a non-empty string.`);
    }
    attemptId = rawRow.attemptId;
  }

  let observedAt;
  if (rawRow.observedAt !== undefined && rawRow.observedAt !== null) {
    if (typeof rawRow.observedAt !== "string" || rawRow.observedAt.trim().length === 0) {
      throw new ShadowModelEvalError("INVALID_ROW", `${ctx}: observedAt must be a non-empty string.`);
    }
    observedAt = rawRow.observedAt;
  }

  let day;
  if (rawRow.day !== undefined && rawRow.day !== null) {
    const validDay =
      (typeof rawRow.day === "number" && Number.isFinite(rawRow.day)) ||
      (typeof rawRow.day === "string" && rawRow.day.trim().length > 0);
    if (!validDay) {
      throw new ShadowModelEvalError(
        "INVALID_ROW",
        `${ctx}: day must be a finite number or non-empty string.`,
      );
    }
    day = rawRow.day;
  }

  const normalized = {
    learnerId: rawRow.learnerId,
    outcome,
    predictions,
    eligible,
    assisted,
  };
  if (attemptId !== undefined) normalized.attemptId = attemptId;
  if (observedAt !== undefined) normalized.observedAt = observedAt;
  if (day !== undefined) normalized.day = day;
  return normalized;
}

export function parseShadowPredictionRows(rawText) {
  if (typeof rawText !== "string") {
    throw new ShadowModelEvalError("INVALID_INPUT", "Input must be a UTF-8 string.");
  }
  const byteLength = Buffer.byteLength(rawText, "utf8");
  if (byteLength > MAX_INPUT_BYTES) {
    throw new ShadowModelEvalError(
      "INPUT_TOO_LARGE",
      `Input exceeds maximum allowed size of ${MAX_INPUT_BYTES} bytes.`,
    );
  }

  const stripped = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const trimmed = stripped.trim();
  if (trimmed.length === 0) {
    throw new ShadowModelEvalError("INVALID_INPUT", "Input is empty.");
  }

  if (trimmed.startsWith("[")) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ShadowModelEvalError("INVALID_JSON", "Malformed JSON array input.");
    }
    if (!Array.isArray(parsed)) {
      throw new ShadowModelEvalError("INVALID_JSON", "Expected a JSON array of prediction rows.");
    }
    if (parsed.length > MAX_ROWS) {
      throw new ShadowModelEvalError(
        "TOO_MANY_ROWS",
        `Input contains ${parsed.length} rows, exceeding maximum of ${MAX_ROWS}.`,
      );
    }
    const rows = new Array(parsed.length);
    for (let i = 0; i < parsed.length; i += 1) {
      rows[i] = validatePredictionRow(parsed[i], i);
    }
    return rows;
  }

  const lines = stripped.split(/\r?\n/);
  const rows = [];
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx].trim();
    if (line.length === 0) continue;
    let parsedLine;
    try {
      parsedLine = JSON.parse(line);
    } catch {
      throw new ShadowModelEvalError(
        "INVALID_NDJSON",
        `Malformed JSON on NDJSON line ${lineIdx + 1}.`,
      );
    }
    if (rows.length >= MAX_ROWS) {
      throw new ShadowModelEvalError(
        "TOO_MANY_ROWS",
        `Input exceeds maximum row limit of ${MAX_ROWS}.`,
      );
    }
    rows.push(validatePredictionRow(parsedLine, rows.length));
  }
  return rows;
}

function summarizePairedDeltas(deltas, includeCohensDz) {
  const n = deltas.length;
  if (n === 0) {
    const empty = includeCohensDz
      ? { mean: null, sd: null, cohensDz: null, ci95Low: null, ci95High: null }
      : { mean: null, sd: null, ci95Low: null, ci95High: null };
    return { display: empty, raw: { mean: null, sd: null, ci95Low: null, ci95High: null } };
  }

  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    sum += deltas[i];
  }
  const mean = sum / n;

  if (n < 2) {
    const roundedMean = roundMetric(mean, 6);
    const single = includeCohensDz
      ? { mean: roundedMean, sd: null, cohensDz: null, ci95Low: null, ci95High: null }
      : { mean: roundedMean, sd: null, ci95Low: null, ci95High: null };
    return { display: single, raw: { mean, sd: null, ci95Low: null, ci95High: null } };
  }

  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = deltas[i] - mean;
    sumSq += diff * diff;
  }
  const rawSd = Math.sqrt(Math.max(0, sumSq / (n - 1)));
  const sd = rawSd < TIE_TOLERANCE ? 0 : rawSd;
  const se = sd / Math.sqrt(n);
  const tCrit = studentTCritical95(n - 1);
  const margin = tCrit * se;
  const ci95Low = mean - margin;
  const ci95High = mean + margin;
  const cohensDz = sd > 0 ? mean / sd : null;

  const baseResult = {
    mean: roundMetric(mean, 6),
    sd: roundMetric(sd, 6),
    ci95Low: roundMetric(ci95Low, 6),
    ci95High: roundMetric(ci95High, 6),
  };
  const display = includeCohensDz
    ? {
        mean: baseResult.mean,
        sd: baseResult.sd,
        cohensDz: roundMetric(cohensDz, 6),
        ci95Low: baseResult.ci95Low,
        ci95High: baseResult.ci95High,
      }
    : baseResult;
  return {
    display,
    raw: { mean, sd, ci95Low, ci95High },
  };
}

function rowsMatchForDuplicateAttempt(a, b) {
  if (a.outcome !== b.outcome || a.eligible !== b.eligible || a.assisted !== b.assisted) {
    return false;
  }
  const keysA = Object.keys(a.predictions);
  const keysB = Object.keys(b.predictions);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b.predictions, key)) return false;
    if (a.predictions[key] !== b.predictions[key]) return false;
  }
  return true;
}

function meanOf(values) {
  if (values.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
  }
  return sum / values.length;
}

export function evaluateShadowModels(rows, options = {}) {
  if (!Array.isArray(rows)) {
    throw new ShadowModelEvalError("INVALID_INPUT", "rows must be an array.");
  }
  if (rows.length > MAX_ROWS) {
    throw new ShadowModelEvalError(
      "TOO_MANY_ROWS",
      `Input contains ${rows.length} rows, exceeding maximum of ${MAX_ROWS}.`,
    );
  }

  const baselineModel = options.baselineModel ?? DEFAULT_BASELINE_MODEL;
  validateModelKey(baselineModel, "baselineModel");

  const minLearners = options.minLearners ?? DEFAULT_MIN_LEARNERS;
  if (!Number.isInteger(minLearners) || minLearners < 2) {
    throw new ShadowModelEvalError("INVALID_OPTION", "minLearners must be an integer >= 2.");
  }

  const minAttemptsPerLearner =
    options.minAttemptsPerLearner ?? DEFAULT_MIN_ATTEMPTS_PER_LEARNER;
  if (!Number.isInteger(minAttemptsPerLearner) || minAttemptsPerLearner < 1) {
    throw new ShadowModelEvalError(
      "INVALID_OPTION",
      "minAttemptsPerLearner must be an integer >= 1.",
    );
  }

  const minBrierImprovement =
    options.minBrierImprovement ?? DEFAULT_MIN_BRIER_IMPROVEMENT;
  if (
    typeof minBrierImprovement !== "number" ||
    !Number.isFinite(minBrierImprovement) ||
    minBrierImprovement < 0
  ) {
    throw new ShadowModelEvalError(
      "INVALID_OPTION",
      "minBrierImprovement must be a finite number >= 0.",
    );
  }

  const demo = Boolean(options.demo);

  let excludedAssistedRows = 0;
  let excludedIneligibleRows = 0;
  let excludedMissingBaselineRows = 0;
  let excludedDuplicateAttemptRows = 0;

  const eligibleRows = [];
  const eligibleLearnerSet = new Set();
  const candidateModelSet = new Set();
  const seenLearnerAttempts = new Map();

  for (let i = 0; i < rows.length; i += 1) {
    const row = validatePredictionRow(rows[i], i);
    if (typeof row.attemptId === "string" && row.attemptId.length > 0) {
      let learnerAttempts = seenLearnerAttempts.get(row.learnerId);
      if (!learnerAttempts) {
        learnerAttempts = new Map();
        seenLearnerAttempts.set(row.learnerId, learnerAttempts);
      }
      const prior = learnerAttempts.get(row.attemptId);
      if (prior) {
        if (!rowsMatchForDuplicateAttempt(prior, row)) {
          throw new ShadowModelEvalError(
            "DUPLICATE_ATTEMPT_CONFLICT",
            `Row ${i} has a duplicate attemptId with conflicting outcome, eligibility, or predictions.`,
          );
        }
        excludedDuplicateAttemptRows += 1;
        continue;
      }
      learnerAttempts.set(row.attemptId, row);
    }
    if (row.assisted) {
      excludedAssistedRows += 1;
      continue;
    }
    if (!row.eligible) {
      excludedIneligibleRows += 1;
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(row.predictions, baselineModel)) {
      excludedMissingBaselineRows += 1;
      continue;
    }
    eligibleRows.push(row);
    eligibleLearnerSet.add(row.learnerId);
    const predKeys = Object.keys(row.predictions);
    for (let k = 0; k < predKeys.length; k += 1) {
      const modelId = predKeys[k];
      if (modelId !== baselineModel) {
        candidateModelSet.add(modelId);
      }
    }
  }

  const candidateModels = Array.from(candidateModelSet).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  const brierThresholdRaw = -minBrierImprovement;
  const candidates = [];
  let superiorCount = 0;
  let baselineSuperiorCount = 0;
  let inconclusiveCount = 0;
  const promotableModels = [];

  for (let m = 0; m < candidateModels.length; m += 1) {
    const modelId = candidateModels[m];
    const perLearnerRows = new Map();

    for (let i = 0; i < eligibleRows.length; i += 1) {
      const row = eligibleRows[i];
      if (!Object.prototype.hasOwnProperty.call(row.predictions, modelId)) {
        continue;
      }
      let bucket = perLearnerRows.get(row.learnerId);
      if (!bucket) {
        bucket = { basePs: [], candPs: [], ys: [] };
        perLearnerRows.set(row.learnerId, bucket);
      }
      bucket.basePs.push(row.predictions[baselineModel]);
      bucket.candPs.push(row.predictions[modelId]);
      bucket.ys.push(row.outcome);
    }

    const baseBriers = [];
    const candBriers = [];
    const baseLogLosses = [];
    const candLogLosses = [];
    const baseEces = [];
    const candEces = [];
    const brierDeltas = [];
    const logLossDeltas = [];
    const pooledBasePs = [];
    const pooledCandPs = [];
    const pooledYs = [];

    let pairedLearnerCount = 0;
    let pairedAttemptCount = 0;
    let excludedUnderMinAttemptsLearners = 0;
    let learnersImprovedCount = 0;
    let learnersTiedCount = 0;
    let learnersWorsenedCount = 0;

    for (const bucket of perLearnerRows.values()) {
      const attemptCount = bucket.ys.length;
      if (attemptCount < minAttemptsPerLearner) {
        excludedUnderMinAttemptsLearners += 1;
        continue;
      }

      pairedLearnerCount += 1;
      pairedAttemptCount += attemptCount;

      const baseBrier = computeBrierScore(bucket.basePs, bucket.ys);
      const candBrier = computeBrierScore(bucket.candPs, bucket.ys);
      const baseLogLoss = computeLogLoss(bucket.basePs, bucket.ys);
      const candLogLoss = computeLogLoss(bucket.candPs, bucket.ys);
      const baseEce = computeEce(bucket.basePs, bucket.ys, 10);
      const candEce = computeEce(bucket.candPs, bucket.ys, 10);

      baseBriers.push(baseBrier);
      candBriers.push(candBrier);
      baseLogLosses.push(baseLogLoss);
      candLogLosses.push(candLogLoss);
      baseEces.push(baseEce);
      candEces.push(candEce);

      const bDelta = candBrier - baseBrier;
      const lDelta = candLogLoss - baseLogLoss;
      brierDeltas.push(bDelta);
      logLossDeltas.push(lDelta);

      if (Math.abs(bDelta) <= TIE_TOLERANCE) {
        learnersTiedCount += 1;
      } else if (bDelta < 0) {
        learnersImprovedCount += 1;
      } else {
        learnersWorsenedCount += 1;
      }

      for (let idx = 0; idx < attemptCount; idx += 1) {
        pooledBasePs.push(bucket.basePs[idx]);
        pooledCandPs.push(bucket.candPs[idx]);
        pooledYs.push(bucket.ys[idx]);
      }
    }

    const brierSummary = summarizePairedDeltas(brierDeltas, true);
    const logLossSummary = summarizePairedDeltas(logLossDeltas, false);
    const brierDelta = brierSummary.display;
    const logLossDelta = logLossSummary.display;
    const signTestPValue = roundMetric(
      exactTwoSidedSignPValue(learnersImprovedCount, learnersWorsenedCount),
      6,
    );

    const inconclusiveReasons = [];
    if (pairedLearnerCount < minLearners) {
      inconclusiveReasons.push("insufficient_paired_learners");
    }
    if (
      brierSummary.raw.ci95High === null ||
      brierSummary.raw.ci95Low === null ||
      logLossSummary.raw.ci95High === null
    ) {
      inconclusiveReasons.push("insufficient_variance_or_df");
    }

    let verdict;
    if (inconclusiveReasons.length > 0) {
      verdict = "INCONCLUSIVE";
    } else {
      const brierMeetsThreshold = brierSummary.raw.ci95High < brierThresholdRaw;
      const logLossGuardPassed = logLossSummary.raw.ci95High <= 0;
      const baselineBetter = brierSummary.raw.ci95Low > 0;

      if (brierMeetsThreshold && logLossGuardPassed) {
        verdict = "CANDIDATE_SUPERIOR";
      } else if (baselineBetter) {
        verdict = "BASELINE_SUPERIOR";
      } else {
        verdict = "INCONCLUSIVE";
        if (!brierMeetsThreshold) {
          inconclusiveReasons.push("brier_ci_includes_threshold");
        }
        if (!logLossGuardPassed) {
          inconclusiveReasons.push("logloss_regression_guard");
        }
      }
    }

    const promotionAllowed = !demo && verdict === "CANDIDATE_SUPERIOR";
    if (verdict === "CANDIDATE_SUPERIOR") {
      superiorCount += 1;
      if (promotionAllowed) promotableModels.push(modelId);
    } else if (verdict === "BASELINE_SUPERIOR") {
      baselineSuperiorCount += 1;
    } else {
      inconclusiveCount += 1;
    }

    candidates.push({
      modelId,
      pairedLearnerCount,
      pairedAttemptCount,
      excludedUnderMinAttemptsLearners,
      baseline: {
        brier: roundMetric(meanOf(baseBriers), 6),
        logLoss: roundMetric(meanOf(baseLogLosses), 6),
        ece: roundMetric(meanOf(baseEces), 6),
        pooledEce: roundMetric(computeEce(pooledBasePs, pooledYs, 10), 6),
        auroc: roundMetric(computeAuroc(pooledBasePs, pooledYs), 6),
      },
      candidate: {
        brier: roundMetric(meanOf(candBriers), 6),
        logLoss: roundMetric(meanOf(candLogLosses), 6),
        ece: roundMetric(meanOf(candEces), 6),
        pooledEce: roundMetric(computeEce(pooledCandPs, pooledYs, 10), 6),
        auroc: roundMetric(computeAuroc(pooledCandPs, pooledYs), 6),
      },
      brierDelta,
      logLossDelta,
      learnersImprovedCount,
      learnersTiedCount,
      learnersWorsenedCount,
      signTestPValue,
      verdict,
      inconclusiveReasons,
      promotionAllowed,
    });
  }

  return {
    schemaVersion: 1,
    demo,
    demoBanner: demo ? DEMO_BANNER : null,
    config: {
      baselineModel,
      minLearners,
      minAttemptsPerLearner,
      minBrierImprovement: roundMetric(minBrierImprovement, 6),
    },
    accounting: {
      totalRows: rows.length,
      eligibleIndependentRows: eligibleRows.length,
      excludedAssistedRows,
      excludedIneligibleRows,
      excludedMissingBaselineRows,
      excludedDuplicateAttemptRows,
      distinctEligibleLearners: eligibleLearnerSet.size,
    },
    candidates,
    summary: {
      candidateCount: candidates.length,
      superiorCount,
      baselineSuperiorCount,
      inconclusiveCount,
      promotableModels,
    },
  };
}

function createMulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampProb(value, min = 0.02, max = 0.98) {
  return roundMetric(Math.min(max, Math.max(min, value)), 4);
}

export function createDemoShadowDataset() {
  const rand = createMulberry32(20261205);
  const rows = [];
  const learnerCount = 12;
  const attemptsPerLearner = 10;

  for (let learnerIdx = 0; learnerIdx < learnerCount; learnerIdx += 1) {
    const learnerId = `demo-learner-${String(learnerIdx + 1).padStart(2, "0")}`;
    // Alternating direction for pfa across learners so its paired delta stays noisy around 0.
    const pfaLearnerShift = learnerIdx % 2 === 0 ? 0.04 : -0.04;
    // Mastery transition point between attempt 3 and 6 (classic BKT unmastered -> mastered step).
    const masteryStep = 3 + (learnerIdx % 4);

    for (let attemptIdx = 0; attemptIdx < attemptsPerLearner; attemptIdx += 1) {
      const mastered = attemptIdx >= masteryStep;
      const trueProb = clampProb(
        (mastered ? 0.9 : 0.12) + (rand() - 0.5) * 0.06,
        0.06,
        0.94,
      );
      const outcome = rand() < trueProb ? 1 : 0;

      // Frozen-before-answer predictions (depend only on latent state + model bias/noise, never on outcome):
      // rules-baseline: slow coarse heuristic stuck near the middle (~0.42 before / ~0.60 after).
      const rulesBaseline = clampProb(
        (mastered ? 0.6 : 0.42) + (rand() - 0.5) * 0.06,
        0.2,
        0.8,
      );

      // classical-bkt: tracks the unmastered -> mastered transition accurately -> CANDIDATE_SUPERIOR.
      const classicalBkt = clampProb(trueProb + (rand() - 0.5) * 0.05, 0.05, 0.95);

      // pfa: noisy near-tie with rules-baseline -> INCONCLUSIVE.
      const pfa = clampProb(
        rulesBaseline + (mastered ? pfaLearnerShift : -pfaLearnerShift) + (rand() - 0.5) * 0.04,
        0.15,
        0.85,
      );

      // epistemic-belief: stale overconfident prior lagging behind the transition -> BASELINE_SUPERIOR.
      const epistemicBelief = clampProb(
        (mastered ? 0.34 : 0.68) + (rand() - 0.5) * 0.06,
        0.1,
        0.9,
      );

      rows.push({
        learnerId,
        attemptId: `demo-attempt-${String(learnerIdx + 1).padStart(2, "0")}-${String(attemptIdx + 1).padStart(2, "0")}`,
        day: attemptIdx + 1,
        outcome,
        eligible: true,
        assisted: false,
        predictions: {
          "rules-baseline": rulesBaseline,
          "classical-bkt": classicalBkt,
          pfa,
          "epistemic-belief": epistemicBelief,
        },
      });
    }
  }

  // Add 6 excluded rows (4 assisted + 2 ineligible) to demonstrate strict exclusion accounting.
  for (let i = 0; i < 4; i += 1) {
    rows.push({
      learnerId: `demo-learner-${String(i + 1).padStart(2, "0")}`,
      attemptId: `demo-assisted-${String(i + 1).padStart(2, "0")}`,
      day: 11,
      outcome: 1,
      eligible: true,
      assisted: true,
      predictions: {
        "rules-baseline": 0.5,
        "classical-bkt": 0.95,
        pfa: 0.9,
        "epistemic-belief": 0.99,
      },
    });
  }
  for (let i = 0; i < 2; i += 1) {
    rows.push({
      learnerId: `demo-learner-${String(i + 5).padStart(2, "0")}`,
      attemptId: `demo-ineligible-${String(i + 1).padStart(2, "0")}`,
      day: 12,
      outcome: 0,
      eligible: false,
      assisted: false,
      predictions: {
        "rules-baseline": 0.5,
        "classical-bkt": 0.1,
        pfa: 0.2,
        "epistemic-belief": 0.05,
      },
    });
  }

  return rows;
}

function escapeMarkdownCell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function fmtNum(value, decimals = 4) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "n/a";
  }
  return value.toFixed(decimals);
}

function fmtSigned(value, decimals = 4) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "n/a";
  }
  const formatted = value.toFixed(decimals);
  return value > 0 ? `+${formatted}` : formatted;
}

function fmtCi(delta) {
  if (delta.ci95Low === null || delta.ci95High === null) {
    return `${fmtSigned(delta.mean)} [n/a]`;
  }
  return `${fmtSigned(delta.mean)} [${fmtSigned(delta.ci95Low)}, ${fmtSigned(delta.ci95High)}]`;
}

export function formatShadowModelEvalMarkdown(report) {
  const lines = [];

  if (report.demo) {
    lines.push(`> **WARNING: ${report.demoBanner ?? DEMO_BANNER}**`);
    lines.push("");
  }

  lines.push("# Offline Shadow Model Comparison (D9 Gate)");
  lines.push("");
  lines.push("## Pre-Declared Gate Configuration");
  lines.push("");
  lines.push(`- Baseline model: \`${escapeMarkdownCell(report.config.baselineModel)}\``);
  lines.push(`- Min paired held-out learners: \`${report.config.minLearners}\``);
  lines.push(`- Min paired attempts per learner: \`${report.config.minAttemptsPerLearner}\``);
  lines.push(`- Min Brier improvement: \`${fmtNum(report.config.minBrierImprovement, 6)}\``);
  lines.push(`- Dataset mode: \`${report.demo ? "demo (promotion blocked)" : "real-input"}\``);
  lines.push("");

  lines.push("## Eligibility & Exclusion Accounting");
  lines.push("");
  lines.push("| Counter | Count |");
  lines.push("| --- | ---: |");
  lines.push(`| Total rows | ${report.accounting.totalRows} |`);
  lines.push(`| Eligible independent rows | ${report.accounting.eligibleIndependentRows} |`);
  lines.push(`| Excluded assisted rows | ${report.accounting.excludedAssistedRows} |`);
  lines.push(`| Excluded ineligible rows | ${report.accounting.excludedIneligibleRows} |`);
  lines.push(`| Excluded missing baseline rows | ${report.accounting.excludedMissingBaselineRows} |`);
  lines.push(`| Excluded duplicate attempt rows | ${report.accounting.excludedDuplicateAttemptRows ?? 0} |`);
  lines.push(`| Distinct eligible learners | ${report.accounting.distinctEligibleLearners} |`);
  lines.push("");

  lines.push("## Candidate vs Baseline Paired Learner Results");
  lines.push("");
  lines.push(
    "_Negative Brier Δ and Log-Loss Δ indicate lower error (better) than baseline. Per-learner metrics are macro-averaged across qualified held-out learners._",
  );
  lines.push("");

  if (report.candidates.length === 0) {
    lines.push("No candidate models found alongside the configured baseline in eligible independent rows.");
    lines.push("");
  } else {
    lines.push(
      "| Candidate | Verdict | Promotion | Paired Learners (Under-Min Excl.) | Paired Attempts | Brier (Cand / Base) | Brier Δ [95% CI] | Cohen's dz | Log-Loss Δ [95% CI] | ECE (Macro / Pooled) | AUROC (Cand / Base) | Win / Tie / Loss | Sign-Test p |",
    );
    lines.push(
      "| --- | --- | --- | ---: | ---: | --- | --- | ---: | --- | --- | --- | --- | ---: |",
    );

    for (let i = 0; i < report.candidates.length; i += 1) {
      const c = report.candidates[i];
      const cells = [
        `\`${escapeMarkdownCell(c.modelId)}\``,
        `**${escapeMarkdownCell(c.verdict)}**`,
        c.promotionAllowed ? "ALLOWED" : "BLOCKED",
        `${c.pairedLearnerCount} (${c.excludedUnderMinAttemptsLearners})`,
        String(c.pairedAttemptCount),
        `${fmtNum(c.candidate.brier)} / ${fmtNum(c.baseline.brier)}`,
        fmtCi(c.brierDelta),
        fmtSigned(c.brierDelta.cohensDz, 3),
        fmtCi(c.logLossDelta),
        `${fmtNum(c.candidate.ece)} / ${fmtNum(c.candidate.pooledEce)}`,
        `${fmtNum(c.candidate.auroc)} / ${fmtNum(c.baseline.auroc)}`,
        `${c.learnersImprovedCount} / ${c.learnersTiedCount} / ${c.learnersWorsenedCount}`,
        fmtNum(c.signTestPValue, 4),
      ];
      lines.push(`| ${cells.join(" | ")} |`);
    }
    lines.push("");

    lines.push("## Verdict Details");
    lines.push("");
    for (let i = 0; i < report.candidates.length; i += 1) {
      const c = report.candidates[i];
      const reasonsText =
        c.inconclusiveReasons.length > 0
          ? `reasons: ${c.inconclusiveReasons.join(", ")}`
          : c.verdict === "CANDIDATE_SUPERIOR" && report.demo
            ? "statistical gate met on synthetic data, but promotion blocked in demo mode"
            : "all pre-declared D9 statistical criteria evaluated";
      lines.push(
        `- \`${escapeMarkdownCell(c.modelId)}\`: **${escapeMarkdownCell(c.verdict)}** (promotionAllowed=${String(c.promotionAllowed)}; ${reasonsText})`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

function normalizeComparablePath(filePath) {
  const resolved = resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function resolveCanonicalOutputPath(filePath) {
  const absolute = resolve(filePath);
  try {
    return normalizeComparablePath(await realpath(absolute));
  } catch {
    try {
      const parentReal = await realpath(dirname(absolute));
      return normalizeComparablePath(join(parentReal, basename(absolute)));
    } catch {
      return normalizeComparablePath(absolute);
    }
  }
}

function formatDevIno(info) {
  if (!info || info.ino === 0n) return null;
  return `${String(info.dev)}:${String(info.ino)}`;
}

async function collectProtectedIdentities(protectedPaths) {
  const canonicalPaths = new Set();
  const devInos = new Set();

  for (let i = 0; i < protectedPaths.length; i += 1) {
    const rawPath = protectedPaths[i];
    if (!rawPath) continue;
    canonicalPaths.add(normalizeComparablePath(rawPath));
    canonicalPaths.add(await resolveCanonicalOutputPath(rawPath));

    try {
      const s = await stat(rawPath, { bigint: true });
      const key = formatDevIno(s);
      if (key) devInos.add(key);
    } catch {
      // Protected path may not exist or be unreadable; lexical & canonical checks still apply.
    }
    try {
      const ls = await lstat(rawPath, { bigint: true });
      const key = formatDevIno(ls);
      if (key) devInos.add(key);
    } catch {
      // Ignore ENOENT on lstat.
    }
  }
  return { canonicalPaths, devInos };
}

async function verifyDestinationSafety(targetPath, protectedPaths, { allowExisting }) {
  let targetLstat = null;
  try {
    targetLstat = await lstat(targetPath, { bigint: true });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
      throw new ShadowModelEvalError(
        "OUTPUT_WRITE_FAILED",
        `Unable to inspect output path: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (targetLstat) {
    if (targetLstat.isSymbolicLink()) {
      throw new ShadowModelEvalError(
        "SYMLINK_OUTPUT",
        "Refusing to write to a symbolic link output path.",
      );
    }
    if (!targetLstat.isFile()) {
      throw new ShadowModelEvalError(
        "INVALID_OUTPUT",
        "Output path exists and is not a regular file.",
      );
    }
  }

  const { canonicalPaths, devInos } = await collectProtectedIdentities(protectedPaths);
  const normalizedTarget = normalizeComparablePath(targetPath);
  const canonicalTarget = await resolveCanonicalOutputPath(targetPath);
  if (canonicalPaths.has(normalizedTarget) || canonicalPaths.has(canonicalTarget)) {
    throw new ShadowModelEvalError(
      "PROTECTED_INPUT_PATH",
      "Refusing to overwrite input path.",
    );
  }

  if (targetLstat) {
    const targetKey = formatDevIno(targetLstat);
    if (targetKey && devInos.has(targetKey)) {
      throw new ShadowModelEvalError(
        "PROTECTED_INPUT_PATH",
        "Refusing to overwrite input file (same inode / hard link).",
      );
    }
    if (!allowExisting) {
      throw new ShadowModelEvalError(
        "OUTPUT_EXISTS",
        "Output file already exists. Pass --force to overwrite.",
      );
    }
  }
}

export async function writeOutputFileSafely(outputPath, content, options = {}) {
  if (typeof outputPath !== "string" || outputPath.trim().length === 0) {
    throw new ShadowModelEvalError("INVALID_OUTPUT", "Output path must be a non-empty string.");
  }
  if (typeof content !== "string") {
    throw new ShadowModelEvalError("INVALID_OUTPUT", "Output content must be a string.");
  }

  const force = Boolean(options.force);
  const protectedPaths = [];
  if (Array.isArray(options.protectedPaths)) {
    for (let i = 0; i < options.protectedPaths.length; i += 1) {
      if (options.protectedPaths[i]) protectedPaths.push(options.protectedPaths[i]);
    }
  }
  if (options.inputPath) {
    protectedPaths.push(options.inputPath);
  }

  const targetPath = resolve(outputPath);
  await verifyDestinationSafety(targetPath, protectedPaths, { allowExisting: force });

  if (!force) {
    let handle;
    try {
      handle = await open(targetPath, "wx", 0o600);
      await handle.writeFile(content, "utf8");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") {
        throw new ShadowModelEvalError(
          "OUTPUT_EXISTS",
          "Output file already exists. Pass --force to overwrite.",
        );
      }
      throw new ShadowModelEvalError(
        "OUTPUT_WRITE_FAILED",
        `Failed to write output file: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      if (handle) {
        await handle.close().catch(() => {});
      }
    }
    return targetPath;
  }

  const tempPath = join(
    dirname(targetPath),
    `.${basename(targetPath)}.tmp-${process.pid}-${randomBytes(8).toString("hex")}`,
  );
  let tempCreated = false;
  let handle;
  try {
    handle = await open(tempPath, "wx", 0o600);
    tempCreated = true;
    await handle.writeFile(content, "utf8");
    await handle.close();
    handle = undefined;

    // Re-verify destination lstat and dev:ino right before atomic rename.
    await verifyDestinationSafety(targetPath, protectedPaths, { allowExisting: true });
    await rename(tempPath, targetPath);
    tempCreated = false;
    return targetPath;
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (tempCreated) {
      await unlink(tempPath).catch(() => {});
    }
    if (error instanceof ShadowModelEvalError) {
      throw error;
    }
    throw new ShadowModelEvalError(
      "OUTPUT_WRITE_FAILED",
      `Failed to atomically write output file: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function parseStrictIntFlag(rawValue, flagName, minValue) {
  if (typeof rawValue !== "string" || !/^\d+$/.test(rawValue.trim())) {
    throw new ShadowModelEvalError(
      "INVALID_ARGS",
      `--${flagName} must be an integer >= ${minValue}.`,
    );
  }
  const parsed = Number.parseInt(rawValue.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < minValue) {
    throw new ShadowModelEvalError(
      "INVALID_ARGS",
      `--${flagName} must be an integer >= ${minValue}.`,
    );
  }
  return parsed;
}

function parseStrictNonNegativeNumberFlag(rawValue, flagName) {
  if (typeof rawValue !== "string" || rawValue.trim().length === 0) {
    throw new ShadowModelEvalError(
      "INVALID_ARGS",
      `--${flagName} must be a finite number >= 0.`,
    );
  }
  const parsed = Number(rawValue.trim());
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new ShadowModelEvalError(
      "INVALID_ARGS",
      `--${flagName} must be a finite number >= 0.`,
    );
  }
  return parsed;
}

function buildUsageText() {
  return [
    "Usage: node scripts/qa/shadow-model-eval.mjs [options]",
    "",
    "Offline D9 Shadow Model Comparison & Inconclusive Gate CLI.",
    "",
    "Options:",
    "  --input <path>                    JSON array or NDJSON file of frozen-before-answer rows (max 20 MiB, 200,000 rows)",
    "  --demo                            Run deterministic 12-learner synthetic demo (mutually exclusive with --input; promotion blocked)",
    `  --baseline <modelId>              Baseline model ID (default: "${DEFAULT_BASELINE_MODEL}")`,
    `  --min-learners <int>              Minimum paired held-out learners for conclusive verdict (default: ${DEFAULT_MIN_LEARNERS}, >= 2)`,
    `  --min-attempts-per-learner <int>  Minimum eligible paired attempts per learner (default: ${DEFAULT_MIN_ATTEMPTS_PER_LEARNER}, >= 1)`,
    `  --min-brier-improvement <number>  Minimum Brier improvement required for superiority (default: ${DEFAULT_MIN_BRIER_IMPROVEMENT}, >= 0)`,
    '  --format <json|markdown>          Output format (default: "markdown")',
    "  --output <path>                   Write report to file safely (refuses symlinks, input overwrites, and existing files unless --force)",
    "  --force                           Atomically overwrite existing --output file via sibling temp file",
    "  --help, -h                        Print this help message and exit 0",
    "",
  ].join("\n");
}

async function readInputFileSafely(inputPath) {
  let info;
  try {
    info = await stat(inputPath);
  } catch (error) {
    throw new ShadowModelEvalError(
      "INPUT_READ_FAILED",
      `Unable to read input file: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!info.isFile()) {
    throw new ShadowModelEvalError("INVALID_INPUT", "Input path must be a regular file.");
  }
  if (info.size > MAX_INPUT_BYTES) {
    throw new ShadowModelEvalError(
      "INPUT_TOO_LARGE",
      `Input file exceeds maximum allowed size of ${MAX_INPUT_BYTES} bytes.`,
    );
  }
  try {
    return await readFile(inputPath, "utf8");
  } catch (error) {
    throw new ShadowModelEvalError(
      "INPUT_READ_FAILED",
      `Unable to read input file: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function runShadowModelEvalCli(
  args,
  io = { stdout: process.stdout, stderr: process.stderr },
) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  try {
    let parsed;
    try {
      parsed = parseArgs({
        args,
        strict: true,
        allowPositionals: false,
        options: {
          input: { type: "string" },
          demo: { type: "boolean", default: false },
          baseline: { type: "string", default: DEFAULT_BASELINE_MODEL },
          "min-learners": { type: "string" },
          "min-attempts-per-learner": { type: "string" },
          "min-brier-improvement": { type: "string" },
          format: { type: "string", default: "markdown" },
          output: { type: "string" },
          force: { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
      });
    } catch (error) {
      throw new ShadowModelEvalError(
        "INVALID_ARGS",
        error instanceof Error ? error.message : "Invalid CLI arguments.",
      );
    }

    const { values } = parsed;
    if (values.help) {
      stdout.write(buildUsageText());
      return 0;
    }

    if (values.demo && values.input !== undefined) {
      throw new ShadowModelEvalError(
        "CONFLICTING_ARGS",
        "--demo and --input are mutually exclusive.",
      );
    }
    if (!values.demo && values.input === undefined) {
      throw new ShadowModelEvalError(
        "MISSING_INPUT",
        "Provide either --input <path> or --demo.",
      );
    }
    if (values.input !== undefined && values.input.trim().length === 0) {
      throw new ShadowModelEvalError("INVALID_ARGS", "--input must be a non-empty path.");
    }

    const format = values.format;
    if (format !== "json" && format !== "markdown") {
      throw new ShadowModelEvalError(
        "INVALID_ARGS",
        '--format must be either "json" or "markdown".',
      );
    }

    validateModelKey(values.baseline, "--baseline");

    const minLearners =
      values["min-learners"] !== undefined
        ? parseStrictIntFlag(values["min-learners"], "min-learners", 2)
        : DEFAULT_MIN_LEARNERS;
    const minAttemptsPerLearner =
      values["min-attempts-per-learner"] !== undefined
        ? parseStrictIntFlag(values["min-attempts-per-learner"], "min-attempts-per-learner", 1)
        : DEFAULT_MIN_ATTEMPTS_PER_LEARNER;
    const minBrierImprovement =
      values["min-brier-improvement"] !== undefined
        ? parseStrictNonNegativeNumberFlag(
            values["min-brier-improvement"],
            "min-brier-improvement",
          )
        : DEFAULT_MIN_BRIER_IMPROVEMENT;

    const rows = values.demo
      ? createDemoShadowDataset()
      : parseShadowPredictionRows(await readInputFileSafely(values.input));

    const report = evaluateShadowModels(rows, {
      baselineModel: values.baseline,
      minLearners,
      minAttemptsPerLearner,
      minBrierImprovement,
      demo: values.demo,
    });

    const rendered =
      format === "json"
        ? `${JSON.stringify(report, null, 2)}\n`
        : `${formatShadowModelEvalMarkdown(report)}\n`;

    if (values.output !== undefined) {
      await writeOutputFileSafely(values.output, rendered, {
        force: values.force,
        inputPath: values.input,
      });
    } else {
      stdout.write(rendered);
    }
    return 0;
  } catch (error) {
    if (error instanceof ShadowModelEvalError) {
      stderr.write(`[${error.code}] ${error.message}\n`);
    } else {
      stderr.write(`[UNEXPECTED_ERROR] ${error instanceof Error ? error.message : String(error)}\n`);
    }
    return 1;
  }
}

function samePathString(left, right) {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

async function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  const selfRaw = fileURLToPath(metaUrl);
  const invokedRaw = resolve(process.argv[1]);
  try {
    const [selfReal, invokedReal] = await Promise.all([
      realpath(selfRaw),
      realpath(invokedRaw),
    ]);
    return samePathString(selfReal, invokedReal);
  } catch {
    return samePathString(resolve(selfRaw), invokedRaw);
  }
}

void isMainModule(import.meta.url).then(async (isMain) => {
  if (!isMain) return;
  const exitCode = await runShadowModelEvalCli(process.argv.slice(2));
  process.exitCode = exitCode;
});
