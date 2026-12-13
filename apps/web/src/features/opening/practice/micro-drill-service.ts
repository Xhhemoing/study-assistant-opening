import "server-only";

import { createHmac } from "node:crypto";
import {
  buildLF1Problem,
  CS408_PAGES_ALL,
  CS408_TCP_ALL,
  LF1_ALL_PARAMS,
  LF2_ALL_PROBLEMS,
  LF3_ALL_PROBLEMS,
} from "./lf1-generator";
import type {
  MicroDrillCard,
  MicroDrillGradeResponse,
  MicroDrillOption,
  MicroDrillResponse,
  WorkbenchSubject,
} from "./workbench-contract";

type InternalMicroDrillSpec = Readonly<{
  card: MicroDrillCard;
  correctOptionId?: string;
  microExplain: string;
}>;

const OPAQUE_OPTION_IDS = ["opt_a", "opt_b", "opt_c", "opt_d"] as const;

function getServerDrillSalt(): string {
  return process.env.AUTH_SECRET || "aistudy-drill-local-hmac-salt-v21";
}

function serverSaltedShift(seed: string, length: number): number {
  if (length <= 1) return 0;
  const digest = createHmac("sha256", getServerDrillSalt())
    .update(`micro-drill:v21:${seed}`)
    .digest();
  return digest.readUInt32BE(0) % length;
}

/**
 * Assigns neutral opaque IDs (`opt_a`, `opt_b`, `opt_c`) and rotates option order using a
 * server-only HMAC over problemId + day bucket so slot positions cannot be predicted from public IDs.
 */
function buildOpaqueOptions(
  seed: string,
  entries: readonly Readonly<{ label: string; correct: boolean }>[],
): { options: readonly MicroDrillOption[]; correctOptionId: string } {
  const shift = serverSaltedShift(seed, entries.length);
  const rotated = entries.map((_, idx) => entries[(idx + shift) % entries.length]!);
  let correctOptionId = "opt_a";
  const options: MicroDrillOption[] = rotated.map((item, idx) => {
    const id = OPAQUE_OPTION_IDS[idx] ?? `opt_${idx}`;
    if (item.correct) correctOptionId = id;
    return { id, label: item.label };
  });
  return { options, correctOptionId };
}

function buildSpecForSubjectProblem(
  subject: WorkbenchSubject,
  sourceProblemId: string,
  firstReadOnly = false,
): InternalMicroDrillSpec | null {
  if (subject === "math_lf1") {
    const found = LF1_ALL_PARAMS.map(([a, b]) => buildLF1Problem(a, b)).find(p => p.problemId === sourceProblemId);
    if (!found) return null;
    return {
      card: {
        drillId: `md-${found.problemId}`,
        sourceProblemId: found.problemId,
        subject: "math_lf1",
        mode: "math_inline",
        prompt: `不看上方推导，对 ${found.numeratorPretty} / (${found.denominatorPretty})（x → ${found.a}）写出一步等价约分变形：`,
        stemDisplay: `lim(x → ${found.a}) (${found.numeratorPretty}) / (${found.denominatorPretty})`,
        leftExpr: found.sourceAscii,
        approachPoint: found.a,
        placeholder: "写一步去心邻域等价化简，例如 x + 2",
      },
      microExplain: `在去心邻域 x ≠ ${found.a} 内先因式分解再回乘检查正负号，然后约去零因子。`,
    };
  }

  if (subject === "math_lf2") {
    const picked = LF2_ALL_PROBLEMS.find(p => p.problemId === sourceProblemId);
    if (!picked) return null;
    const isTrap = picked.kind === "non_zero_lhopital_trap";
    const { options, correctOptionId } = buildOpaqueOptions(
      picked.problemId,
      isTrap
        ? [
            { label: `先代入 x = ${picked.a}，发现分母不为 0（非 0/0），直接代入求比值`, correct: true },
            { label: "分子分母都可导，直接分子分母分别求导（洛必达）", correct: false },
          ]
        : [
            { label: `先代入 x = ${picked.a} 确认是 0/0 型，再约去公因式或上下求导`, correct: true },
            { label: "代入得 0/0 所以极限必为 0", correct: false },
          ],
    );
    return {
      card: {
        drillId: `md-${picked.problemId}`,
        sourceProblemId: picked.problemId,
        subject: "math_lf2",
        mode: "choice",
        prompt: `先定型再动笔：面对 lim(x → ${picked.a}) (${picked.numeratorPretty}) / (${picked.denominatorPretty})，第一步该怎么做？`,
        stemDisplay: `lim(x → ${picked.a}) (${picked.numeratorPretty}) / (${picked.denominatorPretty})`,
        options,
      },
      correctOptionId,
      microExplain: isTrap
        ? "洛必达法则必须先满足 0/0 或 ∞/∞；本题分母在趋近点不为 0，直接代入即可。"
        : "确认 0/0 未定式后，才可合法约去零因子或应用一次洛必达法则。",
    };
  }

  if (subject === "math_lf3") {
    const picked = LF3_ALL_PROBLEMS.find(p => p.problemId === sourceProblemId);
    if (!picked) return null;
    const conj = `√(${picked.radicandPretty}) + ${picked.c}`;
    const wrongConj = `√(${picked.radicandPretty}) − ${picked.c}`;
    const { options, correctOptionId } = buildOpaqueOptions(picked.problemId, [
      { label: `分子分母同时乘以 (${conj})，分子展开并保留系数 k = ${picked.k}`, correct: true },
      { label: "只在分子用平方差去根号，分母保持原样", correct: false },
      { label: `分子分母同时乘以 (${wrongConj})`, correct: false },
    ]);
    return {
      card: {
        drillId: `md-${picked.problemId}`,
        sourceProblemId: picked.problemId,
        subject: "math_lf3",
        mode: "choice",
        prompt: `15 秒共轭定型：化简 lim(x → ${picked.a}) (${picked.numeratorPretty}) / (${picked.denominatorPretty}) 时，分子分母应同乘什么？`,
        stemDisplay: `lim(x → ${picked.a}) (${picked.numeratorPretty}) / (${picked.denominatorPretty})`,
        options,
      },
      correctOptionId,
      microExplain: `共轭有理化必须上下同乘 (${conj})，并用 (A−B)(A+B)=A²−B² 保留系数 ${picked.k}。`,
    };
  }

  if (subject === "cs408_tcp") {
    const picked = CS408_TCP_ALL.find(p => p.problemId === sourceProblemId);
    if (!picked) return null;
    const targetIdx = picked.expectedRows.findIndex(
      r => r.event.kind === "threeDup" || r.event.kind === "timeout" || r.event.kind === "partialAck",
    );
    const idx = targetIdx >= 0 ? targetIdx : 0;
    const row = picked.rows[idx]!;
    const exp = picked.expectedRows[idx]!;
    const prev =
      idx > 0
        ? picked.expectedRows[idx - 1]!.claim
        : { cwnd: picked.initial.cwnd, ssthresh: picked.initial.ssthresh, recovery: false };
    const isTimeout = exp.event.kind === "timeout";
    const isPartial = exp.event.kind === "partialAck";
    const { options, correctOptionId } = buildOpaqueOptions(
      picked.problemId,
      isTimeout
        ? [
            { label: "ssthresh 减半（至少为 2），cwnd 立刻归 1 并退出快恢复", correct: true },
            { label: "保持快恢复状态，cwnd 设为 ssthresh + 3", correct: false },
          ]
        : isPartial
          ? [
              {
                label:
                  picked.flavour === "NewReno"
                    ? "NewReno 保持快恢复（不退出），继续重传下一个丢失段"
                    : "经典 Reno 无法识别多包丢失，直接退出快恢复并令 cwnd = ssthresh",
                correct: true,
              },
              {
                label:
                  picked.flavour === "NewReno"
                    ? "立刻退出快恢复并把 cwnd 清回 1"
                    : "保持快恢复状态并让 cwnd 翻倍",
                correct: false,
              },
            ]
          : [
              { label: "ssthresh = max(2, ⌊在途/2⌋)，进入快恢复（cwnd = ssthresh + 3，不归 1）", correct: true },
              { label: "与超时一样直接将 cwnd 归 1 重走慢启动", correct: false },
            ],
    );
    return {
      card: {
        drillId: `md-${picked.problemId}`,
        sourceProblemId: picked.problemId,
        subject: "cs408_tcp",
        mode: "choice",
        prompt: `TCP ${picked.flavour} 状态单步判别：前序 cwnd=${prev.cwnd}, ssthresh=${prev.ssthresh}, 快恢复=${prev.recovery ? "是" : "否"}，此刻收到「${row.label}」怎么切换？`,
        stemDisplay: `TCP ${picked.flavour} · ${row.label}`,
        options,
      },
      correctOptionId,
      microExplain: "3×DupACK 进快恢复不归 1，RTO 超时才将 cwnd 归 1；NewReno 遇 Partial ACK 维持快恢复。",
    };
  }

  // cs408_pages
  const picked = CS408_PAGES_ALL.find(p => p.problemId === sourceProblemId);
  if (!picked) return null;
  // Older cards always asked about the first read. New ones target a full-cache hit
  // or the last read, which also covers invalidations, evictions and unmapped pages.
  const reads = picked.expectedRows.flatMap((r, i) => r.event.kind === "read" ? [i] : []);
  const refresh = reads.find(i => {
    const { result, tlb } = picked.expectedRows[i]!.claim;
    return result === "hit" && picked.cap > 1 && tlb.length === picked.cap;
  });
  const idx = firstReadOnly ? reads[0] : refresh ?? reads.at(-1);
  if (idx === undefined) return null;
  const history = picked.rows.slice(0, idx).map(step => step.label).join(" → ");
  const row = picked.rows[idx]!;
  const exp = picked.expectedRows[idx]!;
  const expectedOutcome = exp.claim.result;
  const { options, correctOptionId } = buildOpaqueOptions(picked.problemId, [
    { label: "hit（已在快表缓存中，直接命中）", correct: expectedOutcome === "hit" },
    { label: "walk（不在快表但页表有效，查页表并填回快表）", correct: expectedOutcome === "walk" },
    { label: "fault（页表无映射或已 unmap，触发缺页异常）", correct: expectedOutcome === "fault" },
  ]);
  return {
    card: {
      drillId: `md-v2-${picked.problemId}`,
      sourceProblemId: picked.problemId,
      subject: "cs408_pages",
      mode: "choice",
      prompt: `页表和快表初始为空，快表容量 ${picked.cap}，按 LRU 淘汰。依次执行 ${history}。再执行 ${row.label}，会走哪条路径？`,
      stemDisplay: `${picked.premiseLine} · 当前事件：${row.label}`,
      options,
    },
    correctOptionId,
    microExplain: "先看该虚页是否在当前 TLB 槽位中；不在再看页表是否有效——有效走 walk 并回填 TLB，无效走 fault。",
  };
}

/**
 * Deterministic 15-second single-step cognitive micro-drill projector backed by the real 284-problem catalog.
 * - Strictly excludes `excludeProblemIds` (normalizing legacy alias `cs408_pages_0` -> `cs408_pages_v1`).
 * - ZERO client answer key exposure: choice options use opaque rotated IDs (`opt_a`/`opt_b`/`opt_c`) and omit `ok`/`microExplain`.
 */
export function buildZeroCollisionMicroDrill(input: {
  subject: WorkbenchSubject;
  excludeProblemIds?: readonly string[];
  preferredErrorSignature?: string;
}): MicroDrillResponse {
  const excluded = new Set(
    (input.excludeProblemIds ?? [])
      .filter(Boolean)
      .map(id => (id === "cs408_pages_0" ? "cs408_pages_v1" : id)),
  );

  if (input.subject === "math_lf1") {
    const candidates = LF1_ALL_PARAMS.map(([a, b]) => buildLF1Problem(a, b)).filter(p => !excluded.has(p.problemId));
    if (candidates.length === 0) return { exhausted: true, card: null, remainingCount: 0 };
    const spec = buildSpecForSubjectProblem("math_lf1", candidates[0]!.problemId);
    return spec
      ? { exhausted: false, remainingCount: candidates.length - 1, card: spec.card }
      : { exhausted: true, card: null, remainingCount: 0 };
  }

  if (input.subject === "math_lf2") {
    const preferTrap = Boolean(
      input.preferredErrorSignature?.includes("non-indeterminate") || input.preferredErrorSignature?.includes("trap"),
    );
    const pool = LF2_ALL_PROBLEMS.filter(p => !excluded.has(p.problemId));
    if (pool.length === 0) return { exhausted: true, card: null, remainingCount: 0 };
    const picked = (preferTrap ? pool.find(p => p.kind === "non_zero_lhopital_trap") : undefined) ?? pool[0]!;
    const spec = buildSpecForSubjectProblem("math_lf2", picked.problemId);
    return spec
      ? { exhausted: false, remainingCount: pool.length - 1, card: spec.card }
      : { exhausted: true, card: null, remainingCount: 0 };
  }

  if (input.subject === "math_lf3") {
    const pool = LF3_ALL_PROBLEMS.filter(p => !excluded.has(p.problemId));
    if (pool.length === 0) return { exhausted: true, card: null, remainingCount: 0 };
    const spec = buildSpecForSubjectProblem("math_lf3", pool[0]!.problemId);
    return spec
      ? { exhausted: false, remainingCount: pool.length - 1, card: spec.card }
      : { exhausted: true, card: null, remainingCount: 0 };
  }

  if (input.subject === "cs408_tcp") {
    const pool = CS408_TCP_ALL.filter(p => !excluded.has(p.problemId));
    if (pool.length === 0) return { exhausted: true, card: null, remainingCount: 0 };
    const spec = buildSpecForSubjectProblem("cs408_tcp", pool[0]!.problemId);
    return spec
      ? { exhausted: false, remainingCount: pool.length - 1, card: spec.card }
      : { exhausted: true, card: null, remainingCount: 0 };
  }

  const pool = CS408_PAGES_ALL.filter(p => !excluded.has(p.problemId));
  if (pool.length === 0) return { exhausted: true, card: null, remainingCount: 0 };
  const spec = buildSpecForSubjectProblem("cs408_pages", pool[0]!.problemId);
  return spec
    ? { exhausted: false, remainingCount: pool.length - 1, card: spec.card }
    : { exhausted: true, card: null, remainingCount: 0 };
}

/** Server-side grading for choice micro-drills so answer keys and explanations never leak in initial fetch JSON. */
export function gradeMicroDrillChoice(input: {
  drillId: string;
  subject: WorkbenchSubject;
  choiceId: string;
}): MicroDrillGradeResponse {
  const firstReadOnly = input.subject === "cs408_pages" && !input.drillId.startsWith("md-v2-");
  const sourceProblemId = input.drillId.replace(/^md-(?:v2-)?/, "");
  const spec = buildSpecForSubjectProblem(input.subject, sourceProblemId, firstReadOnly);
  if (!spec || !spec.correctOptionId) {
    return {
      drillId: input.drillId,
      ok: false,
      microExplain: "未能定位对应微练题目，请点击「换一步」重新拉取。",
    };
  }
  const ok = spec.correctOptionId === input.choiceId;
  return {
    drillId: input.drillId,
    ok,
    microExplain: ok
      ? spec.microExplain
      : "判断与定理适用条件还不一致，回看前提条件再试一次，或点击「趁热去闭卷真题拿 ●」完整验算。",
  };
}
