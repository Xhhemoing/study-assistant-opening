/**
 * V23.2 G3 — Deterministic Seeded Structural-Variant Families & Exact TS Oracles
 *
 * Covers 6 core考研 Mathematics (Calculus) & CS 408 misconception families with:
 *   - Pure deterministic byte-hash PRNG (zero `Math.random`, zero ambient clock)
 *   - Exact BigInt rational arithmetic & pointer/semaphore/bitfield state interpreters
 *   - Explicit structural-DOF decision axes so constant-scaling never masquerades as E2 transfer
 */

export type VariantFamily =
  | "lhopital"
  | "substitution"
  | "improper"
  | "page_bits"
  | "list_unlink"
  | "pv";

export type Rat = Readonly<{ n: string; d: string }>;

export type StructuralIdentity = Readonly<{
  skillId: string;
  exactContentHash: string;
  /** Canonical structural shape excluding numeric constants, variable names, or item IDs. */
  shapeKey: string;
  /** Required semantic decision checkpoints (at least one must differ from baseline for E2). */
  decisions: readonly string[];
}>;

export type PublicPromptBlock =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "math"; latex: string }>
  | Readonly<{ kind: "table"; headers: readonly string[]; rows: readonly (readonly string[])[] }>;

export type PublicAnswerInputSpec =
  | Readonly<{ kind: "rational_or_tag"; allowedTags: readonly string[]; placeholder: string }>
  | Readonly<{ kind: "hex_or_fault"; faultToken: "PAGE_FAULT"; placeholder: string }>
  | Readonly<{ kind: "statement_seq"; allowedOps: readonly string[] }>
  | Readonly<{ kind: "pv_state"; fields: readonly ["semValue", "blockedIds", "completedIds"] }>;

export type OracleOutcome =
  | Readonly<{ outcome: "correct" }>
  | Readonly<{ outcome: "incorrect"; failedCheck: string }>
  | Readonly<{ outcome: "unverified"; reason: "unsupported" | "ambiguous" }>;

export type VariantParamsMap = {
  lhopital: Readonly<{
    branch: "zero_zero_valid" | "finite_nonzero_den_trap" | "oscillating_derivative_trap";
    numScale: number;
    denConst: number;
  }>;
  substitution: Readonly<{
    branch: "cross_origin_split" | "positive_single_branch";
    lo: number;
    hi: number;
    kernelPower: 0 | 1;
  }>;
  improper: Readonly<{
    branch: "interior_pole_divergent" | "endpoint_sqrt_convergent" | "endpoint_hyperbolic_divergent";
    pole: number;
    spanLeft: number;
    spanRight: number;
  }>;
  page_bits: Readonly<{
    branch: "single_level_hit" | "two_level_hit" | "page_fault_trap";
    vaUnsigned32: number;
    pfn: number;
    decoySwappedIdxPfn?: number;
    pdePresent?: boolean;
    present: boolean;
  }>;
  list_unlink: Readonly<{
    branch: "unlink_middle_keep_tail" | "unlink_head";
    nodes: readonly ["A", "B", "C"];
    target: "A" | "B";
  }>;
  pv: Readonly<{
    branch: "zero_init_direct_handoff" | "positive_init_passthrough";
    initialPermits: 0 | 1;
    schedule: readonly Readonly<{ pid: "P1" | "P2"; op: "P" | "V" }>[];
  }>;
};

export type StoredVariantRecord = {
  [F in VariantFamily]: Readonly<{
    family: F;
    skillId: string;
    instance: VariantParamsMap[F];
    identity: StructuralIdentity;
    promptBlocks: readonly PublicPromptBlock[];
    inputSpec: PublicAnswerInputSpec;
    generatorVersion: "sv1";
    oracleVersion: "sv1";
  }>;
}[VariantFamily];

function gcdBig(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function makeRat(num: bigint | number, den: bigint | number = 1n): Rat {
  let n = BigInt(num);
  let d = BigInt(den);
  if (d === 0n) throw new RangeError("Rational denominator cannot be zero");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcdBig(n, d);
  return { n: (n / g).toString(), d: (d / g).toString() };
}

export function parseRatString(raw: string): Rat | null {
  const s = raw.trim();
  const m = /^([+-]?\d+)(?:\s*\/\s*([+-]?\d+))?$/.exec(s);
  if (!m) return null;
  const den = m[2] !== undefined ? BigInt(m[2]) : 1n;
  if (den === 0n) return null;
  return makeRat(BigInt(m[1]!), den);
}

export function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function pickInt(seedMaterial: string, salt: string, min: number, maxInclusive: number): number {
  const hex = fnv1aHex(`${seedMaterial}::${salt}`);
  const val = Number.parseInt(hex.slice(0, 8), 16) >>> 0;
  return min + (val % (maxInclusive - min + 1));
}

export function buildFamilyVariantCandidate(input: {
  family: VariantFamily;
  skillId: string;
  seedHex: string;
  variantSlot: number;
}): StoredVariantRecord {
  const key = `sv1:${input.family}:${input.seedHex}:${input.variantSlot}`;
  switch (input.family) {
    case "lhopital": {
      const branches = ["zero_zero_valid", "finite_nonzero_den_trap", "oscillating_derivative_trap"] as const;
      const branch = branches[pickInt(key, "br", 0, branches.length - 1)]!;
      const numScale = pickInt(key, "ns", 2, 7);
      const denConst = pickInt(key, "dc", 2, 6);
      const latex = branch === "zero_zero_valid"
        ? `\\lim_{x \\to 0} \\frac{\\sin(${numScale}x)}{${denConst}x}`
        : branch === "finite_nonzero_den_trap"
          ? `\\lim_{x \\to 0} \\frac{${numScale}x}{${denConst} + x}`
          : `\\lim_{x \\to +\\infty} \\frac{${numScale}x + \\sin x}{${denConst}x}`;
      return {
        family: "lhopital",
        skillId: input.skillId,
        instance: { branch, numScale, denConst },
        identity: {
          skillId: input.skillId,
          exactContentHash: fnv1aHex(`lhopital:${branch}:${numScale}:${denConst}`),
          shapeKey: `lhopital:${branch}`,
          decisions: [
            `check_indeterminate_form:${branch === "zero_zero_valid" ? "0_over_0" : "non_0_over_0"}`,
            `derivative_limit_requirement:${branch}`,
          ],
        },
        promptBlocks: [
          { kind: "text", text: "判断洛必达法则适用前提并求下列极限精确有理值（不可适用时严禁强套导数比）：" },
          { kind: "math", latex },
        ],
        inputSpec: { kind: "rational_or_tag", allowedTags: ["DIVERGENT"], placeholder: "输入分数如 3/2 或整数 0" },
        generatorVersion: "sv1",
        oracleVersion: "sv1",
      };
    }
    case "substitution": {
      const branch = pickInt(key, "br", 0, 1) === 0 ? "cross_origin_split" : "positive_single_branch";
      const a = pickInt(key, "a", 1, 4);
      const b = pickInt(key, "b", a + 1, a + 4);
      const lo = branch === "cross_origin_split" ? -a : a;
      const hi = b;
      const kernelPower = (pickInt(key, "kp", 0, 1) as 0 | 1);
      const phiLatex = kernelPower === 0 ? "1" : "x^2";
      return {
        family: "substitution",
        skillId: input.skillId,
        instance: { branch, lo, hi, kernelPower },
        identity: {
          skillId: input.skillId,
          exactContentHash: fnv1aHex(`sub:${branch}:${lo}:${hi}:${kernelPower}`),
          shapeKey: `substitution:${branch}:p${kernelPower}`,
          decisions: [
            `monotonic_interval_split:${branch}`,
            "jacobian_abs_2x_bounds_remap",
          ],
        },
        promptBlocks: [
          { kind: "text", text: "令 u = x^2，注意单调区间拆分与上下限同步变换，求定积分精确值：" },
          { kind: "math", latex: `\\int_{${lo}}^{${hi}} |2x| \\cdot (${phiLatex})\\,dx` },
        ],
        inputSpec: { kind: "rational_or_tag", allowedTags: [], placeholder: "输入有理数如 13 或 65/2" },
        generatorVersion: "sv1",
        oracleVersion: "sv1",
      };
    }
    case "improper": {
      const branches = ["interior_pole_divergent", "endpoint_sqrt_convergent", "endpoint_hyperbolic_divergent"] as const;
      const branch = branches[pickInt(key, "br", 0, branches.length - 1)]!;
      const pole = pickInt(key, "p", -2, 2);
      const sq = pickInt(key, "sq", 1, 3);
      const spanLeft = sq * sq;
      const spanRight = (sq + 1) * (sq + 1);
      const latex = branch === "interior_pole_divergent"
        ? `\\int_{${pole - spanLeft}}^{${pole + spanLeft}} \\frac{1}{x - (${pole})}\\,dx`
        : branch === "endpoint_sqrt_convergent"
          ? `\\int_{${pole}}^{${pole + spanRight}} \\frac{1}{\\sqrt{x - (${pole})}}\\,dx`
          : `\\int_{${pole}}^{${pole + spanRight}} \\frac{1}{(x - (${pole}))^2}\\,dx`;
      return {
        family: "improper",
        skillId: input.skillId,
        instance: { branch, pole, spanLeft, spanRight },
        identity: {
          skillId: input.skillId,
          exactContentHash: fnv1aHex(`imp:${branch}:${pole}:${spanLeft}:${spanRight}`),
          shapeKey: `improper:${branch}`,
          decisions: [`singularity_location:${branch}`, "independent_one_sided_convergence"],
        },
        promptBlocks: [
          { kind: "text", text: "判定反常积分敛散性；若收敛给出精确值，若发散输入 DIVERGENT（严禁以柯西主值代替敛散定义）：" },
          { kind: "math", latex },
        ],
        inputSpec: { kind: "rational_or_tag", allowedTags: ["DIVERGENT"], placeholder: "输入数值或 DIVERGENT" },
        generatorVersion: "sv1",
        oracleVersion: "sv1",
      };
    }
    case "page_bits": {
      const branches = ["single_level_hit", "two_level_hit", "page_fault_trap"] as const;
      const branch = branches[pickInt(key, "br", 0, branches.length - 1)]!;
      const pdx10 = pickInt(key, "pdx", 0x041, 0x1fe);
      let ptx10 = pickInt(key, "ptx", 0x201, 0x3ee);
      if (ptx10 === pdx10) ptx10 += 1;
      const offset12 = pickInt(key, "off", 0x104, 0xef8);
      const vaBig = (BigInt(pdx10) << 22n) | (BigInt(ptx10) << 12n) | BigInt(offset12);
      const pfn = pickInt(key, "pfn", 0x0041, 0x01fe);
      const decoyPfn = pfn + 0x111;
      const present = branch !== "page_fault_trap";
      const vaHex = `0x${vaBig.toString(16).toUpperCase().padStart(8, "0")}`;
      const pfnHex = `0x${pfn.toString(16).toUpperCase().padStart(5, "0")}`;
      const decoyHex = `0x${decoyPfn.toString(16).toUpperCase().padStart(5, "0")}`;
      const blocks: PublicPromptBlock[] = branch === "two_level_hit"
        ? [
            { kind: "text", text: `32 位系统采用两级页表 [31..22 | 21..12 | 11..0]（4KB 页），逻辑地址 ${vaHex}，请按 PDE->PTE 两级索引查表求物理地址或 PAGE_FAULT：` },
            {
              kind: "table",
              headers: ["Level", "Index(Hex)", "Target/PFN", "P"],
              rows: [
                ["PDE", `0x${pdx10.toString(16).toUpperCase()}`, "PT_A", "1"],
                ["PDE", `0x${ptx10.toString(16).toUpperCase()}`, "PT_B", "1"],
                ["PT_A.PTE", `0x${ptx10.toString(16).toUpperCase()}`, pfnHex, present ? "1" : "0"],
                ["PT_B.PTE", `0x${pdx10.toString(16).toUpperCase()}`, decoyHex, "1"],
              ],
            },
          ]
        : [
            { kind: "text", text: `32 位系统采用单级页表 [31..12 | 11..0]（4KB 页），逻辑地址 ${vaHex} 对应页表项 PFN=${pfnHex}, P=${present ? 1 : 0}。求物理地址十六进制或 PAGE_FAULT：` },
          ];
      return {
        family: "page_bits",
        skillId: input.skillId,
        instance: {
          branch,
          vaUnsigned32: Number(vaBig),
          pfn,
          ...(branch === "two_level_hit" ? { decoySwappedIdxPfn: decoyPfn, pdePresent: true } : {}),
          present,
        },
        identity: {
          skillId: input.skillId,
          exactContentHash: fnv1aHex(`pg:${branch}:${vaHex}:${pfnHex}:${present}`),
          shapeKey: `page_bits:${branch}`,
          decisions: [`page_walk_topology:${branch}`, `pte_present_gate:${present}`],
        },
        promptBlocks: blocks,
        inputSpec: { kind: "hex_or_fault", faultToken: "PAGE_FAULT", placeholder: "0x... 或 PAGE_FAULT" },
        generatorVersion: "sv1",
        oracleVersion: "sv1",
      };
    }
    case "list_unlink": {
      const branch = pickInt(key, "br", 0, 1) === 0 ? "unlink_middle_keep_tail" : "unlink_head";
      const target = branch === "unlink_head" ? "A" : "B";
      return {
        family: "list_unlink",
        skillId: input.skillId,
        instance: { branch, nodes: ["A", "B", "C"], target },
        identity: {
          skillId: input.skillId,
          exactContentHash: fnv1aHex(`list:${branch}:${target}`),
          shapeKey: `list_unlink:${branch}`,
          decisions: [`pointer_mutation_order:${branch}`, "preserve_reachable_tail"],
        },
        promptBlocks: [
          {
            kind: "text",
            text: branch === "unlink_middle_keep_tail"
              ? "单链表 head -> A -> B -> C -> null（已知 p 指向 A）。给出删除节点 B 且将 B.next 清空、同时不丢失后继 C 的指针赋值序列："
              : "单链表 head -> A -> B -> C -> null。给出删除头节点 A、更新 head 指向 B 且将原头节点 next 清空的指针赋值序列：",
          },
        ],
        inputSpec: {
          kind: "statement_seq",
          allowedOps: ["q = p.next", "q = head", "p.next = q.next", "p.next = p.next.next", "head = head.next", "q.next = null"],
        },
        generatorVersion: "sv1",
        oracleVersion: "sv1",
      };
    }
    case "pv": {
      const branch = pickInt(key, "br", 0, 1) === 0 ? "zero_init_direct_handoff" : "positive_init_passthrough";
      const initialPermits = branch === "zero_init_direct_handoff" ? 0 : 1;
      const schedule = branch === "zero_init_direct_handoff"
        ? ([{ pid: "P1", op: "P" }, { pid: "P2", op: "V" }, { pid: "P2", op: "P" }] as const)
        : ([{ pid: "P1", op: "P" }, { pid: "P2", op: "P" }, { pid: "P1", op: "V" }] as const);
      return {
        family: "pv",
        skillId: input.skillId,
        instance: { branch, initialPermits, schedule },
        identity: {
          skillId: input.skillId,
          exactContentHash: fnv1aHex(`pv:${branch}:${initialPermits}`),
          shapeKey: `pv:${branch}`,
          decisions: [`semaphore_handoff_semantics:${branch}`, "fifo_wait_queue_accounting"],
        },
        promptBlocks: [
          {
            kind: "text",
            text: `非负计数 FIFO 信号量 S 初值=${initialPermits}（V 唤醒等待进程时直接移交许可，唤醒后进程不再二次扣减 S）。按序执行 ${schedule.map((s) => `${s.pid}:${s.op}`).join(" -> ")} 后，求终态 S 值与阻塞队列：`,
          },
        ],
        inputSpec: { kind: "pv_state", fields: ["semValue", "blockedIds", "completedIds"] },
        generatorVersion: "sv1",
        oracleVersion: "sv1",
      };
    }
  }
}

export { evaluateStoredVariantOracle } from "./structural-variant-oracles";
