import "server-only";

import { derivative, limitAt, scalar, verifyChain } from "@aistudy/ai";
import { runCSubset408, type StepTraceSnapshot } from "@aistudy/domain/symbolic-equivalence";
import { isExpressionEquivalentToActiveProblem, normalizeMathExpression } from "./lf1-verifier-service";
import {
  compileC408LineBlocks,
  STUDIO_C408_PROGRAMS,
  type StudioC408ProgramId,
} from "./studio-c408-programs";
import { verifyWorkbenchState, type SignedWorkbenchState } from "./workbench-session-token";

export type ScratchEpistemicStatus =
  | "rule_verified"
  | "source_quoted"
  | "unverified_note"
  | "closed_book_locked";

export type ScratchMathStepVerdict = Readonly<{
  stepIndex: number;
  fromExpr: string;
  toExpr: string;
  status: "valid" | "invalid" | "unknown";
  witnessText?: string;
  reason?: string;
}>;

export type StudioScratchMathReply = Readonly<{
  kind: "math_chain";
  epistemic: ScratchEpistemicStatus;
  status: "valid" | "invalid" | "unknown" | "locked";
  firstBrokenStep: number | null;
  summary: string;
  detail: string;
  witnessText?: string;
  steps: readonly ScratchMathStepVerdict[];
  ledgerImpact: "none";
}>;

export type StudioC408MutationDiff = Readonly<{
  mutationId: string;
  kind: "inverse_prediction" | "crash_to_patch";
  label: string;
  rationaleZh: string;
  beforeStatus: "verified" | "unverified";
  afterStatus: "verified" | "unverified";
  beforeValue?: string | number | boolean | null;
  afterValue?: string | number | boolean | null;
  beforeFailure?: string;
  afterFailure?: string;
  summaryZh: string;
}>;

export type StudioScratchC408Reply = Readonly<{
  kind: "c408_vm";
  epistemic: ScratchEpistemicStatus;
  programId: StudioC408ProgramId;
  title: string;
  badge: string;
  status: "verified" | "unverified" | "locked";
  predictionCorrect?: boolean;
  failureReason?: string;
  returnValue?: string | number | boolean | null;
  stepsExecuted: number;
  summary: string;
  explanation: string;
  sourceLines: readonly string[];
  pcToLine: readonly number[];
  trace: readonly StepTraceSnapshot[];
  mutationDiff?: StudioC408MutationDiff;
  ledgerImpact: "none";
}>;

export type StudioScratchReply = StudioScratchMathReply | StudioScratchC408Reply;

function readSafeSession(token?: string): SignedWorkbenchState | null {
  if (!token || token.length < 16) return null;
  try {
    return verifyWorkbenchState(token);
  } catch {
    return null;
  }
}

export function isClosedBookLockedForContext(input: {
  activeSessionToken?: string;
  closedBookMode?: boolean;
  expressions?: readonly string[];
}): boolean {
  if (input.closedBookMode) return true;
  const activeState = readSafeSession(input.activeSessionToken);
  if (!activeState) return false;
  const lockedPractice = !activeState.hasSubmitted || activeState.unlockedHint < 4;
  if (!lockedPractice) return false;
  if (!input.expressions || input.expressions.length === 0) return false;
  return input.expressions.some(expr => expr.trim().length > 0 && isExpressionEquivalentToActiveProblem(activeState, expr));
}

function formatWitness(witness: unknown): string | undefined {
  if (!witness || typeof witness !== "object") return undefined;
  const w = witness as Record<string, unknown>;
  if (w.x === undefined && w.left === undefined && w.right === undefined) return undefined;
  const xPart = w.x !== undefined ? `取 x = ${String(w.x)}` : "取实测点";
  const leftPart = w.left !== undefined ? `上一步 = ${String(w.left)}` : "";
  const rightPart = w.right !== undefined ? `这一步 = ${String(w.right)}` : "";
  return [xPart, [leftPart, rightPart].filter(Boolean).join("，")].filter(Boolean).join("：");
}

export function runStudioScratchProbe(
  input:
    | {
        mode: "math_chain";
        expressions: readonly string[];
        approachPoint?: number;
        excludePoint?: boolean;
        operation?: "equivalence" | "derivative" | "limit";
        activeSessionToken?: string;
        closedBookMode?: boolean;
      }
    | {
        mode: "c408_vm";
        programId: StudioC408ProgramId;
        predictionId?: string;
        mutationId?: string;
        activeSessionToken?: string;
        closedBookMode?: boolean;
      },
): StudioScratchReply {
  // Server-authoritative closed-book fence BEFORE any symbolic or VM execution!
  if (input.mode === "c408_vm") {
    const def = STUDIO_C408_PROGRAMS[input.programId];
    const activeState = readSafeSession(input.activeSessionToken);
    const locked408Session = Boolean(
      activeState && activeState.subject.startsWith("cs408") && (!activeState.hasSubmitted || activeState.unlockedHint < 4),
    );
    if (input.closedBookMode || locked408Session) {
      return {
        kind: "c408_vm",
        epistemic: "closed_book_locked",
        programId: def.id,
        title: def.title,
        badge: def.badge,
        status: "locked",
        stepsExecuted: 0,
        summary: "闭卷自测中已收起自由虚拟机，请先独立完成当前试卷。",
        explanation: "退出闭卷后可随时回到活工作舱继续单步追踪指针与堆内存。",
        sourceLines: def.sourceLines,
        pcToLine: def.pcToLine,
        trace: [],
        ledgerImpact: "none",
      };
    }

    const baseRes = runCSubset408(def.program, { fuel: 256 });
    const mutation = input.mutationId ? def.mutations.find(m => m.id === input.mutationId) : undefined;
    const activeCompiled = mutation ? compileC408LineBlocks(mutation.lineBlocks) : null;
    const res = activeCompiled ? runCSubset408(activeCompiled.program, { fuel: 256 }) : baseRes;
    const activeSourceLines = activeCompiled ? activeCompiled.sourceLines : def.sourceLines;
    const activePcToLine = activeCompiled ? activeCompiled.pcToLine : def.pcToLine;

    const chosen = input.predictionId ? def.options.find(o => o.id === input.predictionId) : undefined;
    let predictionCorrect: boolean | undefined;
    if (chosen) {
      if (chosen.expectKind === "value") {
        predictionCorrect = res.status === "verified" && res.value === chosen.expectValue;
      } else {
        predictionCorrect = res.status === "unverified" && res.reason === chosen.expectFailure;
      }
    }

    const beforeValue = baseRes.status === "verified" && typeof baseRes.value !== "object" ? baseRes.value : null;
    const afterValue = res.status === "verified" && typeof res.value !== "object" ? res.value : null;
    const mutationDiff: StudioC408MutationDiff | undefined = mutation
      ? {
          mutationId: mutation.id,
          kind: mutation.kind,
          label: mutation.label,
          rationaleZh: mutation.rationaleZh,
          beforeStatus: baseRes.status,
          afterStatus: res.status,
          beforeValue,
          afterValue,
          beforeFailure: baseRes.status === "unverified" ? baseRes.reason : undefined,
          afterFailure: res.status === "unverified" ? res.reason : undefined,
          summaryZh:
            baseRes.status === "unverified" && res.status === "verified"
              ? `止血成功：原违规 ${baseRes.reason} 已消除，新返回值 = ${String(afterValue)}。`
              : `反向对照：原结果 = ${String(beforeValue ?? (baseRes.status === "unverified" ? baseRes.reason : "null"))} → 修改后 = ${String(afterValue ?? (res.status === "unverified" ? res.reason : "null"))}。`,
        }
      : undefined;

    const summary =
      res.status === "verified"
        ? `虚拟机实跑 ${res.steps} 步完成，返回值 = ${String(res.value)}（堆对象变更见下方轨迹）。`
        : `虚拟机在第 ${res.steps} 步拦截违规：${res.reason}${res.detail ? `（${res.detail}）` : ""}。`;

    return {
      kind: "c408_vm",
      epistemic: "rule_verified",
      programId: def.id,
      title: def.title,
      badge: def.badge,
      status: res.status,
      predictionCorrect,
      failureReason: res.status === "unverified" ? res.reason : undefined,
      returnValue: afterValue,
      stepsExecuted: res.steps,
      summary: mutationDiff ? `${mutationDiff.summaryZh} ${summary}` : summary,
      explanation: mutation ? mutation.rationaleZh : def.explanation,
      sourceLines: activeSourceLines,
      pcToLine: activePcToLine,
      trace: res.trace.slice(0, 24),
      ...(mutationDiff ? { mutationDiff } : {}),
      ledgerImpact: "none",
    };
  }

  // Math chain / step deterministic verification via @aistudy/ai
  if (
    isClosedBookLockedForContext({
      activeSessionToken: input.activeSessionToken,
      closedBookMode: input.closedBookMode,
      expressions: input.expressions,
    })
  ) {
    return {
      kind: "math_chain",
      epistemic: "closed_book_locked",
      status: "locked",
      firstBrokenStep: null,
      summary: "闭卷锁定中：禁止通过旁路活草稿验算当前闭卷题。",
      detail: "请直接在闭卷试卷里写出步骤并提交，以保护 ● 独立掌握的真实性。",
      steps: [],
      ledgerImpact: "none",
    };
  }

  const cleaned = input.expressions.map(e => normalizeMathExpression(e)).filter(Boolean);
  if (cleaned.length < 2) {
    return {
      kind: "math_chain",
      epistemic: "unverified_note",
      status: "unknown",
      firstBrokenStep: null,
      summary: "请至少填写两行算式（原式 + 你的变形）再核对。",
      detail: "例如第 1 行写 (x^2 - 49)/(x - 7)，第 2 行写 x + 7。",
      steps: [],
      ledgerImpact: "none",
    };
  }

  const except =
    input.excludePoint && typeof input.approachPoint === "number" && Number.isFinite(input.approachPoint)
      ? [String(input.approachPoint)]
      : undefined;
  const domain = except ? { variable: "x", except } : { variable: "x" };

  // Special single-step derivative / limit check
  if (input.operation === "derivative" && cleaned.length === 2) {
    try {
      const r = derivative(cleaned[0]!, cleaned[1]!, domain);
      const wt = formatWitness(r.witness);
      return {
        kind: "math_chain",
        epistemic: r.status === "unknown" ? "unverified_note" : "rule_verified",
        status: r.status,
        firstBrokenStep: r.status === "invalid" ? 1 : null,
        summary:
          r.status === "valid"
            ? "导数核对成立：d/dx(上式) 与你写的候选导函数等价。"
            : r.status === "invalid"
              ? "导数核对不成立：候选式与真实导数存在反例差异。"
              : "当前表达式超出自动求导核对范围。",
        detail: wt ?? (r.reason ? `引擎说明：${r.reason}` : "改写算式后可立刻重新验算。"),
        witnessText: wt,
        steps: [
          {
            stepIndex: 1,
            fromExpr: cleaned[0]!,
            toExpr: cleaned[1]!,
            status: r.status,
            witnessText: wt,
            reason: r.reason,
          },
        ],
        ledgerImpact: "none",
      };
    } catch {
      return {
        kind: "math_chain",
        epistemic: "unverified_note",
        status: "unknown",
        firstBrokenStep: null,
        summary: "无法解析该求导表达式，请检查括号与乘号写法。",
        detail: "标准示例：x^3 - 2*x 的导数为 3*x^2 - 2。",
        steps: [],
        ledgerImpact: "none",
      };
    }
  }

  if (input.operation === "limit" && cleaned.length === 2 && typeof input.approachPoint === "number") {
    try {
      const r = limitAt(cleaned[0]!, String(input.approachPoint), cleaned[1]!);
      const wt = formatWitness(r.witness);
      return {
        kind: "math_chain",
        epistemic: r.status === "unknown" ? "unverified_note" : "rule_verified",
        status: r.status,
        firstBrokenStep: r.status === "invalid" ? 1 : null,
        summary:
          r.status === "valid"
            ? `极限核对成立：当 x → ${input.approachPoint} 时极限确实等于 ${cleaned[1]}`
            : r.status === "invalid"
              ? `极限核对不成立：当 x → ${input.approachPoint} 时趋近值并非 ${cleaned[1]}`
              : "当前极限超出自动符号规则核对范围。",
        detail: wt ?? (r.reason ? `引擎说明：${r.reason}` : "可先约去零因子或换写去心邻域等价式再试。"),
        witnessText: wt,
        steps: [
          {
            stepIndex: 1,
            fromExpr: cleaned[0]!,
            toExpr: cleaned[1]!,
            status: r.status,
            witnessText: wt,
            reason: r.reason,
          },
        ],
        ledgerImpact: "none",
      };
    } catch {
      return {
        kind: "math_chain",
        epistemic: "unverified_note",
        status: "unknown",
        firstBrokenStep: null,
        summary: "极限解析失败，请核对算式与目标数值。",
        detail: "示例：(x^2 - 49)/(x - 7) 在 x → 7 时极限值为 14。",
        steps: [],
        ledgerImpact: "none",
      };
    }
  }

  // Domain-hole check: strictly trust the symbolic engine's real witness & never fabricate left/right sides!
  if (
    !input.excludePoint &&
    typeof input.approachPoint === "number" &&
    Number.isFinite(input.approachPoint) &&
    cleaned.length >= 2
  ) {
    const hole = input.approachPoint;
    const rawFirst = cleaned[0]!;
    const rawSecond = cleaned[1]!;
    const puncturedRes = scalar(rawFirst, rawSecond, { variable: "x", except: [String(hole)] });
    if (puncturedRes.status === "valid") {
      const wholeDomainRes = scalar(rawFirst, rawSecond, { variable: "x" });
      if (wholeDomainRes.status === "invalid") {
        const engineWitness = formatWitness(wholeDomainRes.witness);
        const w = (wholeDomainRes.witness ?? {}) as Record<string, unknown>;
        const leftUndef = w.left === null || w.left === undefined || String(w.left).toLowerCase() === "undefined";
        const rightUndef = w.right === null || w.right === undefined || String(w.right).toLowerCase() === "undefined";
        const holePoint = w.x !== undefined ? String(w.x) : String(hole);
        const domainWitness = engineWitness
          ? `${engineWitness}（${leftUndef && !rightUndef ? "上一步在该点无定义" : rightUndef && !leftUndef ? "这一步在该点无定义" : "两侧在该点定义域不一致"}；只有在去心邻域 x ≠ ${holePoint} 内两者才等价）。`
          : `在 x = ${holePoint} 处两侧定义域不一致，只有在去心邻域 x ≠ ${holePoint} 内才等价。`;
        return {
          kind: "math_chain",
          epistemic: "rule_verified",
          status: "invalid",
          firstBrokenStep: 1,
          summary: `定义域陷阱：在 x = ${holePoint} 处不等价（缺去心条件 x ≠ ${holePoint}）`,
          detail: domainWitness,
          witnessText: domainWitness,
          steps: [
            {
              stepIndex: 1,
              fromExpr: rawFirst,
              toExpr: rawSecond,
              status: "invalid",
              witnessText: domainWitness,
              reason: "domain_hole",
            },
          ],
          ledgerImpact: "none",
        };
      }
      if (wholeDomainRes.status === "unknown") {
        return {
          kind: "math_chain",
          epistemic: "unverified_note",
          status: "unknown",
          firstBrokenStep: 1,
          summary: `在去心邻域 x ≠ ${hole} 内成立，但完整定义域在 x = ${hole} 处未能自动判定`,
          detail: wholeDomainRes.reason ? `引擎说明：${wholeDomainRes.reason}` : `请显式补上 x ≠ ${hole} 前提再核对。`,
          steps: [
            {
              stepIndex: 1,
              fromExpr: rawFirst,
              toExpr: rawSecond,
              status: "unknown",
              reason: wholeDomainRes.reason,
            },
          ],
          ledgerImpact: "none",
        };
      }
    }
  }

  try {
    const chain = verifyChain(cleaned, domain);
    const stepVerdicts: ScratchMathStepVerdict[] = chain.steps.map((st, idx) => ({
      stepIndex: idx + 1,
      fromExpr: cleaned[idx]!,
      toExpr: cleaned[idx + 1]!,
      status: st.status,
      witnessText: formatWitness(st.witness),
      reason: st.reason,
    }));
    const brokenIdx = chain.first;
    const brokenStep = brokenIdx ? stepVerdicts[brokenIdx - 1] : undefined;

    if (chain.status === "valid") {
      return {
        kind: "math_chain",
        epistemic: "rule_verified",
        status: "valid",
        firstBrokenStep: null,
        summary: except
          ? `整条推导链核对成立（共 ${stepVerdicts.length} 步，前提 x ≠ ${except[0]}）`
          : `整条推导链核对成立（共 ${stepVerdicts.length} 步）`,
        detail: "相邻每一步均通过符号规则等价验证（热身草稿不计入真会 ●，闭卷独立做对才亮 ●）。",
        steps: stepVerdicts,
        ledgerImpact: "none",
      };
    }

    if (chain.status === "invalid" && brokenStep) {
      return {
        kind: "math_chain",
        epistemic: "rule_verified",
        status: "invalid",
        firstBrokenStep: brokenIdx,
        summary: `最早出错在第 ${brokenIdx} 步：${brokenStep.fromExpr} → ${brokenStep.toExpr}`,
        detail: brokenStep.witnessText ?? "该步代数变形与上一步不等价，请核对符号或展开系数。",
        witnessText: brokenStep.witnessText,
        steps: stepVerdicts,
        ledgerImpact: "none",
      };
    }

    return {
      kind: "math_chain",
      epistemic: "unverified_note",
      status: "unknown",
      firstBrokenStep: brokenIdx,
      summary: "部分步骤超出当前符号规则自动判定范围",
      detail: brokenStep?.reason ? `引擎返回：${brokenStep.reason}` : "请检查是否包含未支持的隐函数或中文字符。",
      steps: stepVerdicts,
      ledgerImpact: "none",
    };
  } catch {
    return {
      kind: "math_chain",
      epistemic: "unverified_note",
      status: "unknown",
      firstBrokenStep: null,
      summary: "算式语法未能解析，请使用标准代数写法（如 (x^2-49)/(x-7)）。",
      detail: "支持 + - * / ^、括号以及常见初等代数变形。",
      steps: [],
      ledgerImpact: "none",
    };
  }
}
