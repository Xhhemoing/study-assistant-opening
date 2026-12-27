import type { PageRow, TcpRow, TcpState } from "@aistudy/ai";
import type {
  Cs408PageOutcome,
  Cs408TcpClaim,
  Cs408TcpEventRow,
  Cs408TraceEventRow,
  ProblemEnvelope,
  SamplePaperDraft,
  WorkbenchSubject,
} from "./workbench-contract";

/**
 * Bounded-integer LF1 Limit Family (176 distinct variants: a in [-5..5], b in [-8..8], a+b != 0)
 * + CS408 Page-Table/TLB deterministic problem generator.
 * SERVER-ONLY DATA: never import this file from "use client" modules!
 */

export type LF1ProblemRecord = Readonly<{
  problemId: string;
  a: number;
  b: number;
  answer: number;
  numeratorPretty: string;
  denominatorPretty: string;
  sourceAscii: string;
  fac1Ascii: string;
  fac2Ascii: string;
  wrongFac2Ascii: string;
  reducedAscii: string;
  wrongReducedAscii: string;
  conceptLabel: string;
}>;

export type Cs408ProblemRecord = Readonly<{
  problemId: string;
  premiseLine: string;
  sequenceSummary: string;
  cap: number;
  rows: readonly Cs408TraceEventRow[];
  expectedRows: readonly PageRow[];
  conceptLabel: string;
}>;

export type Cs408TcpProblemRecord = Readonly<{
  problemId: string;
  flavour: "Reno" | "NewReno";
  premiseLine: string;
  sequenceSummary: string;
  initial: TcpState;
  rows: readonly Cs408TcpEventRow[];
  expectedRows: readonly TcpRow[];
  conceptLabel: string;
}>;

function formatSignedTerm(coef: number, variable: string): string {
  if (coef === 0) return "";
  const sign = coef > 0 ? " + " : " − ";
  const abs = Math.abs(coef);
  if (!variable) return `${sign}${abs}`;
  return `${sign}${abs === 1 ? "" : abs}${variable}`;
}

export function buildLF1Problem(a: number, b: number): LF1ProblemRecord {
  const c1 = b - a;
  const c0 = -a * b;
  const numeratorPretty = `x²${formatSignedTerm(c1, "x")}${formatSignedTerm(c0, "")}`;
  const denominatorPretty = a === 0 ? "x" : a > 0 ? `x − ${a}` : `x + ${Math.abs(a)}`;
  const sourceAscii = `(x^2 + (${c1})*x + (${c0}))/(x - (${a}))`;
  const fac1Ascii = a === 0 ? "x" : a > 0 ? `(x - ${a})` : `(x + ${Math.abs(a)})`;
  const fac2Ascii = b === 0 ? "x" : b > 0 ? `(x + ${b})` : `(x - ${Math.abs(b)})`;
  const wrongFac2Ascii = b === 0 ? "(x - 1)" : b > 0 ? `(x - ${b})` : `(x + ${Math.abs(b)})`;
  const reducedAscii = b === 0 ? "x" : b > 0 ? `x + ${b}` : `x - ${Math.abs(b)}`;
  const wrongReducedAscii = b === 0 ? "x - 1" : b > 0 ? `x - ${b}` : `x + ${Math.abs(b)}`;
  return {
    problemId: `lf1_${a}_${b}`,
    a,
    b,
    answer: a + b,
    numeratorPretty,
    denominatorPretty,
    sourceAscii,
    fac1Ascii,
    fac2Ascii,
    wrongFac2Ascii,
    reducedAscii,
    wrongReducedAscii,
    conceptLabel: "高等数学 · 有理分式去心约分极限",
  };
}

/** Canonical 176-variant LF1 catalog (a in [-5..5], b in [-8..8], a+b != 0, b != 0 for sign-flip demo). */
export const LF1_ALL_PARAMS: readonly (readonly [number, number])[] = (() => {
  const list: [number, number][] = [];
  for (let a = -5; a <= 5; a++) {
    for (let b = -8; b <= 8; b++) {
      if (a + b === 0) continue;
      list.push([a, b]);
    }
  }
  return list;
})();

const CURATED_ROTATION: readonly (readonly [number, number])[] = [
  [3, 2],
  [4, 3],
  [-2, 3],
  [2, -5],
  [-3, 5],
  [5, -2],
  [1, 4],
  [-4, 1],
];

export function resolveLF1ById(problemId?: string): LF1ProblemRecord {
  if (problemId) {
    const match = /^lf1_(-?\d+)_(-?\d+)$/.exec(problemId);
    if (match) {
      const a = Number(match[1]);
      const b = Number(match[2]);
      if (a >= -5 && a <= 5 && b >= -8 && b <= 8 && a + b !== 0) {
        return buildLF1Problem(a, b);
      }
    }
  }
  return buildLF1Problem(3, 2);
}

export function pickNextLF1Variant(excludeIds: readonly string[] = []): LF1ProblemRecord {
  const excluded = new Set(excludeIds);
  for (const [a, b] of CURATED_ROTATION) {
    const id = `lf1_${a}_${b}`;
    if (!excluded.has(id)) return buildLF1Problem(a, b);
  }
  for (const [a, b] of LF1_ALL_PARAMS) {
    if (b === 0) continue;
    const id = `lf1_${a}_${b}`;
    if (!excluded.has(id)) return buildLF1Problem(a, b);
  }
  return buildLF1Problem(3, 2);
}

// Retests can be booked before the hint is opened. Demonstrations use the same
// solver but neither their prompts nor their results occur in a practice rotation.
const LF1_EXAMPLES = [buildLF1Problem(6, 8), buildLF1Problem(-6, -8)];

function workedExample<T>(pool: readonly T[], eligible: (item: T) => boolean): T {
  const example = pool.find(eligible);
  if (!example) throw new Error("No distinct worked example in the demonstration set");
  return example;
}

export function buildDistinctL3Sibling(base: LF1ProblemRecord): LF1ProblemRecord {
  return workedExample(LF1_EXAMPLES, ex => ex.b !== base.b && ex.answer !== base.answer);
}

type PageEventSpec = PageRow["event"];

function formatHexVa(va: number): string {
  return `0x${va.toString(16).toUpperCase().padStart(4, "0")}`;
}

function buildCs408PageVariant(spec: {
  problemId: string;
  cap: number;
  events: readonly PageEventSpec[];
  conceptLabel: string;
  wrongStepIndex?: number;
  wrongClaimOverride?: Cs408PageOutcome;
}): Cs408ProblemRecord {
  const pt = new Map<number, number>();
  const tlb = new Map<number, number>();
  const hasUnmap = spec.events.some(e => e.kind === "unmap");
  const expectedRows: PageRow[] = [];
  const rows: Cs408TraceEventRow[] = [];
  const summaryParts: string[] = [];

  for (let i = 0; i < spec.events.length; i++) {
    const e = spec.events[i]!;
    let result: Cs408PageOutcome;
    let pa: number | null = null;
    let label: string;
    let paDisplay: string;
    let options: readonly Cs408PageOutcome[];

    if (e.kind === "map") {
      pt.set(e.vpn, e.frame);
      tlb.delete(e.vpn);
      result = "mapped";
      label = `map(VPN=${e.vpn} → Frame=${e.frame})`;
      paDisplay = "页表更新";
      options = hasUnmap ? ["mapped", "unmapped", "fault"] : ["mapped", "fault"];
    } else if (e.kind === "unmap") {
      pt.delete(e.vpn);
      tlb.delete(e.vpn);
      result = "unmapped";
      label = `unmap(VPN=${e.vpn})`;
      paDisplay = "清除映射";
      options = ["unmapped", "mapped", "fault"];
    } else {
      const vpn = Math.floor(e.va / 256);
      const off = e.va % 256;
      const hit = tlb.has(vpn);
      const frame = hit ? tlb.get(vpn) : pt.get(vpn);
      if (frame === undefined) {
        result = "fault";
      } else {
        result = hit ? "hit" : "walk";
        pa = frame * 256 + off;
        tlb.delete(vpn);
        tlb.set(vpn, frame);
        if (tlb.size > spec.cap) tlb.delete(tlb.keys().next().value!);
      }
      label = `read(VA=${formatHexVa(e.va)}, VPN=${vpn})`;
      // Zero-spoiler: never reveal PA before verification (revealing "—" would spoil fault!)
      paDisplay = `VPN=${vpn} · +${off}`;
      options = ["hit", "walk", "fault"];
    }

    const tlbOrder = [...tlb.keys()];
    expectedRows.push({ event: e, claim: { result, pa, tlb: tlbOrder } });
    // Dot Wave 9 P1 #1: ZERO-ANSWER BOUNDARY — never derive defaultSelection from expectedRows!
    // Uniform public defaults ("mapped"/"unmapped" for table ops, uniform "hit" for all reads) leak 0 bits of truth.
    const defaultSelection: Cs408PageOutcome =
      e.kind === "map" ? "mapped" : e.kind === "unmap" ? "unmapped" : "hit";
    rows.push({
      stepNumber: i + 1,
      label,
      paDisplay,
      options,
      defaultSelection,
    });
    summaryParts.push(`${i + 1}) ${label}`);
  }

  return {
    problemId: spec.problemId,
    premiseLine: `题设约定：16 位虚地址（L1[4] · L2[4] · Offset[8]）｜快表容量 ${spec.cap}（严格 LRU）`,
    sequenceSummary: summaryParts.join(" → "),
    cap: spec.cap,
    rows,
    expectedRows,
    conceptLabel: spec.conceptLabel,
  };
}

export const CS408_PAGES_ALL: readonly Cs408ProblemRecord[] = [
  // Variant 0 preserves canonical cs408_pages_v1 ID and exact 3-step sequence
  buildCs408PageVariant({
    problemId: "cs408_pages_v1",
    cap: 2,
    events: [
      { kind: "map", vpn: 1, frame: 5 },
      { kind: "read", va: 0x0104 },
      { kind: "read", va: 0x0108 },
    ],
    conceptLabel: "计算机 408 · 两级页表与快表冷启动",
    wrongStepIndex: 1,
    wrongClaimOverride: "hit",
  }),
  // Variant 1: LRU capacity=2 eviction (VPN=1 evicted by VPN=2,3 -> re-reading VPN=1 is walk, NOT hit!)
  buildCs408PageVariant({
    problemId: "cs408_pages_1",
    cap: 2,
    events: [
      { kind: "map", vpn: 1, frame: 4 },
      { kind: "map", vpn: 2, frame: 7 },
      { kind: "map", vpn: 3, frame: 9 },
      { kind: "read", va: 0x0102 },
      { kind: "read", va: 0x0206 },
      { kind: "read", va: 0x030a },
      { kind: "read", va: 0x010c },
    ],
    conceptLabel: "计算机 408 · 快表 LRU 淘汰替换",
    wrongStepIndex: 6,
    wrongClaimOverride: "hit",
  }),
  // Variant 2: unmap invalidates TLB -> subsequent read causes page fault
  buildCs408PageVariant({
    problemId: "cs408_pages_2",
    cap: 2,
    events: [
      { kind: "map", vpn: 2, frame: 6 },
      { kind: "read", va: 0x0210 },
      { kind: "unmap", vpn: 2 },
      { kind: "read", va: 0x0214 },
    ],
    conceptLabel: "计算机 408 · 解除映射后快表失效与缺页异常",
    wrongStepIndex: 3,
    wrongClaimOverride: "hit",
  }),
  // Variant 3: reading unmapped VPN directly triggers fault
  buildCs408PageVariant({
    problemId: "cs408_pages_3",
    cap: 2,
    events: [
      { kind: "map", vpn: 3, frame: 8 },
      { kind: "read", va: 0x0304 },
      { kind: "read", va: 0x0408 },
    ],
    conceptLabel: "计算机 408 · 非法未映射虚页触发缺页",
    wrongStepIndex: 2,
    wrongClaimOverride: "walk",
  }),
  // Variant 4: remap invalidates TLB entry -> next read must walk page table again
  buildCs408PageVariant({
    problemId: "cs408_pages_4",
    cap: 2,
    events: [
      { kind: "map", vpn: 4, frame: 3 },
      { kind: "read", va: 0x0402 },
      { kind: "map", vpn: 4, frame: 11 },
      { kind: "read", va: 0x0406 },
    ],
    conceptLabel: "计算机 408 · 页表重映射触发快表冲刷",
    wrongStepIndex: 3,
    wrongClaimOverride: "hit",
  }),
  // Variant 5: LRU refresh on hit keeps VPN=1 hot, evicts VPN=2 instead
  buildCs408PageVariant({
    problemId: "cs408_pages_5",
    cap: 2,
    events: [
      { kind: "map", vpn: 1, frame: 5 },
      { kind: "map", vpn: 2, frame: 6 },
      { kind: "map", vpn: 3, frame: 7 },
      { kind: "read", va: 0x0100 },
      { kind: "read", va: 0x0200 },
      { kind: "read", va: 0x0104 },
      { kind: "read", va: 0x0300 },
      { kind: "read", va: 0x0204 },
    ],
    conceptLabel: "计算机 408 · 快表命中刷新 LRU 顺序",
    wrongStepIndex: 7,
    wrongClaimOverride: "hit",
  }),
  // Variant 6: cap=1 single-slot TLB thrashing
  buildCs408PageVariant({
    problemId: "cs408_pages_6",
    cap: 1,
    events: [
      { kind: "map", vpn: 5, frame: 10 },
      { kind: "map", vpn: 6, frame: 12 },
      { kind: "read", va: 0x0508 },
      { kind: "read", va: 0x0604 },
      { kind: "read", va: 0x0510 },
    ],
    conceptLabel: "计算机 408 · 单项快表交替访问抖动",
    wrongStepIndex: 4,
    wrongClaimOverride: "hit",
  }),
  // Variant 7: cap=1 same-page burst hits
  buildCs408PageVariant({
    problemId: "cs408_pages_7",
    cap: 1,
    events: [
      { kind: "map", vpn: 7, frame: 14 },
      { kind: "read", va: 0x0701 },
      { kind: "read", va: 0x0702 },
      { kind: "unmap", vpn: 7 },
      { kind: "read", va: 0x0703 },
    ],
    conceptLabel: "计算机 408 · 同页局部性命中与撤页缺页",
    wrongStepIndex: 1,
    wrongClaimOverride: "hit",
  }),
  // Variant 8: high L1 page directory index (VPN=0x12)
  buildCs408PageVariant({
    problemId: "cs408_pages_8",
    cap: 2,
    events: [
      { kind: "map", vpn: 18, frame: 9 },
      { kind: "read", va: 0x120c },
      { kind: "read", va: 0x1218 },
    ],
    conceptLabel: "计算机 408 · 二级页表跨页目录项冷启动",
    wrongStepIndex: 1,
    wrongClaimOverride: "hit",
  }),
  // Variant 9: unmap + remap recovery (walk after remap)
  buildCs408PageVariant({
    problemId: "cs408_pages_9",
    cap: 2,
    events: [
      { kind: "map", vpn: 2, frame: 5 },
      { kind: "read", va: 0x0204 },
      { kind: "unmap", vpn: 2 },
      { kind: "map", vpn: 2, frame: 13 },
      { kind: "read", va: 0x0208 },
    ],
    conceptLabel: "计算机 408 · 撤页后重新映射快表重建",
    wrongStepIndex: 4,
    wrongClaimOverride: "hit",
  }),
  // Variant 10: cap=2 two hot pages stay hit
  buildCs408PageVariant({
    problemId: "cs408_pages_10",
    cap: 2,
    events: [
      { kind: "map", vpn: 3, frame: 4 },
      { kind: "map", vpn: 5, frame: 8 },
      { kind: "read", va: 0x0302 },
      { kind: "read", va: 0x0504 },
      { kind: "read", va: 0x0308 },
      { kind: "read", va: 0x050c },
    ],
    conceptLabel: "计算机 408 · 双页工作集与快表容量匹配",
    wrongStepIndex: 3,
    wrongClaimOverride: "hit",
  }),
  // Variant 11: unmap unrelated page does NOT evict cached VPN
  buildCs408PageVariant({
    problemId: "cs408_pages_11",
    cap: 2,
    events: [
      { kind: "map", vpn: 1, frame: 6 },
      { kind: "map", vpn: 2, frame: 9 },
      { kind: "read", va: 0x0104 },
      { kind: "unmap", vpn: 2 },
      { kind: "read", va: 0x0108 },
      { kind: "read", va: 0x0204 },
    ],
    conceptLabel: "计算机 408 · 精确失效单项快表不影响其余缓存页",
    wrongStepIndex: 4,
    wrongClaimOverride: "walk",
  }),
];

export const CS408_PAGES_V1: Cs408ProblemRecord = CS408_PAGES_ALL[0]!;

export function resolveCs408PagesById(problemId?: string): Cs408ProblemRecord {
  if (problemId) {
    const found = CS408_PAGES_ALL.find(item => item.problemId === problemId);
    if (found) return found;
  }
  return CS408_PAGES_ALL[0]!;
}

export function pickNextCs408PagesVariant(excludeIds: readonly string[] = []): Cs408ProblemRecord {
  const excluded = new Set(excludeIds);
  for (const item of CS408_PAGES_ALL) {
    if (!excluded.has(item.problemId)) return item;
  }
  return CS408_PAGES_ALL[0]!;
}

type TcpEventSpec = TcpRow["event"];

function describeTcpEvent(e: TcpEventSpec): string {
  switch (e.kind) {
    case "ack":
      return "收到正常新 ACK";
    case "threeDup":
      return `收到 3 个冗余 ACK（在途=${e.flight}）`;
    case "timeout":
      return `发生超时重传 RTO（在途=${e.flight}）`;
    case "repeatTimeout":
      return "连续再次超时重传";
    case "extraDup":
      return "快恢复期间再收 1 个冗余 ACK";
    case "partialAck":
      return `快恢复期间收到部分确认（确认 ${e.segments} 段）`;
    case "fullAck":
      return "快恢复期间收到完整确认 Full ACK";
  }
}

function buildCs408TcpVariant(spec: {
  problemId: string;
  flavour: "Reno" | "NewReno";
  initial: TcpState;
  events: readonly TcpEventSpec[];
  conceptLabel: string;
  wrongStepIndex: number;
  wrongClaim: Cs408TcpClaim;
}): Cs408TcpProblemRecord {
  let s: TcpState = { ...spec.initial };
  const expectedRows: TcpRow[] = [];
  const rows: Cs408TcpEventRow[] = [];
  const summaryParts: string[] = [];

  for (let i = 0; i < spec.events.length; i++) {
    const e = spec.events[i]!;
    const next: TcpState = { ...s };
    if (e.kind === "threeDup" || e.kind === "timeout") {
      next.ssthresh = Math.max(2, Math.floor(e.flight / 2));
      next.recovery = e.kind === "threeDup";
      next.cwnd = next.recovery ? next.ssthresh + 3 : 1;
      next.credit = 0;
    } else if (e.kind === "repeatTimeout") {
      next.cwnd = 1;
      next.recovery = false;
      next.credit = 0;
    } else if (e.kind === "extraDup") {
      next.cwnd = s.cwnd + 1;
    } else if (e.kind === "partialAck") {
      if (spec.flavour === "NewReno") {
        next.cwnd = s.cwnd - e.segments + 1;
      } else {
        next.cwnd = s.ssthresh;
        next.recovery = false;
      }
    } else if (e.kind === "fullAck") {
      next.cwnd = s.ssthresh;
      next.recovery = false;
      next.credit = 0;
    } else if (e.kind === "ack") {
      if (s.cwnd < s.ssthresh) next.cwnd = s.cwnd + 1;
      else if (++next.credit === s.cwnd) {
        next.cwnd = s.cwnd + 1;
        next.credit = 0;
      }
    }
    expectedRows.push({ event: e, claim: next });
    const label = describeTcpEvent(e);
    // Dot Wave 9 P1 #1: ZERO-ANSWER BOUNDARY — initialize EVERY row uniformly to the public initial state
    // (0 bits of expected future cwnd/ssthresh/recovery leaked in ProblemEnvelope!).
    const defaultClaim: Cs408TcpClaim = {
      cwnd: spec.initial.cwnd,
      ssthresh: spec.initial.ssthresh,
      recovery: false,
    };
    rows.push({ stepNumber: i + 1, label, defaultClaim });
    summaryParts.push(`${i + 1}) ${label}`);
    s = next;
  }

  return {
    problemId: spec.problemId,
    flavour: spec.flavour,
    premiseLine: `题设约定：TCP ${spec.flavour} 拥塞控制｜初始 cwnd = ${spec.initial.cwnd}，ssthresh = ${spec.initial.ssthresh}，未处于快恢复`,
    sequenceSummary: summaryParts.join(" → "),
    initial: spec.initial,
    rows,
    expectedRows,
    conceptLabel: spec.conceptLabel,
  };
}

export const CS408_TCP_ALL: readonly Cs408TcpProblemRecord[] = [
  // 0..3: Reno 3-dup-ACK fast recovery (forgetting +3 inflation or confusing with timeout)
  buildCs408TcpVariant({
    problemId: "cs408_tcp_0",
    flavour: "Reno",
    initial: { cwnd: 8, ssthresh: 16, recovery: false, credit: 0 },
    events: [{ kind: "ack" }, { kind: "threeDup", flight: 10 }, { kind: "extraDup" }, { kind: "fullAck" }],
    conceptLabel: "计算机 408 · TCP Reno 三次冗余 ACK 快恢复",
    wrongStepIndex: 1,
    wrongClaim: { cwnd: 5, ssthresh: 5, recovery: true },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_1",
    flavour: "Reno",
    initial: { cwnd: 6, ssthresh: 12, recovery: false, credit: 0 },
    events: [{ kind: "ack" }, { kind: "threeDup", flight: 12 }, { kind: "fullAck" }],
    conceptLabel: "计算机 408 · TCP Reno 快重传与超时区分",
    wrongStepIndex: 1,
    wrongClaim: { cwnd: 1, ssthresh: 6, recovery: false },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_2",
    flavour: "Reno",
    initial: { cwnd: 10, ssthresh: 20, recovery: false, credit: 0 },
    events: [{ kind: "threeDup", flight: 16 }, { kind: "extraDup" }, { kind: "extraDup" }, { kind: "fullAck" }],
    conceptLabel: "计算机 408 · TCP Reno 快恢复窗口膨胀与收缩",
    wrongStepIndex: 3,
    wrongClaim: { cwnd: 13, ssthresh: 8, recovery: false },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_3",
    flavour: "Reno",
    initial: { cwnd: 4, ssthresh: 10, recovery: false, credit: 0 },
    events: [{ kind: "ack" }, { kind: "threeDup", flight: 5 }, { kind: "fullAck" }],
    conceptLabel: "计算机 408 · TCP 门限向下取整与下限 2",
    wrongStepIndex: 1,
    wrongClaim: { cwnd: 3, ssthresh: 3, recovery: true },
  }),
  // 4..7: RTO timeout resets cwnd=1 and exits fast recovery
  buildCs408TcpVariant({
    problemId: "cs408_tcp_4",
    flavour: "Reno",
    initial: { cwnd: 8, ssthresh: 16, recovery: false, credit: 0 },
    events: [{ kind: "ack" }, { kind: "timeout", flight: 12 }, { kind: "ack" }],
    conceptLabel: "计算机 408 · TCP 超时重传 RTO 窗口归 1",
    wrongStepIndex: 1,
    wrongClaim: { cwnd: 6, ssthresh: 6, recovery: false },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_5",
    flavour: "Reno",
    initial: { cwnd: 12, ssthresh: 24, recovery: false, credit: 0 },
    events: [{ kind: "timeout", flight: 14 }, { kind: "ack" }, { kind: "ack" }],
    conceptLabel: "计算机 408 · TCP 超时后重入慢开始指数增长",
    wrongStepIndex: 0,
    wrongClaim: { cwnd: 10, ssthresh: 7, recovery: true },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_6",
    flavour: "Reno",
    initial: { cwnd: 6, ssthresh: 16, recovery: false, credit: 0 },
    events: [{ kind: "threeDup", flight: 8 }, { kind: "timeout", flight: 8 }, { kind: "ack" }],
    conceptLabel: "计算机 408 · 快恢复中途发生超时退出恢复",
    wrongStepIndex: 1,
    wrongClaim: { cwnd: 4, ssthresh: 4, recovery: true },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_7",
    flavour: "Reno",
    initial: { cwnd: 4, ssthresh: 12, recovery: false, credit: 0 },
    events: [{ kind: "timeout", flight: 3 }, { kind: "ack" }, { kind: "ack" }],
    conceptLabel: "计算机 408 · ssthresh 最小保底值为 2 且超时窗口归 1",
    wrongStepIndex: 0,
    wrongClaim: { cwnd: 2, ssthresh: 2, recovery: false },
  }),
  // 8..11: NewReno vs Reno partial ACK in fast recovery
  buildCs408TcpVariant({
    problemId: "cs408_tcp_8",
    flavour: "NewReno",
    initial: { cwnd: 10, ssthresh: 20, recovery: false, credit: 0 },
    events: [{ kind: "threeDup", flight: 16 }, { kind: "extraDup" }, { kind: "partialAck", segments: 2 }, { kind: "fullAck" }],
    conceptLabel: "计算机 408 · TCP NewReno 部分确认保持快恢复",
    wrongStepIndex: 2,
    wrongClaim: { cwnd: 8, ssthresh: 8, recovery: false },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_9",
    flavour: "NewReno",
    initial: { cwnd: 12, ssthresh: 24, recovery: false, credit: 0 },
    events: [{ kind: "threeDup", flight: 20 }, { kind: "partialAck", segments: 3 }, { kind: "fullAck" }],
    conceptLabel: "计算机 408 · NewReno 部分确认窗口退让公式",
    wrongStepIndex: 1,
    wrongClaim: { cwnd: 10, ssthresh: 10, recovery: false },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_10",
    flavour: "Reno",
    initial: { cwnd: 10, ssthresh: 20, recovery: false, credit: 0 },
    events: [{ kind: "threeDup", flight: 16 }, { kind: "extraDup" }, { kind: "partialAck", segments: 2 }],
    conceptLabel: "计算机 408 · 经典 Reno 遇到部分确认提前退出恢复",
    wrongStepIndex: 2,
    wrongClaim: { cwnd: 11, ssthresh: 8, recovery: true },
  }),
  buildCs408TcpVariant({
    problemId: "cs408_tcp_11",
    flavour: "NewReno",
    initial: { cwnd: 8, ssthresh: 16, recovery: false, credit: 0 },
    events: [{ kind: "ack" }, { kind: "threeDup", flight: 14 }, { kind: "partialAck", segments: 2 }, { kind: "extraDup" }, { kind: "fullAck" }],
    conceptLabel: "计算机 408 · NewReno 连续丢包全流程追踪",
    wrongStepIndex: 2,
    wrongClaim: { cwnd: 7, ssthresh: 7, recovery: false },
  }),
];

export function resolveCs408TcpById(problemId?: string): Cs408TcpProblemRecord {
  if (problemId) {
    const found = CS408_TCP_ALL.find(item => item.problemId === problemId);
    if (found) return found;
  }
  return CS408_TCP_ALL[0]!;
}

export function pickNextCs408TcpVariant(excludeIds: readonly string[] = []): Cs408TcpProblemRecord {
  const excluded = new Set(excludeIds);
  for (const item of CS408_TCP_ALL) {
    if (!excluded.has(item.problemId)) return item;
  }
  return CS408_TCP_ALL[0]!;
}

export function buildSamplePaperDraft(p: LF1ProblemRecord, ocrSign: "-" | "+" = "-"): SamplePaperDraft {
  const signChar = ocrSign === "+" ? "+" : "−";
  const shownFac2 = p.b === 0
    ? (ocrSign === "+" ? "x" : "(x − 1)")
    : p.b > 0
      ? `(x ${signChar} ${p.b})`
      : `(x ${signChar === "+" ? "−" : "+"} ${Math.abs(p.b)})`;
  const shownReduced = p.b === 0
    ? (ocrSign === "+" ? "x" : "x − 1")
    : p.b > 0
      ? `x ${signChar} ${p.b}`
      : `x ${signChar === "+" ? "−" : "+"} ${Math.abs(p.b)}`;
  const shownVal = ocrSign === "+" ? p.answer : p.b === 0 ? p.a - 1 : p.a - p.b;
  return {
    imageWidth: 500,
    imageHeight: 264,
    imageHash: `sample-sha256-${p.problemId}-${ocrSign === "+" ? "plus" : "minus"}`,
    transformVersion: 1,
    lines: [
      `原式 = (${p.numeratorPretty}) / (${p.denominatorPretty})`,
      `= (${p.fac1Ascii.replace(/-/g, "−")}${shownFac2}) / (${p.denominatorPretty})`,
      `= ${shownReduced}`,
      `代入 x = ${p.a} 得 极限 = ${shownVal}`,
    ],
    suspectToken: {
      id: "tok-sign-2",
      stepIndex: 1,
      currentGlyph: signChar,
      candidates: ["−", "+"],
      bbox: { x0: 468, y0: 318, x1: 544, y1: 418 },
    },
    stepBboxes: [
      { x0: 164, y0: 34, x1: 720, y1: 254 },
      { x0: 160, y0: 292, x1: 736, y1: 572 },
      { x0: 164, y0: 636, x1: 432, y1: 764 },
      { x0: 164, y0: 818, x1: 748, y1: 948 },
    ],
  };
}

export type LF2Kind = "non_zero_lhopital_trap" | "order2_rational_0_over_0";

export type LF2ProblemRecord = Readonly<{
  problemId: string;
  kind: LF2Kind;
  a: number;
  answerRational: string;
  lhopitalTrapRational: string | null;
  numeratorPretty: string;
  denominatorPretty: string;
  numeratorAscii: string;
  denominatorAscii: string;
  sourceAscii: string;
  validStepAscii: string;
  validLHopitalAscii: string | null;
  wrongSampleStepAscii: string;
  wrongSampleLimit: string;
  sampleLines: readonly string[];
  conceptLabel: string;
}>;

function gcdInt(x: number, y: number): number {
  let a = Math.abs(x);
  let b = Math.abs(y);
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1;
}

function formatFraction(num: number, den: number): string {
  if (den < 0) {
    num = -num;
    den = -den;
  }
  const g = gcdInt(num, den);
  const rn = num / g;
  const rd = den / g;
  return rd === 1 ? String(rn) : `${rn}/${rd}`;
}

function formatLinearPretty(coef: number, constant: number): string {
  const xPart = coef === 1 ? "x" : coef === -1 ? "−x" : `${coef < 0 ? "−" : ""}${Math.abs(coef)}x`;
  if (constant === 0) return xPart;
  return `${xPart}${constant > 0 ? " + " : " − "}${Math.abs(constant)}`;
}

function buildLF2Catalog(use: "practice" | "example" = "practice"): readonly LF2ProblemRecord[] {
  const records: LF2ProblemRecord[] = [];
  const prefix = use === "example" ? "example_" : "";
  // 24 Non-0/0 L'Hopital Trap variants (lf2_trap_0..23):
  // Classic trap: denominator & numerator are non-zero at x -> a, so L'Hopital gives WRONG value N'(a)/D'(a)!
  const trapSpecs: readonly [number, number, number, number, number][] = use === "example" ? [
    [1, 2, 1, 2, 5], [0, 1, 2, 1, 7],
  ] : [
    [0, 2, 1, 1, 2],   // (2x + 1)/(x + 2) at x->0: true 1/2, illegal L'Hopital 2
    [0, 3, 2, 1, 4],   // (3x + 2)/(x + 4) at x->0: true 1/2, illegal L'Hopital 3
    [1, 3, 1, 2, 1],   // (3x + 1)/(2x + 1) at x->1: true 4/3, illegal L'Hopital 3/2
    [2, 5, -1, 2, 3],  // (5x - 1)/(2x + 3) at x->2: true 9/7, illegal L'Hopital 5/2
    [-1, 4, 5, 2, 5],  // (4x + 5)/(2x + 5) at x->-1: true 1/3, illegal L'Hopital 2
    [0, 4, 3, 2, 5],
    [1, 2, 5, 1, 2],
    [2, 3, 2, 1, 1],
    [-2, 3, 7, 1, 4],
    [3, 2, -1, 1, 2],
    [0, 5, 2, 2, 3],
    [1, 4, -1, 3, 2],
    [2, 4, 1, 3, -1],
    [-1, 5, 6, 3, 5],
    [3, 4, -5, 2, 1],
    [0, 3, 5, 2, 7],
    [1, 5, 2, 2, 5],
    [-2, 5, 11, 2, 7],
    [2, 2, 5, 3, 1],
    [3, 5, -4, 3, 2],
    [-1, 3, 5, 2, 7],
    [0, 5, 3, 3, 4],
    [1, 3, 4, 4, 1],
    [2, 5, 1, 4, -1],
  ];
  trapSpecs.forEach(([a, c1, c0, d1, d0], idx) => {
    const numVal = c1 * a + c0;
    const denVal = d1 * a + d0;
    const answerRational = formatFraction(numVal, denVal);
    const trapRational = formatFraction(c1, d1);
    const numPretty = formatLinearPretty(c1, c0);
    const denPretty = formatLinearPretty(d1, d0);
    const numAscii = `(${c1})*x + (${c0})`;
    const denAscii = `(${d1})*x + (${d0})`;
    const sourceAscii = `(${numAscii})/(${denAscii})`;
    const wrongStep = `${c1}/${d1}`;
    records.push({
      problemId: `${prefix}lf2_trap_${idx}`,
      kind: "non_zero_lhopital_trap",
      a,
      answerRational,
      lhopitalTrapRational: trapRational,
      numeratorPretty: numPretty,
      denominatorPretty: denPretty,
      numeratorAscii: numAscii,
      denominatorAscii: denAscii,
      sourceAscii,
      validStepAscii: sourceAscii,
      validLHopitalAscii: null,
      wrongSampleStepAscii: wrongStep,
      wrongSampleLimit: trapRational,
      sampleLines: [
        `原式 = (${numPretty}) / (${denPretty})`,
        `= (${c1}) / (${d1})`,
        `直接上下求导得 极限 = ${trapRational}`,
      ],
      conceptLabel: "高等数学 · 非 0/0 型洛必达误用陷阱",
    });
  });

  // 24 Order-2 0/0 Rational Variants (lf2_order2_0..23):
  // ((x - a)(x + b)) / ((x - a)(x + d)) where a+d != 0, b != d, a+b != 0
  // Accepts BOTH factoring ((x+b)/(x+d)) AND valid L'Hopital ((2x+b-a)/(2x+d-a))!
  const order2Specs: readonly [number, number, number][] = use === "example" ? [
    [2, 1, 5], [1, 3, 6],
  ] : [
    [2, 3, 1],   // (x^2 + x - 6)/(x^2 - x - 2) at x->2: 5/3
    [1, 4, 2],   // (x^2 + 3x - 4)/(x^2 + x - 2) at x->1: 5/3
    [3, 1, 2],   // (x^2 - 2x - 3)/(x^2 - x - 6) at x->3: 4/5
    [-1, 4, 3],  // (x^2 + 5x + 4)/(x^2 + 4x + 3) at x->-1: 3/2
    [2, 5, -1],  // 7/1 = 7
    [1, 3, -3],  // 4/-2 = -2
    [3, -1, 1],  // 2/4 = 1/2
    [-2, 5, 3],  // 3/1 = 3
    [2, 1, 3],   // 3/5
    [4, -1, 1],  // 3/5
    [1, 5, 1],   // 6/2 = 3
    [-1, 5, 2],  // 4/1 = 4
    [2, 4, 1],   // 6/3 = 2
    [3, 2, -1],  // 5/2
    [-2, 4, 5],  // 2/3
    [1, 2, 4],   // 3/5
    [2, -1, 2],  // 1/4
    [3, 4, 2],   // 7/5
    [-1, 3, 4],  // 2/3
    [4, 1, -2],  // 5/2
    [2, 3, 4],   // 5/6
    [1, -3, 2],  // -2/3
    [3, -2, 1],  // 1/4
    [-2, 3, 4],  // 1/2
  ];
  order2Specs.forEach(([a, b, d], idx) => {
    const nc1 = b - a;
    const nc0 = -a * b;
    const dc1 = d - a;
    const dc0 = -a * d;
    const numPretty = `x²${formatSignedTerm(nc1, "x")}${formatSignedTerm(nc0, "")}`;
    const denPretty = `x²${formatSignedTerm(dc1, "x")}${formatSignedTerm(dc0, "")}`;
    const numAscii = `x^2 + (${nc1})*x + (${nc0})`;
    const denAscii = `x^2 + (${dc1})*x + (${dc0})`;
    const sourceAscii = `(${numAscii})/(${denAscii})`;
    const validStepAscii = `(x + (${b}))/(x + (${d}))`;
    const validLHopitalAscii = `(2*x + (${nc1}))/(2*x + (${dc1}))`;
    const wrongNumDerivAscii = `2*x + (${-nc1 || 1})`;
    const wrongSampleStepAscii = `(${wrongNumDerivAscii})/(2*x + (${dc1}))`;
    const wrongNumVal = 2 * a + (-nc1 || 1);
    const wrongDenVal = 2 * a + dc1;
    const wrongLimit = wrongDenVal !== 0 ? formatFraction(wrongNumVal, wrongDenVal) : "1";
    const answerRational = formatFraction(a + b, a + d);
    records.push({
      problemId: `${prefix}lf2_order2_${idx}`,
      kind: "order2_rational_0_over_0",
      a,
      answerRational,
      lhopitalTrapRational: null,
      numeratorPretty: numPretty,
      denominatorPretty: denPretty,
      numeratorAscii: numAscii,
      denominatorAscii: denAscii,
      sourceAscii,
      validStepAscii,
      validLHopitalAscii,
      wrongSampleStepAscii,
      wrongSampleLimit: wrongLimit,
      sampleLines: [
        `原式 = (${numPretty}) / (${denPretty})`,
        `= (2x${formatSignedTerm(-nc1 || 1, "")}) / (2x${formatSignedTerm(dc1, "")})`,
        `代入 x = ${a} 得 极限 = ${wrongLimit}`,
      ],
      conceptLabel: "高等数学 · 二次分式 0/0 极限（因式分解 / 洛必达）",
    });
  });
  return records;
}

export const LF2_ALL_PROBLEMS: readonly LF2ProblemRecord[] = buildLF2Catalog();
const LF2_EXAMPLES = buildLF2Catalog("example");

export function resolveLF2ById(problemId?: string): LF2ProblemRecord {
  if (problemId) {
    const found = LF2_ALL_PROBLEMS.find(item => item.problemId === problemId);
    if (found) return found;
  }
  return LF2_ALL_PROBLEMS[0]!;
}

export function pickNextLF2Variant(excludeIds: readonly string[] = []): LF2ProblemRecord {
  const excluded = new Set(excludeIds);
  // Interleave trap & order2 so student practices both non-0/0 L'Hopital judgment and 0/0 multi-method solving
  const interleaved: LF2ProblemRecord[] = [];
  for (let i = 0; i < 24; i++) {
    interleaved.push(LF2_ALL_PROBLEMS[i]!, LF2_ALL_PROBLEMS[24 + i]!);
  }
  for (const item of interleaved) {
    if (!excluded.has(item.problemId)) return item;
  }
  return LF2_ALL_PROBLEMS[0]!;
}

export function buildDistinctLF2Sibling(base: LF2ProblemRecord): LF2ProblemRecord {
  return workedExample(LF2_EXAMPLES,
    item =>
      item.kind === base.kind &&
      item.a !== base.a &&
      item.answerRational !== base.answerRational,
  );
}

export function buildLF2SamplePaperDraft(p: LF2ProblemRecord): SamplePaperDraft {
  return {
    imageWidth: 500,
    imageHeight: 264,
    imageHash: `sample-sha256-${p.problemId}`,
    transformVersion: 1,
    lines: p.sampleLines,
    suspectToken: {
      id: "tok-lf2-2",
      stepIndex: 1,
      currentGlyph: "−",
      candidates: ["−", "+"],
      bbox: { x0: 420, y0: 340, x1: 520, y1: 450 },
    },
    stepBboxes: [
      { x0: 164, y0: 36, x1: 760, y1: 270 },
      { x0: 160, y0: 320, x1: 720, y1: 600 },
      { x0: 164, y0: 660, x1: 760, y1: 860 },
    ],
  };
}

export type LF3ProblemRecord = Readonly<{
  problemId: string;
  /** Approach point a where k*a + b = c^2 (so sqrt(k*x + b) - c = 0 at x = a). */
  a: number;
  /** Linear coefficient k inside sqrt(k*x + b), k in {1, 2, 3}. */
  k: number;
  /** Constant b inside sqrt(k*x + b), b = c^2 - k*a. */
  b: number;
  /** Positive integer c > 0. */
  c: number;
  /** Denominator multiplier m in {1, 2} for m*(x - a). */
  m: number;
  /** Exact reduced rational limit k / (2 * m * c). */
  answerRational: string;
  radicandPretty: string;
  radicandAscii: string;
  numeratorPretty: string;
  denominatorPretty: string;
  sourceAscii: string;
  conjugateStepAscii: string;
  reducedStepAscii: string;
  wrongForgotDenConjugateAscii: string;
  wrongForgotDenLimit: string;
  sampleLines: readonly string[];
  conceptLabel: string;
}>;

function buildLF3Catalog(use: "practice" | "example" = "practice"): readonly LF3ProblemRecord[] {
  // 36 parameterized radical rationalization 0/0 limits: lim(x->a) (sqrt(k*x + b) - c) / (m*(x - a))
  // Guaranteed: k*a + b = c^2, c in {1,2,3,4}, k in {1,2,3}, m in {1,2}, exact limit = k/(2*m*c)
  const specs: readonly [number, number, number, number][] = use === "example" ? [
    [1, 1, 4, 2], [-2, 3, 4, 2],
  ] : [
    // [a, k, c, m]
    [0, 1, 2, 1],  // (sqrt(x+4) - 2)/x -> 1/4 (classic textbook benchmark)
    [0, 2, 2, 1],  // (sqrt(2x+4) - 2)/x -> 1/2 (tests k=2 retention)
    [0, 1, 1, 1],  // (sqrt(x+1) - 1)/x -> 1/2
    [0, 3, 3, 1],  // (sqrt(3x+9) - 3)/x -> 1/2
    [1, 1, 2, 1],  // (sqrt(x+3) - 2)/(x-1) -> 1/4
    [1, 2, 2, 1],  // (sqrt(2x+2) - 2)/(x-1) -> 1/2
    [2, 1, 3, 1],  // (sqrt(x+7) - 3)/(x-2) -> 1/6
    [2, 3, 3, 1],  // (sqrt(3x+3) - 3)/(x-2) -> 1/2
    [3, 1, 2, 1],  // (sqrt(x+1) - 2)/(x-3) -> 1/4
    [4, 1, 3, 1],  // (sqrt(x+5) - 3)/(x-4) -> 1/6
    [-1, 1, 2, 1], // (sqrt(x+5) - 2)/(x+1) -> 1/4
    [-2, 1, 3, 1], // (sqrt(x+11) - 3)/(x+2) -> 1/6
    [0, 1, 3, 1],  // (sqrt(x+9) - 3)/x -> 1/6
    [0, 2, 3, 1],  // (sqrt(2x+9) - 3)/x -> 1/3
    [0, 1, 4, 1],  // (sqrt(x+16) - 4)/x -> 1/8
    [0, 3, 2, 1],  // (sqrt(3x+4) - 2)/x -> 3/4
    [1, 3, 2, 1],  // (sqrt(3x+1) - 2)/(x-1) -> 3/4
    [1, 1, 3, 1],  // (sqrt(x+8) - 3)/(x-1) -> 1/6
    [2, 2, 2, 1],  // (sqrt(2x) - 2)/(x-2) -> 1/2
    [3, 2, 3, 1],  // (sqrt(2x+3) - 3)/(x-3) -> 1/3
    [-1, 2, 2, 1], // (sqrt(2x+6) - 2)/(x+1) -> 1/2
    [-2, 2, 3, 1], // (sqrt(2x+13) - 3)/(x+2) -> 1/3
    [-3, 1, 2, 1], // (sqrt(x+7) - 2)/(x+3) -> 1/4
    [5, 1, 3, 1],  // (sqrt(x+4) - 3)/(x-5) -> 1/6
    // m = 2 denominator scale variants (12 more = 36 total)
    [0, 1, 2, 2],  // (sqrt(x+4) - 2)/(2x) -> 1/8
    [0, 3, 2, 2],  // (sqrt(3x+4) - 2)/(2x) -> 3/8
    [0, 1, 1, 2],  // (sqrt(x+1) - 1)/(2x) -> 1/4
    [0, 3, 3, 2],  // (sqrt(3x+9) - 3)/(2x) -> 1/4
    [1, 1, 2, 2],  // (sqrt(x+3) - 2)/(2(x-1)) -> 1/8
    [1, 3, 3, 2],  // (sqrt(3x+6) - 3)/(2(x-1)) -> 1/4
    [2, 1, 2, 2],  // (sqrt(x+2) - 2)/(2(x-2)) -> 1/8
    [2, 3, 3, 2],  // (sqrt(3x+3) - 3)/(2(x-2)) -> 1/4
    [3, 1, 3, 2],  // (sqrt(x+6) - 3)/(2(x-3)) -> 1/12
    [-1, 1, 2, 2], // (sqrt(x+5) - 2)/(2(x+1)) -> 1/8
    [-1, 3, 2, 2], // (sqrt(3x+7) - 2)/(2(x+1)) -> 3/8
    [-2, 1, 2, 2], // (sqrt(x+6) - 2)/(2(x+2)) -> 1/8
  ];
  return specs.map(([a, k, c, m], idx) => {
    const b = c * c - k * a;
    const radicandPretty = formatLinearPretty(k, b);
    const radicandAscii = b === 0 ? `(${k})*x` : `(${k})*x + (${b})`;
    const numeratorPretty = `√(${radicandPretty}) − ${c}`;
    const linearFactorPretty = a === 0 ? "x" : a > 0 ? `x − ${a}` : `x + ${Math.abs(a)}`;
    const denominatorPretty =
      m === 1
        ? linearFactorPretty
        : a === 0
          ? `${m}x`
          : `${m}(${linearFactorPretty})`;
    const linearFactorAscii = a === 0 ? "x" : `(x - (${a}))`;
    const denAscii = m === 1 ? linearFactorAscii : `(${m})*${linearFactorAscii}`;
    const sourceAscii = `(sqrt(${radicandAscii}) - ${c})/(${denAscii})`;
    const conjPretty = `√(${radicandPretty}) + ${c}`;
    const conjugateStepAscii = `((${k})*${linearFactorAscii})/((${denAscii})*(sqrt(${radicandAscii}) + ${c}))`;
    const reducedStepAscii = `(${k})/((${m})*(sqrt(${radicandAscii}) + ${c}))`;
    const wrongForgotDenConjugateAscii = `((${k})*${linearFactorAscii})/(${denAscii})`;
    const wrongForgotDenLimit = formatFraction(k, m);
    const answerRational = formatFraction(k, 2 * m * c);
    return {
      problemId: `${use === "example" ? "example_" : ""}lf3_rad_${idx}`,
      a,
      k,
      b,
      c,
      m,
      answerRational,
      radicandPretty,
      radicandAscii,
      numeratorPretty,
      denominatorPretty,
      sourceAscii,
      conjugateStepAscii,
      reducedStepAscii,
      wrongForgotDenConjugateAscii,
      wrongForgotDenLimit,
      sampleLines: [
        `原式 = (${numeratorPretty}) / (${denominatorPretty})`,
        `= (${k === 1 ? linearFactorPretty : `${k}(${linearFactorPretty})`}) / (${denominatorPretty})`,
        `约分得 极限 = ${wrongForgotDenLimit}`,
      ],
      conceptLabel: `高等数学 · 根式有理化 0/0 极限（共轭 ${conjPretty}）`,
    };
  });
}

export const LF3_ALL_PROBLEMS: readonly LF3ProblemRecord[] = buildLF3Catalog();
const LF3_EXAMPLES = buildLF3Catalog("example");

export function resolveLF3ById(problemId?: string): LF3ProblemRecord {
  if (problemId) {
    const found = LF3_ALL_PROBLEMS.find(item => item.problemId === problemId);
    if (found) return found;
  }
  return LF3_ALL_PROBLEMS[0]!;
}

export function pickNextLF3Variant(excludeIds: readonly string[] = []): LF3ProblemRecord {
  const excluded = new Set(excludeIds);
  for (const item of LF3_ALL_PROBLEMS) {
    if (!excluded.has(item.problemId)) return item;
  }
  return LF3_ALL_PROBLEMS[0]!;
}

export function buildDistinctLF3Sibling(base: LF3ProblemRecord): LF3ProblemRecord {
  return workedExample(LF3_EXAMPLES,
    item =>
      item.a !== base.a &&
      item.answerRational !== base.answerRational,
  );
}

export function buildLF3SamplePaperDraft(p: LF3ProblemRecord): SamplePaperDraft {
  return {
    imageWidth: 500,
    imageHeight: 264,
    imageHash: `sample-sha256-${p.problemId}`,
    transformVersion: 1,
    lines: p.sampleLines,
    suspectToken: {
      id: "tok-lf3-2",
      stepIndex: 1,
      currentGlyph: "−",
      candidates: ["−", "+"],
      bbox: { x0: 410, y0: 340, x1: 520, y1: 450 },
    },
    stepBboxes: [
      { x0: 164, y0: 36, x1: 760, y1: 270 },
      { x0: 160, y0: 320, x1: 720, y1: 600 },
      { x0: 164, y0: 660, x1: 760, y1: 860 },
    ],
  };
}

/** Build zero-answer ProblemEnvelope (strips final answer, factored form & concept tags). */
export function buildZeroAnswerEnvelope(
  subject: WorkbenchSubject,
  problemId: string,
  sessionToken: string,
  verifiedByRules = true,
  capturedPromptText?: string,
): ProblemEnvelope {
  if (capturedPromptText) {
    return {
      problemId,
      subject,
      blindDomainLabel: "外部粘贴题目（暂未收录规则库）",
      leadText: "已原样载入你粘贴的题目；目前由 AI 辅助解析，还没经过规则核对，做完只记 ○：",
      verifiedByRules: false,
      verificationScopeDetail: "这道外部粘贴题尚未收录进确定性规则库，暂由 AI 解析辅助，做完仅记 ○ 以保护 ● 含金量",
      capturedPromptText,
      sessionToken,
    };
  }
  if (subject === "cs408_tcp") {
    const tcp = resolveCs408TcpById(problemId);
    return {
      problemId: tcp.problemId,
      subject: "cs408_tcp",
      blindDomainLabel: "计算机 408 · 传输层拥塞控制轨迹（交卷后显示细分类）",
      leadText: `根据下方 TCP ${tcp.flavour} 事件序列，填写每一步后的拥塞窗口 cwnd、门限 ssthresh 与快恢复状态：`,
      verifiedByRules,
      verificationScopeDetail: verifiedByRules
        ? "这道题的每步 TCP 拥塞窗口与门限转移都经过规则核对"
        : "目前由 AI 辅助解析，还没经过规则核对，做完先记 ○，建议对照教材核实",
      cs408TcpPrompt: {
        flavour: tcp.flavour,
        premiseLine: tcp.premiseLine,
        sequenceSummary: tcp.sequenceSummary,
        initialCwnd: tcp.initial.cwnd,
        initialSsthresh: tcp.initial.ssthresh,
        rows: tcp.rows,
      },
      sessionToken,
    };
  }
  if (subject === "cs408_pages") {
    const pages = resolveCs408PagesById(problemId);
    return {
      problemId: pages.problemId,
      subject: "cs408_pages",
      blindDomainLabel: "计算机 408 · 虚存访存轨迹（交卷后显示细分类）",
      leadText: "根据下方操作序列，填写每一步的访存结果（mapped / unmapped / walk / hit / fault）：",
      verifiedByRules,
      verificationScopeDetail: verifiedByRules
        ? "这道题的每步页表与快表状态转移都经过规则核对"
        : "目前由 AI 辅助解析，还没经过规则核对，做完先记 ○，建议对照教材核实",
      cs408Prompt: {
        premiseLine: pages.premiseLine,
        sequenceSummary: pages.sequenceSummary,
        rows: pages.rows,
      },
      sessionToken,
    };
  }
  if (subject === "math_lf3") {
    const p3 = resolveLF3ById(problemId);
    return {
      problemId: p3.problemId,
      subject: "math_lf3",
      blindDomainLabel: "高等数学 · 极限",
      leadText: "求下列极限，写出化简或有理化步骤与结果（支持分数如 1/4）：",
      verifiedByRules,
      verificationScopeDetail: verifiedByRules
        ? "这道题的每步有理化变形与结果都经过规则核对"
        : "目前由 AI 辅助解析，还没经过规则核对，做完先记 ○，建议对照教材核实",
      mathPrompt: {
        approachPoint: p3.a,
        numeratorPretty: p3.numeratorPretty,
        denominatorPretty: p3.denominatorPretty,
        sourceAscii: p3.sourceAscii,
        samplePaperDraft: buildLF3SamplePaperDraft(p3),
      },
      sessionToken,
    };
  }
  if (subject === "math_lf2") {
    const p = resolveLF2ById(problemId);
    return {
      problemId: p.problemId,
      subject: "math_lf2",
      blindDomainLabel: "高等数学 · 极限",
      leadText: "求下列极限，写出化简或推导步骤与结果（支持分数如 1/2）：",
      verifiedByRules,
      verificationScopeDetail: verifiedByRules
        ? "这道题的每步推导与结果都经过规则核对"
        : "目前由 AI 辅助解析，还没经过规则核对，做完先记 ○，建议对照教材核实",
      mathPrompt: {
        approachPoint: p.a,
        numeratorPretty: p.numeratorPretty,
        denominatorPretty: p.denominatorPretty,
        sourceAscii: p.sourceAscii,
        samplePaperDraft: buildLF2SamplePaperDraft(p),
      },
      sessionToken,
    };
  }
  const p = resolveLF1ById(problemId);
  return {
    problemId: p.problemId,
    subject: "math_lf1",
    blindDomainLabel: "高等数学 · 极限",
    leadText: "求下列极限，写出化简步骤与结果：",
    verifiedByRules,
    verificationScopeDetail: verifiedByRules
      ? "这道题的每步推导与结果都经过规则核对"
      : "目前由 AI 辅助解析，还没经过规则核对，做完先记 ○，建议对照教材核实",
    mathPrompt: {
      approachPoint: p.a,
      numeratorPretty: p.numeratorPretty,
      denominatorPretty: p.denominatorPretty,
      sourceAscii: p.sourceAscii,
      samplePaperDraft: buildSamplePaperDraft(p, "-"),
    },
    sessionToken,
  };
}
