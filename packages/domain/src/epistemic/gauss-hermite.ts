import { adaptive, GH3, logadd, logIrt, type Rule } from "./quadrature";
import {
  effectiveRetrievability,
  retrievability,
  withBeliefBounds,
  type SkillBeliefV1,
} from "./belief";

export const GAUSS_HERMITE_3 = [
  { offset: -1, weight: 1 / 6 },
  { offset: 0, weight: 2 / 3 },
  { offset: 1, weight: 1 / 6 },
] as const;

export type MisconceptionSpec = { id: string; delta: number };
export type SkillItemModel = {
  itemId: string;
  a: number;
  b: number;
  g: number;
  l: number;
  unretrievedGuess?: number;
  responseKind?: "free" | "choice";
  choiceCount?: number;
  quadrature?: "legacy3" | "adaptive";
  misconceptions?: readonly MisconceptionSpec[];
};

export type EvidenceChannel =
  | "unassisted"
  | "hinted"
  | "assisted"
  | "multi-draft"
  | "distractor"
  | "step-failure";

export type EvidenceObservation = {
  outcome: boolean;
  channel?: EvidenceChannel;
  misconceptionId?: string;
  powerWeight?: number;
  isFreshFamily?: boolean;
  sameItemRepeat?: boolean;
  sameFamilyClone?: boolean;
  hintsOrExposures?: boolean;
  localizedStepFailure?: boolean;
  retrievalProbability?: number;
  misconceptionLikelihoodRatio?: number;
};

export type BeliefEvidenceUpdate = {
  belief: SkillBeliefV1;
  directRetrievability: number;
  effectiveRetrievability: number;
  retrievedProbability: number;
  posteriorMass: ReadonlyArray<readonly [string, number]>;
  prerequisiteInspectionWeights: ReadonlyArray<readonly [string, number]>;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
const sigmoid = (value: number): number => {
  if (value >= 0) {
    const e = Math.exp(-value);
    return 1 / (1 + e);
  }
  const e = Math.exp(value);
  return e / (1 + e);
};

export function logSumExp(values: readonly number[]): number {
  const maximum = values.reduce(
    (max, value) => Math.max(max, value),
    -Infinity,
  );
  if (!Number.isFinite(maximum)) return maximum;
  return (
    maximum +
    Math.log(values.reduce((sum, value) => sum + Math.exp(value - maximum), 0))
  );
}

export function conditionalSuccessProbability(
  item: SkillItemModel,
  theta: number,
  misconceptionDelta = 0,
): number {
  const a = Number.isFinite(item.a) ? item.a : 1;
  const g = clamp(item.g, 0, 1);
  const l = clamp(item.l, 0, 1 - g);
  return clamp(
    g + (1 - g - l) * sigmoid(a * (theta - item.b) - misconceptionDelta),
    1e-12,
    1 - 1e-12,
  );
}

function statePriors(
  belief: SkillBeliefV1,
  item: SkillItemModel,
): Array<{ id: string | null; prior: number; delta: number }> {
  const masses = new Map(belief.misconceptionMass);
  const itemDeltas = new Map(
    (item.misconceptions ?? []).map((row) => [row.id, row.delta] as const),
  );
  const ids = new Set([
    ...(item.misconceptions ?? []).map((row) => row.id),
    ...masses.keys(),
  ]);
  return [
    { id: null, prior: belief.otherMass, delta: 0 },
    ...[...ids].map((id) => ({
      id,
      prior: masses.get(id) ?? 1e-12,
      delta: itemDeltas.get(id) ?? 0,
    })),
  ];
}

export function posteriorMisconceptionMass(input: {
  priorMass: number;
  likelihoodRatio: number;
}): number {
  const prior = clamp(input.priorMass, 1e-15, 1 - 1e-15);
  const ratio = Math.max(0, input.likelihoodRatio);
  return (prior * ratio) / (prior * ratio + (1 - prior));
}

export function updateBeliefWithEvidence(input: {
  belief: SkillBeliefV1;
  item: SkillItemModel;
  observation: EvidenceObservation;
  atMs: number;
  familyPrior?: number;
  etaPlus?: number;
  etaMinus?: number;
  bounds?: {
    varianceMin?: number;
    varianceMax?: number;
    logStabilityMin?: number;
    logStabilityMax?: number;
  };
}): BeliefEvidenceUpdate {
  const { belief, item, observation } = input;
  const direct = retrievability(belief, input.atMs, {
    familyPrior: input.familyPrior,
  });
  const effective = effectiveRetrievability(belief, input.atMs, {
    familyPrior: input.familyPrior,
  });
  const override = observation.retrievalProbability;
  const retrieval =
    override !== undefined && Number.isFinite(override)
      ? clamp(override, 0, 1)
      : direct;
  const channel = observation.channel ?? "unassisted";
  const power = observation.powerWeight ?? 1;
  const weight = Number.isFinite(power) ? clamp(power, 0, 1) : 0;
  const noEvidence =
    channel === "hinted" ||
    channel === "assisted" ||
    channel === "multi-draft" ||
    observation.hintsOrExposures;
  if (noEvidence || weight === 0) {
    return {
      belief,
      directRetrievability: direct,
      effectiveRetrievability: effective,
      retrievedProbability: retrieval,
      posteriorMass: [
        ["__none__", belief.otherMass],
        ...belief.misconceptionMass,
      ],
      prerequisiteInspectionWeights: [],
    };
  }

  const states = statePriors(belief, item);
  const priorSum = states.reduce((sum, st) => sum + st.prior, 0);
  const sd = Math.sqrt(belief.abilityVariance);
  if (
    ![item.a, item.b, item.g, item.l, sd, belief.abilityMean, priorSum].every(
      Number.isFinite,
    ) ||
    !(priorSum > 0) ||
    states.some(
      (st) =>
        !Number.isFinite(st.prior) || st.prior < 0 || !Number.isFinite(st.delta),
    ) ||
    item.g < 0 ||
    item.l < 0 ||
    item.g + item.l > 1
  )
    throw RangeError("invalid IRT model");
  if (
    item.choiceCount !== undefined &&
    (!Number.isInteger(item.choiceCount) || item.choiceCount < 2)
  )
    throw RangeError("choiceCount");
  const g0 =
    item.unretrievedGuess ??
    (item.responseKind === "free"
      ? 0
      : item.choiceCount
        ? 1 / item.choiceCount
        : 0.25);
  if (!Number.isFinite(g0) || g0 < 0 || g0 > 1)
    throw RangeError("unretrievedGuess");
  const diagnosticTarget =
    !observation.outcome &&
    (channel === "distractor" || channel === "step-failure")
      ? observation.misconceptionId
      : undefined;
  const ratio = observation.misconceptionLikelihoodRatio ?? 8;
  const diagnosticLogRatio = Math.log(
    Number.isFinite(ratio) ? Math.max(1, ratio) : 8,
  );
  const logGuess =
    Math.log1p(-retrieval) +
    (observation.outcome ? Math.log(g0) : Math.log1p(-g0));
  type Posterior = {
    logZ: number;
    mean: number;
    variance: number;
    rr: number;
    mass: number[];
  };
  const evaluate = (nodes: Rule): Posterior | null => {
    const terms = states.flatMap((state, index) =>
      nodes.map(([z, w]) => {
        const linear =
          item.a === 0 ? 0 : item.a * (belief.abilityMean - item.b + sd * z);
        const t = linear - state.delta;
        const lr =
          Math.log(retrieval) + logIrt(observation.outcome, t, item.g, item.l);
        const ll = logadd(lr, logGuess);
        return {
          z,
          index,
          joint:
            Math.log(state.prior) +
            Math.log(w) +
            weight *
              (ll + (state.id === diagnosticTarget ? diagnosticLogRatio : 0)),
          rho: ll === -Infinity || lr === -Infinity ? 0 : Math.exp(lr - ll),
        };
      }),
    );
    const logZ = logSumExp(terms.map((v) => v.joint));
    if (!Number.isFinite(logZ)) return null;
    const mass = states.map(() => 0);
    let mean = 0,
      rr = 0;
    for (const v of terms) {
      const w = Math.exp(v.joint - logZ);
      mass[v.index] = mass[v.index]! + w;
      mean += w * v.z;
      rr += w * v.rho;
    }
    const variance = terms.reduce(
      (sum, v) => sum + Math.exp(v.joint - logZ) * (v.z - mean) ** 2,
      0,
    );
    return { logZ, mean, variance, rr, mass };
  };
  const rawSteep = Math.abs(item.a) * sd;
  const steep = Math.min(rawSteep, Number.MAX_VALUE);
  const high =
    item.quadrature === "adaptive" ||
    (item.quadrature === undefined && rawSteep > 2);
  const centers =
    item.a === 0 || sd === 0
      ? []
      : states
          .map((st) => (item.b - belief.abilityMean + st.delta / item.a) / sd)
          .filter(Number.isFinite);
  const logEnvelope = Math.log(priorSum) + weight * diagnosticLogRatio;
  // Without a possible response under either branch, the item gives no posterior information.
  const zeroRetrievedMass =
    retrieval === 0 ||
    (observation.outcome
      ? item.g === 0 && (item.g + item.l >= 1 || 1 - item.g - item.l <= 0)
      : item.l === 0 && (item.g >= 1 || 1 - item.g - item.l <= 0));
  const zeroMass = zeroRetrievedMass && logGuess === -Infinity;
  let post: Posterior | null = null;
  if (!zeroMass) {
    if (high) {
      try {
        post = adaptive(
          evaluate,
          (x) =>
            x ? [x.logZ, x.mean, x.variance, x.rr, ...x.mass] : [-Infinity],
          steep,
          centers,
          logEnvelope,
        );
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        post = null;
      }
    } else {
      post = evaluate(GH3);
    }
  }
  const abilityMean = post
    ? belief.abilityMean + sd * post.mean
    : belief.abilityMean;
  const abilityVariance = post
    ? belief.abilityVariance * post.variance
    : belief.abilityVariance;
  const otherMass = post ? post.mass[0]! : belief.otherMass;
  const misconceptionMass = post
    ? states.slice(1).map((st, i) => [st.id!, post.mass[i + 1]!] as const)
    : belief.misconceptionMass;
  const rho = !post
    ? 0
    : retrieval !== 0 && retrieval !== 1
      ? clamp(post.rr, 0, 1)
      : retrieval;

  let logStability = belief.logStability;
  let implicitLogCredit = belief.implicitLogCredit;
  let lastDirectRecallAtMs = belief.lastDirectRecallAtMs;
  if (!observation.outcome) {
    // Even a lapse at certain retrieval supplies weak evidence against stability.
    logStability -=
      Math.max(0, input.etaMinus ?? 0.25) * weight * Math.max(1e-6, 1 - rho);
    implicitLogCredit = 0;
  } else if (
    channel === "unassisted" &&
    observation.isFreshFamily === true &&
    !observation.sameItemRepeat &&
    !observation.sameFamilyClone &&
    Number.isFinite(input.atMs) &&
    rho > 0
  ) {
    logStability +=
      Math.max(0, input.etaPlus ?? 0.25) * weight * rho * (1 - direct);
    lastDirectRecallAtMs = input.atMs;
    implicitLogCredit = 0;
  }

  return {
    belief: withBeliefBounds(
      belief,
      {
        abilityMean,
        abilityVariance,
        misconceptionMass,
        otherMass,
        logStability,
        implicitLogCredit,
        lastDirectRecallAtMs,
      },
      input.bounds,
    ),
    directRetrievability: direct,
    effectiveRetrievability: effective,
    retrievedProbability: rho,
    posteriorMass: [["__none__", otherMass], ...misconceptionMass],
    prerequisiteInspectionWeights: [],
  };
}
