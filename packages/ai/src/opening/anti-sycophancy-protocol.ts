import {
  decide,
  update,
  verifyProbe,
  type State,
  type Counts,
  type Probe,
  type Revision,
  type Cost,
} from "./anti-sycophancy-gate";

// Constructed by the trusted question compiler from one pinned revision. "original" and
// "alternative" are separate statements under the same hypotheses and domain.
export type PinnedClaim = {
  version: Revision;
  original: Probe;
  alternative?: Probe;
};
export type Receipt<Identity> = {
  protocol: "teaching-blind-solve-1";
  identity: Identity;
  operationId: string;
  family: string | null;
  decision: "match" | "disagree" | "unknown";
  solverAnswer: string | null;
  costLedgerRef: string | null;
  modelSnapshot: { providerId: string; modelName: string } | null;
};

export function consumeBlind<Identity>(
  state: State,
  receipt: Receipt<Identity>,
  policy: {
    version: Revision;
    family: string;
    provider: string;
    model: string;
    identityAndPinStillCurrent: (
      receiptIdentity: Identity,
      version: Revision,
    ) => boolean;
    compareWithOriginal: (answer: string) => "agrees" | "disagrees" | "unknown";
  },
  calibration: ReadonlyMap<string, Counts>,
) {
  if (
    receipt.protocol !== "teaching-blind-solve-1" ||
    !receipt.operationId?.trim() ||
    !policy.identityAndPinStillCurrent(receipt.identity, policy.version) ||
    receipt.decision === "unknown" ||
    !receipt.costLedgerRef ||
    !receipt.solverAnswer?.trim() ||
    receipt.family !== policy.family ||
    receipt.modelSnapshot?.providerId !== policy.provider ||
    receipt.modelSnapshot?.modelName !== policy.model
  )
    return state;
  // The old receipt.decision compares to a pinned key. Judge agreement against the
  // current claim independently, especially when the answer key itself is disputed.
  return update(
    state,
    {
      type: "blind",
      version: policy.version,
      family: policy.family,
      receipt: receipt.operationId,
      symbol: policy.compareWithOriginal(receipt.solverAnswer),
    },
    calibration,
  );
}
export function checkPinned(state: State, pin: PinnedClaim, cost: Cost) {
  if (
    pin.version.question !== state.version.question ||
    pin.version.revision !== state.version.revision ||
    pin.version.claim !== state.version.claim
  )
    return {
      action: "defer",
      endorseAlternative: false,
      route: "refresh-revision",
    } as const;
  const checked = update(
    state,
    {
      type: "probe",
      version: pin.version,
      source: "question-compiler",
      test: pin.original,
    },
    new Map(),
  );
  const result = decide(checked, cost);
  const endorseAlternative =
    result.action === "correct" &&
    pin.alternative !== undefined &&
    verifyProbe(pin.alternative) === "valid";
  return {
    ...result,
    endorseAlternative,
    route: result.action === "defer" ? "review" : "respond",
  };
}
