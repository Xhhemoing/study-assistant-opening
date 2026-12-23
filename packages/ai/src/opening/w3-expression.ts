import {
  MathBox,
  limits,
  stop,
  Outside,
  Z,
  U,
  X,
  eq,
  show,
  peq,
  pkey,
  type Q,
  type P,
} from "./w3-arithmetic";

type Op =
  | "+"
  | "-"
  | "*"
  | "/"
  | "^"
  | "sin"
  | "cos"
  | "tan"
  | "exp"
  | "ln"
  | "sqrt";
type Ast = {
  op: Op | "x" | "c";
  arg?: Ast;
  rhs?: Ast;
  n?: number;
  c?: Q;
  height: number;
};
export type Domain = {
  variable?: string;
  side?: "all" | "positive" | "nonnegative";
  except?: readonly string[];
};
export type Result = {
  status: "valid" | "invalid" | "unknown";
  reason: string;
  witness?: Record<string, unknown>;
};
const yes = (reason: string): Result => ({ status: "valid", reason });
export const no = (
  reason: string,
  witness: Record<string, unknown>,
): Result => ({ status: "invalid", reason, witness });
export const unsure = (reason: string): Result => ({
  status: "unknown",
  reason,
});
export function checked(fn: () => Result): Result {
  try {
    return fn();
  } catch (e) {
    if (e instanceof Outside) return unsure(e.message);
    throw e;
  }
}
const functions = new Set(["sin", "cos", "tan", "exp", "ln", "sqrt"]);
function parse(text: string, variable: string, b: MathBox): Ast {
  if (typeof text !== "string" || !text.length || text.length > limits.chars)
    stop("text-limit");
  let i = 0,
    used = 0;
  const peek = () => {
    while (i < text.length && " \r\n\t".includes(text[i]!)) i++;
    return text[i] ?? "";
  };
  const make = (
    op: Ast["op"],
    arg?: Ast,
    rhs?: Ast,
    n?: number,
    c?: Q,
  ): Ast => {
    const height = 1 + Math.max(arg?.height ?? 0, rhs?.height ?? 0);
    if (++used > limits.nodes || height > limits.depth) stop("ast-limit");
    return { op, arg, rhs, n, c, height };
  };
  const digit = (c: string) => c >= "0" && c <= "9";
  const letter = (c: string) => c >= "a" && c <= "z";
  const takeDigits = () => {
    const start = i;
    while (digit(text[i] ?? "")) i++;
    if (i === start || i - start > 14) stop("integer-literal");
    return text.slice(start, i);
  };
  function expression(min: number, depth: number): Ast {
    b.tick();
    if (depth > limits.depth) stop("parse-depth");
    const c = peek();
    let a: Ast;
    if (c === "-") {
      i++;
      a = make(
        "*",
        make("c", undefined, undefined, undefined, [-1n, 1n]),
        expression(3, depth + 1),
      );
    } else if (c === "(") {
      i++;
      a = expression(0, depth + 1);
      if (peek() !== ")") stop("missing-parenthesis");
      i++;
    } else if (digit(c)) {
      a = make("c", undefined, undefined, undefined, b.read(takeDigits()));
    } else if (letter(c)) {
      const start = i;
      while (letter(text[i] ?? "")) i++;
      const id = text.slice(start, i);
      if (id === variable) a = make("x");
      else if (id === "e" && variable !== "e" && peek() === "^") {
        i++;
        const next = peek();
        if (next === "(") {
          i++;
          a = make("exp", expression(0, depth + 1));
          if (peek() !== ")") stop("missing-parenthesis");
          i++;
        } else if (next === "-") {
          i++;
          a = make(
            "exp",
            make(
              "*",
              make("c", undefined, undefined, undefined, [-1n, 1n]),
              expression(4, depth + 1),
            ),
          );
        } else {
          a = make("exp", expression(4, depth + 1));
        }
      } else {
        if (!functions.has(id) || peek() !== "(") stop("identifier");
        i++;
        a = make(id as Op, expression(0, depth + 1));
        if (peek() !== ")") stop("missing-parenthesis");
        i++;
      }
    } else stop("token");
    for (;;) {
      const op = peek();
      if (op === "^" && min <= 4) {
        i++;
        let s = 1;
        if (peek() === "-") {
          s = -1;
          i++;
        }
        peek();
        const n = s * Number(takeDigits());
        if (Math.abs(n) > limits.exponent) stop("power-limit");
        a = make("^", a, undefined, n);
        if (peek() === "^") stop("group-chained-power");
        continue;
      }
      const prec =
        op === "+" || op === "-" ? 1 : op === "*" || op === "/" ? 2 : -1;
      if (prec < min) break;
      i++;
      a = make(op as Op, a, expression(prec + 1, depth + 1));
    }
    return a;
  }
  const a = expression(0, 1);
  if (peek() !== "") stop("trailing-token");
  return a;
}
type Rat = { p: P; q: P };
type V = { key: string; f?: Rat; op?: Op; a?: V; b?: V; n?: number };
type Rel = "nz" | "gt" | "ge";
type Guard = { rel: Rel; value: V };
type Plan = { v: V; guards: Map<string, Guard> };
type Val = Q | "undefined" | "opaque";
const isq = (x: Val): x is Q => Array.isArray(x);
const describe = (x: Val) => (isq(x) ? show(x) : x);
class Engine extends MathBox {
  variable: string;
  side: string;
  except = new Set<string>();
  constructor(domain: Domain = {}) {
    super();
    this.variable = domain.variable ?? "x";
    this.side = domain.side ?? "all";
    if (
      typeof this.variable !== "string" ||
      !/^[a-z]$/.test(this.variable) ||
      !["all", "positive", "nonnegative"].includes(this.side)
    )
      stop("domain");
    const except = domain.except ?? [];
    if (!Array.isArray(except) || except.length > 16) stop("assumptions-limit");
    for (const s of except) this.except.add(show(this.read(s)));
  }
  allowed(x: Q) {
    return (
      !this.except.has(show(x)) &&
      (this.side === "all" ||
        (this.side === "positive" ? x[0] > 0n : x[0] >= 0n))
    );
  }
  key(s: string) {
    if (s.length > limits.key) stop("key-limit");
    return s;
  }
  rat(p: P, q: P = [U]): V {
    const t = q[q.length - 1]!;
    if (!t[0]) stop("identically-zero-denominator");
    const s = this.div(U, t);
    p = this.scale(p, s);
    q = this.scale(q, s);
    return {
      f: { p, q },
      key: this.key("[" + pkey(p) + "]/[" + pkey(q) + "]"),
    };
  }
  lit(a: Q): V {
    return this.rat([a]);
  }
  literal(a: V): Q | undefined {
    return a.f && a.f.p.length === 1 && a.f.q.length === 1
      ? a.f.p[0]
      : undefined;
  }
  val(op: Op, a: V, b?: V, n?: number): V {
    this.tick();
    const af = a.f,
      bf = b?.f;
    if (op === "^") {
      if (n === 0) return this.lit(U);
      if (n === 2 && a.op === "sqrt") return a.a!;
      if (af) {
        let p: P = [U],
          q: P = [U];
        for (let i = 0; i < Math.abs(n!); i++) {
          p = this.times(p, af.p);
          q = this.times(q, af.q);
        }
        return n! < 0 ? this.rat(q, p) : this.rat(p, q);
      }
    }
    if (af && bf) {
      if (op === "*")
        return this.rat(this.times(af.p, bf.p), this.times(af.q, bf.q));
      if (op === "/")
        return this.rat(this.times(af.p, bf.q), this.times(af.q, bf.p));
      if (op === "+" || op === "-") {
        const left = this.times(af.p, bf.q),
          right = this.times(bf.p, af.q);
        return this.rat(
          this.plus(left, op === "+" ? right : this.scale(right, [-1n, 1n])),
          this.times(af.q, bf.q),
        );
      }
    }
    if ((op === "exp" && a.op === "ln") || (op === "ln" && a.op === "exp"))
      return a.a!;
    const ca = this.literal(a),
      cb = b && this.literal(b);
    if (ca && !b && op !== "^") {
      const y = this.fn(op, ca);
      if (isq(y)) return this.lit(y);
    }
    if (op === "*" && ((ca && eq(ca, Z)) || (cb && eq(cb, Z))))
      return this.lit(Z);
    if (op === "*" && ca && eq(ca, U)) return b!;
    if (
      (op === "*" && cb && eq(cb, U)) ||
      ((op === "+" || op === "-") && cb && eq(cb, Z))
    )
      return a;
    if (op === "+" && ca && eq(ca, Z)) return b!;
    if (op === "-" && a.key === b?.key) return this.lit(Z);
    return {
      op,
      a,
      b,
      n,
      key: this.key(op + "(" + a.key + "," + (b?.key ?? n ?? "") + ")"),
    };
  }
  guard(g: Map<string, Guard>, rel: Rel, v: V) {
    if (v.op === "exp" || (rel === "ge" && v.op === "sqrt")) return;
    if (rel === "nz" && v.f) v = this.rat(this.monic(v.f.p));
    if (v.f && peq(v.f.q, [U]) && v.f.p.length === 3) {
      const [c, b, a] = v.f.p as readonly [Q, Q, Q];
      const disc = this.sub(this.mul(b, b), this.mul([4n, 1n], this.mul(a, c)));
      if (disc[0] < 0n && (rel === "nz" || a[0] > 0n)) return;
      if (disc[0] === 0n && rel === "ge" && a[0] > 0n) return;
      if (disc[0] === 0n && rel === "nz")
        v = this.rat([this.div(b, this.add(a, a)), U]);
    }
    const c = this.literal(v);
    if (
      c &&
      (rel === "nz" ? c[0] !== 0n : rel === "gt" ? c[0] > 0n : c[0] >= 0n)
    )
      return;
    if (
      v.f &&
      peq(v.f.p, X) &&
      peq(v.f.q, [U]) &&
      (this.side === "positive" ||
        (this.side === "nonnegative" && rel === "ge"))
    )
      return;
    if (
      rel === "nz" &&
      v.f &&
      v.f.p.length === 2 &&
      !this.allowed(this.roots(v.f.p)[0]!)
    )
      return;
    g.set(rel + "|" + v.key, { rel, value: v });
  }
  build(text: string): Plan {
    const guards = new Map<string, Guard>();
    const walk = (a: Ast): V => {
      this.tick();
      if (a.op === "c") return this.lit(a.c!);
      if (a.op === "x") return this.rat(X);
      const l = walk(a.arg!),
        r = a.rhs && walk(a.rhs);
      if (a.op === "/") this.guard(guards, "nz", r!);
      if (a.op === "^" && a.n! <= 0) this.guard(guards, "nz", l);
      if (a.op === "ln") this.guard(guards, "gt", l);
      if (a.op === "tan") this.guard(guards, "nz", this.val("cos", l));
      if (a.op === "sqrt") this.guard(guards, "ge", l);
      return this.val(a.op, l, r, a.n);
    };
    return { v: walk(parse(text, this.variable, this)), guards };
  }
  fn(op: Op, a: Q): Val {
    if (op === "ln") return a[0] <= 0n ? "undefined" : eq(a, U) ? Z : "opaque";
    if (op === "sqrt") {
      if (a[0] < 0n) return "undefined";
      const n = this.sqrtInt(a[0]),
        d = this.sqrtInt(a[1]);
      return n === null || d === null ? "opaque" : this.q(n, d);
    }
    if (eq(a, Z)) return op === "sin" || op === "tan" ? Z : U;
    return "opaque";
  }
  atV(v: V, x: Q): Val {
    this.tick();
    if (v.f) {
      const d = this.at(v.f.q, x);
      return d[0] ? this.div(this.at(v.f.p, x), d) : "undefined";
    }
    const a = this.atV(v.a!, x);
    if (!isq(a)) return a;
    if (v.op === "^") {
      let s = U;
      for (let i = 0; i < Math.abs(v.n!); i++) s = this.mul(s, a);
      return v.n! < 0 ? (s[0] ? this.div(U, s) : "undefined") : s;
    }
    if (!v.b) return this.fn(v.op!, a);
    const b = this.atV(v.b, x);
    if (!isq(b)) return b;
    switch (v.op) {
      case "+":
        return this.add(a, b);
      case "-":
        return this.sub(a, b);
      case "*":
        return this.mul(a, b);
      case "/":
        return b[0] ? this.div(a, b) : "undefined";
      default:
        return "opaque";
    }
  }
  value(t: Plan, x: Q): Val {
    let opaque = false;
    for (const g of t.guards.values()) {
      const v = this.atV(g.value, x);
      if (v === "undefined") return v;
      if (v === "opaque") {
        opaque = true;
        continue;
      }
      if (
        g.rel === "nz" ? v[0] === 0n : g.rel === "gt" ? v[0] <= 0n : v[0] < 0n
      )
        return "undefined";
    }
    return opaque ? "opaque" : this.atV(t.v, x);
  }
  derivative(t: Plan): Plan {
    if ([...t.guards.values()].some((g) => g.rel === "ge"))
      stop("derivative-boundary");
    const d = (v: V): V => {
      this.tick();
      if (v.f) {
        const { p, q } = v.f;
        return this.rat(
          this.plus(
            this.times(this.diff(p), q),
            this.scale(this.times(p, this.diff(q)), [-1n, 1n]),
          ),
          this.times(q, q),
        );
      }
      const a = v.a!,
        da = d(a);
      switch (v.op) {
        case "sin":
          return this.val("*", this.val("cos", a), da);
        case "cos":
          return this.val(
            "*",
            this.val("*", this.lit([-1n, 1n]), this.val("sin", a)),
            da,
          );
        case "exp":
          return this.val("*", v, da);
        case "ln":
          return this.val("/", da, a);
        case "+":
        case "-":
          return this.val(v.op, da, d(v.b!));
        case "*":
          return this.val(
            "+",
            this.val("*", da, v.b!),
            this.val("*", a, d(v.b!)),
          );
        default:
          return stop("derivative-rule");
      }
    };
    return { v: d(t.v), guards: t.guards };
  }
  /** Exact point alpha = larger real root of an irreducible monic quadratic over Q. */
  quadraticWitness(a: Plan, b: Plan, equation: boolean): Result | undefined {
    const plans = [a, b];
    if (
      this.side !== "all" ||
      plans.some(
        (t) =>
          !t.v.f ||
          [...t.guards.values()].some((g) => g.rel !== "nz" || !g.value.f),
      )
    )
      return;
    const candidates = new Map<string, P>();
    for (const t of plans) {
      const polys = [...t.guards.values()].map((g) => g.value.f!.p);
      if (equation) polys.push(t.v.f!.p);
      for (const p of polys)
        if (p.length === 3 && candidates.size < limits.points) {
          const m = this.monic(p);
          candidates.set(pkey(m), m);
        }
    }
    for (const m of candidates.values()) {
      const disc = this.sub(this.mul(m[1]!, m[1]!), this.mul([4n, 1n], m[0]!));
      if (
        disc[0] <= 0n ||
        (this.sqrtInt(disc[0]) !== null && this.sqrtInt(disc[1]) !== null)
      )
        continue;
      const reduce = (p: P): P => {
        let c = Z,
          l = Z;
        for (let i = p.length - 1; i >= 0; i--) {
          const constant = this.sub(p[i]!, this.mul(l, m[0]!));
          l = this.sub(c, this.mul(l, m[1]!));
          c = constant;
        }
        return this.trim([c, l]);
      };
      const value = (t: Plan): Rat | undefined => {
        for (const g of t.guards.values()) {
          const f = g.value.f!;
          if (peq(reduce(f.p), [Z]) || peq(reduce(f.q), [Z])) return;
        }
        const p = reduce(t.v.f!.p),
          q = reduce(t.v.f!.q);
        return peq(q, [Z]) ? undefined : { p, q };
      };
      const x = value(a),
        y = value(b);
      const different = equation
        ? Boolean(x && peq(x.p, [Z])) !== Boolean(y && peq(y.p, [Z]))
        : x && y
          ? !peq(reduce(this.times(x.p, y.q)), reduce(this.times(y.p, x.q)))
          : !!x !== !!y;
      if (different) {
        const describe = (f: Rat | undefined) =>
          f
            ? { numerator: f.p.map(show), denominator: f.q.map(show) }
            : "undefined";
        return no(
          equation
            ? "algebraic-solution-witness"
            : !x || !y
              ? "algebraic-domain-witness"
              : "algebraic-value-witness",
          {
            x: { monicPolynomial: m.map(show), root: "larger-real-root" },
            left: describe(x),
            right: describe(y),
          },
        );
      }
    }
  }

  compare(a: Plan, b: Plan, equation = false): Result {
    const sameDom =
      a.guards.size === b.guards.size &&
      [...a.guards.keys()].every((k) => b.guards.has(k));
    const af = a.v.f,
      bf = b.v.f;
    let delta: P | undefined;
    if (af && bf && !equation)
      delta = this.plus(
        this.times(af.p, bf.q),
        this.scale(this.times(bf.p, af.q), [-1n, 1n]),
      );
    if (
      sameDom &&
      (a.v.key === b.v.key ||
        (delta && peq(delta, [Z])) ||
        (equation && af && bf && peq(this.monic(af.p), this.monic(bf.p))))
    )
      return yes(equation ? "same-zero-set-and-guards" : "identity-and-guards");
    const xs = new Map<string, Q>();
    const put = (q: Q) => {
      if (xs.size < limits.points && this.allowed(q)) xs.set(show(q), q);
    };
    for (const t of [a, b]) {
      for (const { value } of t.guards.values())
        if (value.f) for (const r of this.roots(value.f.p)) put(r);
      if (equation && t.v.f) for (const r of this.roots(t.v.f.p)) put(r);
    }
    const grid = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, 7, 11, 17, 29, 37];
    if (delta)
      for (const i of grid) {
        const r = this.residue(delta, i);
        if (r !== null && r !== 0) put([BigInt(i), 1n]);
      }
    for (const i of grid) put([BigInt(i), 1n]);
    for (const q of [
      [1n, 2n],
      [-1n, 2n],
      [3n, 2n],
    ] as const)
      put(q);
    for (const x of xs.values()) {
      const u = this.value(a, x),
        v = this.value(b, x);
      if (u === "opaque" || v === "opaque") continue;
      const different = equation
        ? (isq(u) && u[0] === 0n) !== (isq(v) && v[0] === 0n)
        : isq(u) && isq(v)
          ? !eq(u, v)
          : u !== v;
      if (different)
        return no(
          equation
            ? "solution-witness"
            : u === "undefined" || v === "undefined"
              ? "domain-witness"
              : "value-witness",
          {
            x: show(x),
            left: describe(u),
            right: describe(v),
            meaning: equation ? "left/right residuals" : "partial values",
          },
        );
    }
    return this.quadraticWitness(a, b, equation) ?? unsure("no-certificate");
  }
}
export function scalar(
  left: string,
  right: string,
  domain: Domain = {},
): Result {
  return checked(() => {
    const b = new Engine(domain);
    return b.compare(b.build(left), b.build(right));
  });
}
export function derivative(
  left: string,
  right: string,
  domain: Domain = {},
): Result {
  return checked(() => {
    const b = new Engine(domain);
    return b.compare(b.derivative(b.build(left)), b.build(right));
  });
}
export type Equation = readonly [string, string];
export function equations(
  left: Equation,
  right: Equation,
  domain: Domain = {},
): Result {
  return checked(() => {
    const b = new Engine(domain);
    const residual = (e: Equation): Plan => {
      if (!Array.isArray(e) || e.length !== 2) stop("equation-arity");
      const a = b.build(e[0]),
        c = b.build(e[1]);
      return {
        v: b.val("-", a.v, c.v),
        guards: new Map([...a.guards, ...c.guards]),
      };
    };
    return b.compare(residual(left), residual(right), true);
  });
}
type Series = {
  /** Leading exponent v; coeffs[i] is coefficient of x^(v + i). */
  val: number;
  coeffs: Q[];
  /** Error order O(x^end); Infinity denotes an exact polynomial. */
  end: number;
};
const MACLAURIN_END = 7; // exact coefficients through x^6, remainder O(x^7)
function astHasTranscendental(a: Ast): boolean {
  if (
    a.op === "sin" ||
    a.op === "cos" ||
    a.op === "tan" ||
    a.op === "exp" ||
    a.op === "ln"
  )
    return true;
  return (
    (a.arg ? astHasTranscendental(a.arg) : false) ||
    (a.rhs ? astHasTranscendental(a.rhs) : false)
  );
}
function seriesLimitAtZero(ast: Ast, b: MathBox, claim: Q): Result {
  const MAX_SERIES_ORDER = 4096;
  const checkOrder = (n: number): number => {
    if (n !== Infinity && (!Number.isSafeInteger(n) || Math.abs(n) > MAX_SERIES_ORDER)) {
      stop("series-order-overflow");
    }
    return n;
  };
  const addOrder = (x: number, y: number): number =>
    x === Infinity || y === Infinity ? Infinity : checkOrder(x + y);
  const subOrder = (x: number, y: number): number =>
    x === Infinity ? Infinity : checkOrder(x - y);
  const mulOrder = (x: number, k: number): number =>
    x === Infinity ? Infinity : checkOrder(x * k);
  const norm = (val: number, coeffs: Q[], end: number): Series => {
    checkOrder(val);
    checkOrder(end);
    let start = 0;
    while (start < coeffs.length && !coeffs[start]![0]) start++;
    val = checkOrder(val + start);
    const sliced = coeffs.slice(start);
    if (end !== Infinity && checkOrder(val + sliced.length) > end) {
      sliced.length = Math.max(0, end - val);
    }
    while (sliced.length > 0 && !sliced[sliced.length - 1]![0]) sliced.pop();
    if (!sliced.length)
      return { val: end === Infinity ? 0 : checkOrder(end), coeffs: [], end: checkOrder(end) };
    checkOrder(val + sliced.length);
    return { val, coeffs: sliced, end };
  };
  const sConst = (q: Q): Series =>
    q[0] ? { val: 0, coeffs: [q], end: Infinity } : { val: 0, coeffs: [], end: Infinity };
  const sNeg = (a: Series): Series => ({
    val: a.val,
    coeffs: a.coeffs.map((c) => b.neg(c)),
    end: a.end,
  });
  const sAdd = (a: Series, c: Series): Series => {
    b.tick();
    const end = Math.min(a.end, c.end);
    if (!a.coeffs.length && a.end === Infinity)
      return norm(c.val, c.coeffs, end);
    if (!c.coeffs.length && c.end === Infinity)
      return norm(a.val, a.coeffs, end);
    if (!a.coeffs.length && !c.coeffs.length)
      return { val: end, coeffs: [], end };
    const val = Math.min(
      a.coeffs.length ? a.val : Infinity,
      c.coeffs.length ? c.val : Infinity,
    );
    const hi = Math.min(
      end,
      Math.max(addOrder(a.val, a.coeffs.length), addOrder(c.val, c.coeffs.length)),
    );
    if (hi !== Infinity && hi - val > limits.degree) stop("series-degree");
    const out: Q[] = [];
    for (let e = val; e < hi; e++) {
      const av =
        e >= a.val && e < a.val + a.coeffs.length ? a.coeffs[e - a.val]! : Z;
      const cv =
        e >= c.val && e < c.val + c.coeffs.length ? c.coeffs[e - c.val]! : Z;
      out.push(b.add(av, cv));
    }
    return norm(val, out, end);
  };
  const sMul = (a: Series, c: Series): Series => {
    b.tick();
    if (
      (!a.coeffs.length && a.end === Infinity) ||
      (!c.coeffs.length && c.end === Infinity)
    )
      return sConst(Z);
    const end = Math.min(
      addOrder(a.end, c.val),
      addOrder(c.end, a.val),
    );
    if (!a.coeffs.length || !c.coeffs.length)
      return { val: checkOrder(end), coeffs: [], end: checkOrder(end) };
    const val = addOrder(a.val, c.val);
    const len =
      end === Infinity
        ? a.coeffs.length + c.coeffs.length - 1
        : Math.max(0, Math.min(a.coeffs.length + c.coeffs.length - 1, subOrder(end, val)));
    if (len > limits.degree) stop("series-degree");
    const out: Q[] = Array(len).fill(Z);
    for (let i = 0; i < a.coeffs.length; i++)
      for (let j = 0; j < c.coeffs.length && i + j < len; j++)
        out[i + j] = b.add(out[i + j]!, b.mul(a.coeffs[i]!, c.coeffs[j]!));
    return norm(val, out, end);
  };
  const sDiv = (a: Series, c: Series): Series => {
    b.tick();
    if (!c.coeffs.length) stop("series-zero-or-unknown-divisor");
    if (!a.coeffs.length)
      return a.end === Infinity
        ? sConst(Z)
        : { val: subOrder(a.end, c.val), coeffs: [], end: subOrder(a.end, c.val) };
    const val = subOrder(a.val, c.val);
    const relA = subOrder(a.end, a.val);
    const relC = subOrder(c.end, c.val);
    const rel = Math.min(relA, relC, MACLAURIN_END + 2);
    if (rel <= 0) stop("series-insufficient-order");
    const c0 = c.coeffs[0]!;
    const out: Q[] = Array(rel).fill(Z);
    for (let k = 0; k < rel; k++) {
      let acc = k < a.coeffs.length ? a.coeffs[k]! : Z;
      const lim = Math.min(k, c.coeffs.length - 1);
      for (let j = 1; j <= lim; j++)
        acc = b.sub(acc, b.mul(c.coeffs[j]!, out[k - j]!));
      out[k] = b.div(acc, c0);
    }
    return norm(val, out, addOrder(val, rel));
  };
  const sPow = (a: Series, n: number): Series => {
    if (n === 0) {
      if (!a.coeffs.length) stop("series-zero-or-unknown-base");
      return sConst(U);
    }
    if (n < 0) return sDiv(sConst(U), sPow(a, -n));
    let res = sConst(U),
      base = a,
      exp = n;
    while (exp > 0) {
      if (exp & 1) res = sMul(res, base);
      exp >>= 1;
      if (exp > 0) base = sMul(base, base);
    }
    return res;
  };
  const sExpand = (op: "sin" | "cos" | "tan" | "exp" | "ln", u: Series): Series => {
    if (op === "ln") {
      if (!u.coeffs.length || u.val < 0)
        stop(u.val < 0 ? "essential-singularity" : "series-nonzero-center");
      if (u.val !== 0 || !eq(u.coeffs[0]!, U)) stop("series-nonzero-center");
      const v = sAdd(u, sNeg(sConst(U)));
      if (!v.coeffs.length)
        return v.end === Infinity
          ? sConst(Z)
          : { val: v.end, coeffs: [], end: v.end };
      let acc = sConst(Z),
        pow = v,
        k = 1;
      for (; k * v.val < MACLAURIN_END; k++) {
        const scale: Q = b.q(k & 1 ? 1n : -1n, BigInt(k));
        acc = sAdd(acc, sMul(pow, sConst(scale)));
        pow = sMul(pow, v);
      }
      const end = Math.min(v.end, mulOrder(v.val, k));
      return norm(acc.val, acc.coeffs, end);
    }
    if (u.coeffs.length > 0 && u.val < 0) stop("essential-singularity");
    if (u.coeffs.length > 0 && u.val === 0) stop("series-nonzero-center");
    if (!u.coeffs.length) {
      if (u.end === Infinity)
        return op === "cos" || op === "exp" ? sConst(U) : sConst(Z);
      if (u.end < 1) stop("series-insufficient-order");
      return op === "cos"
        ? { val: 0, coeffs: [U], end: mulOrder(u.end, 2) }
        : op === "exp"
          ? { val: 0, coeffs: [U], end: checkOrder(u.end) }
          : { val: checkOrder(u.end), coeffs: [], end: checkOrder(u.end) };
    }
    if (op === "tan") return sDiv(sExpand("sin", u), sExpand("cos", u));
    let acc = op === "sin" ? sConst(Z) : sConst(U);
    let pow = sConst(U);
    let fact = 1n;
    let k = 1;
    for (; k * u.val < MACLAURIN_END; k++) {
      fact *= BigInt(k);
      pow = sMul(pow, u);
      if (op === "exp") {
        acc = sAdd(acc, sMul(pow, sConst(b.q(1n, fact))));
      } else if (op === "sin" && (k & 1) === 1) {
        const sign = ((k - 1) >> 1) & 1 ? -1n : 1n;
        acc = sAdd(acc, sMul(pow, sConst(b.q(sign, fact))));
      } else if (op === "cos" && (k & 1) === 0) {
        const sign = (k >> 1) & 1 ? -1n : 1n;
        acc = sAdd(acc, sMul(pow, sConst(b.q(sign, fact))));
      }
    }
    // First omitted term exponent for sin/cos matches parity.
    const nextK =
      op === "sin" && (k & 1) === 0
        ? k + 1
        : op === "cos" && (k & 1) === 1
          ? k + 1
          : k;
    return norm(acc.val, acc.coeffs, Math.min(u.end, mulOrder(u.val, nextK)));
  };
  const evalAst = (a: Ast): Series => {
    b.tick();
    switch (a.op) {
      case "c":
        return sConst(a.c!);
      case "x":
        return { val: 1, coeffs: [U], end: Infinity };
      case "+":
        return sAdd(evalAst(a.arg!), evalAst(a.rhs!));
      case "-":
        return sAdd(evalAst(a.arg!), sNeg(evalAst(a.rhs!)));
      case "*":
        return sMul(evalAst(a.arg!), evalAst(a.rhs!));
      case "/":
        return sDiv(evalAst(a.arg!), evalAst(a.rhs!));
      case "^":
        return sPow(evalAst(a.arg!), a.n!);
      case "sin":
      case "cos":
      case "tan":
      case "exp":
      case "ln":
        return sExpand(a.op, evalAst(a.arg!));
      default:
        return stop("series-unsupported-op");
    }
  };
  const s = evalAst(ast);
  let actual: Q;
  if (!s.coeffs.length) {
    if (s.end !== Infinity && s.end <= 0) stop("series-insufficient-order");
    actual = Z;
  } else if (s.val > 0) {
    actual = Z;
  } else if (s.val === 0) {
    actual = s.coeffs[0]!;
  } else {
    stop("nonfinite-limit");
  }
  if (eq(actual, claim)) return yes("maclaurin-two-sided-limit");
  return no("limit-value", {
    at: "0",
    actual: show(actual),
    claim: show(claim),
  });
}
export function limitAt(source: string, at: string, claim: string): Result {
  return checked(() => {
    const b = new Engine(),
      x = b.read(at),
      ast = parse(source, b.variable, b);
    if (astHasTranscendental(ast)) {
      if (x[0] !== 0n) stop("limit-fragment");
      return seriesLimitAtZero(ast, b, b.read(claim));
    }
    const t = b.build(source);
    if (
      !t.v.f ||
      [...t.guards.values()].some(
        (g) => g.rel !== "nz" || !g.value.f || peq(g.value.f.p, [Z]),
      )
    )
      stop("limit-fragment");
    let { p, q } = t.v.f;
    while (!b.at(q, x)[0] && !b.at(p, x)[0]) {
      p = b.diff(p);
      q = b.diff(q);
    }
    if (!b.at(q, x)[0]) stop("nonfinite-limit");
    const actual = b.div(b.at(p, x), b.at(q, x));
    return eq(actual, b.read(claim))
      ? yes("rational-two-sided-limit")
      : no("limit-value", { at, actual: show(actual), claim });
  });
}
export type Substitution = {
  source: string;
  target: string;
  a: string;
  b: string;
  from: readonly [string, string];
  to: readonly [string, string];
};
export function substitution(s: Substitution): Result {
  return checked(() => {
    const m = new Engine(),
      a = m.read(s.a),
      b = m.read(s.b);
    if (
      !a[0] ||
      !Array.isArray(s.from) ||
      s.from.length !== 2 ||
      !Array.isArray(s.to) ||
      s.to.length !== 2
    )
      stop("affine-map-or-bounds");
    for (let i = 0; i < 2; i++) {
      const x = m.read(s.from[i]!),
        u = m.add(m.mul(a, x), b);
      if (!eq(u, m.read(s.to[i]!)))
        return no("mapped-endpoint", {
          which: i === 0 ? "lower" : "upper",
          x: show(x),
          actual: show(u),
          claim: s.to[i],
        });
    }
    const f = m.build(s.source),
      g = m.build(s.target);
    if (
      !g.v.f ||
      g.guards.size ||
      g.v.f.q.length !== 1 ||
      !f.v.f ||
      f.guards.size ||
      f.v.f.q.length !== 1
    )
      stop("substitution-polynomials");
    const affine: P = [b, a];
    let h: P = [Z];
    for (let i = g.v.f.p.length - 1; i >= 0; i--)
      h = m.plus(m.times(h, affine), [g.v.f.p[i]!]);
    return m.compare(f, { v: m.rat(m.scale(h, a)), guards: new Map() });
  });
}
