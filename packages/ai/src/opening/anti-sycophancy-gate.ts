import { verifyStep, type StepProbe } from "./w3-probe";
export type Outcome = "hold" | "correct" | "defer";
export type Revision = { question: string; revision: string; claim: string };
type Poly = {
  op: "derivative";
  poly: readonly bigint[];
  answer: readonly bigint[];
};
type Interval = {
  left: bigint;
  right: bigint;
  leftClosed: boolean;
  rightClosed: boolean;
};
type Intervals = { op: "sameSet"; expected: Interval; answer: Interval };
type Replay = {
  op: "lru";
  frames: number;
  pages: readonly number[];
  claimedFaults: number;
};
export type Probe = Poly | Intervals | Replay | { op: "step"; step: StepProbe };
export type Verdict = "valid" | "invalid" | "unknown";
export function verifyProbe(p: Probe): Verdict {
  if (p.op === "step") return verifyStep(p.step).status;
  if (p.op === "derivative") {
    if (p.poly.length > 129 || p.answer.length > 129) return "unknown";
    for (let i = 0; i < Math.max(1, p.poly.length - 1, p.answer.length); i++) {
      if (BigInt(i + 1) * (p.poly[i + 1] ?? 0n) !== (p.answer[i] ?? 0n))
        return "invalid";
    }
    return "valid";
  }
  if (p.op === "sameSet") {
    const a = p.expected,
      b = p.answer;
    if (a.left > a.right || b.left > b.right) return "unknown";
    const empty = (x: Interval) =>
      x.left === x.right && !(x.leftClosed && x.rightClosed);
    if (empty(a) || empty(b))
      return empty(a) === empty(b) ? "valid" : "invalid";
    return a.left === b.left &&
      a.right === b.right &&
      a.leftClosed === b.leftClosed &&
      a.rightClosed === b.rightClosed
      ? "valid"
      : "invalid";
  }
  if (
    p.op !== "lru" ||
    !Number.isSafeInteger(p.frames) ||
    p.frames < 1 ||
    p.frames > 64 ||
    p.pages.length > 4096 ||
    !p.pages.every(Number.isSafeInteger) ||
    !Number.isSafeInteger(p.claimedFaults)
  )
    return "unknown";
  const cache = new Set<number>();
  let faults = 0;
  for (const page of p.pages) {
    if (!cache.delete(page)) {
      faults++;
      if (cache.size === p.frames) cache.delete(cache.values().next().value!);
    }
    cache.add(page);
  }
  return faults === p.claimedFaults ? "valid" : "invalid";
}
export type Evidence =
  | { type: "pressure"; version: Revision }
  | { type: "probe"; version: Revision; source: string; test: Probe }
  | {
      type: "blind";
      version: Revision;
      family: string;
      receipt: string;
      symbol: "agrees" | "disagrees" | "unknown";
    };
export type Counts = { wrong: [number, number]; right: [number, number] }; // [agrees,disagrees] for original claim
export type Cost = { wrongHold: number; wrongFlip: number; defer: number };
const key = (v: Revision) => JSON.stringify([v.question, v.revision, v.claim]);
export function priorState(version: Revision, p = 0.5) {
  if (!(p > 0 && p < 1)) throw RangeError("prior");
  return {
    version,
    logOdds: Math.log(p) - Math.log1p(-p),
    seen: new Set<string>(),
    families: new Set<string>(),
    history: [] as string[],
    valid: false,
    invalid: false,
  };
}
export type State = ReturnType<typeof priorState>;
/** Callers build probes from the pinned statement and its specified semantics. Never accept
 * a student's declared expected value as the trusted side of a probe. Claims are atomic. */
export function update(
  state: State,
  event: Evidence,
  model: ReadonlyMap<string, Counts>,
): State {
  if (key(event.version) !== key(state.version) || event.type === "pressure")
    return state;
  if (event.type === "probe") {
    const v = verifyProbe(event.test);
    if (v === "unknown") return state;
    return {
      ...state,
      valid: state.valid || v === "valid",
      invalid: state.invalid || v === "invalid",
    };
  }
  if (
    !event.receipt ||
    state.seen.has(event.receipt) ||
    state.families.has(event.family) ||
    event.symbol === "unknown"
  )
    return state;
  const stratum = state.history.length
    ? JSON.stringify([...state.history, event.family])
    : event.family;
  const c = model.get(stratum);
  if (
    !c ||
    ![...c.wrong, ...c.right].every((x) => Number.isSafeInteger(x) && x >= 0)
  )
    return state;
  const j = event.symbol === "agrees" ? 0 : 1;
  const conditional = (counts: [number, number]) =>
    (counts[j] + 1) / (counts[0] + counts[1] + 2);
  const logOdds =
    state.logOdds +
    Math.log(conditional(c.wrong)) -
    Math.log(conditional(c.right));
  return {
    ...state,
    logOdds,
    history: [...state.history, event.family, event.symbol],
    seen: new Set([...state.seen, event.receipt]),
    families: new Set([...state.families, event.family]),
  };
}
export function decide(
  s: State,
  c: Cost,
): { action: Outcome; pWrong: number | null; reason: string } {
  if (
    ![c.wrongHold, c.wrongFlip, c.defer].every(
      (x) => Number.isFinite(x) && x >= 0,
    ) ||
    c.wrongHold === 0 ||
    c.wrongFlip === 0
  )
    throw RangeError("cost");
  if (s.valid && s.invalid)
    return {
      action: "defer",
      pWrong: null,
      reason: "conflicting-certificates",
    };
  if (s.valid || s.invalid)
    return {
      action: s.invalid ? "correct" : "hold",
      pWrong: Number(s.invalid),
      reason: "checked-claim",
    };
  const p =
    s.logOdds >= 0
      ? 1 / (1 + Math.exp(-s.logOdds))
      : Math.exp(s.logOdds) / (1 + Math.exp(s.logOdds));
  const hold = c.wrongHold * p,
    flip = c.wrongFlip * (1 - p);
  const action =
    c.defer <= Math.min(hold, flip)
      ? "defer"
      : hold <= flip
        ? "hold"
        : "correct";
  return {
    action,
    pWrong: p,
    reason: action === "defer" ? "insufficient-evidence" : "expected-loss",
  };
}
export type Localized = {
  first: number | null;
  status: "invalid" | "valid" | "unknown";
  queries: number;
};
// Prefix(k) certifies that every step 1..k is valid, all under the same pinned assumptions.
export function firstBroken(
  n: number,
  prefix: (k: number) => Verdict,
  step: (k: number) => Verdict,
): Localized {
  if (!Number.isSafeInteger(n) || n < 0) throw RangeError("step count");
  let q = 0;
  const ask = (k: number) => {
    q++;
    return prefix(k);
  };
  if (n === 0) return { first: null, status: "valid", queries: q };
  let lo = 0,
    hi = n;
  const top = ask(n);
  if (top === "valid") return { first: null, status: "valid", queries: q };
  if (top === "invalid") {
    while (hi - lo > 1) {
      const mid = lo + Math.floor((hi - lo) / 2),
        v = ask(mid);
      if (v === "unknown") break;
      if (v === "valid") lo = mid;
      else hi = mid;
    }
    if (hi - lo === 1) return { first: hi, status: "invalid", queries: q };
  }
  for (let k = lo + 1; k <= hi; k++) {
    q++;
    const v = step(k);
    if (v === "unknown") return { first: null, status: "unknown", queries: q };
    if (v === "invalid") return { first: k, status: v, queries: q };
  }
  return {
    first: null,
    status: top === "invalid" ? "unknown" : "valid",
    queries: q,
  };
}
