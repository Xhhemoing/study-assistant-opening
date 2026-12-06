/** Bounded rational and univariate polynomial arithmetic. Coefficients are ascending. */
export type Q = readonly [bigint, bigint];
export type P = readonly Q[];
export const Z: Q = [0n, 1n],
  U: Q = [1n, 1n];
export const X: P = [Z, U];
export const limits = Object.freeze({
  chars: 768,
  nodes: 128,
  depth: 24,
  degree: 32,
  exponent: 12,
  bits: 512,
  fuel: 160000,
  key: 4096,
  points: 96,
  chain: 128,
});
export class Outside extends Error {}
export function stop(reason: string): never {
  throw new Outside(reason);
}
const magnitude = (n: bigint) => (n < 0n ? -n : n);
const ceiling = 1n << BigInt(limits.bits);
export const eq = (a: Q, b: Q) => a[0] === b[0] && a[1] === b[1];
export const show = (a: Q) =>
  a[1] === 1n ? String(a[0]) : String(a[0]) + "/" + a[1];
export const pkey = (p: P) => p.map(show).join(",");
export const peq = (p: P, q: P) =>
  p.length === q.length && p.every((v, i) => eq(v, q[i]!));
export class MathBox {
  left: number = limits.fuel;
  tick(cost = 1) {
    if ((this.left -= cost) < 0) stop("work-limit");
  }
  q(n: bigint, d = 1n): Q {
    this.tick();
    if (!d) stop("zero-rational-denominator");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    let a = magnitude(n),
      b = d;
    while (b) {
      this.tick();
      [a, b] = [b, a % b];
    }
    n /= a;
    d /= a;
    if (magnitude(n) >= ceiling || d >= ceiling) stop("coefficient-bits");
    return [n, d];
  }
  read(v: string): Q {
    if (
      typeof v !== "string" ||
      v.length > 31 ||
      !/^-?[0-9]{1,14}(\/[1-9][0-9]{0,13})?$/.test(v)
    )
      stop("rational-literal");
    const [a, b] = v.split("/");
    return this.q(BigInt(a!), BigInt(b ?? "1"));
  }
  add(a: Q, b: Q) {
    return this.q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
  }
  neg(a: Q): Q {
    return [-a[0], a[1]];
  }
  sub(a: Q, b: Q) {
    return this.add(a, this.neg(b));
  }
  mul(a: Q, b: Q) {
    return this.q(a[0] * b[0], a[1] * b[1]);
  }
  div(a: Q, b: Q) {
    return this.q(a[0] * b[1], a[1] * b[0]);
  }
  trim(a: Q[]): Q[] {
    while (a.length > 1 && !a[a.length - 1]![0]) a.pop();
    return a;
  }
  plus(a: P, b: P): P {
    return this.trim(
      Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
        this.add(a[i] ?? Z, b[i] ?? Z),
      ),
    );
  }
  scale(a: P, s: Q): P {
    return this.trim(a.map((v) => this.mul(v, s)));
  }
  times(a: P, b: P): P {
    if (a.length + b.length - 2 > limits.degree) stop("polynomial-degree");
    const c: Q[] = Array(a.length + b.length - 1).fill(Z);
    for (let i = 0; i < a.length; i++)
      for (let j = 0; j < b.length; j++)
        c[i + j] = this.add(c[i + j]!, this.mul(a[i]!, b[j]!));
    return this.trim(c);
  }
  diff(p: P): P {
    return p.length === 1
      ? [Z]
      : p.slice(1).map((v, i) => this.mul(v, [BigInt(i + 1), 1n]));
  }
  at(p: P, x: Q): Q {
    let v = Z;
    for (let i = p.length - 1; i >= 0; i--) v = this.add(this.mul(v, x), p[i]!);
    return v;
  }
  monic(p: P): P {
    const a = p[p.length - 1]!;
    return a[0] ? this.scale(p, this.div(U, a)) : p;
  }
  sqrtInt(n: bigint): bigint | null {
    if (n < 0n) return null;
    if (n < 2n) return n;
    let a = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
    for (;;) {
      this.tick();
      const b = (a + n / a) / 2n;
      if (b >= a) return a * a === n ? a : null;
      a = b;
    }
  }
  roots(p: P): Q[] {
    if (p.length === 2) return [this.div(this.neg(p[0]!), p[1]!)];
    if (p.length !== 3) return [];
    const [c, b, a] = p as readonly [Q, Q, Q];
    const disc = this.sub(this.mul(b, b), this.mul([4n, 1n], this.mul(a, c)));
    const nr = this.sqrtInt(disc[0]),
      dr = this.sqrtInt(disc[1]);
    if (nr === null || dr === null) return [];
    const s = this.q(nr, dr),
      den = this.add(a, a);
    return [
      this.div(this.sub(s, b), den),
      this.div(this.neg(this.add(s, b)), den),
    ];
  }
  // Fixed-prime filter only orders candidate rational witnesses. A zero residue proves nothing here.
  residue(p: P, x: number): number | null {
    const prime = 65521n,
      xx = BigInt(x);
    let n = 0n,
      d = 1n;
    for (let i = p.length - 1; i >= 0; i--) {
      this.tick();
      const [a, b] = p[i]!;
      if (b % prime === 0n) return null;
      n = (((n * xx) % prime) * (b % prime) + d * (a % prime)) % prime;
      d = (d * (b % prime)) % prime;
    }
    return Number(n);
  }
}
