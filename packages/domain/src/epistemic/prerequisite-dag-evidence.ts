/** Exact one-sided tail probabilities. All denominators are positive. */
export type Table = readonly [number, number, number, number];
type F = { n: bigint; d: bigint };
const one: F = { n: 1n, d: 1n };
const le = (a: F, b: F) => a.n * b.d <= b.n * a.d;
const larger = (a: F, b: F) => (le(a, b) ? b : a);
function choose(n: number, k: number) {
  if (k < 0 || k > n) return 0n;
  k = Math.min(k, n - k);
  let t = 1n;
  for (let i = 1; i <= k; i++) t = (t * BigInt(n - k + i)) / BigInt(i);
  return t;
}
export function fisher(t: Table): F {
  const [a, b, c, h] = t,
    n = a + b + c + h,
    r = c + h,
    s = b + h;
  let v = choose(r, h) * choose(n - r, s - h),
    sum = v;
  for (let i = h; i < Math.min(r, s); i++) {
    v =
      (v * BigInt(r - i) * BigInt(s - i)) /
      (BigInt(i + 1) * BigInt(n - r - s + i + 1));
    sum += v;
  }
  return { n: sum, d: choose(n, s) };
}
export function binLower(n: number, k: number, u: bigint, v: bigint): F {
  if (k < 0) return { n: 0n, d: 1n };
  if (k >= n || u === 0n) return one;
  if (u === v) return { n: 0n, d: 1n };
  const w = v - u;
  let term = w ** BigInt(n),
    sum = term;
  for (let i = 0; i < k; i++) {
    term = (term * BigInt(n - i) * u) / (BigInt(i + 1) * w);
    sum += term;
  }
  return { n: sum, d: v ** BigInt(n) };
}
function gcd(a: bigint, b: bigint) {
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}
function fraction(n: bigint, d: bigint): F {
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
function display(p: F) {
  // Outward rounding is for display only. The decision always uses exact integers.
  return { upperMillionths: Number((p.n * 1000000n + p.d - 1n) / p.d) };
}
export type Design = {
  stratification: "sufficient-external" | "unadjusted";
  guessPermille: number;
  lapsePermille: number;
  exceptionPermille: number;
  familyPairs: number;
  alphaPermille: number;
};
export function assess(tables: readonly Table[], m: Design) {
  const ints = (x: number, a: number, b: number) =>
    Number.isInteger(x) && x >= a && x <= b;
  if (
    !ints(m.familyPairs, 1, 2000) ||
    !ints(m.guessPermille, 0, 999) ||
    !ints(m.lapsePermille, 0, 999) ||
    m.guessPermille + m.lapsePermille >= 1000 ||
    !ints(m.exceptionPermille, 1, 999) ||
    !ints(m.alphaPermille, 1, 500) ||
    !["sufficient-external", "unadjusted"].includes(m.stratification) ||
    !tables.length ||
    tables.length > 32
  )
    throw RangeError("invalid study design");
  const threshold = fraction(
    BigInt(m.exceptionPermille) *
      BigInt(1000 - m.guessPermille) *
      BigInt(1000 - m.lapsePermille),
    1000000000n,
  );
  const cutoff = {
    n: BigInt(m.alphaPermille),
    d: BigInt(2000 * m.familyPairs),
  };
  let forward: F = { n: 0n, d: 1n },
    reverse: F = { n: 0n, d: 1n },
    n = 0,
    badF = 0,
    badR = 0;
  const strata = tables.map((t) => {
    if (!Array.isArray(t) || t.length !== 4 || t.some((v) => !ints(v, 0, 2048)))
      throw RangeError("invalid table");
    const [a, b, c, d] = t,
      N = a + b + c + d;
    if (N > 2048)
      throw RangeError("more than 2048 independent pairs in one stratum");
    n += N;
    badF += b;
    badR += c;
    const dependency = fisher(t),
      directionF = binLower(b + c, b, 1n, 2n),
      directionR = binLower(b + c, c, 1n, 2n);
    const leakF = binLower(N, b, threshold.n, threshold.d),
      leakR = binLower(N, c, threshold.n, threshold.d);
    forward = larger(forward, larger(dependency, larger(directionF, leakF)));
    reverse = larger(reverse, larger(dependency, larger(directionR, leakR)));
    return {
      counts: [...t],
      association: display(dependency),
      forward: { direction: display(directionF), violation: display(leakF) },
      reverse: { direction: display(directionR), violation: display(leakR) },
    };
  });
  const direction =
    m.stratification !== "sufficient-external"
      ? "unadjusted"
      : le(forward, cutoff)
        ? "forward"
        : le(reverse, cutoff)
          ? "reverse"
          : "unresolved";
  return {
    direction,
    strata,
    adjustedInput: m.stratification,
    forward: display(forward),
    reverse: display(reverse),
    n,
    badF,
    badR,
    cutoff: [String(cutoff.n), String(cutoff.d)],
    interpretation: "observational compatibility",
  };
}
export type Assessment = ReturnType<typeof assess>;
export type Suggestion = {
  id: string;
  from: string;
  to: string;
  confirmed: boolean;
  confidence: number;
  assessment?: Assessment;
};
/** Costs in integer units, independent of input order. Only evidenced reverse edits are offered. */
export function score(s: Suggestion) {
  if (
    !Number.isInteger(s.confidence) ||
    s.confidence < 0 ||
    s.confidence > 1000
  )
    throw RangeError("confidence must be 0..1000");
  const a = s.assessment,
    usable = !!a && a.direction !== "unadjusted" && a.n > 0;
  const penalty = usable ? Math.floor((300 * a.badF) / a.n) : 0;
  const support = usable && a.direction === "forward" ? 400 : 0;
  const drop = Math.max(1, 100 + s.confidence + support - penalty);
  const reverse =
    usable && a.direction === "reverse"
      ? Math.max(1, Math.floor(drop / 2))
      : undefined;
  return { id: s.id, from: s.from, to: s.to, hard: s.confirmed, drop, reverse };
}
