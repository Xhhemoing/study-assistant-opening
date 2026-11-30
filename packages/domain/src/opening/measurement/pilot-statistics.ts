import {
  pilotDelayedTransferEvidenceSchema,
  type MeasurementPilotStatistics, type PilotDelayedTransferEvidence,
} from "@aistudy/contracts";

type Clustering = MeasurementPilotStatistics["clustering"];
type Crossover = MeasurementPilotStatistics["crossover"];
type DelayedTransfer = MeasurementPilotStatistics["delayedTransfer"];
type Monitoring = MeasurementPilotStatistics["monitoring"];
type Direction = NonNullable<NonNullable<Monitoring["mixture"]>["direction"]>;

export type PilotObservation = { studentId: string; outcome: number };
export type PilotCrossoverStudent = {
  studentId: string; sequence: "AB" | "BA"; period1: number | null; period2: number | null;
};
export type PilotMonitoringPlan = {
  /** Estimate of a fixed contrast from the same Gaussian score process at every look. */
  estimate: number;
  /** Design variance for that contrast on the effective-observation scale. */
  variancePerEffectiveObservation: number;
  maximumInformation: number;
  previousInformation: readonly number[];
  primaryMethod: NonNullable<Monitoring["primaryMethod"]>;
};
export type PilotEvidence = {
  observations?: readonly PilotObservation[];
  crossover?: readonly PilotCrossoverStudent[];
  delayedTransfer?: PilotDelayedTransferEvidence;
  /** The protocol fixes one contrast before any outcomes are observed. */
  monitoring?: Omit<PilotMonitoringPlan, "estimate"> & { contrast: "crossover" | "period1" };
};

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
function mean(values: readonly number[]): number {
  const origin = values[0]!;
  return origin + sum(values.map(value => (value - origin) / values.length));
}
const sumSquares = (values: readonly number[], center: number) => sum(values.map(value => (value - center) ** 2));

export function estimateStudentClustering(rows: readonly PilotObservation[]): Clustering {
  const grouped = new Map<string, number[]>();
  let invalid = false;
  for (const { studentId, outcome } of rows) {
    if (!studentId.trim() || !Number.isFinite(outcome)) invalid = true;
    if (!studentId.trim()) continue;
    const values = grouped.get(studentId) ?? [];
    values.push(outcome);
    grouped.set(studentId, values);
  }
  const students = grouped.size;
  const observations = rows.length;
  const unavailable = (status: Exclude<Clustering["status"], "estimated">): Clustering => ({
    status, students, observations, icc: null, designEffect: null, effectiveSampleSize: null,
  });
  if (students < 2) return unavailable("insufficient_clusters");
  if (invalid) return unavailable("invalid_observations");
  if (observations <= students) return unavailable("no_within_cluster_degrees_of_freedom");

  const groups = [...grouped.values()].map(values => ({ values, size: values.length, average: mean(values) }));
  const grandMean = sum(groups.map(group => group.average * (group.size / observations)));
  const q = sum(groups.map(group => group.size ** 2)) / observations;
  const c = (observations - q) / (students - 1);
  const between = sum(groups.map(group => group.size * (group.average - grandMean) ** 2)) / (students - 1);
  const within = sum(groups.map(group => sumSquares(group.values, group.average))) / (observations - students);
  if (c <= 0 || ![between, within].every(Number.isFinite)) return unavailable("invalid_observations");
  if (within === 0) return unavailable("zero_within_cluster_variance");
  const a = Math.max(0, (between - within) / c);
  const totalVariance = a + within;
  if (!Number.isFinite(totalVariance)) return unavailable("invalid_observations");
  const icc = Math.min(1 - Number.EPSILON, a / totalVariance);
  const designEffect = 1 + (q - 1) * icc;
  return { status: "estimated", students, observations, icc, designEffect, effectiveSampleSize: observations / designEffect };
}

// Lanczos log-gamma for x >= 1/2, the range needed by the Student t tail.
const LANCZOS = [
  0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531,
  -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
];
function logGamma(x: number): number {
  const shifted = x - 1;
  const series = LANCZOS.slice(1).reduce((total, term, i) => total + term / (shifted + i + 1), LANCZOS[0]!);
  const t = shifted + 7.5;
  return Math.log(Math.sqrt(2 * Math.PI) * series) + (shifted + 0.5) * Math.log(t) - t;
}

// The incomplete beta continued fraction evaluated by modified Lentz iteration.
function betaFraction(a: number, b: number, x: number): number | null {
  const nonzero = (value: number) => Math.abs(value) < 1e-300 ? 1e-300 : value;
  let c = 1;
  let d = 1 / nonzero(1 - (a + b) * x / (a + 1));
  let result = d;
  const advance = (coefficient: number) => {
    c = nonzero(1 + coefficient / c);
    d = 1 / nonzero(1 + coefficient * d);
    const ratio = c * d;
    result *= ratio;
    return ratio;
  };
  for (let m = 1; m <= 200; m++) {
    advance(m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)));
    const ratio = advance(-(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1)));
    if (Math.abs(ratio - 1) < 3e-14) return result;
  }
  return null;
}

function twoSidedStudentTail(t: number, df: number): number | null {
  const ratio = t / Math.sqrt(df);
  const x = 1 / (1 + ratio ** 2);
  if (x <= 0 || x >= 1) return x;
  const a = df / 2;
  const b = 0.5;
  const complement = x > (a + 1) / (a + b + 2);
  const fraction = complement ? betaFraction(b, a, 1 - x) : betaFraction(a, b, x);
  if (fraction === null) return null;
  const scale = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x));
  const p = complement ? 1 - scale * fraction / b : scale * fraction / a;
  return Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : null;
}

const insufficientCrossover: Crossover = { status: "insufficient_evidence", estimate: null, carryoverPValue: null };

function analyzeCrossover(students: readonly PilotCrossoverStudent[]): {
  crossover: Crossover;
  participantIds: ReadonlySet<string>;
} {
  const empty = { crossover: insufficientCrossover, participantIds: new Set<string>() };
  const seen = new Set<string>();
  const firstIds: string[] = [];
  const completeIds: string[] = [];
  const bySequence = {
    AB: { first: [] as number[], sums: [] as number[], differences: [] as number[] },
    BA: { first: [] as number[], sums: [] as number[], differences: [] as number[] },
  };
  for (const { studentId, sequence, period1, period2 } of students) {
    if (!studentId.trim() || seen.has(studentId) || (sequence !== "AB" && sequence !== "BA")) return empty;
    seen.add(studentId);
    if (period1 === null || !Number.isFinite(period1)) continue;
    const group = bySequence[sequence];
    group.first.push(period1);
    firstIds.push(studentId);
    if (period2 === null || !Number.isFinite(period2)) continue;
    group.sums.push(period1 + period2);
    group.differences.push(period1 - period2);
    completeIds.push(studentId);
  }
  const { AB, BA } = bySequence;
  if (AB.sums.length < 2 || BA.sums.length < 2) return empty;
  const meanAB = mean(AB.sums);
  const meanBA = mean(BA.sums);
  const varianceOfMean = (values: number[], average: number) => sumSquares(values, average) / (values.length * (values.length - 1));
  const vAB = varianceOfMean(AB.sums, meanAB);
  const vBA = varianceOfMean(BA.sums, meanBA);
  const variance = vAB + vBA;
  if (variance <= 0 || !Number.isFinite(variance)) return empty;
  const t = (meanAB - meanBA) / Math.sqrt(variance);
  const df = Math.max(1, 1 / ((vAB / variance) ** 2 / (AB.sums.length - 1) + (vBA / variance) ** 2 / (BA.sums.length - 1)));
  if (![t, df].every(Number.isFinite)) return empty;
  const carryoverPValue = twoSidedStudentTail(t, df);
  if (carryoverPValue === null) return empty;
  if (carryoverPValue < 0.1) {
    const estimate = mean(AB.first) - mean(BA.first);
    return Number.isFinite(estimate)
      ? { crossover: { status: "carryover_detected_period1_fallback", estimate, carryoverPValue }, participantIds: new Set(firstIds) }
      : empty;
  }
  const estimate = (mean(AB.differences) - mean(BA.differences)) / 2;
  return Number.isFinite(estimate)
    ? { crossover: { status: "crossover_estimated", estimate, carryoverPValue }, participantIds: new Set(completeIds) }
    : empty;
}

export function evaluateCrossover(students: readonly PilotCrossoverStudent[]): Crossover {
  return analyzeCrossover(students).crossover;
}

export function evaluateDelayedTransfer(evidence?: PilotDelayedTransferEvidence): DelayedTransfer {
  const parsed = pilotDelayedTransferEvidenceSchema.safeParse(evidence);
  if (!parsed.success) return { status: "insufficient_delayed_evidence", margin: null, interval: null };
  const { preregistration: { margin }, interval: { lower, upper } } = parsed.data;
  return {
    status: lower <= -margin || upper < 0 ? "vetoed_by_delayed_transfer" : "veto_not_triggered",
    margin, interval: { lower, upper },
  };
}

const ALPHA = 0.05;
const MIN_INFORMATION_FRACTION = 0.25;
const Z_975 = 1.959963984540054;
const LOG_MSPRT_THRESHOLD = Math.log(1 / ALPHA);
const SQRT_TWO_PI = Math.sqrt(2 * Math.PI);
const normalDensity = (z: number) => Math.exp(-z * z / 2) / SQRT_TWO_PI;
const ERFC_COEFFICIENTS = [
  0.17087277, -0.82215223, 1.48851587, -1.13520398, 0.27886807, -0.18628806, 0.09678418, 0.37409196, 1.00002368,
];

/** Normal upper tail via the Numerical Recipes erfc approximation. */
function normalTail(z: number): number {
  if (z < 0) return 1 - normalTail(-z);
  if (z === 0) return 0.5;
  const x = z / Math.SQRT2;
  const t = 1 / (1 + x / 2);
  const polynomial = ERFC_COEFFICIENTS.reduce((value, coefficient) => value * t + coefficient);
  return 0.5 * t * Math.exp(-x * x - 1.26551223 + t * polynomial);
}

function integrate(fn: (x: number) => number, lo: number, hi: number): number {
  if (lo >= hi) return 0;
  const panels = Math.max(2, 2 * Math.ceil((hi - lo) * 20));
  const step = (hi - lo) / panels;
  let area = fn(lo) + fn(hi);
  for (let i = 1; i < panels; i++) area += (i % 2 === 0 ? 2 : 4) * fn(lo + i * step);
  return area * step / 3;
}

const SURVIVAL_GRID = 512;
const INNOVATION_LIMIT = 8;
type Look = {
  fraction: number;
  criticalZ: number;
  cumulativeAlpha: number;
  /** Under the null, probability of surviving earlier looks conditional on this look's Z. */
  priorSurvival: (z: number) => number;
};

function nextObrienFlemingLook(fraction: number, previous?: Look): Look | null {
  const marginalZ = Z_975 / Math.sqrt(fraction);
  const cumulativeAlpha = fraction === 1 ? ALPHA : 2 * normalTail(marginalZ);
  if (!previous) return { fraction, criticalZ: marginalZ, cumulativeAlpha, priorSurvival: () => 1 };

  const increment = cumulativeAlpha - previous.cumulativeAlpha;
  const r = Math.sqrt(previous.fraction / fraction);
  const sd = Math.sqrt((fraction - previous.fraction) / fraction);
  if (increment <= 0) return null;

  // Spend only the incremental null probability on paths inside all prior boundaries.
  const crossing = (z: number) => {
    const density = (x: number) => 2 * normalDensity(x) * previous.priorSurvival(x)
      * (normalTail((z - r * x) / sd) + normalTail((z + r * x) / sd));
    // Split at the transition shoulders so close looks still resolve the crossing tail.
    const limit = previous.criticalZ;
    const a = Math.min(limit, Math.max(0, (z - INNOVATION_LIMIT * sd) / r));
    const b = Math.min(limit, (z + INNOVATION_LIMIT * sd) / r);
    return integrate(density, 0, a) + integrate(density, a, b) + integrate(density, b, limit);
  };
  let lo = marginalZ;
  let hi = marginalZ + INNOVATION_LIMIT;
  if (crossing(hi) > increment) return null;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (crossing(mid) > increment) lo = mid;
    else hi = mid;
  }

  // Reversibility of the canonical Gaussian process gives the previous Z
  // conditional on the current Z as N(r * Z, sd^2).
  const grid = Array.from({ length: SURVIVAL_GRID + 1 }, (_, i) => {
    const center = r * hi * (i / SURVIVAL_GRID);
    const lo = Math.max(-INNOVATION_LIMIT, (-previous.criticalZ - center) / sd);
    const hiInnovation = Math.min(INNOVATION_LIMIT, (previous.criticalZ - center) / sd);
    return integrate(innovation => normalDensity(innovation) * previous.priorSurvival(center + sd * innovation), lo, hiInnovation);
  });
  return {
    fraction, criticalZ: hi, cumulativeAlpha,
    priorSurvival: z => {
      const index = Math.min(SURVIVAL_GRID, Math.abs(z) * SURVIVAL_GRID / hi);
      const left = Math.floor(index);
      const value = grid[left]!;
      return value + ((grid[left + 1] ?? value) - value) * (index - left);
    },
  };
}

export function evaluatePilotMonitoring(plan: PilotMonitoringPlan | undefined, effectiveSampleSize: number | null): Monitoring {
  const unavailable = (reason: Extract<Monitoring, { status: "display_only" }>["reason"]): Monitoring => ({
    status: "display_only", reason, informationFraction: null, primaryMethod: null, obrienFleming: null, mixture: null,
  });
  if (!plan || effectiveSampleSize === null) return unavailable("insufficient_information");
  const { estimate, variancePerEffectiveObservation, maximumInformation, previousInformation, primaryMethod } = plan;
  const information = effectiveSampleSize / variancePerEffectiveObservation;
  if (![maximumInformation, information, variancePerEffectiveObservation].every(value => Number.isFinite(value) && value > 0)
    || information > maximumInformation || !Number.isFinite(estimate)
    || (primaryMethod !== "obrien_fleming" && primaryMethod !== "mixture_msprt")
    || previousInformation.some((value, i) => !(value > (previousInformation[i - 1] ?? 0) && value < information))) {
    return unavailable("invalid_monitoring_plan");
  }

  const informationFraction = information / maximumInformation;
  const z = estimate * Math.sqrt(information);
  // The Gaussian mixture alternative has prior variance 1 on the effect scale.
  const logScale = Math.log1p(information);
  const logEValue = (z ** 2 * (information / (1 + information)) - logScale) / 2;
  const radius = Math.sqrt((2 * LOG_MSPRT_THRESHOLD + logScale) * (1 + 1 / information)) / Math.sqrt(information);
  const confidenceSequence = { lower: estimate - radius, upper: estimate + radius };
  if (![z, logEValue, confidenceSequence.lower, confidenceSequence.upper].every(Number.isFinite)) {
    return unavailable("invalid_monitoring_plan");
  }
  if (informationFraction < MIN_INFORMATION_FRACTION) {
    return {
      status: "display_only", reason: "below_minimum_information", informationFraction, primaryMethod,
      obrienFleming: null, mixture: { logEValue, confidenceSequence, direction: null },
    };
  }

  let look: Look | undefined;
  for (const value of [...previousInformation, information]) {
    const fraction = value / maximumInformation;
    if (fraction < MIN_INFORMATION_FRACTION) continue;
    const next = nextObrienFlemingLook(fraction, look);
    if (!next) return unavailable("invalid_monitoring_plan");
    look = next;
  }
  if (!look) return unavailable("invalid_monitoring_plan");
  const { criticalZ, cumulativeAlpha } = look;
  const direction = (crossed: boolean): Direction => crossed ? z > 0 ? "positive" : "negative" : "none";
  return {
    status: "monitoring", reason: null, informationFraction, primaryMethod,
    obrienFleming: { criticalZ, cumulativeAlpha, z, direction: direction(Math.abs(z) >= criticalZ) },
    mixture: { logEValue, confidenceSequence, direction: direction(logEValue >= LOG_MSPRT_THRESHOLD) },
  };
}

export function buildPilotStatistics(evidence: PilotEvidence = {}): MeasurementPilotStatistics {
  const observations = evidence.observations ?? [];
  const clustering = estimateStudentClustering(observations);
  const { crossover, participantIds } = analyzeCrossover(evidence.crossover ?? []);
  const delayedTransfer = evaluateDelayedTransfer(evidence.delayedTransfer);
  const contrast = crossover.status === "crossover_estimated" ? "crossover" : "period1";
  const plan = evidence.monitoring;
  const activePlan = plan?.contrast === contrast && crossover.estimate !== null
    ? { ...plan, estimate: crossover.estimate }
    : undefined;
  const contrastClustering = activePlan
    ? estimateStudentClustering(observations.filter(row => participantIds.has(row.studentId)))
    : null;
  const contrastEffectiveSampleSize = contrastClustering && contrastClustering.students === participantIds.size
    ? contrastClustering.effectiveSampleSize
    : null;
  const monitoring = evaluatePilotMonitoring(activePlan, contrastEffectiveSampleSize);
  const shortTermBenefit = crossover.estimate !== null && crossover.estimate > 0
    && monitoring.status === "monitoring"
    && (monitoring.primaryMethod === "obrien_fleming" ? monitoring.obrienFleming : monitoring.mixture).direction === "positive";
  const conclusion = delayedTransfer.status === "veto_not_triggered"
    ? shortTermBenefit ? "short_term_benefit_detected" : "insufficient_evidence"
    : delayedTransfer.status;
  return { conclusion, clustering, crossover, delayedTransfer, monitoring };
}
