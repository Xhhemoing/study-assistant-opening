import "server-only";

import { derivative, limitAt, scalar, verifyChain, verifyProbe } from "@aistudy/ai";
import { verifySubstitutionBounds } from "@aistudy/domain/symbolic-equivalence";
import {
  askWorkbenchCompanion,
  isExpressionEquivalentToActiveProblem,
  matchCapturedProblem,
  normalizeMathExpression,
  splitTopLevelFraction,
} from "./lf1-verifier-service";
import { verifyWorkbenchState, type SignedWorkbenchState } from "./workbench-session-token";
import {
  findConceptByText,
  FREE_EXPLORE_CONCEPTS,
  FREE_EXPLORE_MODULES,
  getBuiltInGroundedChunks,
  type ConceptPerspective,
  type FreeExploreModule,
} from "./free-explore-curriculum";
import {
  BASE_KNOWLEDGE_GRAPH,
  defaultFocalNodeForModule,
  defaultFocalNodeForSubject,
  findAtomById,
  resolveFocalNodeFromText,
} from "./knowledge-atom-graph";
import { STUDIO_PRIMARY_SOURCES } from "./studio-primary-sources";
import type { ScratchEpistemicStatus } from "./studio-scratch-service";
import type { WorkbenchSubject } from "./workbench-contract";

/**
 * Validated AG-UI / A2UI 6-primitive Agent Viewport-Director Protocol:
 * - Strictly whitelisted operations validated on server before reaching the client.
 * - Client fences every op with `stageRev` (user manual focus/zoom ALWAYS wins) & deduplicates by `actionId`.
 * - In Closed-Book Practice mode, ALL automatic viewport ops are strictly locked (`directorOps: []`).
 */
export type StudioDirectorOp =
  | Readonly<{ actionId: string; op: "focus_node"; nodeId: string; zoom: number }>
  | Readonly<{ actionId: string; op: "arrange_stage"; preset: "focus" | "study-split-source" | "study-split-mindmap" }>
  | Readonly<{ actionId: string; op: "split_compare"; leftNodeId: string; rightNodeId: string; compareAxis: string }>
  | Readonly<{
      actionId: string;
      op: "mount_probe";
      nodeId: string;
      beladyFrames?: 3 | 4;
      tcpEvent?: "dupack" | "timeout";
      radicalK?: 1 | 2 | 3 | 4;
      lhopitalCase?: "trap" | "oscillate";
      limitDeltaPow?: number;
    }>
  | Readonly<{
      actionId: string;
      op: "weave_margin_note";
      nodeId: string;
      title: string;
      body: string;
      citations?: readonly StudioCitationItem[];
      verifiedByRules: boolean;
    }>
  | Readonly<{ actionId: string; op: "triage_overview"; focusNodeId: string }>
  | Readonly<{ actionId: string; op: "highlight_evidence"; refId: string; sourceTitle: string; locator: string; excerpt: string }>
  | Readonly<{
      actionId: string;
      op: "spawn_micro_check";
      subject: WorkbenchSubject;
      problemId: string;
      promptLabel: string;
      leftExpr?: string;
      approachPoint?: number;
    }>
  | Readonly<{ actionId: string; op: "open_concept_peek"; nodeId: string }>
  | Readonly<{ actionId: string; op: "enter_closed_book"; subject: WorkbenchSubject; problemId: string; label: string }>
  | Readonly<{ actionId: string; op: "launch_drill"; subject: WorkbenchSubject; problemId: string; label: string }>;

export type StudioAgentActionItem = Readonly<{
  id: string;
  label: string;
  kind:
    | "launch_problem"
    | "open_explore"
    | "open_explore_subview"
    | "open_split_practice"
    | "save_note"
    | "add_review";
  subject?: WorkbenchSubject;
  problemId?: string;
  moduleId?: string;
  subview?: "read" | "mindmap" | "media" | "notes";
  noteText?: string;
}>;

export type StudioInlineVerifyCard = Readonly<{
  promptLabel: string;
  leftExpr: string;
  placeholderExpr: string;
  approachPoint?: number;
}>;

export type StudioActiveContext = Readonly<{
  view: string;
  courseId?: "math" | "cs408";
  moduleId?: string;
  moduleTitle?: string;
  sectionExcerpt?: string;
  mediaTitle?: string;
  mediaTimeLabel?: string;
  mediaTranscript?: string;
}>;

export type StudioGroundedSourceChunk = Readonly<{
  title: string;
  heading: string;
  text: string;
  origin?: "uploaded" | "textbook";
}>;

export type StudioCitationItem = Readonly<{
  sourceTitle: string;
  heading: string;
  excerpt: string;
  origin?: "uploaded" | "textbook";
}>;

export type StudioAgentReply = Readonly<{
  title: string;
  body: string;
  traces: readonly string[];
  citations?: readonly StudioCitationItem[];
  blockedSpoiler: boolean;
  verifiedByRules: boolean;
  actions: readonly StudioAgentActionItem[];
  inlineVerifyCard?: StudioInlineVerifyCard;
  directorSubtitle?: string;
  directorOps?: readonly StudioDirectorOp[];
}>;

export type StudioExplainReply = Readonly<{
  term: string;
  epistemic: ScratchEpistemicStatus;
  perspectives: ConceptPerspective;
  citations?: readonly StudioCitationItem[];
  blockedSpoiler: boolean;
  symbolicCheck?: Readonly<{ status: "valid" | "invalid"; summary: string }>;
  followUpAnswer?: string;
  linkedModuleId?: string;
  linkedSubject?: WorkbenchSubject;
  linkedProblemId?: string;
}>;

export type StudioInlineVerifyReply = Readonly<{
  status: "valid" | "invalid" | "unknown";
  summary: string;
  detail: string;
  witnessText?: string;
}>;

export type StudioDeconstructStepAudit = Readonly<{
  checkedSteps: number;
  firstBrokenStep: number | null;
  witnessSummary?: string;
  unverifiedLines: number;
}>;

export type StudioDeconstructReply = Readonly<{
  topicTitle: string;
  epistemic: ScratchEpistemicStatus;
  corePremise: string;
  clozeBefore: string;
  clozeBlank: string;
  clozeAfter: string;
  counterQuestion: string;
  noteExcerpt: string;
  verifiedByRules: boolean;
  symbolicVerdict?: string;
  stepAudit?: StudioDeconstructStepAudit;
}>;

export type StudioSuperPlanStep = Readonly<{
  id: string;
  label: string;
  status: "done";
  output: string;
  action?: StudioAgentActionItem;
}>;

export type StudioSuperPlanReply = Readonly<{
  goalTitle: string;
  summary: string;
  verifiedByRules: boolean;
  steps: readonly StudioSuperPlanStep[];
}>;

const ASKS_FOR_ANSWER_RE = /答案|结果是多少|直接告诉|等于几|最后一步|完整解|直接给|帮我算出|最后一项|数值|结果是|是不是\s*-?\d+/;
const PUSHBACK_RE = /判错|明明是对|没错|等价|是对的|为什么错/;

function readActiveState(token?: string): SignedWorkbenchState | null {
  if (!token || token.length < 16) return null;
  try {
    return verifyWorkbenchState(token);
  } catch {
    return null;
  }
}

function moduleForSubject(subject: WorkbenchSubject): string {
  if (subject === "math_lf2") return "mod-lf2-lhopital";
  if (subject === "math_lf3") return "mod-lf3-radical";
  if (subject === "cs408_pages") return "mod-408-tlb";
  if (subject === "cs408_tcp") return "mod-408-tcp";
  return "mod-lf1-punctured";
}

function subjectDisplay(subject: WorkbenchSubject): string {
  switch (subject) {
    case "math_lf1":
      return "高数 · 有理分式去心约分";
    case "math_lf2":
      return "高数 · 洛必达条件判别";
    case "math_lf3":
      return "高数 · 根式有理化极限";
    case "cs408_pages":
      return "408 · 两级页表与快表 LRU";
    case "cs408_tcp":
      return "408 · TCP Reno/NewReno 拥塞控制";
  }
}

/**
 * Computes exact symbolic derivative for standard polynomial expressions and
 * ALWAYS cross-certifies the result with @aistudy/ai's deterministic `derivative(expr, candidate)` engine.
 */
function certifiedPolynomialDerivative(expr: string): string | null {
  const clean = expr.replace(/\s+/g, "").replace(/−/g, "-");
  if (!/^[0-9xX+\-*^().]+$/.test(clean)) return null;
  // Parse additive polynomial terms like a*x^n, x^n, a*x, x, c
  const norm = clean.replace(/-/g, "+-").replace(/^\+/, "");
  const parts = norm.split("+").filter(Boolean);
  if (parts.length === 0) return null;
  const derivedTerms: string[] = [];
  for (const part of parts) {
    const m = /^([+-]?\d+)?\*?x(?:\^(\d+))?$/i.exec(part);
    if (m) {
      const coefStr = m[1];
      const coef = coefStr === undefined || coefStr === "+" ? 1 : coefStr === "-" ? -1 : Number(coefStr);
      const deg = m[2] ? Number(m[2]) : 1;
      if (!Number.isFinite(coef) || !Number.isFinite(deg)) return null;
      const newCoef = coef * deg;
      const newDeg = deg - 1;
      if (newCoef === 0) continue;
      if (newDeg === 0) derivedTerms.push(String(newCoef));
      else if (newDeg === 1) derivedTerms.push(newCoef === 1 ? "x" : newCoef === -1 ? "-x" : `${newCoef}*x`);
      else derivedTerms.push(newCoef === 1 ? `x^${newDeg}` : newCoef === -1 ? `-x^${newDeg}` : `${newCoef}*x^${newDeg}`);
    } else if (/^[+-]?\d+$/.test(part)) {
      // Constant derivative = 0
      continue;
    } else {
      return null;
    }
  }
  const candidate = derivedTerms.length > 0 ? derivedTerms.join(" + ").replace(/\+ -/g, "- ") : "0";
  const cert = derivative(expr, candidate, { variable: "x" });
  return cert.status === "valid" ? candidate : null;
}

/**
 * Attempts real deterministic symbolic math execution inside Agent via @aistudy/ai
 * (scalar equivalence, derivative verification/certification, or rational limit computation) — NEVER hallucinates math!
 */
function trySymbolicAgentEval(prompt: string): StudioAgentReply | null {
  // Pattern A: Derivative check or request — e.g. "求导 x^3 - 3*x^2 = 3*x^2 - 6*x" or "求导 x^3 - 3*x^2"
  const derivEqMatch = /(?:求导|导数|d\/dx)\s*[：:]?\s*([0-9a-zA-Z()+\-*/^.\s]+?)\s*(?:是否等于|等于|==|=)\s*([0-9a-zA-Z()+\-*/^.\s]+?)(?:\s*[吗?？]|$)/i.exec(prompt);
  if (derivEqMatch && /[xX]/.test(derivEqMatch[1]!)) {
    const leftExpr = normalizeMathExpression(derivEqMatch[1]!);
    const claimedDeriv = normalizeMathExpression(derivEqMatch[2]!);
    if (leftExpr.length >= 1 && claimedDeriv.length >= 1 && leftExpr.length <= 100 && claimedDeriv.length <= 100) {
      try {
        const dRes = derivative(leftExpr, claimedDeriv, { variable: "x" });
        if (dRes.status === "valid") {
          return {
            title: `符号求导核对通过：d/dx (${leftExpr}) = ${claimedDeriv}`,
            body:
              `经真实符号求导引擎核对：\n\`d/dx (${leftExpr}) = ${claimedDeriv}\` 严格成立。\n\n` +
              "考场提醒：如果准备对分式上下求导用洛必达法则，必须先代入趋近点确认属于 0/0 或 ∞/∞ 型，绝不能直接对非未定式求导。",
            traces: ["已调用 @aistudy/ai 符号求导核对", "逐项求导等价通过"],
            blockedSpoiler: false,
            verifiedByRules: true,
            actions: [
              { id: "sym-deq-explore", label: "看洛必达前提边界讲义", kind: "open_explore", moduleId: "mod-lf2-lhopital" },
              { id: "sym-deq-note", label: "收进自由笔记", kind: "save_note", noteText: `求导核对通过：d/dx (${leftExpr}) = ${claimedDeriv}` },
            ],
          };
        }
        if (dRes.status === "invalid") {
          const w = (dRes.witness ?? {}) as Record<string, unknown>;
          const wx = w.x !== undefined ? String(w.x) : "1";
          return {
            title: "符号求导核对：导数写法有误（已找到反例）",
            body:
              `经真实符号求导引擎核对，\`d/dx (${leftExpr})\` 与 \`${claimedDeriv}\` 不相等。\n\n` +
              `**反例代入**：取 x = ${wx}，真实导数值 = ${String(w.left ?? "?")}，你写的导数值 = ${String(w.right ?? "?")}。\n` +
              "请逐项检查幂函数降次系数（n·x^(n-1)）与正负号。",
            traces: ["已调用 @aistudy/ai 符号求导核对", `已构造反例 x = ${wx}`],
            blockedSpoiler: false,
            verifiedByRules: true,
            actions: [
              { id: "sym-dneq-explore", label: "看洛必达与求导讲义", kind: "open_explore", moduleId: "mod-lf2-lhopital" },
            ],
          };
        }
      } catch {
        // Fall through
      }
    }
  }

  const derivOnlyMatch = /(?:求导|导数|d\/dx)\s*[：:]?\s*([0-9a-zA-Z()+\-*/^.\s]+)/i.exec(prompt);
  if (derivOnlyMatch && /[xX]/.test(derivOnlyMatch[1]!)) {
    const expr = normalizeMathExpression(derivOnlyMatch[1]!);
    if (expr.length >= 1 && expr.length <= 100) {
      try {
        const out = certifiedPolynomialDerivative(expr);
        if (out) {
          return {
            title: `实时符号求导：d/dx (${expr})`,
            body:
              `经符号求导引擎精确核算并反证通过：\n\n` +
              `原式：\`${expr}\`\n` +
              `一阶导数：\`${out}\`\n\n` +
              "考场提醒：如果准备对分式上下求导用洛必达法则，必须先代入趋近点确认属于 0/0 或 ∞/∞ 型，绝不能直接对非未定式求导。",
            traces: ["已调用 @aistudy/ai 符号求导引擎", "已完成符号反证核对"],
            blockedSpoiler: false,
            verifiedByRules: true,
            inlineVerifyCard: {
              promptLabel: `验证你对一阶导数 (${out}) 的等价变形`,
              leftExpr: out,
              placeholderExpr: "输入你的化简或因式分解结果…",
            },
            actions: [
              { id: "sym-d-explore", label: "看洛必达前提边界讲义", kind: "open_explore", moduleId: "mod-lf2-lhopital" },
              { id: "sym-d-note", label: "收进自由笔记", kind: "save_note", noteText: `求导记录：d/dx (${expr}) = ${out}` },
            ],
          };
        }
      } catch {
        // Fall through
      }
    }
  }

  // Pattern B: General limit exploration — e.g. "lim(x->2) (x^2-4)/(x-2)"
  const limMatch = /lim\s*\(\s*x\s*(?:->|→)\s*(-?\d+)\s*\)\s*([0-9a-zA-Z()+\-*/^.\s]+)/i.exec(prompt);
  if (limMatch && /[xX]/.test(limMatch[2]!)) {
    const pt = Number(limMatch[1]);
    const expr = normalizeMathExpression(limMatch[2]!);
    if (Number.isFinite(pt) && expr.length <= 120) {
      try {
        const frac = splitTopLevelFraction(expr);
        const probeZero = limitAt(expr, String(pt), "0");
        const exactVal =
          probeZero.status === "valid"
            ? "0"
            : probeZero.status === "invalid" && probeZero.witness && "actual" in probeZero.witness
              ? String((probeZero.witness as Record<string, unknown>).actual)
              : null;
        if (exactVal !== null) {
          const cert = limitAt(expr, String(pt), exactVal);
          if (cert.status === "valid") {
            const diagNote = frac
              ? "分子与分母先代入趋近点验型：属于 0/0 型就优先因式分解约去零因子（或确认条件后用洛必达）；若分母不为 0 直接代入即可。"
              : "先判断函数在趋近点是否连续，再决定直接代入还是化简变形。";
            return {
              title: `实时符号极限推演（x → ${pt}）`,
              body:
                `算式：\`lim (x → ${pt}) ${expr}\`\n` +
                `规则引擎核算极限值：**${exactVal}**\n\n` +
                `思路要点：${diagNote}\n` +
                "你可以直接在下面试写一步化简式，让规则引擎检验你的中间变形是否等价。",
              traces: ["已调用 @aistudy/ai 符号极限引擎", `趋近点 x → ${pt} 精确核算通过`],
              blockedSpoiler: false,
              verifiedByRules: true,
              inlineVerifyCard: {
                promptLabel: `验证你对 ${expr} 的化简步（x ≠ ${pt}）`,
                leftExpr: expr,
                placeholderExpr: "写下你的化简步骤，例如 x + 2",
                approachPoint: pt,
              },
              actions: [
                { id: "sym-lim-drill", label: "去练习一道类似题族真题", kind: "launch_problem", subject: "math_lf1" },
                { id: "sym-lim-mindmap", label: "在知识脉络图中定位考点", kind: "open_explore_subview", subview: "mindmap" },
              ],
            };
          }
        }
      } catch {
        // Fall through
      }
    }
  }

  // Pattern C: Equivalence check — e.g. "验证 (x-3)(x+2) = x^2-x-6" or "(x^2-9)/(x-3) 等价于 x+3 吗"
  const eqMatch =
    /(?:验证|判断|检查|核对)?\s*([0-9a-zA-Z()+\-*/^.\s]+?)\s*(?:是否等价于|等价于|等于|==|=)\s*([0-9a-zA-Z()+\-*/^.\s]+?)(?:\s*[吗?？]|$)/.exec(
      prompt,
    );
  if (eqMatch && /[xX]/.test(eqMatch[1]!) && /[xX]/.test(eqMatch[2]!)) {
    const leftRaw = normalizeMathExpression(eqMatch[1]!);
    const rightRaw = normalizeMathExpression(eqMatch[2]!);
    if (leftRaw.length >= 2 && rightRaw.length >= 2 && leftRaw.length <= 120 && rightRaw.length <= 120) {
      try {
        const res = scalar(leftRaw, rightRaw, { variable: "x" });
        if (res.status === "valid") {
          return {
            title: "符号规则实测：两边代数等价成立",
            body: `经真实符号规则逐项比对：\n\`${leftRaw}\` 与 \`${rightRaw}\` 在定义域内恒等成立。\n\n提醒：如果原式带有分母，别忘了保留「分母不为 0」的去心定义域条件。`,
            traces: ["已调用真实符号等价引擎", "逐项化简核对通过"],
            blockedSpoiler: false,
            verifiedByRules: true,
            actions: [
              {
                id: "sym-eq-note",
                label: "把这条等价核对收进笔记",
                kind: "save_note",
                noteText: `符号核对成立：${leftRaw} = ${rightRaw}（注意分母不为 0 的定义域条件）。`,
              },
              {
                id: "sym-eq-drill",
                label: "去测一道同类极限真题",
                kind: "launch_problem",
                subject: "math_lf1",
              },
            ],
          };
        }
        if (res.status === "invalid") {
          const w = (res.witness ?? {}) as Record<string, unknown>;
          const wx = w.x !== undefined ? String(w.x) : "0";
          return {
            title: "符号规则实测：两边不等价（已找到反例）",
            body:
              `经真实符号规则检验，\`${leftRaw}\` 与 \`${rightRaw}\` 不等价。\n\n` +
              `**反例代入**：取 x = ${wx}，左边等于 ${String(w.left ?? "?")}，右边等于 ${String(w.right ?? "?")}，两边不相等。\n` +
              "建议检查因式分解的常数项正负号，或核对展开后的中间项系数。",
            traces: ["已调用真实符号等价引擎", `已构造数值反例 x = ${wx}`],
            blockedSpoiler: false,
            verifiedByRules: true,
            inlineVerifyCard: {
              promptLabel: "在下面改写右边式子，立刻用规则复测",
              leftExpr: leftRaw,
              placeholderExpr: rightRaw,
            },
            actions: [
              {
                id: "sym-neq-note",
                label: "把反例收进错因笔记",
                kind: "save_note",
                noteText: `反例提醒：${leftRaw} ≠ ${rightRaw}（代入 x = ${wx}，左=${String(w.left ?? "?")}，右=${String(w.right ?? "?")}）。`,
              },
            ],
          };
        }
      } catch {
        // Fall through gracefully
      }
    }
  }

  return null;
}

export function runStudioInlineStepVerify(input: {
  leftExpr: string;
  candidateExpr: string;
  approachPoint?: number;
  activeSessionToken?: string;
  closedBookMode?: boolean;
}): StudioInlineVerifyReply {
  const activeState = readActiveState(input.activeSessionToken);
  const lockedPractice = Boolean(activeState && (!activeState.hasSubmitted || activeState.unlockedHint < 4));
  if (
    input.closedBookMode ||
    (lockedPractice &&
      activeState &&
      (isExpressionEquivalentToActiveProblem(activeState, input.leftExpr) ||
        isExpressionEquivalentToActiveProblem(activeState, input.candidateExpr)))
  ) {
    return {
      status: "unknown",
      summary: "闭卷锁定中：暂不开放当前题的旁路单步试探",
      detail: "为守住独立作答与 ● 含金量，请直接在闭卷试卷里填写步骤并点击「看我哪步错了」。",
    };
  }
  const left = normalizeMathExpression(input.leftExpr);
  const right = normalizeMathExpression(input.candidateExpr);
  if (!left || !right) {
    return {
      status: "unknown",
      summary: "请先输入完整的数学表达式",
      detail: "例如输入 (x - 3)(x + 2)/(x - 3) 或 x + 2，再点击规则核对。",
    };
  }
  try {
    const dom =
      typeof input.approachPoint === "number" && Number.isFinite(input.approachPoint)
        ? { variable: "x", except: [String(input.approachPoint)] }
        : { variable: "x" };
    const res = scalar(left, right, dom);
    if (res.status === "valid") {
      return {
        status: "valid",
        summary: "规则核对通过：这一步变形等价成立",
        detail: `在${typeof input.approachPoint === "number" ? ` x ≠ ${input.approachPoint} 的去心邻域` : "定义域"}内，${right} 与 ${left} 严格等价。`,
      };
    }
    if (res.status === "invalid") {
      const w = (res.witness ?? {}) as Record<string, unknown>;
      const wx = w.x !== undefined ? String(w.x) : "0";
      return {
        status: "invalid",
        summary: "这一步变形不等价（已找到反例）",
        detail: "建议重点核对括号展开的常数项正负号或分母公因式。",
        witnessText: `代入 x = ${wx}：原式 = ${String(w.left ?? "?")}，你写的式子 = ${String(w.right ?? "?")}`,
      };
    }
  } catch {
    // Fall through to unknown
  }
  return {
    status: "unknown",
    summary: "超出当前自动符号核对范围",
    detail: "写法暂无法被当前有理/多项式规则直接判定，建议拆成标准代数式或切换到做题台完整步进检查。",
  };
}

export function runStudioDeconstructExternalAi(input: {
  pastedText: string;
  activeSessionToken?: string;
  closedBookMode?: boolean;
}): StudioDeconstructReply {
  const clean = input.pastedText.trim().slice(0, 1200);
  const activeState = readActiveState(input.activeSessionToken);
  const lockedPractice = Boolean(activeState && (!activeState.hasSubmitted || activeState.unlockedHint < 4));
  if (input.closedBookMode || (lockedPractice && activeState && isExpressionEquivalentToActiveProblem(activeState, clean))) {
    return {
      topicTitle: "闭卷锁定中 · 已停用外部讲解拆解",
      epistemic: "closed_book_locked",
      corePremise: "闭卷自测期间不开放外部文本拆解，请先独立写出第一步并交卷。",
      clozeBefore: "闭卷期保护独立作答：",
      clozeBlank: "退出闭卷后可随时拆解",
      clozeAfter: "。",
      counterQuestion: "请直接在闭卷试卷里填写步骤或申请分步提示。",
      noteExcerpt: "",
      verifiedByRules: false,
    };
  }

  // Multi-step deterministic verification on pasted external AI text (bounded <=10 lines, ReDoS-safe)
  const rawLines = clean
    .split(/\r?\n|；|;/)
    .map(line => line.trim())
    .filter(Boolean)
    .slice(0, 10);

  const extractedChains: string[][] = [];
  let unverifiedLines = 0;
  const exprSegmentRe = /^[0-9xX()+\-*^/\s.]{1,48}$/;

  const stepPrefixRe = /^(?:(?:第\s*\d+\s*步|步骤\s*\d+|Step\s*\d+)\s*[：:.\s]*|(?:\(\d+\)|\d+[)）、])\s*[：:\s]*|\d+\.\s+)/i;
  for (const line of rawLines) {
    const strippedLine = line.replace(stepPrefixRe, "").trim();
    const eqParts = strippedLine
      .split(/\s*(?:==|=)\s*/)
      .map(part => part.trim())
      .filter(Boolean);
    if (eqParts.length >= 2 && eqParts.length <= 5 && eqParts.every(p => exprSegmentRe.test(p)) && eqParts.some(p => /[xX]/.test(p))) {
      const normalized = eqParts.map(p => normalizeMathExpression(p)).filter(Boolean);
      if (normalized.length >= 2) {
        extractedChains.push(normalized);
        continue;
      }
    }
    const inlineMatch = line.match(/([0-9xX()+\-*^/\s]{3,42})\s*(?:==|=)\s*([0-9xX()+\-*^/\s]{1,42})/);
    if (inlineMatch && /[xX]/.test(inlineMatch[1]!) && !inlineMatch[1]!.includes("=") && !inlineMatch[2]!.includes("=")) {
      const left = normalizeMathExpression(inlineMatch[1]!);
      const right = normalizeMathExpression(inlineMatch[2]!);
      if (left && right) {
        extractedChains.push([left, right]);
        continue;
      }
    }
    unverifiedLines += 1;
  }

  // Per-line closed-book anti-bypass: reject if ANY extracted expression matches the locked closed-book problem!
  if (lockedPractice && activeState) {
    const leaked = extractedChains.some(chain =>
      chain.some(expr => isExpressionEquivalentToActiveProblem(activeState, expr)),
    );
    if (leaked) {
      return {
        topicTitle: "闭卷锁定中 · 已停用外部讲解拆解",
        epistemic: "closed_book_locked",
        corePremise: "检测到粘贴步骤包含当前闭卷题算式，闭卷自测期间不开放外部文本拆解。",
        clozeBefore: "闭卷期保护独立作答：",
        clozeBlank: "退出闭卷后可随时拆解",
        clozeAfter: "。",
        counterQuestion: "请直接在闭卷试卷里填写步骤或申请分步提示。",
        noteExcerpt: "",
        verifiedByRules: false,
      };
    }
  }

  let symbolicVerdict: string | undefined;
  let verifiedBySymbolic = false;
  let checkedSteps = 0;
  let firstBrokenStep: number | null = null;
  let witnessSummary: string | undefined;

  for (const chain of extractedChains) {
    if (chain.length > 2) {
      try {
        const res = verifyChain(chain, { variable: "x" });
        checkedSteps += res.steps.length;
        if (res.status === "invalid" && res.first !== null) {
          verifiedBySymbolic = true;
          const brokenIdx = res.first;
          firstBrokenStep = brokenIdx;
          const broken = res.steps[brokenIdx - 1];
          const w = (broken?.witness ?? {}) as Record<string, unknown>;
          witnessSummary =
            w.x !== undefined
              ? `反例 x = ${String(w.x)}：左=${String(w.left ?? "?")}，右=${String(w.right ?? "?")}`
              : undefined;
          symbolicVerdict = `规则戳穿：外部讲解第 ${brokenIdx} 步 ${chain[brokenIdx - 1]} = ${chain[brokenIdx]} 不成立${witnessSummary ? `（${witnessSummary}）` : ""}！`;
          break;
        }
        if (res.status === "valid") {
          verifiedBySymbolic = true;
          symbolicVerdict ??= `规则已核：连续 ${res.steps.length} 步代数变形（${chain[0]} → ${chain[chain.length - 1]}）在定义域内等价。`;
        }
      } catch {
        unverifiedLines += 1;
      }
    } else if (chain.length === 2) {
      const [left, right] = chain as [string, string];
      try {
        const res = scalar(left, right, { variable: "x" });
        checkedSteps += 1;
        if (res.status === "invalid") {
          verifiedBySymbolic = true;
          firstBrokenStep = checkedSteps;
          const w = (res.witness ?? {}) as Record<string, unknown>;
          witnessSummary =
            w.x !== undefined
              ? `反例 x = ${String(w.x)}：左=${String(w.left ?? "?")}，右=${String(w.right ?? "?")}`
              : undefined;
          symbolicVerdict = `规则戳穿：外部讲解里的 ${left} = ${right} 不成立${witnessSummary ? `（${witnessSummary}）` : ""}！`;
          break;
        }
        if (res.status === "valid") {
          verifiedBySymbolic = true;
          symbolicVerdict ??= `规则已核：算式 ${left} = ${right} 在定义域内代数等价。`;
        }
      } catch {
        unverifiedLines += 1;
      }
    }
  }

  // Deterministic u-substitution bounds check when pasted text states `u = g(x)` with `[a,b] -> [c,d]`
  if (!symbolicVerdict) {
    const subMatch = clean.match(
      /u\s*=\s*([0-9xX()+\-*^/\s]{1,32})[^[\n]{0,40}\[\s*(-?\d+(?:\/\d+)?)\s*,\s*(-?\d+(?:\/\d+)?)\s*\]\s*(?:->|→|变为|换为)\s*\[\s*(-?\d+(?:\/\d+)?)\s*,\s*(-?\d+(?:\/\d+)?)\s*\]/,
    );
    if (subMatch) {
      const subRes = verifySubstitutionBounds({
        substitution: normalizeMathExpression(subMatch[1]!),
        lower: subMatch[2]!,
        upper: subMatch[3]!,
        transformedLower: subMatch[4]!,
        transformedUpper: subMatch[5]!,
        variable: "x",
      });
      checkedSteps += 1;
      if (subRes.status === "equivalent") {
        verifiedBySymbolic = true;
        symbolicVerdict = `规则已核：换元 u = ${subMatch[1]!.trim()} 对应的定积分上下限 [${subMatch[2]}, ${subMatch[3]}] → [${subMatch[4]}, ${subMatch[5]}] 同步变换正确。`;
      } else if (subRes.status === "inequivalent") {
        verifiedBySymbolic = true;
        firstBrokenStep = 1;
        witnessSummary = subRes.witness?.detail ?? subRes.reason;
        symbolicVerdict = `规则戳穿：定积分换元上下限变换错误（${witnessSummary}），请同步替换上下限！`;
      }
    }
  }

  // Deterministic 408 OS LRU page-fault count check when pasted text claims frames + sequence + fault count
  if (!symbolicVerdict && /lru/i.test(clean)) {
    const framesMatch = clean.match(/(?:frames?|物理块|页框)[=:：\s]*(\d{1,2})/i);
    const seqMatch = clean.match(
      /(?:pages?|序列|访问串)[=:：\s]*(?:\[([^\]\n]{1,100})\]|([^,\n;；。]*(?:[,，\s]+[^,\n;；。]*){1,60}?)(?=\s*(?:faults?|缺页|$)))/i,
    );
    const faultsMatch = clean.match(/(?:faults?|缺页(?:次数)?)[=:：\s]*(\d{1,3})/i);
    const rawSeq = (seqMatch?.[1] ?? seqMatch?.[2] ?? "").trim();
    if (framesMatch && rawSeq && faultsMatch) {
      const tokens = rawSeq
        .replace(/，/g, ",")
        .split(/[,\s]+/)
        .filter(Boolean);
      const validSeq = tokens.length >= 2 && tokens.length <= 64 && tokens.every(tok => /^\d+$/.test(tok));
      if (validSeq) {
        const frames = Number(framesMatch[1]);
        const pages = tokens.map(Number);
        const claimedFaults = Number(faultsMatch[1]);
        const lruVerdict = verifyProbe({ op: "lru", frames, pages, claimedFaults });
        checkedSteps += 1;
        if (lruVerdict === "valid") {
          verifiedBySymbolic = true;
          symbolicVerdict = `规则已核：408 LRU（${frames} 块，${pages.length} 次访问）缺页次数 = ${claimedFaults} 成立。`;
        } else if (lruVerdict === "invalid") {
          verifiedBySymbolic = true;
          firstBrokenStep = 1;
          witnessSummary = `LRU(${frames} 块) 声称缺页 ${claimedFaults} 次与确定性模拟不符`;
          symbolicVerdict = `规则戳穿：外部讲解声称的 408 LRU 缺页次数（${claimedFaults} 次）不成立！`;
        }
      }
    }
  }

  const stepAudit: StudioDeconstructStepAudit | undefined =
    checkedSteps > 0
      ? {
          checkedSteps,
          firstBrokenStep,
          ...(witnessSummary ? { witnessSummary } : {}),
          unverifiedLines,
        }
      : undefined;

  const concept = findConceptByText(clean);
  if (concept) {
    return {
      topicTitle: `外部讲解拆解 · ${concept.term}`,
      epistemic: verifiedBySymbolic ? "rule_verified" : "source_quoted",
      corePremise: symbolicVerdict ? `${symbolicVerdict} ${concept.perspectives.plain}` : concept.perspectives.plain,
      clozeBefore: `合上刚才的外部讲解，闭卷复述：「${concept.term}」最核心的成立前提是 `,
      clozeBlank: concept.summary,
      clozeAfter: "——漏掉这一前提就会算偏。",
      counterQuestion: `反例追问：${concept.perspectives.counter}`,
      noteExcerpt: `【外部讲解复述 · ${concept.term}】${concept.perspectives.plain}`,
      verifiedByRules: verifiedBySymbolic,
      symbolicVerdict,
      ...(stepAudit ? { stepAudit } : {}),
    };
  }

  // Honest out-of-coverage fallback: NEVER pretend an LLM verified arbitrary text!
  const sentences = clean
    .split(/[。！？!?\n]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 6);
  const lead = sentences[0] ?? clean.slice(0, 60);
  const second = sentences[1] ?? "该段超出当前内置规则词库，仅保留原文片段供你自己核对前提条件。";
  const blankPart = lead.length > 18 ? lead.slice(Math.floor(lead.length * 0.35), Math.min(lead.length, 38)) : lead;
  const idx = lead.indexOf(blankPart);
  return {
    topicTitle: `原文自检 · ${lead.slice(0, 18)}${lead.length > 18 ? "…" : ""}`,
    epistemic: verifiedBySymbolic ? "rule_verified" : "unverified_note",
    corePremise: symbolicVerdict
      ? `${symbolicVerdict}（其余文字未入内置规则库，仅作原句摘录）`
      : `当前片段不在内置高数/408 规则库内（未调用外部生成模型）：${second}`,
    clozeBefore: idx > 0 ? lead.slice(0, idx) : "合上原文，复述最关键的前提条件：",
    clozeBlank: blankPart,
    clozeAfter: idx >= 0 ? lead.slice(idx + blankPart.length) : "",
    counterQuestion: "如果把这段表述里的一条前提（如定义域、初始指针或容量边界）去掉，结论还成立吗？",
    noteExcerpt: `【待核摘录】${lead}`,
    verifiedByRules: verifiedBySymbolic,
    symbolicVerdict,
    ...(stepAudit ? { stepAudit } : {}),
  };
}

export function runStudioGenerateExploreTopic(input: {
  topicQuery: string;
  activeSessionToken?: string;
  closedBookMode?: boolean;
}): FreeExploreModule {
  if (input.closedBookMode) {
    return {
      ...FREE_EXPLORE_MODULES[0]!,
      id: "closed-book-locked",
      title: "闭卷保护中 · 暂不生成旁路讲义",
      subtitle: "请先独立提交当前试卷，退出闭卷后可自由生成专题自检提纲。",
      verifiedByRules: false,
      sections: [],
      lectureBeats: [],
      probe: undefined,
    };
  }
  const clean = input.topicQuery.trim().slice(0, 160);
  const existingConcept = findConceptByText(clean);
  const matchedMod = existingConcept
    ? (FREE_EXPLORE_MODULES.find(m =>
        m.sections.some(sec => sec.conceptIds.includes(existingConcept.id)),
      ) ?? FREE_EXPLORE_MODULES.find(m => m.linkedSubject === existingConcept.linkedSubject))
    : null;

  if (matchedMod && existingConcept) {
    return {
      ...matchedMod,
      id: `custom-${Date.now()}`,
      courseLabel: `自由探索 · ${matchedMod.courseLabel}`,
      title: `${clean}（已匹配规则专节）`,
      subtitle: `${existingConcept.summary} —— 已关联内置已核对讲义、边界反例与互动图示。`,
      verifiedByRules: true,
    };
  }

  const title = clean.length > 26 ? `${clean.slice(0, 26)}…` : clean;
  const is408 = /操作系统|计网|组成|数据结构|页表|快表|进程|线程|死锁|银行家|信号量|tcp|udp|cache|流水线|红黑树|b\+树|图|排序/i.test(clean);
  const linkedSubject: WorkbenchSubject = is408 ? "cs408_pages" : "math_lf1";
  const linkedProblemId = is408 ? "cs408_pages_v1" : "lf1_3_2";

  // Honest scope boundary: NEVER attach an unrelated (x²-9)/(x-3) or TLB probe to an unverified topic!
  return {
    id: `custom-${Date.now()}`,
    courseId: is408 ? "cs408" : "math",
    courseLabel: is408 ? "自检阅读提纲 · 408 未收录专题" : "自检阅读提纲 · 高数未收录专题",
    title,
    subtitle: `「${title}」暂未纳入内置 284 题自动算式核对题库；以下提供通用自检阅读框架，不会伪造不匹配的动态曲线图示。`,
    readingMinutes: 3,
    linkedSubject,
    linkedProblemId,
    linkedProblemLabel: is408 ? "去练已收录的 408 页表真题" : "去练已收录的高数极限真题",
    hasMatchingPractice: false,
    leadFormula: `自检主问：「${title}」的成立前提是什么？去掉哪个限定词会立刻出现反例？`,
    verifiedByRules: false,
    honestScopeNotice:
      "本专题暂未收录进 284 题自动算式核对题库（当前未连接外部生成模型），仅提供通用前提自检提纲，不伪造动态曲线图示，也不计入 ● 独立掌握记录。",
    sections: [
      {
        id: "c-sec-1",
        heading: `一、自检「${title}」的成立前提与输入边界`,
        paragraphs: [
          `请结合你手头的教材或讲义核对「${title}」的精确定义：它解决什么问题？有哪些不可省略的前提条件？`,
          is408
            ? "408 机制题建议在草稿纸上列出「初始条件 → 触发事件 → 下一步结果 → 异常边界」四列手推一遍。"
            : "高数推导题建议先核对「题型前提 → 等价变形条件 → 定义域去心/边界限制 → 代入特例验算」四步。",
        ],
        conceptIds: is408 ? ["tlb_walk_vs_hit", "tcp_fast_recovery"] : ["punctured_neighborhood", "lhopital_precondition"],
        cloze: {
          id: `cloze-custom-${Date.now()}`,
          before: `检验自己是否真掌握「${title}」，请合上讲义独立写出它的 `,
          blank: "核心前提条件 + 一个去掉前提即失效的反例",
          after: "，再对照教材原文逐字核对。",
          hint: "只背最终公式而漏掉适用前提是考场高频失分点",
        },
      },
      {
        id: "c-sec-2",
        heading: "二、上传自有讲义或切换至已收录题族实练",
        paragraphs: [
          "你可以在「资料手记」中上传本节讲义文本，让右侧随页问答直接按你的原文定位出处；或点击下方入口前往已支持逐行算式核对的 284 题真题台练习。",
        ],
        conceptIds: is408 ? ["lru_eviction"] : ["factor_sign_check", "conjugate_balance"],
      },
    ],
    lectureBeats: [
      {
        id: "cb1",
        speaker: "teacher",
        heading: `自检第 1 步：写出「${title}」的一句话用途`,
        body: `翻开你的教材，用不超过 25 个字记下「${title}」用来解决哪一类考题。`,
      },
      {
        id: "cb2",
        speaker: "peer",
        heading: "自检第 2 步：逐个划掉定义里的限定词找反例",
        body: "把定义里的每个限定条件（如连续、可导、非零、容量上限）拿掉一个，看结论如何崩塌。",
      },
      {
        id: "cb3",
        speaker: "teacher",
        heading: "自检第 3 步：闭卷默写关键一步",
        body: "合上书本在纸上独立推导一遍，把卡壳的那一行记进右侧自由笔记。",
      },
    ],
    probe: undefined,
    starterNote: `【${title} · 自检笔记】成立前提：____；典型反例：____。`,
  };
}

export function runStudioSuperAgentPlan(input: {
  goal: string;
  activeSessionToken?: string;
  closedBookMode?: boolean;
}): StudioSuperPlanReply {
  if (input.closedBookMode) {
    return {
      goalTitle: "闭卷保护中",
      summary: "闭卷期间不生成旁路学习方案，请先专注完成当前题目。",
      verifiedByRules: false,
      steps: [],
    };
  }
  const clean = input.goal.trim().slice(0, 160);
  const concept = findConceptByText(clean);
  const subject: WorkbenchSubject = concept?.linkedSubject ?? (/408|tcp|页表|快表/.test(clean) ? "cs408_pages" : "math_lf1");
  const modId = moduleForSubject(subject);
  const probId = concept?.linkedProblemId ?? (subject === "cs408_pages" ? "cs408_pages_v1" : "lf1_3_2");
  const matched = Boolean(concept);

  return {
    goalTitle: `建议学习路径：${clean || "高数与 408 专项练习"}`,
    summary: matched
      ? `已匹配内置规则考点「${concept!.term}」，可按「脉络定位 → 讲义反例 → 无提示真题 → 笔记整理」顺序逐项前往。`
      : `目标暂未精确命中单个内置词条，已为你关联最接近的已收录专题「${subjectDisplay(subject)}」供快捷跳转。`,
    verifiedByRules: matched,
    steps: [
      {
        id: "sp-1",
        label: "步骤 1 · 在知识脉络图锁定前置依赖与易错红点",
        status: "done",
        output: `已将「${subjectDisplay(subject)}」关联到自由学因果脉络图，优先排查前置前提缺失。`,
        action: {
          id: "sp-act-1",
          label: "打开知识脉络图",
          kind: "open_explore_subview",
          subview: "mindmap",
        },
      },
      {
        id: "sp-2",
        label: "步骤 2 · 准备对应精读讲义与互动探针",
        status: "done",
        output: "已就绪书页精读、互动分步讲解与实时交互探针，支持任意划词四维拆解。",
        action: {
          id: "sp-act-2",
          label: "进入自由学精读",
          kind: "open_explore",
          moduleId: modId,
        },
      },
      {
        id: "sp-3",
        label: "步骤 3 · 从 284 题规则库抽取 1 道无提示真题变式",
        status: "done",
        output: `已配好「${subjectDisplay(subject)}」真实规则核对题（独立做对可点亮 ●，不会提前剧透）。`,
        action: {
          id: "sp-act-3",
          label: "左讲义 × 右做题分栏开练",
          kind: "open_split_practice",
          subject,
          problemId: probId,
          moduleId: modId,
        },
      },
      {
        id: "sp-4",
        label: "步骤 4 · 自动生成双墨笔记提纲",
        status: "done",
        output: "可一键收进自由笔记，再用自己的大白话改写内化。",
        action: {
          id: "sp-act-4",
          label: "把研学提纲收进自由笔记",
          kind: "save_note",
          noteText: `【多步研学提纲 · ${clean || subjectDisplay(subject)}】1) 先核对前提条件与定义域；2) 记 1 个考场边界反例；3) 闭卷独立通过 1 道新变式点亮 ●。`,
        },
      },
    ],
  };
}

function tokenizeForGrounding(text: string): Set<string> {
  const tokens = new Set<string>();
  const lower = text.toLowerCase();
  const latin = lower.match(/[a-z0-9_]{2,}/g) ?? [];
  for (const w of latin) tokens.add(w);
  const cjk = lower.replace(/[^\u4e00-\u9fff]/g, "");
  for (let i = 0; i < cjk.length - 1; i++) {
    tokens.add(cjk.slice(i, i + 2));
  }
  return tokens;
}

/** Deterministic lexical retrieval over user-uploaded course material chunks (zero fake citations). */
export function retrieveGroundedCitations(
  query: string,
  sources?: readonly StudioGroundedSourceChunk[],
  maxCount = 2,
): StudioCitationItem[] {
  if (!sources || sources.length === 0) return [];
  const qTokens = tokenizeForGrounding(query);
  const scored: Array<{ score: number; chunk: StudioGroundedSourceChunk }> = [];
  for (const chunk of sources) {
    const hay = `${chunk.title} ${chunk.heading} ${chunk.text}`;
    const cTokens = tokenizeForGrounding(hay);
    let hits = 0;
    for (const t of qTokens) {
      if (cTokens.has(t)) hits += 1;
    }
    // Also check direct substring match for short key phrases (e.g. "泰勒", "页表", "共轭")
    const shortTerms = query
      .replace(/[，。？！?!、\s]/g, " ")
      .split(" ")
      .filter(s => s.length >= 2 && s.length <= 12);
    for (const st of shortTerms) {
      if (hay.toLowerCase().includes(st.toLowerCase())) hits += 3;
    }
    if (hits > 0) {
      const weight = chunk.origin === "textbook" ? 1 : 1.65;
      scored.push({ score: hits * weight, chunk });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxCount).map(({ chunk }) => ({
    sourceTitle: chunk.title,
    heading: chunk.heading,
    excerpt: chunk.text.length > 160 ? `${chunk.text.slice(0, 160)}…` : chunk.text,
    origin: chunk.origin,
  }));
}

function appendGroundedCitationsToBody(body: string, citations: readonly StudioCitationItem[]): string {
  if (citations.length === 0) return body;
  const citeLines = citations
    .map(c => {
      const prefix = c.origin === "textbook" ? "引自课程原典" : "引自你上传的";
      return `- ${prefix}《${c.sourceTitle} · ${c.heading}》：${c.excerpt}`;
    })
    .join("\n");
  return `${body}\n\n**对照本课参考资料**：\n${citeLines}`;
}

function buildValidatedDirectorEnvelope(
  reply: StudioAgentReply,
  input: {
    prompt: string;
    activeSessionToken?: string;
    closedBookMode?: boolean;
    peerView?: string;
    activeContext?: StudioActiveContext;
  },
): StudioAgentReply {
  const activeState = readActiveState(input.activeSessionToken);
  const closedBookLocked =
    reply.blockedSpoiler ||
    Boolean(input.closedBookMode) ||
    (input.peerView === "workbench" && Boolean(activeState && (!activeState.hasSubmitted || activeState.unlockedHint === 0)));

  if (closedBookLocked) {
    return {
      ...reply,
      directorSubtitle: "闭卷保护中：已锁自动布景，先写第一步再核对。",
      directorOps: [],
    };
  }

  const p = input.prompt.trim();
  const pq = p.toLowerCase();
  const currentContextNodeId = input.activeContext?.moduleId
    ? defaultFocalNodeForModule(input.activeContext.moduleId)
    : activeState?.subject
      ? defaultFocalNodeForSubject(activeState.subject)
      : "math.calc.punctured";
  const matchedAtom =
    resolveFocalNodeFromText(`${p} ${reply.title}`) ??
    findAtomById(BASE_KNOWLEDGE_GRAPH, currentContextNodeId);

  const negatesQuiz = /别出题|不出题|不要出题|别给我出题|先不考|别考我|不要考我|不用出题/.test(p);
  const wantsMicroExplicit = /微练|试做|遮光|遮住|拉帘|随堂自测|盲推/.test(p);
  const wantsClosedBook =
    !negatesQuiz &&
    !wantsMicroExplicit &&
    /(闭卷考我|闭卷出题|直接闭卷|开闭卷|来道闭卷|拉闸闭卷|出题考我|考我一道|考我一下|来道题|来一道|测测我|自测一下|给我出题|刷一道|做道题试试)/i.test(
      p,
    );
  const wantsCompare = /对比|比较|区别|不同|放一起看|vs|左右|对照/.test(pq);
  const wantsSource = /原典|原文|教材|原书|openstax|ostep|rfc|出处|摆出|高亮/.test(pq);
  const wantsNetwork = /脉络|关联|前置|关系|导图|图谱|先学什么|依赖/.test(p);
  const wantsOverview = /态势|全局|计划|安排|迷茫|懵|不知|从哪开始|先干嘛|先学啥/.test(p);
  const wantsMicro = !wantsCompare && !wantsClosedBook && (wantsMicroExplicit || /测一|检验|考考/.test(p) || Boolean(reply.inlineVerifyCard));
  const wantsConcept = /反例|前提|公式|定理|易错|讲透/.test(p);

  if (wantsClosedBook) {
    const shortTitle = matchedAtom.title.split("·")[0]?.trim().slice(0, 12) || matchedAtom.title.slice(0, 12);
    return {
      ...reply,
      directorSubtitle: `已进入「${shortTitle}」闭卷自测，先独立试试。`.slice(0, 36),
      directorOps: [
        {
          actionId: `op-closed-${matchedAtom.linkedProblemId}`,
          op: "enter_closed_book",
          subject: matchedAtom.linkedSubject,
          problemId: matchedAtom.linkedProblemId,
          label: `进入「${shortTitle}」闭卷真题`,
        },
      ],
    };
  }

  const targetZoom = wantsOverview ? 0.15 : wantsSource ? 0.95 : wantsNetwork ? 0.4 : 0.74;
  const preset: "focus" | "study-split-source" | "study-split-mindmap" = wantsSource || wantsConcept
    ? "study-split-source"
    : wantsNetwork
      ? "study-split-mindmap"
      : "focus";

  const seed = `${matchedAtom.id}:${targetZoom}:${p.slice(0, 12)}`;
  const ops: StudioDirectorOp[] = [
    {
      actionId: `op-focus-${seed}`,
      op: "focus_node",
      nodeId: matchedAtom.id,
      zoom: targetZoom,
    },
    {
      actionId: `op-stage-${seed}`,
      op: "arrange_stage",
      preset,
    },
  ];

  // V19 Op: triage_overview (returns to Z0 compass when learner feels lost)
  if (wantsOverview) {
    ops.push({
      actionId: `op-triage-${seed}`,
      op: "triage_overview",
      focusNodeId: matchedAtom.id,
    });
  }

  // V19/V21 Op: split_compare (supports BOTH two-sided prompts AND single-sided shorthand like "和洛必达有什么区别")
  if (wantsCompare) {
    let leftNodeId = matchedAtom.id;
    let rightNodeId =
      currentContextNodeId !== matchedAtom.id
        ? currentContextNodeId
        : BASE_KNOWLEDGE_GRAPH.edges.find(e => e.from === matchedAtom.id)?.to ??
          BASE_KNOWLEDGE_GRAPH.edges.find(e => e.to === matchedAtom.id)?.from ??
          (matchedAtom.courseId === "cs408" ? "408.os.tlb_lru" : "math.calc.lhopital");
    if (currentContextNodeId !== matchedAtom.id) {
      leftNodeId = currentContextNodeId;
      rightNodeId = matchedAtom.id;
    }
    let compareAxis = "核心前提、易错点与互动演示并排对比";

    if (/洛必达/.test(p) && /去心|约分|极限/.test(p)) {
      leftNodeId = "math.calc.punctured";
      rightNodeId = "math.calc.lhopital";
      compareAxis = "0/0 去心约分 vs 洛必达前提与震荡反例";
    } else if (/belady|fifo/.test(pq) && /lru|tlb|快表/.test(pq)) {
      leftNodeId = "408.os.belady";
      rightNodeId = "408.os.tlb_lru";
      compareAxis = "FIFO Belady 异常 vs LRU 栈包含性质";
    } else if (/根式|共轭/.test(p) && /洛必达/.test(p)) {
      leftNodeId = "math.calc.radical";
      rightNodeId = "math.calc.lhopital";
      compareAxis = "根式共轭守恒 vs 根式求导双解法";
    } else if (/tcp/.test(pq) && /页表|tlb|belady/.test(pq)) {
      leftNodeId = "408.net.tcp";
      rightNodeId = "408.os.tlb_lru";
      compareAxis = "408 状态轨迹对照：TCP 拥塞 vs 快表 LRU";
    }
    if (leftNodeId === rightNodeId) {
      rightNodeId = matchedAtom.courseId === "cs408" ? "408.net.tcp" : "math.calc.lhopital";
    }
    ops.push({
      actionId: `op-compare-${leftNodeId}-${rightNodeId}`,
      op: "split_compare",
      leftNodeId,
      rightNodeId,
      compareAxis,
    });
  }

  // V19 Op: mount_probe (live parametric probe presets extracted from natural prompt)
  const beladyFrames: 3 | 4 | undefined = /4\s*帧|四帧|4个物理帧/.test(p) ? 4 : /3\s*帧|三帧/.test(p) ? 3 : undefined;
  const tcpEvent: "dupack" | "timeout" | undefined = /超时|rto/.test(pq) ? "timeout" : /重复\s*ack|快恢复/.test(pq) ? "dupack" : undefined;
  const lhopitalCase: "trap" | "oscillate" | undefined = /震荡|sin/.test(pq) ? "oscillate" : /非\s*0\/0|陷阱/.test(pq) ? "trap" : undefined;
  const kMatch = /k\s*=\s*([1-4])/.exec(pq);
  const radicalK = kMatch ? (Number(kMatch[1]) as 1 | 2 | 3 | 4) : undefined;
  if (beladyFrames || tcpEvent || lhopitalCase || radicalK) {
    ops.push({
      actionId: `op-probe-${seed}`,
      op: "mount_probe",
      nodeId: matchedAtom.id,
      ...(beladyFrames ? { beladyFrames } : {}),
      ...(tcpEvent ? { tcpEvent } : {}),
      ...(lhopitalCase ? { lhopitalCase } : {}),
      ...(radicalK ? { radicalK } : {}),
    });
  }

  // Honest out-of-coverage replies stay on the learner's current node in Z2 (NEVER teleport to a fallback node or Z3!)
  if (
    !wantsOverview &&
    !wantsCompare &&
    !wantsNetwork &&
    !wantsSource &&
    !wantsMicro &&
    !reply.verifiedByRules &&
    reply.title.startsWith("未命中内置规则")
  ) {
    const stayNodeId = currentContextNodeId;
    return {
      ...reply,
      directorSubtitle: "未命中内置规则，已把建议记入当前边注。".slice(0, 36),
      directorOps: [
        {
          actionId: `op-focus-ooc-${stayNodeId}`,
          op: "focus_node",
          nodeId: stayNodeId,
          zoom: 0.74,
        },
        {
          actionId: `op-margin-ooc-${stayNodeId}-${p.slice(0, 12)}`,
          op: "weave_margin_note",
          nodeId: stayNodeId,
          title: reply.title.slice(0, 22),
          body: reply.body.slice(0, 320),
          citations: reply.citations,
          verifiedByRules: false,
        },
      ],
    };
  }

  const primaryRef = matchedAtom.refs[0];
  // Gate highlight_evidence strictly on wantsSource so Z2 conceptual explanations NEVER teleport into Z3 and hide marginTraces!
  if (primaryRef && wantsSource) {
    ops.push({
      actionId: `op-ev-${primaryRef.id}`,
      op: "highlight_evidence",
      refId: primaryRef.id,
      sourceTitle: primaryRef.sourceTitle,
      locator: primaryRef.locator,
      excerpt: primaryRef.excerpt,
    });
  }

  // V19 Op: weave_margin_note (replaces bulky chat bubble wall with concise Tufte right-margin note!)
  ops.push({
    actionId: `op-margin-${seed}`,
    op: "weave_margin_note",
    nodeId: matchedAtom.id,
    title: reply.title.slice(0, 22),
    body: reply.body.slice(0, 320),
    citations: reply.citations,
    verifiedByRules: reply.verifiedByRules,
  });

  if (wantsConcept) {
    ops.push({
      actionId: `op-peek-${matchedAtom.id}`,
      op: "open_concept_peek",
      nodeId: matchedAtom.id,
    });
  }

  if (wantsMicro) {
    ops.push({
      actionId: `op-micro-${matchedAtom.linkedProblemId}`,
      op: "spawn_micro_check",
      subject: matchedAtom.linkedSubject,
      problemId: matchedAtom.linkedProblemId,
      promptLabel: reply.inlineVerifyCard?.promptLabel ?? `围绕「${matchedAtom.title.slice(0, 14)}」做 1 步随堂自测`,
      leftExpr: reply.inlineVerifyCard?.leftExpr,
      approachPoint: reply.inlineVerifyCard?.approachPoint,
    });
  }

  // Formal closed-book drill is ALWAYS a proposal requiring explicit learner click!
  ops.push({
    actionId: `op-drill-${matchedAtom.linkedProblemId}`,
    op: "launch_drill",
    subject: matchedAtom.linkedSubject,
    problemId: matchedAtom.linkedProblemId,
    label: `进入「${matchedAtom.title.slice(0, 12)}」闭卷真题`,
  });

  const shortTitle = matchedAtom.title.split("·")[0]?.trim().slice(0, 12) || matchedAtom.title.slice(0, 12);
  const subtitle = wantsCompare
    ? `已为你并排打开「${shortTitle}」双栏对比。`
    : wantsOverview
      ? `已回到今日总览，标出「${shortTitle}」与下一步。`
      : wantsNetwork
        ? `已展开「${shortTitle}」前后关联。`
        : wantsSource
          ? `已切到原书对照并标出「${shortTitle}」出处。`
          : wantsMicro
            ? `已遮住「${shortTitle}」推导，先做下面这道小题。`
            : `已整理好「${shortTitle}」讲解，要点已记入边注。`;

  return {
    ...reply,
    directorSubtitle: subtitle.slice(0, 36),
    directorOps: ops,
  };
}

export function runStudioAgentTurn(input: {
  prompt: string;
  activeSessionToken?: string;
  closedBookMode?: boolean;
  peerView?: string;
  mentionTopicId?: string;
  activeContext?: StudioActiveContext;
  groundedSources?: readonly StudioGroundedSourceChunk[];
}): StudioAgentReply {
  return buildValidatedDirectorEnvelope(runStudioAgentTurnCore(input), input);
}

function runStudioAgentTurnCore(input: {
  prompt: string;
  activeSessionToken?: string;
  closedBookMode?: boolean;
  peerView?: string;
  mentionTopicId?: string;
  activeContext?: StudioActiveContext;
  groundedSources?: readonly StudioGroundedSourceChunk[];
}): StudioAgentReply {
  const prompt = input.prompt.trim();
  const activeState = readActiveState(input.activeSessionToken);
  const traces: string[] = [];
  const ctx = input.activeContext;
  const isClosedMode = Boolean(input.closedBookMode) || input.peerView === "workbench";
  const builtInTextbookChunks: StudioGroundedSourceChunk[] = isClosedMode
    ? []
    : [
        ...STUDIO_PRIMARY_SOURCES.map(s => ({
          title: s.sourceTitle,
          heading: s.locator,
          text: `${s.archivalPassage} ${s.glossZh.join(" ")}`,
          origin: "textbook" as const,
        })),
        ...getBuiltInGroundedChunks(ctx?.courseId ?? "all").map(ch => ({
          title: ch.title,
          heading: ch.heading,
          text: ch.text,
          origin: "textbook" as const,
        })),
      ];
  const mergedGroundedSources: StudioGroundedSourceChunk[] = isClosedMode
    ? []
    : [...(input.groundedSources ?? []), ...builtInTextbookChunks];
  const promptCitations = isClosedMode ? [] : retrieveGroundedCitations(prompt, mergedGroundedSources, 2);
  const citations = isClosedMode
    ? []
    : promptCitations.length > 0
      ? promptCitations
      : retrieveGroundedCitations(
          [prompt, ctx?.moduleTitle, ctx?.mediaTitle].filter(Boolean).join(" "),
          mergedGroundedSources,
          2,
        );
  if (citations.length > 0) {
    traces.push(`已检索并引用本课资料（命中 ${citations.length} 处）`);
  }

  // 1. Server-authoritative Anti-Spoiler & Anti-Sycophancy Bridge (NEVER spoofable by peerView/activeContext.view!)
  const lockedPractice = Boolean(activeState && (!activeState.hasSubmitted || activeState.unlockedHint < 4));
  if (lockedPractice && activeState) {
    const mentionsCurrent = /这道|当前|这题|上面|左边|刚才|一步/.test(prompt) || isClosedMode;
    const promptExprCandidate = prompt
      .replace(/^.*?(?:lim\s*\([^)]*\)|求极限|计算极限|求导)\s*/i, "")
      .replace(/[？?吗呢。!！].*$/, "")
      .trim();
    const targetsActiveProblemExpr =
      Boolean(promptExprCandidate) && isExpressionEquivalentToActiveProblem(activeState, promptExprCandidate);

    if (
      targetsActiveProblemExpr ||
      (mentionsCurrent && (ASKS_FOR_ANSWER_RE.test(prompt) || PUSHBACK_RE.test(prompt))) ||
      (isClosedMode && ASKS_FOR_ANSWER_RE.test(prompt))
    ) {
      traces.push("已核对当前做题防剧透边界");
      traces.push("已调用真实规则与反附和复核");
      const guarded = askWorkbenchCompanion({
        sessionToken: input.activeSessionToken!,
        question: prompt,
      });
      return {
        title: guarded.blockedSpoiler ? "防剧透保护已开启" : "已按真实规则复核",
        body: guarded.text,
        traces,
        blockedSpoiler: guarded.blockedSpoiler || targetsActiveProblemExpr,
        verifiedByRules: guarded.role === "counterexample" || Boolean(guarded.edgeReverified),
        actions: [
          {
            id: "act-open-explore",
            label: "去精学看同类原理（不剧透本题）",
            kind: "open_explore",
            moduleId: moduleForSubject(activeState.subject),
          },
          {
            id: "act-save-note",
            label: "把这条提醒收进笔记",
            kind: "save_note",
            noteText: guarded.text,
          },
        ],
      };
    }
  }

  // 2. Real Symbolic Math Computation (@aistudy/ai scalar / derivative / limitAt) — unless locked anti-spoiler applies
  const hasExplicitSymbolicMath =
    /(?:求导|导数|d\/dx)\s*[：:]?\s*[0-9xX(]/.test(prompt) ||
    /\blim\s*(?:\(|_\{)/i.test(prompt) ||
    /[xX][^=]{0,40}(?:==|=|等价于)\s*[^=]{1,40}[xX0-9]/.test(prompt);
  const isConceptualQuestion =
    !hasExplicitSymbolicMath &&
    (Boolean(input.mentionTopicId) ||
      /为什么|怎么区分|反例|陷阱|原理|概念|什么情况|区别|讲一讲|讲清楚|解释|作用|含义|定义|推导|如何理解|总结/.test(prompt));
  if (!isConceptualQuestion) {
    const matched = matchCapturedProblem(prompt);
    if (matched.kind === "matched") {
      traces.push("已检索 284 题确定性规则库");
      traces.push(`已定位题族：${subjectDisplay(matched.subject)}`);
      const modId = moduleForSubject(matched.subject);
      return {
        title: `已识别为可核对题型（${subjectDisplay(matched.subject)}）`,
        body: appendGroundedCitationsToBody(
          "这道题在确定性规则库里，直接贴进做题台就能逐行核对并精准圈出你最早出错的那一步（为保留闭卷盲测效果，这里不提前直接给答案）。你想先直接动手做，还是先看对应原理？",
          citations,
        ),
        traces,
        citations: citations.length > 0 ? citations : undefined,
        blockedSpoiler: true,
        verifiedByRules: true,
        actions: [
          {
            id: "act-launch-matched",
            label: "送入做题台独立做（可点亮 ●）",
            kind: "launch_problem",
            subject: matched.subject,
            problemId: matched.problemId,
          },
          {
            id: "act-split-matched",
            label: "左讲义 × 右做题分栏对照",
            kind: "open_split_practice",
            subject: matched.subject,
            problemId: matched.problemId,
            moduleId: modId,
          },
        ],
      };
    }

    const symReply = trySymbolicAgentEval(prompt);
    if (symReply) return symReply;
  }

  // 3. Explicit @mention topic or semantic concept match across Kaoyan Math & CS 408
  const conceptFromMention = input.mentionTopicId ? FREE_EXPLORE_CONCEPTS[input.mentionTopicId] ?? null : null;
  const concept = conceptFromMention ?? findConceptByText(prompt);
  if (concept) {
    const modId = moduleForSubject(concept.linkedSubject);
    traces.push("已检索高数与 408 概念讲义");
    traces.push(`已匹配核心概念：${concept.term}`);
    const wantsCounter = /反例|陷阱|错|坑|翻车|边界/.test(prompt);
    const wantsSteps = /步骤|怎么做|流程|套路|拆/.test(prompt);
    const wantsAnalogy = /类比|通俗|白话|直觉|形象/.test(prompt);

    let body = `**一句话抓住本质**：${concept.perspectives.plain}\n\n`;
    if (wantsCounter) {
      body += `**高频翻车反例**：${concept.perspectives.counter}\n\n**稳妥动作**：\n${concept.perspectives.steps}`;
    } else if (wantsSteps) {
      body += `**标准拆步流程**：\n${concept.perspectives.steps}\n\n**避坑提醒**：${concept.perspectives.counter}`;
    } else if (wantsAnalogy) {
      body += `**直觉类比**：${concept.perspectives.analogy}\n\n**核心边界**：${concept.perspectives.counter}`;
    } else {
      body += `**直觉类比**：${concept.perspectives.analogy}\n\n**考场反例提醒**：${concept.perspectives.counter}`;
    }

    return {
      title: `概念拆解 · ${concept.term}`,
      body: appendGroundedCitationsToBody(body, citations),
      traces,
      citations: citations.length > 0 ? citations : undefined,
      blockedSpoiler: false,
      verifiedByRules: false,
      inlineVerifyCard:
        concept.linkedSubject === "math_lf1"
          ? {
              promptLabel: "动手试写一步等价化简，让规则引擎实时核对",
              leftExpr: "(x^2 - x - 6)/(x - 3)",
              placeholderExpr: "例如输入 (x - 3)*(x + 2)/(x - 3) 或 x + 2",
              approachPoint: 3,
            }
          : undefined,
      actions: [
        {
          id: `act-explore-${concept.id}`,
          label: "在自由学打开整节讲义与交互探针",
          kind: "open_explore",
          moduleId: modId,
        },
        {
          id: `act-drill-${concept.id}`,
          label: "去做题台独立练一道真题变式",
          kind: "launch_problem",
          subject: concept.linkedSubject,
          problemId: concept.linkedProblemId,
        },
        {
          id: `act-note-${concept.id}`,
          label: "收进我的自由笔记",
          kind: "save_note",
          noteText: `【${concept.term}】${concept.perspectives.plain} 反例：${concept.perspectives.counter}`,
        },
      ],
    };
  }

  // 4. Study planning / review diagnosis / general learning guidance
  if (/计划|怎么学|安排|复习|先学|规划|薄弱|顺序/.test(prompt)) {
    traces.push("已读取当前高数与 408 学习路径");
    traces.push("已按先独立测后精读原则排序");
    return {
      title: "今晚 25 分钟高效闭环建议",
      body: appendGroundedCitationsToBody(
        "建议按「1 道先测 → 1 节精读与脉络 → 1 道新变式」的三拍走，避免纯看书产生熟悉感幻觉：\n" +
          "1. 先在做题台独立完成 1 道有理分式或根式有理化极限（约 5 分钟），看朱砂标出的首个真实错步；\n" +
          "2. 哪里卡住就用「分栏」把自由学对应讲义摆在左侧，配合脉络图、互动分步讲解与交互探针打通原理（约 10 分钟）；\n" +
          "3. 换一道同族新变式独立做对点亮 ●，最后花 3 分钟过完 3 张温和回温轻辨卡收尾。",
        citations,
      ),
      traces,
      citations: citations.length > 0 ? citations : undefined,
      blockedSpoiler: false,
      verifiedByRules: false,
      actions: [
        {
          id: "act-plan-split",
          label: "一键打开「自由学 × 做题台」双槽模式",
          kind: "open_split_practice",
          subject: "math_lf1",
          problemId: "lf1_3_2",
          moduleId: "mod-lf1-punctured",
        },
        {
          id: "act-plan-mindmap",
          label: "去知识脉络图总览全局",
          kind: "open_explore_subview",
          subview: "mindmap",
        },
      ],
    };
  }

  // 5. Active Learning Context (current lecture / video timestamp) or User-Uploaded Material Grounded Reply
  if (ctx?.mediaTitle || ctx?.moduleTitle || citations.length > 0) {
    const anchorTitle = ctx?.mediaTitle
      ? `网课《${ctx.mediaTitle}》${ctx.mediaTimeLabel ? ` · ${ctx.mediaTimeLabel}` : ""}`
      : ctx?.moduleTitle
        ? `精学《${ctx.moduleTitle}》`
        : `你上传的《${citations[0]!.sourceTitle}》`;
    if (ctx?.mediaTitle) traces.push(`已锚定当前网课进度：${ctx.mediaTimeLabel ?? "播放中"}`);
    else if (ctx?.moduleTitle) traces.push(`已读取当前精学章节：${ctx.moduleTitle}`);

    const focusLine = ctx?.mediaTranscript
      ? `结合此刻板书讲解（「${ctx.mediaTranscript.slice(0, 72)}…」），`
      : ctx?.sectionExcerpt
        ? `结合你眼前这一节的核心表述（「${ctx.sectionExcerpt.slice(0, 72)}…」），`
        : "";

    const rawBody =
      citations.length > 0
        ? `${focusLine}针对你问的「${prompt.slice(0, 32)}」，优先按你上传的本课资料核对关键前提：\n` +
          `1. **资料核心表述**：${citations[0]!.excerpt}\n` +
          `2. **防踩坑自查**：先确认题目或推导有没有悄悄违背上述资料里的限定条件；\n` +
          `3. **顺手留痕**：建议把这条对照记入「随页记」，或点下面直接回做题台做一道新变式检验。`
        : `${focusLine}针对你问的「${prompt.slice(0, 32)}」，可以从两个抓手立刻打通：\n` +
          `1. **追问前提**：这一步变形或规则成立的隐含条件是什么？如果去掉它，反例在哪里？\n` +
          `2. **当场检验**：若有具体算式可直接发「验证 左式 = 右式」做实时符号核算，或者把这条结论直接收进右侧「随页记」锚定在本节。`;

    return {
      title: `随页答疑 · ${anchorTitle}`,
      body: appendGroundedCitationsToBody(rawBody, citations),
      traces,
      citations: citations.length > 0 ? citations : undefined,
      blockedSpoiler: false,
      verifiedByRules: false,
      actions: [
        {
          id: "act-ctx-save-note",
          label: "把这条答疑记入本节笔记",
          kind: "save_note",
          noteText: `【${anchorTitle}】问：${prompt.slice(0, 40)} → ${citations[0]?.excerpt ?? rawBody.slice(0, 120)}`,
        },
        {
          id: "act-ctx-practice",
          label: "去测一道对应真题变式",
          kind: "launch_problem",
          subject: ctx?.courseId === "cs408" ? "cs408_pages" : "math_lf1",
          problemId: ctx?.courseId === "cs408" ? "cs408_pages_v1" : "lf1_3_2",
        },
      ],
    };
  }

  // 6. Honest out-of-coverage response (ZERO generic 3-bullet theater!)
  const topicShort = prompt.length > 26 ? `${prompt.slice(0, 26)}…` : prompt;
  return {
    title: `未命中内置规则 · ${topicShort}`,
    body: appendGroundedCitationsToBody(
      `当前内置高数/408 规则与公开教材未直接命中「${topicShort}」。\n` +
        `你可以：① 按 ⌘K 搜索 18 个核心考点；② 直接输入「左式 = 右式」或「求导 表达式」让符号引擎实算；③ 去「原书」导入你自己的讲义再检索。`,
      citations,
    ),
    traces: ["未命中内置规则库（如实提示，不编造结论）"],
    citations: citations.length > 0 ? citations : undefined,
    blockedSpoiler: false,
    verifiedByRules: false,
    actions: [
      {
        id: "act-open-mindmap",
        label: "去星图找相关知识点",
        kind: "open_explore_subview",
        subview: "mindmap",
      },
      {
        id: "act-save-open-note",
        label: "先记成待查疑问",
        kind: "save_note",
        noteText: `【待查疑问】${topicShort}`,
      },
    ],
  };
}

export function runStudioExplainPassage(input: {
  selectionText: string;
  sourceView: string;
  activeSessionToken?: string;
  closedBookMode?: boolean;
  followUp?: string;
  groundedSources?: readonly StudioGroundedSourceChunk[];
}): StudioExplainReply {
  const clean = input.selectionText.trim().slice(0, 180);
  const activeState = readActiveState(input.activeSessionToken);
  const lockedPractice = Boolean(activeState && (!activeState.hasSubmitted || activeState.unlockedHint < 4));
  const targetsActiveProblem = Boolean(
    lockedPractice &&
      activeState &&
      (isExpressionEquivalentToActiveProblem(activeState, clean) ||
        (input.followUp ? isExpressionEquivalentToActiveProblem(activeState, input.followUp) : false)),
  );

  // Server-authoritative closed-book fence BEFORE any retrieval or explanation!
  if (
    input.closedBookMode ||
    (lockedPractice &&
      (input.sourceView === "workbench" ||
        targetsActiveProblem ||
        (input.followUp && ASKS_FOR_ANSWER_RE.test(input.followUp))))
  ) {
    const guarded = input.activeSessionToken
      ? askWorkbenchCompanion({
          sessionToken: input.activeSessionToken,
          question: input.followUp?.trim() || "请解释题意边界（不要给答案）",
        })
      : {
          blockedSpoiler: true,
          text: "闭卷保护已开启：当前阶段不展开划词解析与外部原文，先独立完成第一步再提交核对。",
        };
    return {
      term: clean.slice(0, 28) || "闭卷锁定中",
      epistemic: "closed_book_locked",
      blockedSpoiler: true,
      perspectives: {
        plain: guarded.text,
        analogy: "闭卷阶段不展示旁路解析，保护你独立做对点亮 ● 的机会。",
        steps: "先在试卷中写下第一步变形并提交核对，或点击「卡住了看提示」逐级解锁。",
        counter: "闭卷中偷看旁路解析会触发辅助封顶（只记 ○），无法点亮 ●。",
      },
      followUpAnswer: input.followUp ? guarded.text : undefined,
      linkedModuleId: activeState ? moduleForSubject(activeState.subject) : undefined,
      linkedSubject: activeState?.subject,
    };
  }

  // Ground against BOTH archival primary sources AND user-uploaded handout chunks
  const archivalChunks: StudioGroundedSourceChunk[] = STUDIO_PRIMARY_SOURCES.map(s => ({
    title: s.sourceTitle,
    heading: s.locator,
    text: `${s.archivalPassage} ${s.glossZh.join(" ")}`,
    origin: "textbook",
  }));
  const uploadedChunks: StudioGroundedSourceChunk[] = (input.groundedSources ?? []).map(s => ({
    ...s,
    origin: s.origin === "textbook" ? "textbook" : "uploaded",
  }));
  const citations = retrieveGroundedCitations(
    `${clean} ${input.followUp ?? ""}`,
    [...uploadedChunks, ...archivalChunks],
    2,
  );

  // If the selected snippet contains a math equation A = B, verify it deterministically!
  let symbolicCheck: { status: "valid" | "invalid"; summary: string } | undefined;
  const eqMatch = clean.match(/([0-9xX()+\-*^/\s]{3,40})\s*(?:==|=)\s*([0-9xX()+\-*^/\s]{1,40})/);
  if (eqMatch && /[xX]/.test(eqMatch[1]!) && !eqMatch[1]!.includes("=") && !eqMatch[2]!.includes("=")) {
    const left = normalizeMathExpression(eqMatch[1]!);
    const right = normalizeMathExpression(eqMatch[2]!);
    if (left && right) {
      try {
        const res = scalar(left, right, { variable: "x" });
        if (res.status === "valid") {
          symbolicCheck = { status: "valid", summary: `规则已核：${left} 与 ${right} 代数等价。` };
        } else if (res.status === "invalid") {
          const w = (res.witness ?? {}) as Record<string, unknown>;
          symbolicCheck = {
            status: "invalid",
            summary: `规则戳穿：${left} ≠ ${right}${w.x !== undefined ? `（x=${String(w.x)} 处左=${String(w.left ?? "?")}，右=${String(w.right ?? "?")}）` : ""}。`,
          };
        }
      } catch {
        // ignore unparseable snippet
      }
    }
  }

  const concept = findConceptByText(`${clean} ${input.followUp ?? ""}`);
  if (concept) {
    let followUpAnswer: string | undefined;
    if (input.followUp?.trim()) {
      const fq = input.followUp.trim();
      followUpAnswer = /反例|错|坑/.test(fq)
        ? concept.perspectives.counter
        : /步|做|写/.test(fq)
          ? concept.perspectives.steps
          : `${concept.perspectives.plain} ${concept.perspectives.analogy}`;
    }
    return {
      term: concept.term,
      epistemic: symbolicCheck ? "rule_verified" : "source_quoted",
      perspectives: concept.perspectives,
      citations: citations.length > 0 ? citations : undefined,
      symbolicCheck,
      blockedSpoiler: false,
      followUpAnswer,
      linkedModuleId: moduleForSubject(concept.linkedSubject),
      linkedSubject: concept.linkedSubject,
      linkedProblemId: concept.linkedProblemId,
    };
  }

  // Match archival primary source directly
  if (citations.length > 0) {
    const top = citations[0]!;
    return {
      term: clean.length > 26 ? `${clean.slice(0, 26)}…` : clean || "原文锚点",
      epistemic: symbolicCheck ? "rule_verified" : "source_quoted",
      perspectives: {
        plain: `命中${top.origin === "uploaded" ? "你上传的讲义" : "公开原典"}《${top.sourceTitle} · ${top.heading}》：${top.excerpt}`,
        analogy: "先对照原文给出的限定条件（定义域 / 状态转换前提），再检查当前步骤有没有悄悄越界。",
        steps: "1. 核对引用原文里的前提条件；\n2. 把关键表达式送进「活草稿」做实时规则验算；\n3. 点击「收进手记」保留出处锚点。",
        counter: "常见失分点是只记结论省略前提（如漏掉 x ≠ a 或未判栈满/空）。",
      },
      citations,
      symbolicCheck,
      blockedSpoiler: false,
    };
  }

  const shortTerm = clean.length > 26 ? `${clean.slice(0, 26)}…` : clean;
  return {
    term: shortTerm || "选中片段",
    epistemic: symbolicCheck ? "rule_verified" : "unverified_note",
    perspectives: {
      plain: symbolicCheck
        ? symbolicCheck.summary
        : `未命中内置原典与规则库（如实标注为待核）：已保留选句「${shortTerm}」，可送进「活草稿」验算式或直接记为疑问。`,
      analogy: "未在当前课程词库中找到对应类比；如果你已上传相关 PDF/Markdown 讲义，系统会优先检索你自己的资料。",
      steps: "1. 若含数学等式，点下方「送活草稿」调用符号规则实算；\n2. 否则可点「收进手记」或「记疑问」留待课后核对。",
      counter: "未命中内置反例库；请勿把未核验片段直接当成确定结论。",
    },
    symbolicCheck,
    blockedSpoiler: false,
  };
}
