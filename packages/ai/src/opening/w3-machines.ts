import { MathBox, eq, show, stop, type Q } from "./w3-arithmetic";
import { checked, no, unsure, type Result } from "./w3-expression";

const valid = (reason: string): Result => ({ status: "valid", reason });
const integer = (x: unknown, lo: number, hi: number): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= lo && x <= hi;
export type TcpState = {
  cwnd: number;
  ssthresh: number;
  recovery: boolean;
  credit: number;
};
export type TcpEvent =
  | { kind: "ack" | "extraDup" | "fullAck" }
  | { kind: "threeDup" | "timeout"; flight: number }
  | { kind: "repeatTimeout" }
  | { kind: "partialAck"; segments: number };
export type TcpRow = { event: TcpEvent; claim: TcpState };
function well(s: TcpState) {
  return (
    !!s &&
    integer(s.cwnd, 1, 65535) &&
    integer(s.ssthresh, 2, 65535) &&
    typeof s.recovery === "boolean" &&
    integer(s.credit, 0, s.cwnd - 1) &&
    (!(s.recovery || s.cwnd < s.ssthresh) || s.credit === 0)
  );
}
export function tcpTrace(
  flavour: "Reno" | "NewReno",
  initial: TcpState,
  rows: readonly TcpRow[],
): Result {
  if (
    !["Reno", "NewReno"].includes(flavour) ||
    !well(initial) ||
    !Array.isArray(rows) ||
    rows.length > 512
  )
    return unsure("tcp-input");
  let s = { ...initial },
    lastRto = false;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row?.event || !row.claim) return unsure("tcp-row");
    const e: TcpEvent = row.event;
    const next = { ...s };
    switch (e.kind) {
      case "threeDup":
      case "timeout":
        if (
          !integer(e.flight, 1, 65535) ||
          (e.kind === "threeDup" && (s.recovery || e.flight < 4))
        )
          return unsure("tcp-event-precondition");
        next.ssthresh = Math.max(2, Math.floor(e.flight / 2));
        next.recovery = e.kind === "threeDup";
        next.cwnd = next.recovery ? next.ssthresh + 3 : 1;
        next.credit = 0;
        break;
      case "repeatTimeout":
        if (!lastRto) return unsure("repeat-timeout-without-initial-timeout");
        next.cwnd = 1;
        next.recovery = false;
        next.credit = 0;
        break;
      case "extraDup":
        if (!s.recovery) return unsure("duplicate-outside-recovery");
        next.cwnd++;
        break;
      case "partialAck":
        if (!s.recovery || !integer(e.segments, 1, 65535))
          return unsure("partial-ack-precondition");
        if (flavour === "NewReno") {
          next.cwnd = s.cwnd - e.segments + 1;
          if (next.cwnd < 1) return unsure("partial-ack-window");
        } else {
          next.cwnd = s.ssthresh;
          next.recovery = false;
        }
        break;
      case "fullAck":
        if (!s.recovery) return unsure("ack-outside-recovery");
        next.cwnd = s.ssthresh;
        next.recovery = false;
        next.credit = 0;
        break;
      case "ack":
        if (s.recovery) return unsure("classify-recovery-ack");
        if (s.cwnd < s.ssthresh) next.cwnd++;
        else if (++next.credit === s.cwnd) {
          next.cwnd++;
          next.credit = 0;
        }
        break;
      default:
        return unsure("tcp-event");
    }
    if (!well(next)) return unsure("window-limit");
    if (!well(row.claim)) return unsure("malformed-tcp-claim");
    if (
      next.cwnd !== row.claim.cwnd ||
      next.ssthresh !== row.claim.ssthresh ||
      next.recovery !== row.claim.recovery ||
      next.credit !== row.claim.credit
    )
      return no("tcp-transition", {
        step: i + 1,
        event: e,
        before: s,
        expected: next,
        claim: row.claim,
      });
    lastRto = e.kind === "timeout" || e.kind === "repeatTimeout";
    s = next;
  }
  return valid("tcp-trace");
}

export type PageEvent =
  | { kind: "map"; vpn: number; frame: number }
  | { kind: "unmap"; vpn: number }
  | { kind: "read"; va: number };
export type PageObservation = {
  result: "mapped" | "unmapped" | "fault" | "walk" | "hit";
  pa: number | null;
  tlb: readonly number[];
};
export type PageRow = { event: PageEvent; claim: PageObservation };
/** 16-bit virtual address: L1[4], L2[4], offset[8]; TLB is LRU -> MRU. */
export function pageTrace(cap: number, rows: readonly PageRow[]): Result {
  if (!integer(cap, 1, 16) || !Array.isArray(rows) || rows.length > 512)
    return unsure("page-input");
  const root = new Map<number, Map<number, number>>(),
    tlb = new Map<number, number>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row?.event || !row.claim) return unsure("page-row");
    const e: PageEvent = row.event;
    const vpn = e.kind === "read" ? Math.floor(e.va / 256) : e.vpn;
    if (!integer(vpn, 0, 255)) return unsure("vpn");
    const high = vpn >> 4,
      low = vpn & 15;
    let table = root.get(high);
    let result: PageObservation["result"],
      pa: number | null = null;
    if (e.kind === "map") {
      if (!integer(e.frame, 0, 255)) return unsure("frame");
      if (!table) {
        table = new Map();
        root.set(high, table);
      }
      table.set(low, e.frame);
      tlb.delete(vpn);
      result = "mapped";
    } else if (e.kind === "unmap") {
      table?.delete(low);
      if (table?.size === 0) root.delete(high);
      tlb.delete(vpn);
      result = "unmapped";
    } else if (e.kind === "read") {
      if (!integer(e.va, 0, 65535)) return unsure("address");
      const hit = tlb.has(vpn),
        frame = hit ? tlb.get(vpn) : table?.get(low);
      if (frame === undefined) result = "fault";
      else {
        result = hit ? "hit" : "walk";
        pa = frame * 256 + (e.va % 256);
        tlb.delete(vpn);
        tlb.set(vpn, frame);
        if (tlb.size > cap) tlb.delete(tlb.keys().next().value!);
      }
    } else return unsure("page-event");
    const order = [...tlb.keys()],
      c = row.claim;
    if (
      !Array.isArray(c.tlb) ||
      c.tlb.length > 16 ||
      !c.tlb.every((k: unknown) => integer(k, 0, 255))
    )
      return unsure("tlb-claim");
    if (
      c.result !== result ||
      c.pa !== pa ||
      order.length !== c.tlb.length ||
      order.some((v, j) => v !== c.tlb[j])
    )
      return no("page-transition", {
        step: i + 1,
        event: e,
        expected: { result, pa, tlb: order },
        claim: c,
      });
  }
  return valid("page-trace");
}

export type RowOp =
  | { kind: "swap"; i: number; j: number }
  | { kind: "scale"; i: number; k: string }
  | { kind: "add"; i: number; j: number; k: string };
export type Matrix = readonly (readonly string[])[];
export function elementary(
  before: Matrix,
  op: RowOp,
  after: Matrix,
  factor: string,
): Result {
  return checked(() => {
    const b = new MathBox(),
      n = before.length;
    const read = (m: Matrix): Q[][] => {
      if (!integer(n, 1, 8) || !Array.isArray(m) || m.length !== n)
        stop("matrix-size");
      return m.map((r) => {
        if (!Array.isArray(r) || r.length !== n) stop("square-matrix");
        return r.map((x) => b.read(x));
      });
    };
    const a = read(before),
      c = read(after);
    let f: Q = [1n, 1n];
    if (
      !op ||
      !integer(op.i, 0, n - 1) ||
      ("j" in op && (!integer(op.j, 0, n - 1) || op.i === op.j))
    )
      stop("row-indices");
    if (op.kind === "swap") {
      [a[op.i], a[op.j]] = [a[op.j]!, a[op.i]!];
      f = [-1n, 1n];
    } else if (op.kind === "scale") {
      f = b.read(op.k);
      if (!f[0]) return no("noninvertible-scale", { row: op.i, scalar: "0" });
      a[op.i] = a[op.i]!.map((x) => b.mul(x, f));
    } else if (op.kind === "add") {
      const k = b.read(op.k);
      a[op.i] = a[op.i]!.map((x, j) => b.add(x, b.mul(k, a[op.j]![j]!)));
    } else stop("row-op");
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        if (!eq(a[i]![j]!, c[i]![j]!))
          return no("matrix-cell", {
            i,
            j,
            actual: show(a[i]![j]!),
            claim: show(c[i]![j]!),
          });
    return eq(f, b.read(factor))
      ? valid("row-operation-and-factor")
      : no("determinant-multiplier", { actual: show(f), claim: factor });
  });
}
