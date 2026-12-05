// Finite frozen batch. Each draw is uniform among remaining IDs in the selected stratum.
// Counts must come from a deduplicated audit log. No third-party dependencies.
export type AuditStratum = { N: number; n: number; x: number };
export type Fraction = readonly [number, number];

function choose(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  let value = 1n;
  k = Math.min(k, n - k);
  for (let j = 1; j <= k; j++) value = value * BigInt(n - k + j) / BigInt(j);
  return value;
}

function validate({N,n,x}: AuditStratum) {
  if (![N,n,x].every(Number.isSafeInteger) || x < 0 || x > n || n > N || N > 2000)
    throw new RangeError('Expected 0 <= errors <= audited <= stratum size <= 2000');
}

// Upper limit for a planned fixed look; alpha for this stratum is 1/inverseAlpha.
export function fixedUpper(h: AuditStratum, inverseAlpha: number): number {
  validate(h);
  if (!Number.isSafeInteger(inverseAlpha) || inverseAlpha <= 1) throw new RangeError('inverseAlpha');
  const denom = choose(h.N, h.n);
  let lo = h.x, hi = h.N - h.n + h.x;
  while (lo < hi) {
    const k = Math.ceil((lo + hi) / 2);
    let tail = 0n;
    for (let y = Math.max(0, h.n - h.N + k); y <= h.x; y++)
      tail += choose(k, y) * choose(h.N - k, h.n - y);
    if (tail * BigInt(inverseAlpha) > denom) lo = k;
    else hi = k - 1;
  }
  return lo;
}

// Predictive alternative Beta(1,b); invert the likelihood-ratio e-process.
// Reject when the ratio >= inverse alpha. All comparisons use exact integers.
export function anytimeUpper(h: AuditStratum, inverseAlpha: number, b: number): number {
  validate(h);
  if (!Number.isSafeInteger(b) || b < 1 || b > 2000 || !Number.isSafeInteger(inverseAlpha) || inverseAlpha <= 1)
    throw new RangeError('invalid fixed betting parameters');
  const {N,n,x} = h;
  const qNum = choose(n - x + b - 1, n - x), qDen = choose(n + b, n);
  const numerator = qNum * choose(N,n), scale = BigInt(inverseAlpha) * qDen;
  let mass = choose(N - x, n - x), upper = -1;
  const last = N - n + x;
  for (let k = x; k <= last; k++) {
    if (scale * mass > numerator) upper = k;
    if (k < last) mass = mass * BigInt(k + 1) * BigInt(N-k-n+x) / (BigInt(k+1-x)*BigInt(N-k));
  }
  if (upper < 0) throw new Error('empty confidence set; investigate the audit log');
  return upper;
}

export function auditD7(low: AuditStratum, high: AuditStratum, certifiedFNR?: Fraction) {
  validate(low); validate(high);
  const N = low.N + high.N;
  if (N === 0 || N > 2000) throw new RangeError('batch size must be 1..2000');
  const inverseAlpha = 20 * Number(1 + (low.N > 0 && high.N > 0 ? 1 : 0));
  const u0 = anytimeUpper(low, inverseAlpha, 49), u1 = anytimeUpper(high, inverseAlpha, 9);
  const fixedCount = fixedUpper(low, inverseAlpha) + fixedUpper(high, inverseAlpha);
  const upperCount = u0 + u1, allowed = Math.floor(N / 50);
  const estimate = [low,high].every(h => !h.N || h.n > 0)
    ? [low,high].reduce((sum,h) => sum + (h.N ? h.N / N * h.x / h.n : 0), 0) : null;
  let conditional: { upperCount: number; pass: boolean } | null = null;
  if (certifiedFNR !== undefined) {
    const [a,b] = certifiedFNR;
    if (![a,b].every(Number.isSafeInteger) || b < 1 || a < 0 || a > b) throw new RangeError('certifiedFNR');
    const aa=BigInt(a), bb=BigInt(b);
    if ((bb-aa)*BigInt(low.x) > aa*BigInt(u1)) throw new Error('FN premise and audit set are incompatible');
    const conditionalCap = aa===bb ? BigInt(upperCount) : bb*BigInt(u1)/(bb-aa);
    const count = Number(conditionalCap < BigInt(upperCount) ? conditionalCap : BigInt(upperCount));
    conditional = {upperCount: count, pass: count <= allowed};
  }
  return {N, estimate, fixedLookUpperCount: fixedCount, anytimeStratumCounts: [u0,u1], anytimeUpperCount: upperCount,
    anytimeUpper: upperCount/N, pass: upperCount <= allowed, conditional};
}

// Plan once before revealing labels; keep each stratum's permutation private until its next draw.
// Pass crypto.randomInt from node:crypto as randomBelow. Reuse and persist the same plan on restart.
export function shuffledIds(ids: readonly string[], randomBelow: (n: number) => number): string[] {
  if (new Set(ids).size !== ids.length || ids.some(id => !id)) throw new Error('missing or duplicate audit ID');
  const out = [...ids];
  for (let i=out.length-1; i>0; i--) {
    const j = randomBelow(i+1);
    if (!Number.isInteger(j) || j<0 || j>i) throw new RangeError('invalid random draw');
    [out[i],out[j]]=[out[j]!,out[i]!];
  }
  return out;
}
