import { score, type Suggestion } from "./prerequisite-dag-evidence";

export type Edge = {
  id: string;
  from: string;
  to: string;
  hard: boolean;
  drop: number;
  reverse?: number;
};
type Arc = Edge & { u: number; v: number; cost: number };
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const num = (a: number, b: number) => a - b;
const SMALL = 12;
function adjacency(n: number, arcs: Arc[]) {
  const out: Arc[][] = Array.from({ length: n }, () => []);
  for (const e of arcs) out[e.u]!.push(e);
  return out;
}
function scc(n: number, out: Arc[][]): number[][] {
  const ix = Array(n).fill(-1),
    low = Array(n).fill(0),
    on = Array(n).fill(false),
    stack: number[] = [],
    groups: number[][] = [];
  let count = 0;
  function visit(u: number) {
    ix[u] = low[u] = count++;
    stack.push(u);
    on[u] = true;
    for (const e of out[u]!) {
      const v = e.v;
      if (ix[v] < 0) {
        visit(v);
        low[u] = Math.min(low[u], low[v]);
      } else if (on[v]) low[u] = Math.min(low[u], ix[v]);
    }
    if (low[u] === ix[u]) {
      const g: number[] = [];
      for (;;) {
        const v = stack.pop()!;
        on[v] = false;
        g.push(v);
        if (v === u) break;
      }
      groups.push(g.sort(num));
    }
  }
  for (let u = 0; u < n; u++) if (ix[u] < 0) visit(u);
  return groups.reverse(); // Tarjan emits reverse topological order of the condensation.
}
function shortestHard(n: number, out: Arc[][]): Arc[] | null {
  let best: Arc[] | null = null;
  for (let src = 0; src < n; src++) {
    const dist = new Int32Array(n).fill(-1),
      prev: (Arc | undefined)[] = Array(n),
      q = [src];
    dist[src] = 0;
    for (let i = 0; i < q.length; i++) {
      const u = q[i]!;
      if (best && dist[u]! + 1 >= best.length) continue;
      for (const e of out[u]!) {
        if (!e.hard) continue;
        if (e.v === src) {
          const cycle = [e];
          let at = u;
          while (at !== src) {
            const p = prev[at]!;
            cycle.push(p);
            at = p.u;
          }
          best = cycle.reverse();
          break;
        }
        if (dist[e.v] === -1) {
          dist[e.v] = dist[u]! + 1;
          prev[e.v] = e;
          q.push(e.v);
        }
      }
    }
  }
  return best;
}
function topo(vertices: number[], arcs: Arc[]): number[] {
  const indeg = new Map(vertices.map((v) => [v, 0])),
    out = new Map(vertices.map((v) => [v, [] as number[]]));
  for (const e of arcs) {
    indeg.set(e.v, indeg.get(e.v)! + 1);
    out.get(e.u)!.push(e.v);
  }
  const q = vertices.filter((v) => !indeg.get(v)),
    order: number[] = [];
  for (let i = 0; i < q.length; i++) {
    const u = q[i]!;
    order.push(u);
    for (const v of out.get(u)!) {
      const d = indeg.get(v)! - 1;
      indeg.set(v, d);
      if (!d) q.push(v);
    }
  }
  if (order.length !== vertices.length)
    throw Error("cyclic topological certificate");
  return order;
}
function costOf(order: number[], arcs: Arc[]) {
  const pos = new Map(order.map((v, i) => [v, i]));
  let c = 0;
  for (const e of arcs)
    if (pos.get(e.u)! >= pos.get(e.v)!) {
      if (e.hard) return Infinity;
      c += e.cost;
    }
  return c;
}
function exact(vs: number[], es: Arc[]) {
  const n = vs.length,
    loc = new Map(vs.map((v, i) => [v, i]));
  const w = vs.map(() => new Float64Array(n)),
    parents = new Int32Array(n);
  for (const e of es) {
    const u = loc.get(e.u)!,
      v = loc.get(e.v)!;
    if (e.hard) parents[v]! |= 1 << u;
    else w[u]![v]! += e.cost;
  }
  const size = 1 << n,
    memo = new Float64Array(size).fill(-1),
    choice = new Int16Array(size).fill(-1),
    lb = new Float64Array(size);
  for (let mask = 1; mask < size; mask++) {
    const bit = mask & -mask,
      u = 31 - Math.clz32(bit),
      rest = mask ^ bit;
    lb[mask] = lb[rest]!;
    for (let j = 0; j < n; j++)
      if ((rest >> j) & 1) lb[mask]! += Math.min(w[u]![j]!, w[j]![u]!);
  }
  memo[0] = 0;
  function solve(mask: number): number {
    if (memo[mask]! >= 0) return memo[mask]!;
    let best = Infinity;
    for (let v = 0; v < n; v++)
      if ((mask >> v) & 1 && !(parents[v]! & mask)) {
        const rest = mask ^ (1 << v);
        let paid = 0;
        for (let j = 0; j < n; j++) if ((rest >> j) & 1) paid += w[j]![v]!;
        if (paid + lb[rest]! >= best) continue;
        const total = paid + solve(rest);
        if (total < best) {
          best = total;
          choice[mask] = v;
        }
      }
    memo[mask] = best;
    return best;
  }
  let mask = size - 1;
  const optimum = solve(mask),
    order: number[] = [];
  while (mask) {
    const v = choice[mask]!;
    order.push(vs[v]!);
    mask ^= 1 << v;
  }
  return {
    order,
    lower: optimum,
    method: "exact-subset-bnb",
    dual: [] as Dual[],
    factor: 1,
  };
}
type Dual = { cycle: string[]; amount: number };
function packing(vs: number[], es: Arc[], n: number) {
  const out = adjacency(n, es),
    res = new Map(es.filter((e) => !e.hard).map((e) => [e.id, e.cost]));
  const dual: Dual[] = [];
  let lower = 0,
    factor = 0;
  function findCycle(): Arc[] | undefined {
    const color = new Uint8Array(n),
      parent: (Arc | undefined)[] = Array(n);
    function dfs(u: number): Arc[] | undefined {
      color[u] = 1;
      for (const e of out[u]!) {
        if (!e.hard && !res.get(e.id)) continue;
        if (color[e.v] === 1) {
          const back = [e];
          let at = u;
          while (at !== e.v) {
            const p = parent[at]!;
            back.push(p);
            at = p.u;
          }
          return back.reverse();
        }
        if (!color[e.v]) {
          parent[e.v] = e;
          const cycle = dfs(e.v);
          if (cycle) return cycle;
        }
      }
      color[u] = 2;
      return undefined;
    }
    for (const u of vs)
      if (!color[u]) {
        const cycle = dfs(u);
        if (cycle) return cycle;
      }
    return undefined;
  }
  for (;;) {
    const cycle = findCycle();
    if (!cycle) break;
    const soft = cycle.filter((e) => !e.hard);
    const amount = Math.min(...soft.map((e) => res.get(e.id)!));
    if (!Number.isFinite(amount) || amount <= 0)
      throw Error("invalid dual step");
    for (const e of soft) res.set(e.id, res.get(e.id)! - amount);
    dual.push({ cycle: cycle.map((e) => e.id), amount });
    lower += amount;
    factor = Math.max(factor, soft.length);
  }
  return {
    order: topo(
      vs,
      es.filter((e) => e.hard || res.get(e.id)! > 0),
    ),
    lower,
    dual,
    factor,
  };
}
function eades(vs: number[], es: Arc[]) {
  const remaining = new Set(vs),
    front: number[] = [],
    back: number[] = [];
  while (remaining.size) {
    const stat = new Map(
      [...remaining].map((v) => [v, { i: 0, o: 0, hi: 0, ho: 0 }]),
    );
    for (const e of es)
      if (remaining.has(e.u) && remaining.has(e.v)) {
        const a = stat.get(e.u)!,
          b = stat.get(e.v)!;
        if (e.hard) {
          a.ho++;
          b.hi++;
        } else {
          a.o += e.cost;
          b.i += e.cost;
        }
      }
    let best = -1,
      left = true,
      rank = -1,
      score = -Infinity;
    for (const [v, s] of stat) {
      const consider = (isLeft: boolean, r: number, val: number) => {
        if (r > rank || (r === rank && val > score)) {
          best = v;
          left = isLeft;
          rank = r;
          score = val;
        }
      };
      if (s.hi === 0) consider(true, s.i === 0 ? 1 : 0, s.o - s.i);
      if (s.ho === 0) consider(false, s.o === 0 ? 1 : 0, s.i - s.o);
    }
    remaining.delete(best);
    (left ? front : back).push(best);
  }
  return front.concat(back.reverse());
}
/** Exact search over feedback sets. Each branch pays for one soft edge of an uncovered cycle. */
function large(vs: number[], es: Arc[], n: number, budget: number) {
  const p = packing(vs, es, n),
    h = eades(vs, es);
  const useELS = costOf(h, es) < costOf(p.order, es);
  let order = useELS ? h : p.order,
    best = costOf(order, es),
    visits = 0;
  const byId = new Map(es.map((e) => [e.id, e]));
  type Branch = { remaining: Arc[]; paid: number };
  const stack: Branch[] = [];
  if (budget > 0 && best > p.lower) stack.push({ remaining: es, paid: 0 });
  while (stack.length && visits < budget && best > p.lower) {
    const { remaining, paid } = stack.pop()!;
    visits++;
    if (paid >= best) continue;
    const q = packing(vs, remaining, n),
      feasible = costOf(q.order, es);
    if (feasible < best) {
      best = feasible;
      order = q.order;
    }
    if (paid + q.lower >= best || q.dual.length === 0) continue;
    const choices = q.dual[0]!.cycle.map((id) => byId.get(id)!)
      .filter((e) => !e.hard)
      .sort((a, b) => b.cost - a.cost || cmp(b.id, a.id));
    for (const e of choices)
      if (paid + e.cost < best)
        stack.push({
          paid: paid + e.cost,
          remaining: remaining.filter((f) => f.id !== e.id),
        });
  }
  const closed = best === p.lower || (budget > 0 && !stack.length);
  return {
    order,
    lower: closed ? best : p.lower,
    method:
      budget > 0 && visits > 0
        ? closed
          ? "exact-cycle-bnb"
          : "bounded-cycle-bnb"
        : useELS
          ? "hard-ELS+dual"
          : "dual-topological",
    dual: p.dual,
    factor: closed ? 1 : p.factor,
    searchNodes: visits,
    packingLower: p.lower,
  };
}

export function repair(
  nodes: readonly string[],
  edges: readonly Edge[],
  options: { largeSearchNodes?: number } = {},
) {
  const budget = options.largeSearchNodes ?? 0;
  if (budget !== Infinity && (!Number.isSafeInteger(budget) || budget < 0))
    throw RangeError("large search budget");
  const names = [...nodes].sort(cmp);
  if (
    names.length > 500 ||
    edges.length > 2000 ||
    new Set(names).size !== names.length
  )
    throw RangeError("graph size or repeated node");
  const index = new Map(names.map((s, i) => [s, i])),
    ids = new Set<string>();
  const es: Arc[] = [...edges]
    .sort((a, b) => cmp(a.id, b.id))
    .map((e) => {
      const u = index.get(e.from),
        v = index.get(e.to);
      const weight = (x: number) =>
        Number.isInteger(x) && x >= 1 && x <= 1000000;
      if (
        u === undefined ||
        v === undefined ||
        ids.has(e.id) ||
        !weight(e.drop) ||
        (e.reverse !== undefined && !weight(e.reverse))
      )
        throw RangeError("edge id, endpoint or cost");
      ids.add(e.id);
      return {
        ...e,
        u,
        v,
        cost: u === v ? e.drop : Math.min(e.drop, e.reverse ?? Infinity),
      };
    });
  const n = names.length,
    out = adjacency(n, es),
    conflict = shortestHard(n, out);
  if (conflict)
    return {
      status: "hard-conflict" as const,
      cycle: conflict.map((e) => e.id),
      vertices: [names[conflict[0]!.u], ...conflict.map((e) => names[e.v])],
    };
  const groups = scc(n, out),
    whole: number[] = [];
  const certificates = groups.map((vs) => {
    const members = new Set(vs),
      inner = es.filter((e) => members.has(e.u) && members.has(e.v));
    const loops = inner.filter((e) => e.u === e.v),
      rest = inner.filter((e) => e.u !== e.v);
    let r: {
      order: number[];
      lower: number;
      method: string;
      dual: Dual[];
      factor: number;
      searchNodes?: number;
      packingLower?: number;
    };
    if (vs.length <= SMALL) r = exact(vs, rest);
    else r = large(vs, rest, n, budget);
    const forced = loops.reduce((s, e) => s + e.cost, 0),
      upper = costOf(r.order, inner),
      lower = r.lower + forced;
    whole.push(...r.order);
    return {
      members: vs.map((i) => names[i]!),
      method: r.method,
      order: r.order.map((i) => names[i]!),
      forcedLoops: loops.map((e) => e.id),
      lower,
      upper,
      exact: lower === upper,
      factor: Math.max(1, r.factor),
      dual: r.dual,
      ...("searchNodes" in r
        ? { searchNodes: r.searchNodes, packingLower: r.packingLower }
        : {}),
    };
  });
  const pos = new Map(whole.map((v, i) => [v, i]));
  const edits = es
    .filter((e) => pos.get(e.u)! >= pos.get(e.v)!)
    .map((e) => ({
      id: e.id,
      op:
        e.u !== e.v && (e.reverse ?? Infinity) < e.drop
          ? ("reverse" as const)
          : ("delete" as const),
      from: e.from,
      to: e.to,
      cost: e.cost,
      reason: e.u === e.v ? "self-loop" : "backward-in-certified-order",
    }));
  const lower = certificates.reduce((s, c) => s + c.lower, 0),
    upper = edits.reduce((s, e) => s + e.cost, 0);
  return {
    status: "dag" as const,
    order: whole.map((i) => names[i]!),
    edits,
    lower,
    upper,
    exact: upper === lower,
    certificates,
  };
}
/** Acyclicity operates on a complete graph snapshot. Evidence adjudication precedes layout. */
export function reconcile(
  nodes: readonly string[],
  suggestions: readonly Suggestion[],
) {
  if (nodes.length > 500 || suggestions.length > 2000)
    throw RangeError("graph size");
  const allowed = new Set(nodes),
    ids = new Set<string>();
  for (const s of suggestions) {
    if (ids.has(s.id) || !allowed.has(s.from) || !allowed.has(s.to))
      throw RangeError("invalid suggestion id or endpoint");
    if (
      !Number.isInteger(s.confidence) ||
      s.confidence < 0 ||
      s.confidence > 1000
    )
      throw RangeError("confidence must be 0..1000");
    ids.add(s.id);
  }
  const changes: { id: string; action: string }[] = [],
    preferred: Edge[] = [];
  for (const s of [...suggestions].sort((a, b) => cmp(a.id, b.id))) {
    const a = s.assessment;
    if (
      !s.confirmed &&
      a &&
      (a.direction === "unadjusted" || a.direction === "unresolved")
    ) {
      changes.push({ id: s.id, action: "quarantine-insufficient-evidence" });
      continue;
    }
    if (!s.confirmed && a?.direction === "reverse") {
      changes.push({ id: s.id, action: "orient-from-evidence" });
      preferred.push(
        score({
          ...s,
          from: s.to,
          to: s.from,
          assessment: {
            ...a,
            direction: "forward",
            badF: a.badR,
            badR: a.badF,
          },
        }),
      );
    } else preferred.push(score(s));
  }
  const graph = repair(nodes, preferred);
  if (graph.status === "hard-conflict") return { graph, changes: [], kept: [] };
  const edit = new Map(graph.edits.map((e) => [e.id, e.op]));
  const kept = preferred
    .filter((e) => edit.get(e.id) !== "delete")
    .map((e) => ({
      id: e.id,
      hard: e.hard,
      from: edit.get(e.id) === "reverse" ? e.to : e.from,
      to: edit.get(e.id) === "reverse" ? e.from : e.to,
    }));
  return { graph, changes, kept };
}
