import "server-only";

import { createHash, randomBytes } from "node:crypto";
import {
  signWorkbenchState as signState,
  transcriptFingerprint,
  verifyWorkbenchState as verifyState,
  type CustomRadicalLimitSpec,
  type CustomRationalLimitSpec,
  type SignedWorkbenchState,
} from "./workbench-session-token";
import {
  decideAntiSycophancyAction as decide,
  derivative,
  limitAt,
  createAntiSycophancyState as priorState,
  scalar,
  updateAntiSycophancyState as update,
  verifyChain,
  verifyStep,
  type PageRow,
  type SymbolicDomain,
  type SymbolicStepResult,
  type TcpRow,
} from "@aistudy/ai";
import {
  evaluateDualMasteryAttempt,
  type DualMasteryAttemptSubmission,
  type DualMasteryHelpRelease,
} from "@aistudy/domain";
import {
  evaluateDraftOverlayGate,
  type CohortStratumMetrics,
} from "./draft-overlay-guard";
import {
  buildDistinctL3Sibling,
  buildDistinctLF2Sibling,
  buildDistinctLF3Sibling,
  buildLF1Problem,
  buildLF2SamplePaperDraft,
  buildLF3SamplePaperDraft,
  buildSamplePaperDraft,
  buildZeroAnswerEnvelope,
  CS408_PAGES_ALL,
  CS408_TCP_ALL,
  LF1_ALL_PARAMS,
  LF2_ALL_PROBLEMS,
  LF3_ALL_PROBLEMS,
  pickNextCs408PagesVariant,
  pickNextCs408TcpVariant,
  pickNextLF1Variant,
  pickNextLF2Variant,
  pickNextLF3Variant,
  resolveCs408PagesById,
  resolveCs408TcpById,
  resolveLF1ById,
  resolveLF2ById,
  resolveLF3ById,
  type LF1ProblemRecord,
  type LF2ProblemRecord,
  type LF3ProblemRecord,
} from "./lf1-generator";
import { getSafeFormulaPeekForSubject } from "./knowledge-atom-graph";
import type {
  CompanionReplyResponse,
  Cs408PageOutcome,
  Cs408TcpClaim,
  ErrorProbeSeed,
  FormulaPeekResponse,
  HintPublicState,
  HintTier,
  LF1Finding,
  ProblemEnvelope,
  ReleasedHintCard,
  StepCheckRow,
  VerifyWorkbenchResponse,
  WorkbenchSubject,
} from "./workbench-contract";

/**
 * Server-authoritative LF1 & CS408 PracticeWorkbench service.
 * - Zero SQL migrations (D16): carries tamper-proof HMAC-signed opaque session state.
 * - Zero client answer leaks (D-06): browser only receives ProblemEnvelope & unlocked hints.
 * - Real repository verifiers: w3-chain, w3-probe, w3-expression, w3-machines,
 *   anti-sycophancy-gate, and dual-mastery-ledger.
 */

const DWELL_MS: Record<1 | 2 | 3, number> = { 1: 6000, 2: 10000, 3: 15000 };

const DEFAULT_SAMPLE_COHORT: CohortStratumMetrics = {
  stratumId: "single-column-clean",
  sampleCount: 120,
  localizedHits: 108, // Wilson 95% LCB = 0.844 >= 0.80
  medianIoU: 0.74,
  falsePositiveOnCorrectCount: 0,
};

const COLD_START_UNVERIFIED_COHORT: CohortStratumMetrics = {
  stratumId: "handwritten-cold-start",
  sampleCount: 12,
  localizedHits: 10, // Wilson 95% LCB = 0.605 < 0.80 -> safe fallback to step list
  medianIoU: 0.62,
  falsePositiveOnCorrectCount: 0,
};

// SignedWorkbenchState, signState and verifyState are imported from ./workbench-session-token
// so Server Components (/try, /opening/practice) and App Router API routes share one signing key.

/**
 * Deterministic handwritten/typed LaTeX + implicit-multiplication normalizer (Wave 4B P0 #3).
 * Never runs eval; converts common Kaoyan handwritten forms into w3-expression algebra syntax.
 */
const TRANSCENDENTAL_RE = /\b(?:sin|cos|tan|ln|exp)\s*\(|\be\^/i;
function hasTranscendentalFunc(expr: string): boolean {
  return TRANSCENDENTAL_RE.test(expr);
}

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
};

export function normalizeMathExpression(raw: string): string {
  let s = raw.trim();
  // Strip leading labels & limit operators (e.g. "原式 =", "= ", "\lim_{x\to 3}", "lim (x->3)")
  s = s.replace(/^(?:解\s*[：:]\s*)?(?:原式\s*)?=\s*/, "");
  s = s.replace(/^\\?lim\s*(?:_\{[^}]*\}|\([^)]*\))?\s*/i, "");
  // Convert Unicode superscripts BEFORE bare trig argument wrapping so "cos x²" -> "cos(x^2)" (not "cos(x)^2")
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, m => `^${Array.from(m).map(ch => SUPERSCRIPT_DIGITS[ch] ?? ch).join("")}`);
  // Convert LaTeX \sqrt{A} and Unicode √(A) / √x -> sqrt(...)
  let guard = 0;
  while (/\\sqrt\{([^{}]+)\}/.test(s) && guard++ < 8) {
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, "sqrt($1)");
  }
  guard = 0;
  while (/\be\^\{([^{}]+)\}/.test(s) && guard++ < 8) {
    s = s.replace(/\be\^\{([^{}]+)\}/g, "exp($1)");
  }
  s = s
    .replace(/√\s*\(/g, "sqrt(")
    .replace(/√\s*([0-9]+|x\b)/g, "sqrt($1)")
    .replace(/\\(sin|cos|tan|ln|exp)\b/gi, "$1")
    .replace(/\b(sin|cos|tan|ln|exp|sqrt)\s*\(/gi, (_, fn: string) => `${fn.toLowerCase()}(`)
    .replace(/\b(sin|cos|tan|ln|exp)\s+([0-9]*x(?:\^[0-9]+)?)\b/gi, (_, fn: string, arg: string) => `${fn.toLowerCase()}(${arg})`);
  // Convert simple non-nested LaTeX \frac{A}{B} -> ((A)/(B))
  guard = 0;
  while (/\\frac\{([^{}]+)\}\{([^{}]+)\}/.test(s) && guard++ < 8) {
    s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "(($1)/($2))");
  }
  s = s
    .replace(/\\left|\\right/g, "")
    .replace(/\\cdot|\\times|[×·]/g, "*")
    .replace(/[−–—]/g, "-")
    .replace(/（/g, "(")
    .replace(/）/g, ")");
  // Restore implicit multiplication while keeping function names intact
  s = s
    .replace(/\)\s*\(/g, ")*(")
    .replace(/\)\s*((?:sqrt|sin|cos|tan|ln|exp)\(|e\^|x\b)/gi, ")*$1")
    .replace(/(\d)\s*((?:sqrt|sin|cos|tan|ln|exp)\(|e\^|x\b|\()/gi, "$1*$2")
    .replace(/\b(x)\s*(\(|(?:sqrt|sin|cos|tan|ln|exp)\(|e\^)/gi, "$1*$2");
  return s.trim();
}

/**
 * Splits trailing numeric substitution step from handwritten paper drafts
 * (e.g. "代入 x = 3 得 极限 = 5" or "3 + 2 = 5" or "= 5") so correct paper drafts
 * are NEVER falsely circled in vermilion (Wave 4B P0 #3).
 */
type ExactRat = readonly [bigint, bigint];

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function makeRat(n: bigint, d: bigint): ExactRat | null {
  if (d === 0n) return null;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcdBigInt(n, d);
  const rn = n / g;
  const rd = d / g;
  // Bound bit width to prevent adversarial huge-exponent DoS
  if (rn.toString().length > 48 || rd.toString().length > 48) return null;
  return [rn, rd];
}

function formatRat(r: ExactRat): string {
  return r[1] === 1n ? String(r[0]) : `${r[0]}/${r[1]}`;
}

function ratEq(a: ExactRat, b: ExactRat): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function parseNumberLiteralToRat(tok: string): ExactRat | null {
  const m = /^(\d*)(?:\.(\d+))?$/.exec(tok);
  if (!m || (!m[1] && !m[2])) return null;
  const intStr = m[1] || "0";
  const fracStr = m[2] || "";
  if (intStr.length > 18 || fracStr.length > 18) return null;
  const den = 10n ** BigInt(fracStr.length);
  const num = BigInt(intStr) * den + (fracStr ? BigInt(fracStr) : 0n);
  return makeRat(num, den);
}

/**
 * Exact BigInt rational arithmetic evaluator (Dot Wave 7 P1 #5 + Gemini P1 #4):
 * Zero floating-point tolerance (1 !== 1.0000000001); supports parentheses, leading ".5", and exact fractions.
 */
function evalConstRational(input: string): ExactRat | null {
  const compact = input.replace(/[−–—]/g, "-").replace(/\s+/g, "");
  if (!compact || compact.length > 160) return null;
  const tokens = compact.match(/\d+\.\d+|\.\d+|\d+|[+\-*/()]/g);
  if (!tokens || tokens.join("") !== compact) return null;
  let pos = 0;
  function parseExpr(): ExactRat | null {
    let val = parseTerm();
    if (!val) return null;
    while (pos < tokens!.length && (tokens![pos] === "+" || tokens![pos] === "-")) {
      const op = tokens![pos++]!;
      const rhs = parseTerm();
      if (!rhs) return null;
      val =
        op === "+"
          ? makeRat(val[0] * rhs[1] + rhs[0] * val[1], val[1] * rhs[1])
          : makeRat(val[0] * rhs[1] - rhs[0] * val[1], val[1] * rhs[1]);
      if (!val) return null;
    }
    return val;
  }
  function parseTerm(): ExactRat | null {
    let val = parseFactor();
    if (!val) return null;
    while (pos < tokens!.length && (tokens![pos] === "*" || tokens![pos] === "/")) {
      const op = tokens![pos++]!;
      const rhs = parseFactor();
      if (!rhs) return null;
      if (op === "/") {
        if (rhs[0] === 0n) return null;
        val = makeRat(val[0] * rhs[1], val[1] * rhs[0]);
      } else {
        val = makeRat(val[0] * rhs[0], val[1] * rhs[1]);
      }
      if (!val) return null;
    }
    return val;
  }
  function parseFactor(): ExactRat | null {
    if (pos >= tokens!.length) return null;
    const tok = tokens![pos]!;
    if (tok === "-") {
      pos++;
      const inner = parseFactor();
      return inner ? makeRat(-inner[0], inner[1]) : null;
    }
    if (tok === "+") {
      pos++;
      return parseFactor();
    }
    if (tok === "(") {
      pos++;
      const inner = parseExpr();
      if (!inner || tokens![pos] !== ")") return null;
      pos++;
      return inner;
    }
    pos++;
    return parseNumberLiteralToRat(tok);
  }
  const out = parseExpr();
  return out && pos === tokens.length ? out : null;
}

/**
 * Normalizes integer, fraction ("2/4" -> "1/2"), LaTeX "\frac{1}{2}", parenthesized constant "(4+1)/(4-1)",
 * or exact decimal (".5" / "0.5" -> "1/2") into canonical rational string accepted by w3-arithmetic.read().
 */
export function normalizeRationalClaim(raw: string): string {
  const pre = normalizeMathExpression(raw);
  if (!pre) return "";
  if (!/[a-zA-Z]/.test(pre)) {
    const exact = evalConstRational(pre);
    if (exact) return formatRat(exact);
  }
  return pre.replace(/^\+/, "").replace(/\s+/g, "");
}

export function splitPaperStepsAndLimit(
  rawSteps: readonly string[],
  explicitLimit?: string,
  expectedApproachPoint?: number,
): {
  algebraicSteps: string[];
  limitClaim: string;
  arithmeticError?: { expression: string; reason: string };
} {
  const nonEmpty = rawSteps.map(s => s.trim()).filter(Boolean);
  let limitClaim = normalizeRationalClaim(explicitLimit ?? "");
  const algebraicSteps: string[] = [];
  let arithmeticError: { expression: string; reason: string } | undefined;

  const exactRatsAgree = (a: string, b: string): boolean => {
    const ra = evalConstRational(normalizeMathExpression(a));
    const rb = evalConstRational(normalizeMathExpression(b));
    return ra !== null && rb !== null && ratEq(ra, rb);
  };

  for (let i = 0; i < nonEmpty.length; i++) {
    const line = nonEmpty[i]!;
    const isLast = i === nonEmpty.length - 1;

    // Dot Wave 7 P1 #1: Never silently strip a wrong approach point written in lim_{x->k} or 代入 x = k!
    if (typeof expectedApproachPoint === "number") {
      const limSubMatch = /(?:lim\s*(?:_\{|\()\s*x\s*(?:\\to|->|→)\s*|代入\s*x\s*=\s*)(-?\d+(?:\/\d+)?(?:\.\d+)?)/i.exec(
        line.replace(/[−–—]/g, "-"),
      );
      if (limSubMatch) {
        const claimedAt = evalConstRational(limSubMatch[1]!);
        const expectedAt = makeRat(BigInt(expectedApproachPoint), 1n);
        if (!claimedAt || !expectedAt || !ratEq(claimedAt, expectedAt)) {
          arithmeticError = {
            expression: line,
            reason: `这里写的趋近点或代入点是 x = ${limSubMatch[1]}，与题干的 x → ${expectedApproachPoint} 不一致，请按题干趋近点重新代入。`,
          };
          continue;
        }
      }
    }

    // Detect explicit final substitution prose ONLY on the last line (Dot P1 #4 + R2 P1 #1)
    const proseMatch = /(?:极限|结果|得)\s*=\s*(-?(?:\d+(?:\.\d+)?|\.\d+)(?:\/-?\d+)?)\s*$/.exec(
      line.replace(/[−–—]/g, "-"),
    );
    if (isLast && proseMatch) {
      const rhsRat = evalConstRational(proseMatch[1]!);
      const rhsNorm = rhsRat ? formatRat(rhsRat) : proseMatch[1]!;
      const prefix = line.slice(0, proseMatch.index).trim().replace(/[，,；;。]+$/, "").trim();
      const safeSubPrefix =
        !prefix || /^(?:代入\s*x\s*=\s*-?\d+(?:\.\d+)?(?:\s*得)?|约分(?:得)?|原式|极限值?)$/.test(prefix.replace(/[−–—]/g, "-"));
      if (safeSubPrefix) {
        if (!limitClaim) {
          limitClaim = rhsNorm;
          continue;
        }
        if (exactRatsAgree(limitClaim, rhsNorm)) continue;
        arithmeticError = {
          expression: line,
          reason: "末行写出的结果与下方最终极限值不一致，请统一后再核对。",
        };
        continue;
      }
      const normPrefix = normalizeMathExpression(prefix);
      const prefixEq = /^([^=]+)=\s*([^=]+)$/.exec(normPrefix);
      if (prefixEq && !/[a-zA-Z]/.test(normPrefix)) {
        if (!exactRatsAgree(prefixEq[1]!, prefixEq[2]!) || !exactRatsAgree(prefixEq[2]!, rhsNorm)) {
          arithmeticError = {
            expression: line,
            reason: "这一步的算术等式左右不相等，请重新核对这里的加减乘除计算。",
          };
          continue;
        }
        if (!limitClaim) {
          limitClaim = rhsNorm;
          continue;
        }
        if (exactRatsAgree(limitClaim, rhsNorm)) continue;
        arithmeticError = {
          expression: line,
          reason: "末行写出的结果与下方最终极限值不一致，请统一后再核对。",
        };
        continue;
      }
    }

    const normalized = normalizeMathExpression(line);
    // Exact constant arithmetic evaluation equality on last line (supports "(4+1)/(4-1) = 5/3" and "= 1/2")
    const constEqMatch = /^([^=]*)=\s*([^=]+)$/.exec(normalized);
    if (isLast && constEqMatch && !/[a-zA-Z]/.test(normalized)) {
      const lhs = constEqMatch[1]!.trim();
      const rhsRaw = constEqMatch[2]!.trim();
      const rhsRat = evalConstRational(rhsRaw);
      const lhsRat = lhs ? evalConstRational(lhs) : null;
      if (rhsRat && (!lhs || lhsRat !== null)) {
        if (lhs && lhsRat && !ratEq(lhsRat, rhsRat)) {
          arithmeticError = {
            expression: line,
            reason: "这一步的算术等式左右不相等，请重新核对这里的加减乘除计算。",
          };
          continue;
        }
        const rhsNorm = formatRat(rhsRat);
        if (!limitClaim) {
          limitClaim = rhsNorm;
          continue;
        }
        if (exactRatsAgree(limitClaim, rhsNorm)) continue;
        arithmeticError = {
          expression: line,
          reason: "末行算出的结果与下方最终极限值不一致，请统一后再核对。",
        };
        continue;
      }
    }

    // Pure constant expression on last line (e.g. "3 + 2" or "(4+1)/(4-1)") -> exact rational reduction
    if (isLast && !/[a-zA-Z=]/.test(normalized)) {
      const pureRat = evalConstRational(normalized);
      if (pureRat) {
        const pureNorm = formatRat(pureRat);
        if (!limitClaim) {
          limitClaim = pureNorm;
          continue;
        }
        if (exactRatsAgree(limitClaim, pureNorm)) continue;
        arithmeticError = {
          expression: line,
          reason: "末行算出的数值与下方最终极限值不一致，请统一后再核对。",
        };
        continue;
      }
    }
    algebraicSteps.push(normalized);
  }

  return { algebraicSteps, limitClaim, arithmeticError };
}

function exactRationalLimitOf(sourceAscii: string, approachPoint: number): string | null {
  const res = limitAt(sourceAscii, String(approachPoint), "0");
  if (res.status === "valid") return "0";
  if (res.status === "invalid" && typeof res.witness?.actual === "string") return res.witness.actual;
  return null;
}

function prettifyMathAscii(expr: string): string {
  return expr
    .replace(/\bsqrt\(/g, "√(")
    .replace(/\^2\b/g, "²")
    .replace(/\^3\b/g, "³")
    .replace(/(\d)\*(x|\()/g, "$1$2")
    .replace(/\)\*\(/g, ")(")
    .replace(/\s*-\s*/g, " − ")
    .replace(/^\s*−\s*/, "−")
    .replace(/\(\s*−\s*/g, "(−")
    .replace(/\s+/g, " ")
    .trim();
}

function customRadicalSpecToLF3(problemId: string, s: CustomRadicalLimitSpec): LF3ProblemRecord {
  const base: LF3ProblemRecord = {
    problemId, a: s.approachPoint, k: s.k, b: s.b, c: s.c, m: s.m, answerRational: "0",
    radicandPretty: s.radicandPretty, radicandAscii: s.radicandAscii,
    numeratorPretty: s.numeratorPretty, denominatorPretty: s.denominatorPretty,
    sourceAscii: s.sourceAscii, conjugateStepAscii: s.sourceAscii,
    reducedStepAscii: `${s.k}/(${s.m === 1 ? "" : `${s.m}*`}(sqrt(${s.radicandAscii}) + ${s.c}))`,
    wrongForgotDenConjugateAscii: `${s.k}/${s.m}`, wrongForgotDenLimit: s.m === 1 ? String(s.k) : `${s.k}/${s.m}`,
    sampleLines: [], conceptLabel: "自选高数 · 含根式 0/0 有理化极限",
  };
  const mapped = transformRadicalToRationalU(s.sourceAscii, base);
  const ans = !("reason" in mapped) ? exactRationalLimitOf(mapped.uExpr, s.c) : null;
  return ans ? { ...base, answerRational: ans } : base;
}

function renderCustomRationalHintTierContent(spec: CustomRationalLimitSpec, tier: HintTier): ReleasedHintCard {
  const a = spec.approachPoint;
  if (a === 0 && hasTranscendentalFunc(spec.sourceAscii)) {
    if (tier === 1) {
      return {
        tier: 1, title: "1. 方向",
        body: "加减法中切忌直接用一阶等价无穷小替换（如 tan x ~ x、sin x ~ x 会把主项误消为 0）。请把超越项按麦克劳林展开到首个非零项再约分。",
      };
    }
    if (tier === 2) {
      return {
        tier: 2, title: "2. 关键式",
        body: "常用展开：sin x = x − x³/6 + o(x³)，tan x = x + x³/3 + o(x³)，cos x = 1 − x²/2 + o(x²)，eˣ = 1 + x + x²/2 + o(x²)，ln(1+x) = x − x²/2 + o(x²)。",
      };
    }
    if (tier === 3) {
      return {
        tier: 3, title: "3. 换了题型的同类例题",
        body: spec.sourceAscii.includes("cos")
          ? "例：求 lim(x→0) (sin x − x)/x³。不能用 sin x ~ x 得 0；展开 sin x = x − x³/6 + o(x³)，相减除以 x³ 得 −1/6。"
          : "例：求 lim(x→0) (1 − cos x)/x²。展开 cos x = 1 − x²/2 + o(x²)，分子为 x²/2 + o(x²)，除以 x² 得 1/2。",
      };
    }
    const ans = exactRationalLimitOf(spec.sourceAscii, 0) ?? "—";
    return {
      tier: 4, title: "4. 本题完整解（记 ○）",
      body: `① 对分子/分母中的超越项在 x = 0 处做麦克劳林展开至首个非零项；② 合并同类项后与 x 的同阶幂约分；③ 令 x → 0 得最终极限值 = ${ans}。`,
    };
  }
  const zf = a === 0 ? "x" : a > 0 ? `(x − ${a})` : `(x + ${Math.abs(a)})`;
  if (tier === 1) {
    return {
      tier: 1, title: "1. 方向",
      body: spec.isZeroOverZero
        ? `先将 x = ${a} 代入分子与分母：两者均趋近 0（0/0 型未定式），可在去心邻域 x ≠ ${a} 拆出公因式 ${zf} 约分，或上下分别求导用洛必达法则。`
        : `先把 x = ${a} 代入分母检验：分母在 x = ${a} 处并不为 0（非 0/0 型），禁用洛必达求导，直接把 x = ${a} 代入原式相除即可。`,
    };
  }
  if (tier === 2) {
    return {
      tier: 2, title: "2. 关键式",
      body: spec.isZeroOverZero
        ? `因式约分法：分子与分母都含零因子 ${zf}；洛必达法：确认 0/0 后，分别对分子 (${spec.numeratorPretty}) 与分母 (${spec.denominatorPretty}) 对 x 求导后再代入 x = ${a}（若仍为 0/0 型可继续约分或再次求导）。`
        : `连续分式在分母非零点满足极限商法则：分别算出分子与分母在 x = ${a} 的值，再化为最简分数。`,
    };
  }
  if (tier === 3) {
    const actualAns = exactRationalLimitOf(spec.sourceAscii, a);
    const candidates = spec.isZeroOverZero
      ? [
          { a: 1, ans: "3", body: "例：求 lim(x→1) (x³ − 1)/(x − 1)。确认 0/0 型后，分子分解为 (x − 1)(x² + x + 1)，在 x ≠ 1 约分得 x² + x + 1，代入 x = 1 得 3。" },
          { a: -2, ans: "-4", body: "例：求 lim(x→−2) (x² − 4)/(x + 2)。确认 0/0 型后，分子分解为 (x + 2)(x − 2)，在 x ≠ −2 约分得 x − 2，代入 x = −2 得 −4。" },
          { a: 4, ans: "8", body: "例：求 lim(x→4) (x² − 16)/(x − 4)。确认 0/0 型后，分子分解为 (x − 4)(x + 4)，在 x ≠ 4 约分得 x + 4，代入 x = 4 得 8。" },
        ]
      : [
          { a: 0, ans: "1/2", body: "例：求 lim(x→0) (x + 1)/(x + 2)。代入 x = 0 发现分母为 2 ≠ 0（非 0/0 型），禁用洛必达，直接代入相除得 1/2。" },
          { a: 1, ans: "5/3", body: "例：求 lim(x→1) (2x + 3)/(x + 2)。代入 x = 1 发现分母为 3 ≠ 0（非 0/0 型），直接代入分子分母相除得 5/3。" },
          { a: 2, ans: "7/5", body: "例：求 lim(x→2) (x² + 3)/(2x + 1)。代入 x = 2 发现分母为 5 ≠ 0（非 0/0 型），直接代入相除得 7/5。" },
        ];
    const picked = candidates.find(c => c.a !== a && c.ans !== actualAns) ?? candidates[0]!;
    return {
      tier: 3, title: "3. 换了数字的同类例题（独立参数已核对）",
      body: picked.body,
    };
  }
  const ans = exactRationalLimitOf(spec.sourceAscii, a) ?? "—";
  return {
    tier: 4, title: "4. 本题完整解（记 ○）",
    body: spec.isZeroOverZero
      ? `① 代入 x = ${a} 确认为 0/0 型；② 在去心邻域 x ≠ ${a} 约去零因子 ${zf}（或上下对 x 求导化简）；③ 代入 x = ${a} 得最终极限值 = ${ans}。`
      : `① 代入 x = ${a} 确认分母非零（非 0/0 型）；② 直接代入分子与分母相除化简，得最终极限值 = ${ans}。`,
  };
}

function buildHintCards(state: SignedWorkbenchState): ReleasedHintCard[] {
  const cards: ReleasedHintCard[] = [];
  for (let t = 1; t <= state.unlockedHint; t++) {
    const focus = t === 1 ? state.firstHintFocus : undefined;
    if (focus) {
      const denomA =
        state.customRationalLimit?.approachPoint ??
        state.customRadicalLimit?.approachPoint ??
        resolveLF2ById(state.problemId).a;
      const body = focus.kind === "denominator"
        ? `先看分母。x 趋近 ${denomA} 时，它趋近 0 吗？`
        : focus.kind === "mapping"
          ? "这次快表未命中。查页表时，该页的映射还有效吗？"
          : "只看访问前一刻，快表槽里还有这个虚页号吗？";
      cards.push({ tier: 1, title: `第 ${focus.step} 步 · 先判断`, body });
    } else if (state.customRationalLimit) {
      cards.push(renderCustomRationalHintTierContent(state.customRationalLimit, t as HintTier));
    } else if (state.customRadicalLimit) {
      cards.push(renderHintTierContent("math_lf3", state.problemId, t as HintTier, customRadicalSpecToLF3(state.problemId, state.customRadicalLimit)));
    } else {
      cards.push(renderHintTierContent(state.subject, state.problemId, t as HintTier));
    }
  }
  return cards;
}

function stripOuterParens(expr: string): string {
  let s = expr.trim();
  while (s.startsWith("(") && s.endsWith(")")) {
    let depth = 0;
    let balancedOuter = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "(") depth++;
      else if (s[i] === ")") depth--;
      if (depth === 0 && i < s.length - 1) {
        balancedOuter = false;
        break;
      }
    }
    if (!balancedOuter || depth !== 0) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

/**
 * Precedence-safe root-division splitter (Gemini + Dot Wave 7 P0 #1):
 * ONLY splits when `/` is the true top-level root operator of the AST.
 * Rejects `2x + 1 / 2x - 1`, `x + 1/x`, `a / b * c`, and unbalanced parentheses.
 */
export function splitTopLevelFraction(expr: string): { num: string; den: string } | null {
  const s = stripOuterParens(expr);
  if (!s) return null;
  let depth = 0;
  let slashIdx = -1;
  let slashCount = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;
      if (depth < 0) return null;
    } else if (depth === 0) {
      // Binary + or - at depth 0 means `/` is NOT the AST root (e.g. "2x + 1 / 2x - 1")
      if (c === "+" || (c === "-" && i > 0)) return null;
      // Multiplication AFTER `/` at depth 0 means `(a / b) * c`, NOT `a / (b * c)`
      if (c === "*" && slashCount > 0) return null;
      if (c === "/") {
        slashIdx = i;
        slashCount++;
        if (slashCount > 1) return null;
      }
    }
  }
  if (depth !== 0 || slashCount !== 1 || slashIdx <= 0 || slashIdx >= s.length - 1) return null;
  const num = stripOuterParens(s.slice(0, slashIdx));
  const den = stripOuterParens(s.slice(slashIdx + 1));
  return num && den ? { num, den } : null;
}

type LHopitalDiagnosis =
  | { kind: "valid-lhopital" }
  | { kind: "illegal-lhopital-non-zero"; numAtZero: boolean; denAtZero: boolean }
  | { kind: "bad-lhopital-derivative"; wrongPart: "分子" | "分母" };

const PURE_POLY_WHITELIST_RE = /^[0-9x+\-*/^().\s]+$/;

function probeLHopitalEdge(
  prevExpr: string,
  nextExpr: string,
  approachPoint: number,
  dom: SymbolicDomain,
): LHopitalDiagnosis | null {
  const prevFrac = splitTopLevelFraction(prevExpr);
  if (!prevFrac) return null;
  // Dot Wave 7 P1 #3: L'Hopital requires D'(x) !== 0 (identically) in ALL branches!
  if (derivative(prevFrac.den, "0", dom).status !== "invalid") return null;

  const at = String(approachPoint);
  const numAtZero = limitAt(prevFrac.num, at, "0").status === "valid";
  const denAtZero = limitAt(prevFrac.den, at, "0").status === "valid";
  const isZeroOverZero = numAtZero && denAtZero;

  const rawFrac = splitTopLevelFraction(nextExpr);
  // If nextExpr contains a `/` at depth 0 that failed precedence parsing (like `2x + 1 / 2x - 1`), never mis-treat it as L'Hopital!
  if (!rawFrac && nextExpr.includes("/")) {
    // Check only if nextExpr itself is a valid constant rational (like "2/1" was already split above; invalid precedence stays rejected)
    const exactConst = !/[a-zA-Z]/.test(nextExpr) ? evalConstRational(nextExpr) : null;
    if (!exactConst) return null;
  }

  const rawNum = rawFrac ? rawFrac.num : nextExpr;
  const rawDen = rawFrac ? rawFrac.den : "1";
  // Student's denominator must also be proven non-identically-zero
  if (scalar(rawDen, "0", dom).status !== "invalid") return null;

  const numDeriv = derivative(prevFrac.num, rawNum, dom);
  const denDeriv = derivative(prevFrac.den, rawDen, dom);

  if (numDeriv.status === "valid" && denDeriv.status === "valid") {
    return isZeroOverZero
      ? { kind: "valid-lhopital" }
      : { kind: "illegal-lhopital-non-zero", numAtZero, denAtZero };
  }

  // Gemini Wave 7 P1 #3: Accept simultaneous constant-factor reduction of L'Hopital (e.g. (2x-4)/(2x-2) -> (x-2)/(x-1))
  // Exists non-zero constant c such that N'(x) === c*rawNum(x) AND D'(x) === c*rawDen(x) (preserves exact denominator zeros!).
  const scaleFactors = [
    "2", "-2", "3", "-3", "4", "-4", "5", "-5", "6", "-6", "-1",
    "1/2", "-1/2", "1/3", "-1/3", "2/3", "-2/3", "3/2", "-3/2",
  ];
  for (const c of scaleFactors) {
    if (
      derivative(prevFrac.num, `(${c})*(${rawNum})`, dom).status === "valid" &&
      derivative(prevFrac.den, `(${c})*(${rawDen})`, dom).status === "valid"
    ) {
      return isZeroOverZero
        ? { kind: "valid-lhopital" }
        : { kind: "illegal-lhopital-non-zero", numAtZero, denAtZero };
    }
  }

  // Reduced constant L'Hopital ratios (e.g. (4x+3)/(2x+5) -> student writes "2" or "2.0" or "4/2"):
  // Strict rational parse via evalConstRational; verify q*N'(x) - p*D'(x) === 0 with q > 0 and D'(x) !== 0.
  if (!/[a-zA-Z]/.test(nextExpr)) {
    const exactConst = evalConstRational(nextExpr);
    if (exactConst && exactConst[1] > 0n) {
      const pStr = String(exactConst[0]);
      const qStr = String(exactConst[1]);
      const ratioMatches =
        derivative(`(${qStr})*(${prevFrac.num}) - (${pStr})*(${prevFrac.den})`, "0", dom).status === "valid";
      if (ratioMatches) {
        return isZeroOverZero
          ? { kind: "valid-lhopital" }
          : { kind: "illegal-lhopital-non-zero", numAtZero, denAtZero };
      }
    }
  }

  if (isZeroOverZero && numDeriv.status === "valid" && denDeriv.status === "invalid") {
    return { kind: "bad-lhopital-derivative", wrongPart: "分母" };
  }
  if (isZeroOverZero && denDeriv.status === "valid" && numDeriv.status === "invalid") {
    return { kind: "bad-lhopital-derivative", wrongPart: "分子" };
  }
  return null;
}

/**
 * Exact polynomial domain-equivalence certificate over R \ {approachPoint} (Gemini + Dot Wave 7 P0 #2):
 * Proves D1(x) === c * (x - a)^k * D2(x) (or symmetric D2 === c*(x-a)^k*D1) with c != 0 and k in {0, 1, 2}.
 * Because both sides are pure polynomials verified globally by w3-expression.scalar(), it is MATHEMATICALLY
 * IMPOSSIBLE for any extra root (rational, quadratic, cubic sqrt[3](2), or transcendental) to sneak through!
 */
function hasExactPuncturedDomainCertificate(
  d1: string,
  d2: string,
  approachPoint: number,
  dom: SymbolicDomain,
): boolean {
  if (!PURE_POLY_WHITELIST_RE.test(d1) || !PURE_POLY_WHITELIST_RE.test(d2)) return false;
  // Require both denominators to be pure polynomials (no nested division inside D1/D2)
  if (d1.includes("/") || d2.includes("/")) return false;
  if (scalar(d1, "0", dom).status !== "invalid" || scalar(d2, "0", dom).status !== "invalid") return false;
  const factors = ["1", `(x - (${approachPoint}))`, `((x - (${approachPoint}))^2)`];
  const scales = ["1", "-1", "2", "-2", "3", "-3", "4", "-4"];
  const fullDom: SymbolicDomain = { variable: "x" };
  for (const fac of factors) {
    for (const c of scales) {
      if (
        scalar(d1, `(${c})*(${fac})*(${d2})`, fullDom).status === "valid" ||
        scalar(d2, `(${c})*(${fac})*(${d1})`, fullDom).status === "valid"
      ) {
        return true;
      }
    }
  }
  return false;
}

type RadicalMisconception =
  | { kind: "forgot-denominator-conjugate" }
  | { kind: "conjugate-sign-error" }
  | { kind: "missed-radicand-coeff"; k: number };

type CalculusEdgeOutcome = {
  status: "valid" | "invalid" | "unknown";
  label: string;
  stepRes: SymbolicStepResult;
  lhopital?: LHopitalDiagnosis | null;
  radicalDiag?: RadicalMisconception | null;
};

type TransformedRadical = Readonly<{
  placeholderExpr: string;
  uExpr: string;
}>;

function replaceVerifiedRadicals(
  expr: string,
  radicandAscii: string,
): { ok: true; placeholderExpr: string } | { ok: false; reason: string } {
  // Dot Wave 8 P1 #1: Never allow raw user input to forge internal sentinel tokens or underscores.
  if (expr.includes("_") || expr.includes("\u0000")) {
    return { ok: false, reason: "forbidden-token-char" };
  }
  let out = "";
  let i = 0;
  while (i < expr.length) {
    if (expr.slice(i, i + 5) === "sqrt(" && (i === 0 || !/[a-zA-Z0-9_]/.test(expr[i - 1]!))) {
      let depth = 0;
      let closed = -1;
      for (let j = i + 4; j < expr.length; j++) {
        if (expr[j] === "(") depth++;
        else if (expr[j] === ")") {
          depth--;
          if (depth === 0) {
            closed = j;
            break;
          }
        }
      }
      if (closed < 0) return { ok: false, reason: "unclosed-sqrt" };
      const inner = expr.slice(i + 5, closed).trim();
      if (!inner || inner.includes("sqrt(")) return { ok: false, reason: "nested-or-empty-sqrt" };
      if (scalar(inner, radicandAscii, { variable: "x" }).status !== "valid") {
        return { ok: false, reason: "mismatched-radicand" };
      }
      out += "__RAD__";
      i = closed + 1;
      continue;
    }
    out += expr[i]!;
    i++;
  }
  return { ok: true, placeholderExpr: out };
}

function substitutePlaceholderToU(placeholderExpr: string, k: number, b: number): string | null {
  const stripped = placeholderExpr.replace(/__RAD__/g, "0");
  if (!PURE_POLY_WHITELIST_RE.test(stripped)) return null;
  const xSub = b === 0 ? `(((u)^2)/(${k}))` : `((((u)^2)-(${b}))/(${k}))`;
  return placeholderExpr
    .replace(/\bx\b/g, xSub)
    .replace(/__RAD__/g, "(u)")
    .replace(/\bu\b/g, "x");
}

function transformRadicalToRationalU(expr: string, p3: LF3ProblemRecord): TransformedRadical | { reason: string } {
  const rep = replaceVerifiedRadicals(expr, p3.radicandAscii);
  if (!rep.ok) return { reason: rep.reason };
  const uExpr = substitutePlaceholderToU(rep.placeholderExpr, p3.k, p3.b);
  if (!uExpr) return { reason: "non-rational-radical-expr" };
  return { placeholderExpr: rep.placeholderExpr, uExpr };
}

function mapUWitnessToOriginalX(uRaw: unknown, k: number, b: number): string | null {
  // Dot Wave 8 P1 #2: Structured algebraic root objects must never coerce to "[object Object]".
  if (typeof uRaw !== "string" && typeof uRaw !== "number") return null;
  const uRat = evalConstRational(String(uRaw));
  if (!uRat) return null;
  const uSq = makeRat(uRat[0] * uRat[0], uRat[1] * uRat[1]);
  if (!uSq) return null;
  const num = uSq[0] - BigInt(b) * uSq[1];
  const den = uSq[1] * BigInt(k);
  const xRat = makeRat(num, den);
  return xRat ? formatRat(xRat) : null;
}

function hasExactRadicalDomainCertificate(
  prevPlaceholder: string,
  nextPlaceholder: string,
  p3: LF3ProblemRecord,
): boolean {
  const f1 = splitTopLevelFraction(prevPlaceholder) ?? (prevPlaceholder.includes("/") ? null : { num: prevPlaceholder, den: "1" });
  const f2 = splitTopLevelFraction(nextPlaceholder) ?? (nextPlaceholder.includes("/") ? null : { num: nextPlaceholder, den: "1" });
  if (!f1 || !f2) return false;
  if (f1.num.includes("/") || f1.den.includes("/") || f2.num.includes("/") || f2.den.includes("/")) return false;
  const n1u = substitutePlaceholderToU(f1.num, p3.k, p3.b);
  const d1u = substitutePlaceholderToU(f1.den, p3.k, p3.b);
  const n2u = substitutePlaceholderToU(f2.num, p3.k, p3.b);
  const d2u = substitutePlaceholderToU(f2.den, p3.k, p3.b);
  if (!n1u || !d1u || !n2u || !d2u) return false;
  const fullDom: SymbolicDomain = { variable: "x" };
  if (scalar(d1u, "0", fullDom).status !== "invalid" || scalar(d2u, "0", fullDom).status !== "invalid") return false;
  if (scalar(`(${n1u})*(${d2u})`, `(${n2u})*(${d1u})`, fullDom).status !== "valid") return false;

  const c = p3.c;
  const factors = [
    "1",
    `(x - (${c}))`,
    `((x - (${c}))^2)`,
    `(x + (${c}))`,
    `((x + (${c}))^2)`,
    `((x - (${c}))*(x + (${c})))`,
    `(((x - (${c}))^2)*(x + (${c})))`,
    `((x - (${c}))*((x + (${c}))^2))`,
  ];
  const scales = [
    "1", "-1", "2", "-2", "3", "-3", "1/2", "-1/2",
    "1/3", "-1/3", "2/3", "-2/3", "3/2", "-3/2", "4", "-4", "6", "-6",
  ];
  for (const fac of factors) {
    for (const s of scales) {
      if (
        scalar(d1u, `(${s})*(${fac})*(${d2u})`, fullDom).status === "valid" ||
        scalar(d2u, `(${s})*(${fac})*(${d1u})`, fullDom).status === "valid"
      ) {
        return true;
      }
    }
  }
  return false;
}

function probeRadicalMisconception(
  prevU: string,
  nextU: string,
  p3: LF3ProblemRecord,
  uDom: SymbolicDomain,
): RadicalMisconception | null {
  const c = p3.c;
  const fullDom: SymbolicDomain = { variable: "x" };
  if (
    scalar(nextU, `(${prevU})*(x + (${c}))`, uDom).status === "valid" ||
    scalar(nextU, `(${p3.k})/(${p3.m})`, fullDom).status === "valid"
  ) {
    return { kind: "forgot-denominator-conjugate" };
  }
  if (
    scalar(nextU, `(${prevU})*(x + (${c}))/(x - (${c}))`, uDom).status === "valid" ||
    scalar(nextU, `(${p3.k})/((${p3.m})*(x - (${c})))`, uDom).status === "valid"
  ) {
    return { kind: "conjugate-sign-error" };
  }
  if (
    p3.k > 1 &&
    (scalar(`(${p3.k})*(${nextU})`, prevU, uDom).status === "valid" ||
      scalar(nextU, `(1)/((${p3.m})*(x + (${c})))`, uDom).status === "valid" ||
      scalar(nextU, `(1)/((2)*(${p3.m})*(x))`, uDom).status === "valid")
  ) {
    return { kind: "missed-radicand-coeff", k: p3.k };
  }
  return null;
}

function verifyRadicalCalculusChain(
  expressions: readonly string[],
  p3: LF3ProblemRecord,
): {
  status: "valid" | "invalid" | "unknown";
  first: number | null;
  edges: CalculusEdgeOutcome[];
  uExprs: string[];
} {
  const uDom: SymbolicDomain = { variable: "x", side: "nonnegative", except: [String(p3.c)] };
  const edges: CalculusEdgeOutcome[] = [];
  const transformed: Array<TransformedRadical | null> = [];
  const uExprs: string[] = [];

  for (let i = 0; i < expressions.length; i++) {
    const t = transformRadicalToRationalU(expressions[i]!, p3);
    if ("reason" in t) {
      transformed.push(null);
      uExprs.push("");
    } else {
      transformed.push(t);
      uExprs.push(t.uExpr);
    }
  }

  for (let i = 1; i < expressions.length; i++) {
    const prevT = transformed[i - 1];
    const nextT = transformed[i];
    if (!prevT || !nextT) {
      const fallback = scalar(expressions[i - 1]!, expressions[i]!, { variable: "x", except: [String(p3.a)] });
      if (fallback.status === "invalid") {
        edges.push({ status: "invalid", label: "首个错步", stepRes: fallback });
        return { status: "invalid", first: i, edges, uExprs };
      }
      edges.push({ status: "unknown", label: "暂无法自动核对", stepRes: { status: "unknown", reason: "radical-out-of-fragment" } });
      return { status: "unknown", first: i, edges, uExprs };
    }

    const res = scalar(prevT.uExpr, nextT.uExpr, uDom);
    if (res.status === "valid") {
      edges.push({ status: "valid", label: "等价成立", stepRes: res });
      continue;
    }
    if (res.status === "invalid") {
      const lh = probeLHopitalEdge(prevT.uExpr, nextT.uExpr, p3.c, uDom);
      if (lh?.kind === "valid-lhopital") {
        edges.push({ status: "valid", label: "洛必达成立", stepRes: { status: "valid", reason: "lhopital-0-over-0" }, lhopital: lh });
        continue;
      }
      const radDiag = probeRadicalMisconception(prevT.uExpr, nextT.uExpr, p3, uDom);
      const mappedX = res.witness ? mapUWitnessToOriginalX(res.witness.x, p3.k, p3.b) : null;
      const mappedWitness = res.witness
        ? mappedX !== null
          ? { ...res.witness, x: mappedX }
          : { ...res.witness, x: undefined, uAlgebraicWitness: res.witness.x }
        : undefined;
      edges.push({
        status: "invalid",
        label: "首个错步",
        stepRes: mappedWitness ? { ...res, witness: mappedWitness } : res,
        lhopital: lh,
        radicalDiag: radDiag,
      });
      return { status: "invalid", first: i, edges, uExprs };
    }
    if (res.status === "unknown" && res.reason === "no-certificate") {
      if (hasExactRadicalDomainCertificate(prevT.placeholderExpr, nextT.placeholderExpr, p3)) {
        edges.push({ status: "valid", label: "等价成立", stepRes: { status: "valid", reason: "radical-u-exact-domain-certificate" } });
        continue;
      }
    }
    edges.push({ status: "unknown", label: "暂无法自动核对", stepRes: res });
    return { status: "unknown", first: i, edges, uExprs };
  }
  return { status: "valid", first: null, edges, uExprs };
}

function probeTranscendentalLimitEdge(
  prev: string,
  next: string,
): { status: "valid" | "invalid" | "unknown"; stepRes: SymbolicStepResult; isCancellationTrap: boolean } {
  const prevActual = exactRationalLimitOf(prev, 0);
  const nextActual = exactRationalLimitOf(next, 0);
  if (prevActual === null || nextActual === null) {
    return { status: "unknown", stepRes: { status: "unknown", reason: "maclaurin-out-of-fragment" }, isCancellationTrap: false };
  }
  const diffRes = limitAt(`(${prev}) - (${next})`, "0", "0");
  if (diffRes.status === "valid") {
    return { status: "valid", stepRes: { status: "valid", reason: "maclaurin-two-sided-limit" }, isCancellationTrap: false };
  }
  if (diffRes.status === "invalid") {
    const isCancellationTrap = nextActual === "0" && prevActual !== "0" && /[+-]/.test(prev) && hasTranscendentalFunc(prev);
    return {
      status: "invalid",
      isCancellationTrap,
      stepRes: {
        status: "invalid",
        reason: isCancellationTrap ? "maclaurin-cancellation-trap" : "maclaurin-value-mismatch",
        witness: {
          at: "0",
          right: nextActual,
          claim: nextActual,
        },
      },
    };
  }
  return { status: "unknown", stepRes: diffRes, isCancellationTrap: false };
}

function verifyCalculusChain(
  expressions: readonly string[],
  approachPoint: number,
  dom: SymbolicDomain,
  allowMaclaurin = false,
): {
  status: "valid" | "invalid" | "unknown";
  first: number | null;
  edges: CalculusEdgeOutcome[];
} {
  const edges: CalculusEdgeOutcome[] = [];
  for (let i = 1; i < expressions.length; i++) {
    const prev = expressions[i - 1]!;
    const next = expressions[i]!;
    const res = scalar(prev, next, dom);
    if (res.status === "valid") {
      edges.push({ status: "valid", label: "等价成立", stepRes: res });
      continue;
    }
    if (allowMaclaurin && approachPoint === 0 && (hasTranscendentalFunc(prev) || hasTranscendentalFunc(next))) {
      const mRes = probeTranscendentalLimitEdge(prev, next);
      if (mRes.status === "valid") {
        edges.push({ status: "valid", label: "麦克劳林等价", stepRes: mRes.stepRes });
        continue;
      }
      if (mRes.status === "invalid") {
        edges.push({ status: "invalid", label: "首个错步", stepRes: mRes.stepRes });
        return { status: "invalid", first: i, edges };
      }
      edges.push({ status: "unknown", label: "暂无法自动核对", stepRes: mRes.stepRes });
      return { status: "unknown", first: i, edges };
    }
    if (res.status === "invalid") {
      const lh = probeLHopitalEdge(prev, next, approachPoint, dom);
      if (lh?.kind === "valid-lhopital") {
        edges.push({ status: "valid", label: "洛必达成立", stepRes: { status: "valid", reason: "lhopital-0-over-0" }, lhopital: lh });
        continue;
      }
      edges.push({ status: "invalid", label: "首个错步", stepRes: res, lhopital: lh });
      return { status: "invalid", first: i, edges };
    }
    if (res.status === "unknown" && res.reason === "no-certificate") {
      const f1 = splitTopLevelFraction(prev);
      const f2 = splitTopLevelFraction(next) ?? (next.includes("/") ? null : { num: next, den: "1" });
      if (
        f1 &&
        f2 &&
        PURE_POLY_WHITELIST_RE.test(f1.num) &&
        PURE_POLY_WHITELIST_RE.test(f2.num) &&
        hasExactPuncturedDomainCertificate(f1.den, f2.den, approachPoint, dom) &&
        scalar(`(${f1.num})*(${f2.den})`, `(${f2.num})*(${f1.den})`, { variable: "x" }).status === "valid"
      ) {
        edges.push({ status: "valid", label: "等价成立", stepRes: { status: "valid", reason: "rational-exact-domain-certificate" } });
        continue;
      }
    }
    edges.push({ status: "unknown", label: "暂无法自动核对", stepRes: res });
    return { status: "unknown", first: i, edges };
  }
  return { status: "valid", first: null, edges };
}

function renderHintTierContent(
  subject: WorkbenchSubject,
  problemId: string,
  tier: HintTier,
  customLf3?: LF3ProblemRecord,
): ReleasedHintCard {
  if (subject === "cs408_tcp") {
    const tcp = resolveCs408TcpById(problemId);
    if (tier === 1) {
      return {
        tier: 1,
        title: "1. 方向",
        body: `先分清三类触发事件：正常 ACK 在慢开始阶段让 cwnd + 1；3 个冗余 ACK 进快恢复；超时重传（RTO）直接把 cwnd 打回 1。`,
      };
    }
    if (tier === 2) {
      return {
        tier: 2,
        title: "2. 关键式",
        body: `ssthresh = max(2, ⌊在途/2⌋)；3 个冗余 ACK 进快恢复时 cwnd = ssthresh + 3；${tcp.flavour === "NewReno" ? "NewReno 遇到部分确认不退出恢复，cwnd = 原 cwnd − 确认段数 + 1" : "经典 Reno 遇到部分确认或完整确认都退出恢复，cwnd = ssthresh"}。`,
      };
    }
    if (tier === 3) {
      return {
        tier: 3,
        title: "3. 换了数字的同类例题",
        body: "例：初始 cwnd=8, ssthresh=16，在途=16 收到 3 个冗余 ACK → ssthresh=8，cwnd=8+3=11（快恢复=是）；再收 1 个冗余 ACK → cwnd=12；收 Full ACK → cwnd=8（快恢复=否）。",
      };
    }
    const solSteps = tcp.expectedRows
      .map((r, i) => `第 ${i + 1} 步 cwnd=${r.claim.cwnd}, ssthresh=${r.claim.ssthresh}, 快恢复=${r.claim.recovery ? "是" : "否"}`)
      .join("；");
    return {
      tier: 4,
      title: "4. 本题完整解（记 ○）",
      body: `${solSteps}。`,
    };
  }
  if (subject === "cs408_pages") {
    const pageProb = resolveCs408PagesById(problemId);
    if (tier === 1) return { tier: 1, title: "1. 方向", body: "先分清三件事：页表映射不等于快表已有缓存；快表满时按严格 LRU 淘汰最久未用项；unmap 或重映射会立刻冲刷该虚页的快表项。" };
    if (tier === 2) return { tier: 2, title: "2. 关键式", body: "读已映射且不在快表的虚页 → walk（查页表并写入快表 MRU 端）；已在快表 → hit（并刷新至 MRU 端）；未映射或已 unmap → fault。" };
    if (tier === 3) return { tier: 3, title: "3. 换了数字的同类例题", body: "例：快表容量 2，依次读 VPN=4（walk，快表=[4]）、VPN=5（walk，快表=[4,5]）、VPN=6（walk，淘汰 4，快表=[5,6]），再读 VPN=4 已被淘汰故为 walk。" };
    const solSteps = pageProb.expectedRows
      .map((r, i) => `第 ${i + 1} 步 ${r.claim.result}${r.claim.pa !== null ? `（PA=${r.claim.pa}）` : ""}`)
      .join("；");
    return { tier: 4, title: "4. 本题完整解（记 ○）", body: `${solSteps}。` };
  }
  if (subject === "math_lf3") {
    const p3 = customLf3 ?? resolveLF3ById(problemId);
    const conjPretty = `√(${p3.radicandPretty}) + ${p3.c}`;
    if (tier === 1) {
      return {
        tier: 1,
        title: "1. 方向",
        body: `代入 x = ${p3.a} 确认是 0/0 型含根号极限：用平方差公式，给分子和分母同时乘上分子的共轭因式 (${conjPretty}) 来消去根号。`,
      };
    }
    if (tier === 2) {
      return {
        tier: 2,
        title: "2. 关键式",
        body: `分子 (${p3.numeratorPretty})(${conjPretty}) = (${p3.radicandPretty}) − ${p3.c * p3.c}；切记分母也要同时乘上 (${conjPretty})，再约去公因式。`,
      };
    }
    if (tier === 3) {
      const ex = buildDistinctLF3Sibling(p3);
      const exConj = `√(${ex.radicandPretty}) + ${ex.c}`;
      const mapped = transformRadicalToRationalU(ex.reducedStepAscii, ex);
      const checked = !("reason" in mapped)
        ? limitAt(mapped.uExpr, String(ex.c), ex.answerRational)
        : { status: "unknown" as const };
      if (checked.status !== "valid") {
        return { tier: 3, title: "3. 换了数字的同类例题", body: "分子分母同乘共轭因式 (√(...) + c)，化简分子后约去零因子，再代入趋近点求分数极限。" };
      }
      return {
        tier: 3,
        title: "3. 换了数字的同类例题（独立参数已核对）",
        body: `例：求 lim(x→${ex.a}) (${ex.numeratorPretty})/(${ex.denominatorPretty})。分子分母同乘 (${exConj})，分子化为 ${ex.k === 1 ? "" : ex.k}(x ${ex.a === 0 ? "" : ex.a > 0 ? `− ${ex.a}` : `+ ${Math.abs(ex.a)}`})，约分得 ${ex.k}/(${ex.m === 1 ? "" : `${ex.m}·`}(${exConj}))，代入 x = ${ex.a} 得 ${ex.answerRational}。`,
      };
    }
    return {
      tier: 4,
      title: "4. 本题完整解（记 ○）",
      body: `① 分子分母同乘共轭因式 (${conjPretty})；② 分子化简后约去零因子，得 ${p3.k}/(${p3.m === 1 ? "" : `${p3.m}·`}(${conjPretty}))；③ 代入 x = ${p3.a} 得最终极限值 = ${p3.answerRational}。`,
    };
  }
  if (subject === "math_lf2") {
    const p2 = resolveLF2ById(problemId);
    if (p2.kind === "non_zero_lhopital_trap") {
      if (tier === 1) {
        return {
          tier: 1,
          title: "1. 方向",
          body: `先别急着求导：把 x = ${p2.a} 直接代入分子和分母，确认一下是不是 0/0 型未定式。`,
        };
      }
      if (tier === 2) {
        return {
          tier: 2,
          title: "2. 关键式",
          body: `把 x = ${p2.a} 代入分母 ${p2.denominatorPretty} 后结果不为 0，分式在该点连续，不满足洛必达条件；直接把分子和分母分别代入求值相除即可。`,
        };
      }
      if (tier === 3) {
        const ex = buildDistinctLF2Sibling(p2);
        const checked = limitAt(ex.sourceAscii, String(ex.a), ex.answerRational);
        if (checked.status !== "valid") {
          return { tier: 3, title: "3. 换了数字的同类例题", body: "先代入检验分母是否为 0；分母不为 0 时直接代入求比值，切忌盲目上下求导。" };
        }
        return {
          tier: 3,
          title: "3. 换了数字的同类例题（独立参数已核对）",
          body: `例：求 lim(x→${ex.a}) (${ex.numeratorPretty})/(${ex.denominatorPretty})。把 x = ${ex.a} 直接代入发现分母不为 0（不是 0/0 型），不能用洛必达法则；直接代入相除得 ${ex.answerRational}。`,
        };
      }
      return {
        tier: 4,
        title: "4. 本题完整解（记 ○）",
        body: `① 将 x = ${p2.a} 代入分母 ${p2.denominatorPretty} 不为 0，故非 0/0 型，禁用洛必达法则；② 直接代入原式分子与分母相除，化简得最终极限值 = ${p2.answerRational}。`,
      };
    }
    if (tier === 1) {
      return {
        tier: 1,
        title: "1. 方向",
        body: `先将 x = ${p2.a} 代入确认是 0/0 型未定式；本题既可以上下同时因式分解约去公因式，也可以直接使用一次洛必达法则。`,
      };
    }
    if (tier === 2) {
      return {
        tier: 2,
        title: "2. 关键式",
        body: `因式分解法：分子与分母都含公因式 (x ${p2.a >= 0 ? `− ${p2.a}` : `+ ${Math.abs(p2.a)}`})；洛必达法：分别对分子 ${p2.numeratorPretty} 与分母 ${p2.denominatorPretty} 求一阶导后再代入 x = ${p2.a}。`,
      };
    }
    if (tier === 3) {
      const ex = buildDistinctLF2Sibling(p2);
      const checked = limitAt(ex.sourceAscii, String(ex.a), ex.answerRational);
      if (checked.status !== "valid") {
        return { tier: 3, title: "3. 换了数字的同类例题", body: "确认 0/0 型后，可上下同约零因子，或上下分别求导后再代入趋近点化简分数。" };
      }
      return {
        tier: 3,
        title: "3. 换了数字的同类例题（独立参数已核对）",
        body: `例：求 lim(x→${ex.a}) (${ex.numeratorPretty})/(${ex.denominatorPretty})。确认 0/0 型后，上下求导得 ${ex.validLHopitalAscii?.replace(/\*/g, "")}（或因式约分得 ${ex.validStepAscii}），代入 x = ${ex.a} 得 ${ex.answerRational}。`,
      };
    }
    return {
      tier: 4,
      title: "4. 本题完整解（记 ○）",
      body: `① 代入 x = ${p2.a} 确认为 0/0 型；② 约去公因式得 ${p2.validStepAscii}（或用洛必达上下求导得 ${p2.validLHopitalAscii?.replace(/\*/g, "")}）；③ 代入 x = ${p2.a} 得最终极限值 = ${p2.answerRational}。`,
    };
  }
  const p = resolveLF1ById(problemId);
  if (tier === 1) {
    return {
      tier: 1,
      title: "1. 方向",
      body: `先检查 x = ${p.a} 代入分母是不是 0；如果是 0/0 型，试着把分子分解出一个能和分母约掉的公因式。`,
    };
  }
  if (tier === 2) {
    return {
      tier: 2,
      title: "2. 关键式",
      body: `分子满足十字相乘：${p.numeratorPretty} = ${p.fac1Ascii.replace(/-/g, "−")} · (x + ?)，注意同时核对一次项与常数项的正负号。`,
    };
  }
  if (tier === 3) {
    const ex = buildDistinctL3Sibling(p);
    // Double-check L3 worked example through the SAME deterministic verifier!
    const dom = { variable: "x", except: [String(ex.a)] };
    const checked = verifyChain([ex.sourceAscii, `(${ex.fac1Ascii}*${ex.fac2Ascii})/(x - (${ex.a}))`, ex.reducedAscii], dom);
    const limChecked = verifyStep({ kind: "limit", source: ex.reducedAscii, at: String(ex.a), claim: String(ex.answer) });
    if (checked.status !== "valid" || limChecked.status !== "valid") {
      return { tier: 3, title: "3. 换了数字的同类例题", body: "先把分子按常数项分解成两个整数乘积，确认和等于一次项系数后再约去公因式。" };
    }
    return {
      tier: 3,
      title: "3. 换了数字的同类例题（独立参数已核对）",
      body: `例：求 lim(x→${ex.a}) (${ex.numeratorPretty})/(${ex.denominatorPretty})。分子分解为 ${ex.fac1Ascii.replace(/-/g, "−")}${ex.fac2Ascii.replace(/-/g, "−")}，在 x ≠ ${ex.a} 约分得 ${ex.reducedAscii.replace(/-/g, "−")}，代入 x = ${ex.a} 得 ${ex.answer}。`,
    };
  }
  return {
    tier: 4,
    title: "4. 本题完整解（记 ○）",
    body: `① 分子分解为 ${p.fac1Ascii.replace(/-/g, "−")}${p.fac2Ascii.replace(/-/g, "−")}；② 在去心邻域 x ≠ ${p.a} 约去公因式得 ${p.reducedAscii.replace(/-/g, "−")}；③ 代入 x = ${p.a} 得最终极限值 = ${p.answer}。`,
  };
}

function buildHintPublicState(state: SignedWorkbenchState): HintPublicState {
  const dwellMs =
    state.unlockedHint === 1 || state.unlockedHint === 2 || state.unlockedHint === 3
      ? DWELL_MS[state.unlockedHint]
      : 0;
  return {
    unlockedLevel: state.unlockedHint,
    earliestNextUnlockAt: state.earliestNextUnlockAt,
    dwellMs,
    hints: buildHintCards(state),
  };
}

export type CapturedMatchResult =
  | Readonly<{ kind: "matched"; subject: WorkbenchSubject; problemId: string }>
  | Readonly<{ kind: "custom_rational"; problemId: string; spec: CustomRationalLimitSpec }>
  | Readonly<{ kind: "custom_radical"; problemId: string; spec: CustomRadicalLimitSpec }>
  | Readonly<{ kind: "unverified"; capturedPromptText: string }>;

function tryParseCustomRationalLimit(exprCandidate: string, approachPoint: number): CustomRationalLimitSpec | null {
  if (exactRationalLimitOf(exprCandidate, approachPoint) === null) return null;
  const topFrac = splitTopLevelFraction(exprCandidate);
  if (exprCandidate.includes("/") && !topFrac) return null;
  const frac = topFrac ?? { num: exprCandidate, den: "1" };
  if (frac.num.includes("/") || frac.den.includes("/")) return null;
  const isZeroOverZero =
    frac.den !== "1" &&
    limitAt(frac.num, String(approachPoint), "0").status === "valid" &&
    limitAt(frac.den, String(approachPoint), "0").status === "valid";
  return {
    sourceAscii: exprCandidate,
    approachPoint,
    numeratorPretty: prettifyMathAscii(stripOuterParens(frac.num)),
    denominatorPretty: prettifyMathAscii(stripOuterParens(frac.den)),
    isZeroOverZero,
  };
}

function tryParseCustomRadicalLimit(exprCandidate: string, approachPoint: number): CustomRadicalLimitSpec | null {
  const idx = exprCandidate.indexOf("sqrt(");
  if (idx < 0) return null;
  let depth = 0;
  let closed = -1;
  for (let j = idx + 4; j < exprCandidate.length; j++) {
    if (exprCandidate[j] === "(") depth++;
    else if (exprCandidate[j] === ")") {
      depth--;
      if (depth === 0) {
        closed = j;
        break;
      }
    }
  }
  if (closed < 0) return null;
  const inner = exprCandidate.slice(idx + 5, closed).trim();
  if (!inner || inner.includes("sqrt(")) return null;
  const bStr = exactRationalLimitOf(inner, 0);
  if (!bStr || !/^-?\d+$/.test(bStr)) return null;
  const bVal = Number(bStr);
  const kStr = exactRationalLimitOf(`(${inner}) - (${bVal})`, 1);
  if (!kStr || !/^\d+$/.test(kStr)) return null;
  const kVal = Number(kStr);
  if (kVal <= 0 || kVal > 100 || Math.abs(bVal) > 10_000) return null;
  const canonicalRadicand = `${kVal}*x + (${bVal})`;
  if (scalar(inner, canonicalRadicand, { variable: "x" }).status !== "valid") return null;
  const valAtA = kVal * approachPoint + bVal;
  if (valAtA <= 0) return null;
  const cVal = Math.round(Math.sqrt(valAtA));
  if (cVal <= 0 || cVal * cVal !== valAtA) return null;
  const frac = splitTopLevelFraction(exprCandidate);
  if (!frac || !frac.num.includes("sqrt(") || frac.den.includes("sqrt(")) return null;
  const mStr = exactRationalLimitOf(`(${frac.den})/(x - (${approachPoint}))`, approachPoint);
  if (!mStr || !/^\d+$/.test(mStr)) return null;
  const mVal = Number(mStr);
  if (mVal < 1 || mVal > 50 || scalar(frac.den, `${mVal}*(x - (${approachPoint}))`, { variable: "x" }).status !== "valid") {
    return null;
  }
  const radicandAscii = bVal === 0 ? (kVal === 1 ? "x" : `${kVal}*x`) : `${kVal === 1 ? "x" : `${kVal}*x`} ${bVal > 0 ? `+ ${bVal}` : `- ${Math.abs(bVal)}`}`;
  const spec: CustomRadicalLimitSpec = {
    sourceAscii: exprCandidate, approachPoint,
    numeratorPretty: prettifyMathAscii(stripOuterParens(frac.num)),
    denominatorPretty: prettifyMathAscii(stripOuterParens(frac.den)),
    radicandAscii, radicandPretty: prettifyMathAscii(radicandAscii),
    k: kVal, b: bVal, c: cVal, m: mVal,
  };
  const asLf3 = customRadicalSpecToLF3("custom_rad_probe", spec);
  const mapped = transformRadicalToRationalU(exprCandidate, asLf3);
  if ("reason" in mapped) return null;
  const uDom: SymbolicDomain = { variable: "x", side: "nonnegative", except: [String(cVal)] };
  const canonicalLf3U = `((x) - (${cVal})) / ((${mVal}) * ((((x)^2) - (${bVal}))/(${kVal}) - (${approachPoint})))`;
  if (scalar(mapped.uExpr, canonicalLf3U, uDom).status !== "valid") return null;
  if (exactRationalLimitOf(mapped.uExpr, cVal) === null) return null;
  return spec;
}

/**
 * Deterministic pasted-problem / formula matcher across all 260 verified calculus problems
 * and 24 CS 408 trace problems. Falls back honestly to unverified (○ cap) when outside catalog.
 */
export function matchCapturedProblem(rawText: string): CapturedMatchResult {
  const cleaned = rawText.trim().replace(/\s+/g, " ").slice(0, 360);
  const norm408 = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\s|｜·:：,，;；。？?()（）[\]【】→>-]+/g, "");
  const cleanedNorm = norm408(cleaned);

  // Strict 408 catalog matching: only match exact catalog problemId, exact event trace stem, or exact catalog title
  for (const tcpItem of CS408_TCP_ALL) {
    const seqNorm = norm408(tcpItem.sequenceSummary);
    const fullNorm = norm408(`${tcpItem.premiseLine} ${tcpItem.sequenceSummary}`);
    const labelNorm = norm408(tcpItem.conceptLabel);
    const shortLabelNorm = norm408(tcpItem.conceptLabel.replace(/^计算机\s*/, ""));
    if (
      cleaned.toLowerCase() === tcpItem.problemId.toLowerCase() ||
      cleanedNorm === seqNorm ||
      cleanedNorm === fullNorm ||
      cleanedNorm === labelNorm ||
      cleanedNorm === shortLabelNorm ||
      (tcpItem.problemId === "cs408_tcp_8" && cleanedNorm === "408tcpnewreno部分确认拥塞控制")
    ) {
      return { kind: "matched", subject: "cs408_tcp", problemId: tcpItem.problemId };
    }
  }
  for (const pageItem of CS408_PAGES_ALL) {
    const seqNorm = norm408(pageItem.sequenceSummary);
    const fullNorm = norm408(`${pageItem.premiseLine} ${pageItem.sequenceSummary}`);
    const labelNorm = norm408(pageItem.conceptLabel);
    const shortLabelNorm = norm408(pageItem.conceptLabel.replace(/^计算机\s*/, ""));
    if (
      cleaned.toLowerCase() === pageItem.problemId.toLowerCase() ||
      cleanedNorm === seqNorm ||
      cleanedNorm === fullNorm ||
      cleanedNorm === labelNorm ||
      cleanedNorm === shortLabelNorm
    ) {
      return { kind: "matched", subject: "cs408_pages", problemId: pageItem.problemId };
    }
  }

  const normalizedDash = cleaned.replace(/[−–—]/g, "-");
  const hasArrowClause = /[xX]\s*(?:\\to|->|→|趋近于?)/.test(normalizedDash);
  const atMatch = /[xX]\s*(?:\\to|->|→|趋近于?)\s*(-?\d+)(?=\s*(?:[})]|$|时|[，,；;。？?]))/.exec(normalizedDash);
  if (hasArrowClause && !atMatch) {
    return { kind: "unverified", capturedPromptText: cleaned };
  }
  const parsedAt = atMatch ? Number(atMatch[1]) : null;
  let exprCandidate = normalizedDash
    .replace(/^.*?(?:求极限|计算极限|求下列极限)\s*[：:]?\s*/i, "")
    .replace(/^\\?lim\s*(?:_\{[^}]*\}|\([^)]*\))?\s*/i, "")
    .replace(/[，,；;。？?]\s*(?:当|其中)?\s*[xX]\s*(?:\\to|->|→|趋近于?)\s*-?\d+.*$/, "")
    .trim();
  exprCandidate = normalizeMathExpression(exprCandidate);

  if (exprCandidate && exprCandidate.includes("x")) {
    // 1. Check LF3 radical family (36 variants)
    if (exprCandidate.includes("sqrt(")) {
      for (const p3 of LF3_ALL_PROBLEMS) {
        if (parsedAt !== null && p3.a !== parsedAt) continue;
        const candT = transformRadicalToRationalU(exprCandidate, p3);
        const srcT = transformRadicalToRationalU(p3.sourceAscii, p3);
        if ("reason" in candT || "reason" in srcT) continue;
        const uDom: SymbolicDomain = { variable: "x", side: "nonnegative", except: [String(p3.c)] };
        if (
          scalar(candT.uExpr, srcT.uExpr, uDom).status === "valid" ||
          hasExactRadicalDomainCertificate(candT.placeholderExpr, srcT.placeholderExpr, p3)
        ) {
          return { kind: "matched", subject: "math_lf3", problemId: p3.problemId };
        }
      }
    } else {
      // 2. Check LF2 L'Hopital / order-2 family (48 variants)
      for (const p2 of LF2_ALL_PROBLEMS) {
        if (parsedAt !== null && p2.a !== parsedAt) continue;
        if (scalar(exprCandidate, p2.sourceAscii, { variable: "x", except: [String(p2.a)] }).status === "valid") {
          return { kind: "matched", subject: "math_lf2", problemId: p2.problemId };
        }
      }
      // 3. Check LF1 rational family (176 variants; <= 16 checks when approach point is present)
      for (const [a, b] of LF1_ALL_PARAMS) {
        if (parsedAt !== null && a !== parsedAt) continue;
        const p1 = buildLF1Problem(a, b);
        if (scalar(exprCandidate, p1.sourceAscii, { variable: "x", except: [String(a)] }).status === "valid") {
          return { kind: "matched", subject: "math_lf1", problemId: p1.problemId };
        }
      }
      // 4. Open-ended exact rational / polynomial limit promotion (any degree & approach point in Q(x))
      if (parsedAt !== null && Number.isInteger(parsedAt) && Math.abs(parsedAt) <= 999) {
        const customRat = tryParseCustomRationalLimit(exprCandidate, parsedAt);
        if (customRat) {
          const shortHash = createHash("sha256").update(`${parsedAt}:${customRat.sourceAscii}`).digest("hex").slice(0, 10);
          return { kind: "custom_rational", problemId: `custom_calc_${shortHash}`, spec: customRat };
        }
      }
    }
    if (exprCandidate.includes("sqrt(") && parsedAt !== null && Number.isInteger(parsedAt) && Math.abs(parsedAt) <= 999) {
      const customRad = tryParseCustomRadicalLimit(exprCandidate, parsedAt);
      if (customRad) {
        const shortHash = createHash("sha256").update(`${parsedAt}:${customRad.sourceAscii}`).digest("hex").slice(0, 10);
        return { kind: "custom_radical", problemId: `custom_rad_${shortHash}`, spec: customRad };
      }
    }
  }

  return { kind: "unverified", capturedPromptText: cleaned };
}

function buildCustomMathEnvelope(
  subject: WorkbenchSubject, problemId: string, sessionToken: string, verifiedByRules: boolean,
  prompt: { approachPoint: number; numeratorPretty: string; denominatorPretty: string; sourceAscii: string },
): ProblemEnvelope {
  return {
    problemId, subject, verifiedByRules, sessionToken,
    blindDomainLabel: "自选高数极限（已接入精确符号判分）",
    leadText: "不看解析，写出这道自选极限题的关键化简步骤与最终极限值（每步实时检验代数等价与定义域）：",
    verificationScopeDetail: "这道自选题已通过精确有理/根式符号引擎核对，支持逐行抓出首个错步与具体数字反例",
    mathPrompt: {
      approachPoint: prompt.approachPoint, numeratorPretty: prompt.numeratorPretty,
      denominatorPretty: prompt.denominatorPretty, sourceAscii: prompt.sourceAscii,
      samplePaperDraft: {
        imageWidth: 500, imageHeight: 264, imageHash: `custom-sha256-${problemId}`, transformVersion: 1, lines: [], stepBboxes: [],
        suspectToken: { id: "tok-custom", stepIndex: 1, currentGlyph: "−", candidates: ["−", "+"], bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } },
      },
    },
  };
}

export function createWorkbenchProblem(options: {
  ledgerOwner?: string;
  subject?: WorkbenchSubject;
  problemId?: string;
  capturedText?: string;
  excludeProblemIds?: readonly string[];
  verifiedByRules?: boolean;
  librarySpoilerRevealed?: boolean;
  preservePracticeCap?: boolean;
} = {}): ProblemEnvelope {
  let subject: WorkbenchSubject = options.subject ?? "math_lf1";
  let problemIdOverride = options.problemId;
  let verifiedByRules = options.verifiedByRules ?? true;
  let capturedPromptText: string | undefined;
  let customRationalLimit: CustomRationalLimitSpec | undefined;
  let customRadicalLimit: CustomRadicalLimitSpec | undefined;

  if (options.capturedText && options.capturedText.trim()) {
    const matched = matchCapturedProblem(options.capturedText);
    if (matched.kind === "matched") {
      subject = matched.subject;
      problemIdOverride = matched.problemId;
    } else if (matched.kind === "custom_rational") {
      subject = "math_lf2";
      problemIdOverride = matched.problemId;
      verifiedByRules = options.verifiedByRules ?? true;
      customRationalLimit = matched.spec;
    } else if (matched.kind === "custom_radical") {
      subject = "math_lf3";
      problemIdOverride = matched.problemId;
      verifiedByRules = options.verifiedByRules ?? true;
      customRadicalLimit = matched.spec;
    } else {
      subject = "math_lf1";
      problemIdOverride = "captured_unverified";
      verifiedByRules = false;
      capturedPromptText = matched.capturedPromptText;
    }
  }

  const problemId = capturedPromptText
    ? "captured_unverified"
    : customRationalLimit || customRadicalLimit
      ? problemIdOverride!
      : subject === "cs408_tcp"
      ? problemIdOverride
        ? resolveCs408TcpById(problemIdOverride).problemId
        : pickNextCs408TcpVariant(options.excludeProblemIds).problemId
      : subject === "cs408_pages"
        ? problemIdOverride
          ? resolveCs408PagesById(problemIdOverride).problemId
          : pickNextCs408PagesVariant(options.excludeProblemIds).problemId
        : subject === "math_lf3"
          ? problemIdOverride
            ? resolveLF3ById(problemIdOverride).problemId
            : pickNextLF3Variant(options.excludeProblemIds).problemId
          : subject === "math_lf2"
            ? problemIdOverride
              ? resolveLF2ById(problemIdOverride).problemId
              : pickNextLF2Variant(options.excludeProblemIds).problemId
            : problemIdOverride
              ? resolveLF1ById(problemIdOverride).problemId
              : pickNextLF1Variant(options.excludeProblemIds).problemId;
  const helpReleases: DualMasteryHelpRelease[] = [];
  if (options.librarySpoilerRevealed) {
    helpReleases.push({
      id: "pre-attempt-library-spoiler",
      learnerId: "workbench-learner",
      problemId,
      releasedAt: new Date(Date.now() - 2000).toISOString(),
      kind: "solution",
      level: "revealed",
    });
  }
  if (options.preservePracticeCap) {
    helpReleases.push({
      id: "session-renewed-after-attempt",
      learnerId: "workbench-learner",
      problemId,
      releasedAt: new Date(Date.now() - 1000).toISOString(),
      kind: "hint",
      level: "hinted",
    });
  }
  const state: SignedWorkbenchState = {
    v: 1,
    sessionId: randomBytes(8).toString("hex"),
    ledgerOwner: options.ledgerOwner,
    problemId,
    subject,
    verifiedByRules,
    attemptRevision: 0,
    lastDraftFingerprint: "",
    hasSubmitted: Boolean(options.preservePracticeCap),
    unlockedHint: 0,
    earliestNextUnlockAt: null,
    priorSubmissions: [],
    helpReleases,
    librarySpoilerRevealed: Boolean(options.librarySpoilerRevealed),
    seenProblemIds: [...(options.excludeProblemIds ?? []), problemId],
    capturedPromptText,
    customRationalLimit,
    customRadicalLimit,
  };
  const signedToken = signState(state);
  if (customRationalLimit) {
    return buildCustomMathEnvelope(subject, problemId, signedToken, verifiedByRules, customRationalLimit);
  }
  if (customRadicalLimit) {
    return buildCustomMathEnvelope(subject, problemId, signedToken, verifiedByRules, customRadicalLimit);
  }
  return buildZeroAnswerEnvelope(subject, problemId, signedToken, verifiedByRules, capturedPromptText);
}

export function extractVerifiedLedgerFact(
  result: VerifyWorkbenchResponse,
  options: { submissionId?: string; customPhotoHash?: string } = {},
): {
  idempotencyKey: string;
  problemId: string;
  subject: WorkbenchSubject;
  verifiedByRules: boolean;
  firstWrongStep: number | null;
  assisted: boolean;
  mark: "○" | "●" | null;
  photoHash?: string;
} | null {
  if (result.finding.kind !== "valid" && result.finding.kind !== "first-error") {
    return null;
  }
  const state = verifyState(result.sessionToken);
  const firstWrongStep = result.finding.kind === "first-error" ? result.finding.firstStepNumber : null;
  const mark = result.finding.kind === "valid" ? result.finding.mark : null;
  const assisted =
    result.hintState.unlockedLevel > 0 || !result.canEarnSolidMastery || (mark !== null && mark !== "●");
  const cleanSubId = options.submissionId?.trim();
  const idempotencyKey =
    cleanSubId && cleanSubId.length >= 6
      ? `sub:${state.problemId}:${cleanSubId}`
      : `srv:${state.sessionId ?? randomBytes(6).toString("hex")}:${state.problemId}:att${state.attemptRevision}:${result.finding.kind}:${mark ?? firstWrongStep ?? "x"}`;
  return {
    idempotencyKey,
    problemId: state.problemId,
    subject: state.subject,
    verifiedByRules: state.verifiedByRules,
    firstWrongStep,
    assisted,
    mark,
    photoHash: options.customPhotoHash,
  };
}

export function verifyWorkbenchSubmission(input: {
  sessionToken: string;
  draftMode: "paper" | "typed" | "fallback" | "ipad_ink";
  verifiedByRules?: boolean;
  isOcrMetadataEdit?: boolean;
  ocrSign?: "-" | "+";
  customPhotoHash?: string;
  forceLowCohortGate?: boolean;
  steps?: readonly string[];
  limitValue?: string;
  cs408Claims?: readonly Cs408PageOutcome[];
  cs408TcpClaims?: readonly Cs408TcpClaim[];
  serverExposedCheck?: (problemId: string) => boolean;
  photoWorkspaceId?: string;
}): VerifyWorkbenchResponse {
  const t0 = performance.now();
  const state = verifyState(input.sessionToken);
  // A new draft replaces the diagnosis until the learner actually opens the card.
  if (state.unlockedHint === 0) delete state.firstHintFocus;
  // Dot P1 #1: verifiedByRules is anchored to signed server state; client may only downgrade to demo unverified, never upgrade false->true.
  if (input.verifiedByRules === false) {
    state.verifiedByRules = false;
  }
  // V22.2 Server-Authoritative Exposed Cap: even if an SSR or pre-exposure token is replayed after F5/tab switch,
  // any problem previously revealed in Z2 worked examples or abandoned mid-exam is permanently capped at ○!
  if (state.librarySpoilerRevealed || input.serverExposedCheck?.(state.problemId)) {
    state.librarySpoilerRevealed = true;
    if (!state.helpReleases.some(h => h.id === "server-exposed-cap" || h.id === "ssr-exposed-cap")) {
      state.helpReleases.push({
        id: "server-exposed-cap",
        learnerId: "workbench-learner",
        problemId: state.problemId,
        releasedAt: new Date(Date.now() - 1000).toISOString(),
        kind: "hint",
        level: "hinted",
      });
    }
  }

  // Honest barrier for out-of-catalog pasted problems: never run unrelated LF1 verifier or draw false vermilion!
  if (state.capturedPromptText) {
    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    state.attemptRevision += 1;
    state.hasSubmitted = true;
    return {
      attemptRevision: state.attemptRevision,
      finding: {
        kind: "unknown-barrier",
        blocksSolidMastery: true,
        preservesIndependentEligibility: false,
        title: "这道外部粘贴题尚未收录进确定性规则库（不标红错）",
        message: "系统不会对未经规则核对的题目强行画红圈或冒充判对；你可以直接在右侧「问这道题」梳理思路，或点右上角「换一题」进入已核对的考研真题题族。",
        elapsedMs,
        rows: [],
        devDetail: "captured-unverified-honest-barrier",
      },
      hintState: buildHintPublicState(state),
      canEarnSolidMastery: false,
      sessionToken: signState(state),
    };
  }

  if (state.subject === "cs408_tcp") {
    const tcp = resolveCs408TcpById(state.problemId);
    if (!input.cs408TcpClaims || input.cs408TcpClaims.length < tcp.rows.length) {
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      return {
        attemptRevision: state.attemptRevision,
        finding: {
          kind: "unknown-barrier",
          blocksSolidMastery: true,
          preservesIndependentEligibility: canStillEarnSolid(state),
          title: "还没有填完所有 TCP 拥塞控制步骤",
          message: "请把表格中每一步的 cwnd、ssthresh 与快恢复状态填好后再核对；不会填可以先点左下角「完全没思路」。",
          elapsedMs,
          rows: [],
          devDetail: "incomplete-cs408-tcp-claims: hasSubmitted unchanged",
        },
        hintState: buildHintPublicState(state),
        canEarnSolidMastery: canStillEarnSolid(state),
        sessionToken: signState(state),
      };
    }
    state.attemptRevision += 1;
    state.hasSubmitted = true;
    return verifyCs408TcpSubmission(state, input.cs408TcpClaims, Boolean(input.isOcrMetadataEdit), t0);
  }

  if (state.subject === "cs408_pages") {
    const pageProb = resolveCs408PagesById(state.problemId);
    // Dot Wave 6 P1 #4: Empty/short 408 claim array returns unknown-barrier without flipping hasSubmitted.
    if (!input.cs408Claims || input.cs408Claims.length < pageProb.rows.length) {
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      return {
        attemptRevision: state.attemptRevision,
        finding: {
          kind: "unknown-barrier",
          blocksSolidMastery: true,
          preservesIndependentEligibility: canStillEarnSolid(state),
          title: "还没有填完所有访存步骤",
          message: "请把表格中每一步的访存结果都选好后再核对；不会填可以先点左下角「完全没思路」。",
          elapsedMs,
          rows: [],
          devDetail: "incomplete-cs408-claims: hasSubmitted unchanged",
        },
        hintState: buildHintPublicState(state),
        canEarnSolidMastery: canStillEarnSolid(state),
        sessionToken: signState(state),
      };
    }
    state.attemptRevision += 1;
    state.hasSubmitted = true;
    return verifyCs408Submission(state, input.cs408Claims, Boolean(input.isOcrMetadataEdit), t0);
  }

  const customRat = state.customRationalLimit ?? null;
  const lf3: LF3ProblemRecord | null = state.customRadicalLimit
    ? customRadicalSpecToLF3(state.problemId, state.customRadicalLimit)
    : state.subject === "math_lf3"
      ? resolveLF3ById(state.problemId)
      : null;
  const lf2: LF2ProblemRecord | null = !customRat && state.subject === "math_lf2" ? resolveLF2ById(state.problemId) : null;
  const p: LF1ProblemRecord | null = !customRat && state.subject === "math_lf1" ? resolveLF1ById(state.problemId) : null;
  const approachPoint = customRat ? customRat.approachPoint : lf3 ? lf3.a : lf2 ? lf2.a : p!.a;
  const sourceAscii = customRat ? customRat.sourceAscii : lf3 ? lf3.sourceAscii : lf2 ? lf2.sourceAscii : p!.sourceAscii;
  const isTranscendentalZero = approachPoint === 0 && hasTranscendentalFunc(sourceAscii);
  const metaProblem = customRat
    ? {
        problemId: state.problemId,
        conceptLabel: isTranscendentalZero
          ? "自选高数 · x→0 麦克劳林与等价无穷小极限"
          : customRat.isZeroOverZero
            ? "自选高数 · 0/0 型有理分式与洛必达极限"
            : "自选高数 · 非零分母直接代入极限",
      }
    : lf3
      ? { problemId: lf3.problemId, conceptLabel: lf3.conceptLabel }
      : lf2
        ? { problemId: lf2.problemId, conceptLabel: lf2.conceptLabel }
        : { problemId: p!.problemId, conceptLabel: p!.conceptLabel };
  const dom = { variable: "x", except: [String(approachPoint)] };
  if ((customRat || state.customRadicalLimit) && (input.draftMode === "paper" || input.draftMode === "fallback") && !input.customPhotoHash) {
    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    return {
      attemptRevision: state.attemptRevision,
      finding: {
        kind: "unknown-barrier",
        blocksSolidMastery: true,
        preservesIndependentEligibility: canStillEarnSolid(state),
        title: "自选题目请用打字分步、手写板或上传真实草稿照片作答",
        message: "自选题目没有预置样稿图片；请切换到「打字分步」或上传你自己的手写照片确认步骤后核对。",
        elapsedMs,
        rows: [],
        devDetail: "custom-problem-no-builtin-sample-svg",
      },
      hintState: buildHintPublicState(state),
      canEarnSolidMastery: canStillEarnSolid(state),
      sessionToken: signState(state),
    };
  }
  const sampleDraft =
    customRat || state.customRadicalLimit
      ? {
          imageWidth: 500, imageHeight: 264, imageHash: `custom-sha256-${state.problemId}`,
          transformVersion: 1, lines: [] as readonly string[], stepBboxes: [],
          suspectToken: { id: "tok-custom", stepIndex: 1, currentGlyph: "−", candidates: ["−", "+"] as const, bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } },
        }
      : lf3
        ? buildLF3SamplePaperDraft(lf3)
        : lf2
          ? buildLF2SamplePaperDraft(lf2)
          : buildSamplePaperDraft(p!, input.ocrSign ?? "-");

  // Dot Wave 6 P1 #1: NEVER grade an unrecognized real user photo using sample formulas!
  // Only proceed when the learner explicitly confirmed transcribed steps alongside their photo.
  const hasConfirmedPhotoSteps =
    Boolean(input.customPhotoHash) &&
    (Boolean(input.steps?.some(s => s.trim().length > 0)) || Boolean(input.limitValue?.trim()));
  if ((input.draftMode === "paper" || input.draftMode === "fallback") && input.customPhotoHash && !hasConfirmedPhotoSteps) {
    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    return {
      attemptRevision: state.attemptRevision,
      finding: {
        kind: "unknown-barrier",
        blocksSolidMastery: true,
        preservesIndependentEligibility: canStillEarnSolid(state),
        title: "已收到你的草稿照片，请先确认盲转录步骤（不标红错）",
        message: "为防用样稿错判你的真实手写步骤，请直接在照片下方的盲转录确认栏核对或填写关键化简步，再提交核对；你的独立做对资格完全保留。",
        elapsedMs,
        rows: [],
        devDetail: `custom-photo-untranscribed: hash=${input.customPhotoHash}`,
      },
      hintState: buildHintPublicState(state),
      canEarnSolidMastery: canStillEarnSolid(state),
      sessionToken: signState(state),
    };
  }

  const isBuiltInSampleDraft = (input.draftMode === "paper" || input.draftMode === "fallback") && !hasConfirmedPhotoSteps;
  let algebraicSteps: string[];
  let limitClaim: string;
  let arithmeticError: { expression: string; reason: string } | undefined;
  if (isBuiltInSampleDraft) {
    if (lf3) {
      algebraicSteps = [lf3.wrongForgotDenConjugateAscii];
      limitClaim = lf3.wrongForgotDenLimit;
    } else if (lf2) {
      algebraicSteps = [lf2.wrongSampleStepAscii];
      limitClaim = lf2.wrongSampleLimit;
    } else if (input.ocrSign === "+") {
      algebraicSteps = [`(${p!.fac1Ascii}*${p!.fac2Ascii})/(x - (${p!.a}))`, p!.reducedAscii];
      limitClaim = String(p!.answer);
    } else {
      algebraicSteps = [`(${p!.fac1Ascii}*${p!.wrongFac2Ascii})/(x - (${p!.a}))`, p!.wrongReducedAscii];
      limitClaim = String(p!.b === 0 ? p!.a - 1 : p!.a - p!.b);
    }
  } else {
    const split = splitPaperStepsAndLimit(input.steps ?? [], input.limitValue, approachPoint);
    algebraicSteps = split.algebraicSteps;
    limitClaim = normalizeRationalClaim(split.limitClaim);
    arithmeticError = split.arithmeticError;
    // Dot P1 #3: Empty typed submission must NOT unlock hints or mark hasSubmitted=true.
    if (algebraicSteps.length === 0 && !limitClaim && !arithmeticError) {
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      return {
        attemptRevision: state.attemptRevision,
        finding: {
          kind: "unknown-barrier",
          blocksSolidMastery: true,
          preservesIndependentEligibility: canStillEarnSolid(state),
          title: "还没有填写化简步骤或最终结果",
          message: "请至少写下第一步变形或最终极限值，再点核对；如果暂时卡住，可以点左下角「完全没思路」。",
          elapsedMs,
          rows: [],
          devDetail: "empty-typed-submission: hasSubmitted unchanged",
        },
        hintState: buildHintPublicState(state),
        canEarnSolidMastery: canStillEarnSolid(state),
        sessionToken: signState(state),
      };
    }
  }

  state.attemptRevision += 1;
  state.hasSubmitted = true;

  const chainExprs = [sourceAscii, ...algebraicSteps];
  const fingerprint = `${chainExprs.map(s => s.replace(/\s+/g, "")).join("=>")}::${limitClaim.replace(/\s+/g, "")}::${arithmeticError?.expression ?? ""}`;
  const sampleSuspectFp = p
    ? `${[p.sourceAscii, `(${p.fac1Ascii}*${p.wrongFac2Ascii})/(x - (${p.a}))`, p.wrongReducedAscii].map(s => s.replace(/\s+/g, "")).join("=>")}::${String(p.b === 0 ? p.a - 1 : p.a - p.b)}::`
    : "";
  const prevFingerprint = state.lastDraftFingerprint;
  const substantiveChange = fingerprint !== prevFingerprint && !input.isOcrMetadataEdit;
  state.lastDraftFingerprint = fingerprint;

  // Dot P1 #1: Zero-penalty OCR token fix ONLY clears a single prior sample suspect-sign misread (never wipes multi-attempt failure history).
  if (
    p &&
    input.isOcrMetadataEdit &&
    input.draftMode === "paper" &&
    !input.customPhotoHash &&
    state.unlockedHint === 0 &&
    state.priorSubmissions.length === 1 &&
    prevFingerprint === sampleSuspectFp
  ) {
    state.priorSubmissions = [];
  }

  const radChainRes = lf3 ? verifyRadicalCalculusChain(chainExprs, lf3) : null;
  const chainRes = radChainRes ?? verifyCalculusChain(chainExprs, approachPoint, dom, isTranscendentalZero);
  // Persist the deepest verified expression in signed state so multi-step companion pushback checks the true predecessor!
  const lastValidIdx =
    chainRes.status === "valid"
      ? chainExprs.length - 1
      : Math.max(0, (chainRes.first ?? 1) - 1);
  state.lastValidStepExpr = chainExprs[lastValidIdx] ?? sourceAscii;
  const lastExpr = chainExprs[chainExprs.length - 1] ?? sourceAscii;
  const normalizedLimitClaim = normalizeRationalClaim(limitClaim);
  const limRes =
    chainRes.status === "valid" && !arithmeticError
      ? lf3 && radChainRes
        ? verifyStep({
            kind: "limit",
            source: radChainRes.uExprs[radChainRes.uExprs.length - 1] ?? "",
            at: String(lf3.c),
            claim: normalizedLimitClaim,
          })
        : verifyStep({ kind: "limit", source: lastExpr, at: String(approachPoint), claim: normalizedLimitClaim })
      : null;
  const elapsedMs = Number((performance.now() - t0).toFixed(2));

  let finding: LF1Finding;
  if (chainRes.status === "valid" && arithmeticError) {
    const errStepNum = chainExprs.length + 1;
    const rows: StepCheckRow[] = [
      ...chainExprs.map((expr, idx) => ({
        stepNumber: idx + 1,
        expression: expr,
        state: "valid" as const,
        label: idx === 0 ? "原题" : chainRes.edges[idx - 1]?.label ?? "等价成立",
      })),
      { stepNumber: errStepNum, expression: arithmeticError.expression, state: "first-error", label: "首个错步" },
    ];
    finding = {
      kind: "first-error",
      overlayMode: "step-list",
      firstStepNumber: errStepNum,
      anchor: { kind: "step_row", rowIndex: chainExprs.length },
      dependentStepNumbers: [],
      additionalErrorCount: 0,
      title: `第 ${errStepNum} 步有误`,
      plainReason: arithmeticError.reason,
      elapsedMs,
      rows,
      devDetail: `const-arithmetic-mismatch: ${arithmeticError.expression}`,
    };
    recordFailedAttempt(state, metaProblem.problemId, substantiveChange);
  } else if (chainRes.status === "valid" && limRes?.status === "valid") {
    const usedLHopital = chainRes.edges.some(e => e.lhopital?.kind === "valid-lhopital");
    const firstRead = input.draftMode === "paper" && input.customPhotoHash && input.photoWorkspaceId &&
      state.attemptRevision === 1 && state.unlockedHint === 0 && canStillEarnSolid(state) &&
      algebraicSteps.length > 0 && state.blindTranscript === transcriptFingerprint(
        input.photoWorkspaceId, input.customPhotoHash, input.steps ?? [], input.limitValue ?? "");
    const isPhotoOrSampleAssist = isBuiltInSampleDraft || (Boolean(input.customPhotoHash || state.blindTranscript) && !firstRead);
    if (isPhotoOrSampleAssist) {
      state.helpReleases.push({
        id: `${isBuiltInSampleDraft ? "sample-demo-reveal" : "photo-blind-assist"}-${state.attemptRevision}`,
        learnerId: "workbench-learner",
        problemId: metaProblem.problemId,
        releasedAt: new Date(Date.now() - 1000).toISOString(),
        kind: "hint",
        level: "hinted",
      });
    }
    const rows: StepCheckRow[] = [
      ...chainExprs.map((expr, idx) => ({
        stepNumber: idx + 1,
        expression: expr,
        state: "valid" as const,
        label: idx === 0 ? "原题" : chainRes.edges[idx - 1]?.label ?? "等价成立",
      })),
      { stepNumber: chainExprs.length + 1, expression: `极限值 = ${normalizedLimitClaim}`, state: "valid", label: "成立" },
    ];
    finding = finalizeHonestValid(
      state,
      metaProblem,
      rows,
      usedLHopital
        ? `每一步 0/0 型洛必达求导/化简与最终极限值 ${normalizedLimitClaim} 均经规则核对成立。`
        : `每一步去心邻域变形与最终极限值 ${normalizedLimitClaim} 均经规则核对成立。`,
      elapsedMs,
      { sampleDemoOnly: isPhotoOrSampleAssist },
    );
  } else if (chainRes.status === "invalid" && chainRes.first !== null) {
    const firstEdge = chainRes.first; // 1-based edge -> student step (firstEdge + 1)
    const edgeOut = chainRes.edges[firstEdge - 1]!;
    const stepRes = edgeOut.stepRes;
    const dependentStepNumbers: number[] = [];
    const rows: StepCheckRow[] = chainExprs.map((expr, idx) => {
      if (idx < firstEdge) {
        return {
          stepNumber: idx + 1,
          expression: expr,
          state: "valid",
          label: idx === 0 ? "原题" : chainRes.edges[idx - 1]?.label ?? "等价成立",
        };
      }
      if (idx === firstEdge) return { stepNumber: idx + 1, expression: expr, state: "first-error", label: "首个错步" };
      dependentStepNumbers.push(idx + 1);
      return { stepNumber: idx + 1, expression: expr, state: "dependent", label: `受第 ${firstEdge + 1} 步影响，暂不判错` };
    });
    rows.push({ stepNumber: chainExprs.length + 1, expression: `极限值 = ${normalizedLimitClaim || "—"}`, state: "dependent", label: "先改上面再看" });
    if (normalizedLimitClaim || input.draftMode === "paper") {
      dependentStepNumbers.push(chainExprs.length + 1);
    }

    const cohort = input.forceLowCohortGate || input.draftMode === "fallback"
      ? COLD_START_UNVERIFIED_COHORT
      : DEFAULT_SAMPLE_COHORT;
    const targetBbox = sampleDraft.stepBboxes[Math.min(firstEdge, sampleDraft.stepBboxes.length - 1)] ?? null;
    const gate = evaluateDraftOverlayGate(cohort, {
      expectedImageHash: sampleDraft.imageHash,
      actualImageHash: input.customPhotoHash ? input.customPhotoHash : sampleDraft.imageHash,
      expectedTransformVersion: sampleDraft.transformVersion,
      actualTransformVersion: sampleDraft.transformVersion,
      expectedRevision: state.attemptRevision,
      actualRevision: state.attemptRevision,
      untokenizedStepCount: 0,
      readingOrderAmbiguous: false,
      targetBbox,
      maxNeighborIoU: 0.08,
      hasUniqueProvenFirstError: true,
      hasPriorUnknownBarrier: false,
      keySymbolConfidence: 0.94,
    });

    const usePaperOverlay = input.draftMode === "paper" && gate.mode === "paper" && targetBbox !== null;
    const w = (stepRes?.witness ?? {}) as Record<string, unknown>;
    const witnessXStr = typeof w.x === "string" || typeof w.x === "number" ? String(w.x) : null;
    const lh = edgeOut.lhopital;
    const radDiag = edgeOut.radicalDiag;
    let plainReason: string;
    let diagTag = stepRes?.reason ?? "invalid";
    if (radDiag?.kind === "forgot-denominator-conjugate" && lf3) {
      diagTag = "lf3-forgot-denominator-conjugate";
      plainReason = witnessXStr
        ? `第 ${firstEdge + 1} 步分子有理化乘了共轭因式，但分母忘了同时乘上 (√(${lf3.radicandPretty}) + ${lf3.c})（代入 x\u00A0=\u00A0${witnessXStr}，上一步等于 ${String(w.left ?? "?")}，这一步等于 ${String(w.right ?? "?")}）。`
        : `第 ${firstEdge + 1} 步分子有理化乘了共轭因式，但分母忘了同时乘上 (√(${lf3.radicandPretty}) + ${lf3.c})。`;
    } else if (radDiag?.kind === "conjugate-sign-error" && lf3) {
      diagTag = "lf3-conjugate-sign-error";
      plainReason = `第 ${firstEdge + 1} 步分母共轭因式正负号写反了：应保留加号 (√(${lf3.radicandPretty}) + ${lf3.c})，而不是减号。`;
    } else if (radDiag?.kind === "missed-radicand-coeff" && lf3) {
      diagTag = "lf3-missed-radicand-coeff";
      plainReason = `第 ${firstEdge + 1} 步漏掉了根号内 x 的系数 k\u00A0=\u00A0${radDiag.k}（有理化展开分子或求导链式法则都要保留系数 ${radDiag.k}）。`;
    } else if (lh?.kind === "illegal-lhopital-non-zero") {
      diagTag = "lhopital-non-indeterminate";
      plainReason = `第 ${firstEdge + 1} 步误用了洛必达法则：把 x\u00A0=\u00A0${approachPoint} 代入上一步时，${!lh.denAtZero ? "分母并不趋近 0" : "分子并不趋近 0"}（不是 0/0 型未定式），不能分子分母同时求导，直接代入求值即可。`;
    } else if (lh?.kind === "bad-lhopital-derivative") {
      diagTag = `lhopital-bad-derivative-${lh.wrongPart}`;
      plainReason = `第 ${firstEdge + 1} 步使用洛必达法则时「${lh.wrongPart}」求导算错了，请重新核对${lh.wrongPart}对 x 求导后的系数与正负号。`;
    } else if (stepRes?.reason === "maclaurin-cancellation-trap") {
      plainReason = `第 ${firstEdge + 1} 步把加减项过早替换成了低阶等价无穷小，主项被误消成了 ${String(w.right ?? "0")}（与上一步在 x → 0 处的极限不等价）；请用麦克劳林展开保留到抵消后首个非零项再约分。`;
    } else if (stepRes?.reason === "maclaurin-value-mismatch") {
      plainReason = `第 ${firstEdge + 1} 步在 x → 0 处的极限变为 ${String(w.right ?? "?")}，与上一步不等价，请重新核对麦克劳林展开的阶数、系数与正负号。`;
    } else if (stepRes?.reason === "domain-witness" || stepRes?.reason === "algebraic-domain-witness") {
      plainReason = witnessXStr
        ? `第 ${firstEdge + 1} 步凭空引入了新的分母零点或丢掉了去心条件（在 x\u00A0=\u00A0${witnessXStr} 处左右定义域不一致）。`
        : `第 ${firstEdge + 1} 步凭空引入了新的分母零点或改变了定义域，请核对约分与分母因式。`;
    } else if (
      p &&
      firstEdge === 1 &&
      scalar(chainExprs[1]!, `(${p.fac1Ascii}*${p.wrongFac2Ascii})/(x - (${p.a}))`, dom).status === "valid"
    ) {
      diagTag = "lf1-factor-sign-flip";
      plainReason = `第 ${firstEdge + 1} 步因式分解正负号写反了（代入 x\u00A0=\u00A0${witnessXStr ?? "0"}，原式等于 ${String(w.left ?? "?")}，这一步等于 ${String(w.right ?? "?")}），请把分子两个因式乘回去核对一次项与常数项符号。`;
    } else {
      plainReason = witnessXStr
        ? `第 ${firstEdge + 1} 步变形与上一步不等价（代入 x\u00A0=\u00A0${witnessXStr}，上一步等于 ${String(w.left ?? "?")}，这一步等于 ${String(w.right ?? "?")}）。`
        : `第 ${firstEdge + 1} 步变形与上一步在定义域内不等价，请重新核对这一步的代数化简。`;
    }

    const mathMicroscopeSeed: ErrorProbeSeed = {
      kind: "math_bifurcation",
      diagTag,
      approachPoint,
      prevExprAscii: chainExprs[firstEdge - 1] ?? sourceAscii,
      studentExprAscii: chainExprs[firstEdge] ?? "",
      ...(witnessXStr ? { witnessX: witnessXStr } : {}),
      ...(w.left !== undefined ? { witnessPrevVal: String(w.left) } : {}),
      ...(w.right !== undefined ? { witnessStudentVal: String(w.right) } : {}),
    };

    finding = {
      kind: "first-error",
      overlayMode: usePaperOverlay ? "paper" : "step-list",
      overlayFallbackReason: gate.mode === "step-list" ? gate.reason : undefined,
      firstStepNumber: firstEdge + 1,
      anchor: usePaperOverlay
        ? {
            kind: "paper_bbox",
            rowIndex: firstEdge,
            bbox: targetBbox,
            imageWidth: sampleDraft.imageWidth,
            imageHeight: sampleDraft.imageHeight,
            imageHash: sampleDraft.imageHash,
          }
        : { kind: "step_row", rowIndex: firstEdge },
      dependentStepNumbers,
      additionalErrorCount: 0,
      title:
        radDiag?.kind === "forgot-denominator-conjugate"
          ? `第 ${firstEdge + 1} 步分母漏乘共轭因式`
          : lh?.kind === "illegal-lhopital-non-zero"
            ? `第 ${firstEdge + 1} 步误用洛必达法则`
            : diagTag === "maclaurin-cancellation-trap"
              ? `第 ${firstEdge + 1} 步低阶等价无穷小误消主项`
              : `第 ${firstEdge + 1} 步开始出错`,
      plainReason,
      errorSignature: diagTag,
      errorProbeSeed: mathMicroscopeSeed,
      elapsedMs,
      rows,
      devDetail: `w3-calculus(${diagTag}): ${JSON.stringify(w)}`,
    };
    recordFailedAttempt(state, metaProblem.problemId, substantiveChange);
  } else if (chainRes.status === "valid" && limRes?.status === "invalid") {
    // A numerical match alone cannot distinguish illegal differentiation from arithmetic.
    const isTrapVal = Boolean(lf2?.lhopitalTrapRational && normalizedLimitClaim === lf2.lhopitalTrapRational);
    const limWitness = (limRes.witness ?? {}) as Record<string, unknown>;
    const isTransCancelTrap =
      isTranscendentalZero &&
      normalizedLimitClaim === "0" &&
      typeof limWitness.actual === "string" &&
      limWitness.actual !== "0" &&
      /[+-]/.test(sourceAscii);
    const rows: StepCheckRow[] = [
      ...chainExprs.map((expr, idx) => ({
        stepNumber: idx + 1,
        expression: expr,
        state: "valid" as const,
        label: idx === 0 ? "原题" : chainRes.edges[idx - 1]?.label ?? "化简正确",
      })),
      { stepNumber: chainExprs.length + 1, expression: `极限值 = ${normalizedLimitClaim || "—"}`, state: "first-error", label: "终值错误" },
    ];
    finding = {
      kind: "first-error",
      overlayMode: "step-list",
      firstStepNumber: chainExprs.length + 1,
      anchor: { kind: "step_row", rowIndex: chainExprs.length },
      dependentStepNumbers: [],
      additionalErrorCount: 0,
      title: isTransCancelTrap ? "终值被低阶等价无穷小误消为 0" : "最后一步极限值算错了",
      plainReason: isTrapVal
        ? "请写出得到这个数值的中间步骤，再核对运算顺序和方法的适用条件。"
        : isTransCancelTrap
          ? "在 x → 0 时加减项不能直接用一阶等价无穷小替换，本题真实极限并非 0，请用麦克劳林展开保留到抵消后首个非零项再约分。"
          : `你的化简算式已经成立，但 x → ${approachPoint} 的最终极限值不是 ${normalizedLimitClaim || "空"}，请重新把 x = ${approachPoint} 代入化简后的式子算一次（支持分数如 1/2）。`,
      elapsedMs,
      rows,
      devDetail: `limitAt rejected claim=${normalizedLimitClaim} at x=${approachPoint} (${isTrapVal ? "lhopital-trap-value" : isTransCancelTrap ? "maclaurin-cancellation-trap" : "answer concealed"})`,
    };
    recordFailedAttempt(state, metaProblem.problemId, substantiveChange);
  } else {
    const preserves = state.unlockedHint === 0 && state.priorSubmissions.length === 0 && state.helpReleases.length === 0;
    if (chainRes.status === "valid" && limRes?.status === "unknown") {
      const rows: StepCheckRow[] = [
        ...chainExprs.map((expr, idx) => ({
          stepNumber: idx + 1,
          expression: expr,
          state: "valid" as const,
          label: idx === 0 ? "原题" : chainRes.edges[idx - 1]?.label ?? "等价成立",
        })),
        { stepNumber: chainExprs.length + 1, expression: `极限值 = ${normalizedLimitClaim || "—"}`, state: "unknown", label: "暂无法自动核对" },
      ];
      finding = {
        kind: "unknown-barrier",
        blocksSolidMastery: true,
        preservesIndependentEligibility: preserves,
        title: "最后一步极限值暂无法自动核对（不标红错）",
        message: "前面的化简步骤都成立，但最后填写的极限值格式暂时无法自动判断。请改写成整数、分数（如 1/2）或小数再核对一次。",
        elapsedMs,
        rows,
        devDetail: `limitAt=unknown(${limRes.reason ?? "unparsed"})`,
      };
    } else {
      const firstUnknownIdx = Math.max(1, chainRes.first ?? 1);
      const rows: StepCheckRow[] = chainExprs.map((expr, idx) => {
        if (idx < firstUnknownIdx) {
          return {
            stepNumber: idx + 1,
            expression: expr,
            state: "valid",
            label: idx === 0 ? "原题" : chainRes.edges[idx - 1]?.label ?? "等价成立",
          };
        }
        if (idx === firstUnknownIdx) return { stepNumber: idx + 1, expression: expr, state: "unknown", label: "暂无法自动核对" };
        return { stepNumber: idx + 1, expression: expr, state: "dependent", label: "待上面一步确认后再核" };
      });
      finding = {
        kind: "unknown-barrier",
        blocksSolidMastery: true,
        preservesIndependentEligibility: preserves,
        title: `第 ${firstUnknownIdx + 1} 步暂无法自动核对（不标红错）`,
        message: preserves
          ? "这一步包含非标准算式或未闭合括号。系统不会跳过这一步误判后面，也不会因此扣掉独立资格；请改写为标准算式再核对。"
          : "这一步包含非标准算式或未闭合括号。系统不会跳过这一步把后面标成错步，请改写为标准算式再核对。",
        elapsedMs,
        rows,
        devDetail: `unknown-barrier: ${chainRes.edges[firstUnknownIdx - 1]?.stepRes.reason ?? limRes?.reason ?? "unknown"}`,
      };
    }
  }

  if (lf2?.kind === "non_zero_lhopital_trap" && !isBuiltInSampleDraft && state.unlockedHint === 0 &&
      finding.kind === "first-error" && finding.firstStepNumber === 2 && !arithmeticError) {
    // The final constant line can be folded into limitClaim. Require a separate
    // fraction step and verify its two derivatives before asking about the denominator.
    const written = algebraicSteps[0] ?? (input.limitValue?.trim() && normalizeMathExpression(input.steps?.[0] ?? ""));
    const ratio = written && splitTopLevelFraction(written);
    if (ratio && derivative(lf2.numeratorAscii, ratio.num, dom).status === "valid" &&
        derivative(lf2.denominatorAscii, ratio.den, dom).status === "valid") {
      state.firstHintFocus = { kind: "denominator", step: finding.firstStepNumber };
      finding = {
        ...finding,
        title: `第 ${finding.firstStepNumber} 步需要复核`,
        plainReason: "先核对这一步所用方法的适用条件。",
      };
    }
  }
  return {
    attemptRevision: state.attemptRevision,
    finding,
    hintState: buildHintPublicState(state),
    canEarnSolidMastery: canStillEarnSolid(state),
    sessionToken: signState(state),
  };
}

function explainCs408PageMismatch(
  actual: string,
  eventKind: string,
): string {
  if (actual === "hit") {
    return "你填的是 hit，但该虚页当前并未驻留在快表缓存中（首次访问、已被 LRU 淘汰，或刚被重映射冲刷）。请检查页表映射是否有效，再判断本步访存路径。";
  }
  if (actual === "walk") {
    return "你填的是 walk，但这一步并不需要查页表回填快表。请先核对当前快表槽位里是否已驻留该虚页，以及页表映射是否仍有效。";
  }
  if (actual === "fault") {
    return "你填的是 fault，但这一步并未触发缺页异常。请回看前序 map/unmap 记录与当前快表槽位，重新判断访存路径。";
  }
  if (eventKind === "map" || eventKind === "unmap") {
    return `你填的是 ${actual}，但这一步是页表映射变更事件（会同步冲刷对应快表项）。请按页表管理操作核对本步状态。`;
  }
  return `你填的是 ${actual}，与前序快表 LRU 顺序或页表映射状态不符。请结合前面已核对的轨迹重新推导这一步。`;
}

function verifyCs408Submission(
  state: SignedWorkbenchState,
  claims: readonly Cs408PageOutcome[],
  isOcrMetadataEdit: boolean,
  t0: number,
): VerifyWorkbenchResponse {
  const pageProb = resolveCs408PagesById(state.problemId);
  const picked = pageProb.rows.map((r, i) => claims[i] ?? r.defaultSelection);
  const fp = `cs408_pages:${pageProb.problemId}:${picked.join("|")}`;
  const substantiveChange = fp !== state.lastDraftFingerprint && !isOcrMetadataEdit;
  state.lastDraftFingerprint = fp;

  const probeRows: PageRow[] = pageProb.expectedRows.map((exp, i) => ({
    event: exp.event,
    claim: {
      result: picked[i]!,
      pa: exp.claim.pa,
      tlb: exp.claim.tlb,
    },
  }));
  const res = verifyStep({ kind: "pages", cap: pageProb.cap, rows: probeRows });
  const elapsedMs = Number((performance.now() - t0).toFixed(2));

  let finding: LF1Finding;
  if (res.status === "valid") {
    const rows: StepCheckRow[] = pageProb.rows.map((r, i) => {
      const pa = pageProb.expectedRows[i]?.claim.pa;
      return {
        stepNumber: r.stepNumber,
        expression: `${r.label} → ${picked[i]}${pa !== null && pa !== undefined ? ` (PA=${pa})` : ""}`,
        state: "valid",
        label: "已通过",
      };
    });
    finding = finalizeHonestValid(
      state,
      { problemId: pageProb.problemId, conceptLabel: pageProb.conceptLabel },
      rows,
      `408 页表与快表全部 ${pageProb.rows.length} 步状态转移核对通过。`,
      elapsedMs,
    );
  } else if (res.status === "unknown") {
    const rows: StepCheckRow[] = pageProb.rows.map((r, i) => ({
      stepNumber: r.stepNumber,
      expression: `${r.label} → ${picked[i]}`,
      state: "unknown",
      label: "暂无法自动核对",
    }));
    finding = {
      kind: "unknown-barrier",
      blocksSolidMastery: true,
      preservesIndependentEligibility: canStillEarnSolid(state),
      title: "当前页表轨迹暂无法自动核对（不标红错）",
      message: "请确认每一步都选择了有效的访存状态（mapped / unmapped / walk / hit / fault）后再核对。",
      elapsedMs,
      rows,
      devDetail: `w3-machines.pageTrace: unknown(${res.reason ?? ""})`,
    };
  } else {
    const w = (res.witness ?? {}) as { step?: number; event?: { kind?: string }; expected?: { result?: string }; claim?: { result?: string } };
    const errStep = w.step ?? 2;
    const errIdx = Math.max(0, errStep - 1);
    const dep: number[] = [];
    const rows: StepCheckRow[] = pageProb.rows.map((r, i) => {
      if (i < errIdx) return { stepNumber: r.stepNumber, expression: `${r.label} → ${picked[i]}`, state: "valid", label: "已通过" };
      if (i === errIdx) return { stepNumber: r.stepNumber, expression: `${r.label} → ${picked[i]}`, state: "first-error", label: "首个错步" };
      dep.push(r.stepNumber);
      return { stepNumber: r.stepNumber, expression: `${r.label} → ${picked[i]}`, state: "dependent", label: `受第 ${errStep} 步影响，暂不判错` };
    });
    const priorTlbState = errIdx > 0 ? [...(pageProb.expectedRows[errIdx - 1]?.claim.tlb ?? [])] : [];
    const pageStudentClaim = (w.claim?.result ?? picked[errIdx] ?? "hit") as Cs408PageOutcome;
    const expected = pageProb.expectedRows[errIdx];
    if (state.unlockedHint === 0 && expected?.event.kind === "read") {
      const outcome = expected.claim.result;
      if ((outcome === "walk" && pageStudentClaim === "fault") || (outcome === "fault" && pageStudentClaim === "walk")) {
        state.firstHintFocus = { kind: "mapping", step: errStep };
      } else if ((outcome === "walk" && pageStudentClaim === "hit") || (outcome === "hit" && pageStudentClaim === "walk")) {
        state.firstHintFocus = { kind: "residency", step: errStep };
      }
    }
    const pageRuleHint =
      pageStudentClaim === "hit"
        ? "你填的是 hit：请核对目标虚页此刻是否真的驻留在上方 TLB 槽位中，并结合页表映射记录重新判断。"
        : pageStudentClaim === "fault"
          ? "你填的是 fault：请回看前序 map/unmap 记录，确认该虚页此刻是否真的没有有效页表映射。"
          : "对照上方前序 TLB 槽位（按 LRU 顺序）与前序页表映射记录，重新核对本步访存路径。";
    const pagesMicroscopeSeed: ErrorProbeSeed = {
      kind: "cs408_pages_frame",
      diagTag: `pages_${w.event?.kind ?? "read"}_${pageStudentClaim}`,
      cap: pageProb.cap,
      errStep,
      priorTlbState,
      eventLabel: pageProb.rows[errIdx]?.label ?? `第 ${errStep} 步`,
      studentClaim: pageStudentClaim,
      violatedRuleHint: pageRuleHint,
    };
    finding = {
      kind: "first-error",
      overlayMode: "trace-table",
      firstStepNumber: errStep,
      anchor: { kind: "trace_cell", rowIndex: errIdx, columnKey: "result" },
      dependentStepNumbers: dep,
      additionalErrorCount: 0,
      title: `第 ${errStep} 步状态转移出错`,
      plainReason: state.unlockedHint === 0 && state.firstHintFocus
        ? "回到这次访存前的状态，重新判断访问路径。"
        : explainCs408PageMismatch(pageStudentClaim, w.event?.kind ?? "read"),
      errorSignature: pagesMicroscopeSeed.diagTag,
      errorProbeSeed: pagesMicroscopeSeed,
      elapsedMs,
      rows,
      devDetail: `w3-machines.pageTrace: step=${errStep} event=${w.event?.kind ?? "unknown"} claim=${pageStudentClaim}`,
    };
    recordFailedAttempt(state, pageProb.problemId, substantiveChange);
  }

  return {
    attemptRevision: state.attemptRevision,
    finding,
    hintState: buildHintPublicState(state),
    canEarnSolidMastery: canStillEarnSolid(state),
    sessionToken: signState(state),
  };
}

function explainCs408TcpMismatch(
  flavour: "Reno" | "NewReno",
  eventKind: string,
  expected: { cwnd: number; ssthresh: number; recovery: boolean },
  claim: { cwnd: number; ssthresh: number; recovery: boolean },
): string {
  if (eventKind === "threeDup") {
    if (claim.cwnd === 1) {
      return "混淆了「3 个冗余 ACK 快重传」与「超时重传」：收到 3 个冗余 ACK 进入快恢复时 cwnd 不应归 1，而应按快恢复规则基于新门限 ssthresh 重新计算。";
    }
    if (claim.ssthresh === expected.ssthresh && claim.cwnd === expected.ssthresh) {
      return "慢开始门限 ssthresh 方向对了，但漏掉了快恢复阶段对 3 个冗余段的窗口膨胀处理：请核对 Reno/NewReno 收到 3 个冗余 ACK 时的 cwnd 关系。";
    }
    return `你填的是 cwnd=${claim.cwnd}、ssthresh=${claim.ssthresh}、快恢复=${claim.recovery ? "是" : "否"}。请核对收到 3 个冗余 ACK 时门限减半、拥塞窗口与快恢复标志的切换规则。`;
  }
  if (eventKind === "timeout") {
    if (claim.ssthresh < 2) {
      return "超时后门限 ssthresh = max(2, ⌊在途/2⌋)，最小保底为 2，不能降到 2 以下。";
    }
    if (claim.cwnd !== 1 || claim.recovery) {
      return "超时重传（RTO）属重度拥塞：请核对慢开始门限减半规则，并确认 cwnd 与快恢复标志是否已重置回慢启动状态。";
    }
  }
  if (eventKind === "partialAck") {
    return `收到部分确认（Partial ACK）时，请对照 ${flavour} 协议对多包丢失的处理规则，核对是否继续留在快恢复以及拥塞窗口的退让方式。`;
  }
  if (eventKind === "fullAck") {
    return "收到完整确认（Full ACK）时，请核对退出快恢复的条件以及拥塞窗口收缩回门限的规则。";
  }
  return `你填的是 cwnd=${claim.cwnd}、ssthresh=${claim.ssthresh}、快恢复=${claim.recovery ? "是" : "否"}，与本事件的拥塞窗口转移规则不符。请结合前面已核对步骤重新计算。`;
}

function verifyCs408TcpSubmission(
  state: SignedWorkbenchState,
  claims: readonly Cs408TcpClaim[],
  isOcrMetadataEdit: boolean,
  t0: number,
): VerifyWorkbenchResponse {
  const tcp = resolveCs408TcpById(state.problemId);
  const picked = tcp.rows.map((r, i) => claims[i] ?? r.defaultClaim);
  const fp = `cs408_tcp:${tcp.problemId}:${picked.map(c => `${c.cwnd}/${c.ssthresh}/${c.recovery ? 1 : 0}`).join("|")}`;
  const substantiveChange = fp !== state.lastDraftFingerprint && !isOcrMetadataEdit;
  state.lastDraftFingerprint = fp;

  const probeRows: TcpRow[] = tcp.expectedRows.map((exp, i) => {
    const c = picked[i]!;
    return {
      event: exp.event,
      claim: {
        cwnd: c.cwnd,
        ssthresh: c.ssthresh,
        recovery: c.recovery,
        credit: !c.recovery && c.cwnd >= c.ssthresh && exp.claim.credit < c.cwnd ? exp.claim.credit : 0,
      },
    };
  });
  const res = verifyStep({ kind: "tcp", flavour: tcp.flavour, initial: tcp.initial, rows: probeRows });
  const elapsedMs = Number((performance.now() - t0).toFixed(2));

  let finding: LF1Finding;
  if (res.status === "valid") {
    const rows: StepCheckRow[] = tcp.rows.map((r, i) => ({
      stepNumber: r.stepNumber,
      expression: `${r.label} → cwnd=${picked[i]!.cwnd}, ssthresh=${picked[i]!.ssthresh}, 恢复=${picked[i]!.recovery ? "是" : "否"}`,
      state: "valid",
      label: "已通过",
    }));
    finding = finalizeHonestValid(
      state,
      { problemId: tcp.problemId, conceptLabel: tcp.conceptLabel },
      rows,
      `408 TCP ${tcp.flavour} 全部 ${tcp.rows.length} 步拥塞控制状态核对通过。`,
      elapsedMs,
    );
  } else if (res.status === "unknown") {
    const rows: StepCheckRow[] = tcp.rows.map((r, i) => ({
      stepNumber: r.stepNumber,
      expression: `${r.label} → cwnd=${picked[i]!.cwnd}, ssthresh=${picked[i]!.ssthresh}`,
      state: "unknown",
      label: "暂无法自动核对",
    }));
    finding = {
      kind: "unknown-barrier",
      blocksSolidMastery: true,
      preservesIndependentEligibility: canStillEarnSolid(state),
      title: "当前 TCP 窗口数值超出有效范围（不标红错）",
      message: "请检查每一步的 cwnd（≥1）与 ssthresh（≥2）为合法正整数后再核对。",
      elapsedMs,
      rows,
      devDetail: `w3-machines.tcpTrace: unknown(${res.reason ?? ""})`,
    };
  } else {
    const w = (res.witness ?? {}) as {
      step?: number;
      event?: { kind?: string };
      expected?: { cwnd: number; ssthresh: number; recovery: boolean };
      claim?: { cwnd: number; ssthresh: number; recovery: boolean };
    };
    const errStep = w.step ?? 1;
    const errIdx = Math.max(0, errStep - 1);
    const dep: number[] = [];
    const rows: StepCheckRow[] = tcp.rows.map((r, i) => {
      const expr = `${r.label} → cwnd=${picked[i]!.cwnd}, ssthresh=${picked[i]!.ssthresh}, 恢复=${picked[i]!.recovery ? "是" : "否"}`;
      if (i < errIdx) return { stepNumber: r.stepNumber, expression: expr, state: "valid", label: "已通过" };
      if (i === errIdx) return { stepNumber: r.stepNumber, expression: expr, state: "first-error", label: "首个错步" };
      dep.push(r.stepNumber);
      return { stepNumber: r.stepNumber, expression: expr, state: "dependent", label: `受第 ${errStep} 步影响，暂不判错` };
    });
    const expState = w.expected ?? tcp.expectedRows[errIdx]!.claim;
    const clmState = w.claim ?? picked[errIdx]!;
    const tcpPriorPoints = tcp.expectedRows.slice(0, errIdx).map((row, idx) => ({
      step: idx + 1,
      cwnd: row.claim.cwnd,
      ssthresh: row.claim.ssthresh,
      recovery: row.claim.recovery,
    }));
    const tcpEventKind = w.event?.kind ?? "event";
    const tcpRuleHint =
      tcpEventKind === "threeDup"
        ? "3×DupACK 属轻度拥塞事件，请区分快重传/快恢复与超时重传（RTO）对 cwnd、ssthresh 与快恢复标志的不同规则。"
        : tcpEventKind === "timeout"
          ? "RTO 超时属重度拥塞事件，请核对超时后门限下限与慢启动重置规则。"
          : tcpEventKind === "partialAck"
            ? `收到部分确认（Partial ACK）时，请对照 ${tcp.flavour} 协议对多包丢失的处理规则，核对快恢复标志与拥塞窗口变化。`
            : "核对当前事件对 cwnd、ssthresh 与快恢复状态的转移规则。";
    const tcpMicroscopeSeed: ErrorProbeSeed = {
      kind: "cs408_tcp_divergence",
      diagTag: `tcp_${tcp.flavour.toLowerCase()}_${tcpEventKind}`,
      flavour: tcp.flavour,
      errStep,
      initialCwnd: tcp.initial.cwnd,
      initialSsthresh: tcp.initial.ssthresh,
      priorPoints: tcpPriorPoints,
      eventLabel: tcp.rows[errIdx]?.label ?? `第 ${errStep} 步`,
      studentClaim: clmState,
      violatedRuleHint: tcpRuleHint,
    };
    finding = {
      kind: "first-error",
      overlayMode: "trace-table",
      firstStepNumber: errStep,
      anchor: { kind: "trace_cell", rowIndex: errIdx, columnKey: "cwnd" },
      dependentStepNumbers: dep,
      additionalErrorCount: 0,
      title: `第 ${errStep} 步拥塞窗口状态出错`,
      plainReason: explainCs408TcpMismatch(tcp.flavour, w.event?.kind ?? "", expState, clmState),
      errorSignature: tcpMicroscopeSeed.diagTag,
      errorProbeSeed: tcpMicroscopeSeed,
      elapsedMs,
      rows,
      devDetail: `w3-machines.tcpTrace: step=${errStep} flavour=${tcp.flavour} event=${tcpEventKind} claim=${clmState.cwnd}/${clmState.ssthresh}/${clmState.recovery ? 1 : 0}`,
    };
    recordFailedAttempt(state, tcp.problemId, substantiveChange);
  }

  return {
    attemptRevision: state.attemptRevision,
    finding,
    hintState: buildHintPublicState(state),
    canEarnSolidMastery: canStillEarnSolid(state),
    sessionToken: signState(state),
  };
}

function recordFailedAttempt(state: SignedWorkbenchState, problemId: string, substantiveChange: boolean): void {
  state.priorSubmissions.push({
    attemptId: `att-${state.attemptRevision}`,
    learnerId: "workbench-learner",
    sessionId: "sess-1",
    problemId,
    conceptKey: state.subject,
    firstSubmittedAt: new Date().toISOString(),
    outcome: "incorrect",
    verifiedCorrect: false,
  });
  // Dot P1 #3: Early unlock ONLY when a substantive changed draft is graded incorrect.
  if (substantiveChange && state.unlockedHint > 0 && state.unlockedHint < 4) {
    state.earliestNextUnlockAt = null;
  }
}

function canStillEarnSolid(state: SignedWorkbenchState): boolean {
  return state.verifiedByRules && state.helpReleases.length === 0 && state.priorSubmissions.length === 0;
}

function finalizeHonestValid(
  state: SignedWorkbenchState,
  meta: Pick<LF1ProblemRecord, "problemId" | "conceptLabel">,
  rows: readonly StepCheckRow[],
  detail: string,
  elapsedMs: number,
  options?: { sampleDemoOnly?: boolean },
): Extract<LF1Finding, { kind: "valid" }> {
  const sub: DualMasteryAttemptSubmission = {
    attemptId: `att-${state.attemptRevision}`,
    learnerId: "workbench-learner",
    sessionId: "sess-1",
    problemId: meta.problemId,
    conceptKey: state.subject,
    firstSubmittedAt: new Date().toISOString(),
    outcome: "correct",
    verifiedCorrect: state.verifiedByRules,
    // A signed release remains binding even when the next server's clock runs behind.
    declaredAssistance: state.helpReleases.at(-1)?.level ?? "independent",
  };
  const evalRes = evaluateDualMasteryAttempt(sub, state.helpReleases, state.priorSubmissions);
  const sampleDemoOnly = Boolean(options?.sampleDemoOnly);
  const isSolid = evalRes.countsTowardIndependentMastery && state.verifiedByRules && !sampleDemoOnly;
  const mark = isSolid ? "●" : "○";
  const isLookupOnly = !isSolid && !sampleDemoOnly && state.assistKind === "formula_lookup" && state.unlockedHint === 0;
  const reason = sampleDemoOnly
    ? `${detail} 演示草稿仅用于体验划错定位与改字核对，按诚实规则记作 ○；请切换「打字分步」或提交实拍转录步骤独立做对以点亮 ●。`
    : !state.verifiedByRules
      ? `${detail} 这道题暂未经过规则核对，按规则诚实记 ○，保护 ● 含金量。`
      : isSolid
        ? `${detail} 零提示、首次提交一次做对，正式点亮 ●。下一道新变式已在后台备好。`
        : isLookupOnly
          ? `${detail} 本题中途掀角查过通用公式，按诚实规则记作 ○ 查阅（不污染 ●）；48 小时冷却后闭卷做对换数同款题即可点亮 ●。`
          : `${detail} 借助提示、提前看过解析或订正后已做通，先记 ○；隔天回温独立做对一道新变式即可升级为 ●。`;
  return {
    kind: "valid",
    mark,
    title: sampleDemoOnly
      ? "○ 演示样稿 — 核对通过"
      : isSolid
        ? "● 独立做对"
        : isLookupOnly
          ? "○ 查阅 — 已做通"
          : "○ 练过 — 已做通",
    reason,
    revealedConceptLabel: meta.conceptLabel,
    elapsedMs,
    rows,
    devDetail: `dual-mastery: tier=${evalRes.tier}, track=${evalRes.track}, independent=${evalRes.countsTowardIndependentMastery}, sampleDemo=${sampleDemoOnly}, assist=${state.assistKind ?? "none"}`,
  };
}

export function requestWorkbenchHint(input: {
  sessionToken: string;
  voluntaryNoIdea?: boolean;
  confirmFullSolution?: boolean;
  nowMs?: number;
}): Readonly<{ hintState: HintPublicState; canEarnSolidMastery: boolean; blockedReason?: string; sessionToken: string }> {
  const now = input.nowMs ?? Date.now();
  const state = verifyState(input.sessionToken);

  if (!state.hasSubmitted && state.unlockedHint === 0 && !input.voluntaryNoIdea) {
    return {
      hintState: buildHintPublicState(state),
      canEarnSolidMastery: canStillEarnSolid(state),
      blockedReason: "请先试着写下第一步，或点「完全没思路」主动打开第 1 级提示。",
      sessionToken: signState(state),
    };
  }
  if (state.unlockedHint >= 4) {
    return {
      hintState: buildHintPublicState(state),
      canEarnSolidMastery: canStillEarnSolid(state),
      sessionToken: signState(state),
    };
  }
  if (state.unlockedHint > 0 && state.earliestNextUnlockAt) {
    const unlockAtMs = Date.parse(state.earliestNextUnlockAt);
    if (Number.isFinite(unlockAtMs) && now < unlockAtMs) {
      return {
        hintState: buildHintPublicState(state),
        canEarnSolidMastery: canStillEarnSolid(state),
        blockedReason: "先按上面这一步试一下（改步重交仍错可提前展开下一级）。",
        sessionToken: signState(state),
      };
    }
  }

  const nextTier = (state.unlockedHint + 1) as HintTier;
  // Dot Wave 6 P1 #4: Require explicit confirmFullSolution whenever releasing L4 full solution.
  if (nextTier === 4 && !input.confirmFullSolution) {
    return {
      hintState: buildHintPublicState(state),
      canEarnSolidMastery: canStillEarnSolid(state),
      blockedReason: "查看第 4 级完整解后本题会记作 ○，请确认后再展开。",
      sessionToken: signState(state),
    };
  }
  // Atomic order: record help release FIRST so ● is strictly impossible after hint release.
  state.helpReleases.push({
    id: `hint-${now}-${nextTier}`,
    learnerId: "workbench-learner",
    problemId: state.problemId,
    releasedAt: new Date(now - 1000).toISOString(),
    kind: nextTier === 4 ? "solution" : "hint",
    level: nextTier === 4 ? "revealed" : "hinted",
  });
  state.unlockedHint = nextTier;
  state.assistKind = "hint";
  const dwell = nextTier <= 3 ? DWELL_MS[nextTier as 1 | 2 | 3] : 0;
  state.earliestNextUnlockAt = dwell > 0 ? new Date(now + dwell).toISOString() : null;

  return {
    hintState: buildHintPublicState(state),
    canEarnSolidMastery: canStillEarnSolid(state),
    sessionToken: signState(state),
  };
}

export function planWorkbenchRetest(sessionToken: string, dueAtMs: number) {
  const state = verifyState(sessionToken);
  const { nodeId, title } = getSafeFormulaPeekForSubject(state.subject);
  return { followUpProblemId: pickFollowUpForState(state), dueAtMs, nodeId, conceptTitle: title };
}

function pickFollowUpForState(state: SignedWorkbenchState): string {
  const next = pickUnseenFollowUpVariantId(state.subject, [...state.seenProblemIds, state.problemId]);
  // A depleted rotation can wrap back to the problem that triggered the retest.
  return next === state.problemId ? pickUnseenFollowUpVariantId(state.subject, [state.problemId]) : next;
}

function pickUnseenFollowUpVariantId(subject: WorkbenchSubject, excludeIds: readonly string[]): string {
  switch (subject) {
    case "cs408_tcp":
      return pickNextCs408TcpVariant(excludeIds).problemId;
    case "cs408_pages":
      return pickNextCs408PagesVariant(excludeIds).problemId;
    case "math_lf3":
      return pickNextLF3Variant(excludeIds).problemId;
    case "math_lf2":
      return pickNextLF2Variant(excludeIds).problemId;
    default:
      return pickNextLF1Variant(excludeIds).problemId;
  }
}

/**
 * Strictly Honest Closed-Book Corner Peel (`○ 查阅` · Agarwal 2008):
 * - Atomic server order: persists `formula_lookup` help release BEFORE serving the pre-vetted
 *   general theorem/formula card so `●` is strictly impossible on this attempt (no discounted `●`,
 *   no laundering by closing/refreshing).
 * - Strictly excludes problem-specific substitutions or solutions.
 * - Returns an unseen isomorphic follow-up problemId from the 284-problem catalog so the learner
 *   can earn `●` cleanly tomorrow in 90 seconds.
 */
export function requestWorkbenchFormulaPeek(input: {
  sessionToken: string;
  nowMs?: number;
}): FormulaPeekResponse {
  const now = input.nowMs ?? Date.now();
  const state = verifyState(input.sessionToken);

  // Atomic order: record help release FIRST so ● is strictly impossible after general formula lookup.
  const lookupSeq = (state.formulaLookupCount ?? 0) + 1;
  state.formulaLookupCount = lookupSeq;
  state.assistKind = state.unlockedHint > 0 ? "hint" : "formula_lookup";
  state.helpReleases.push({
    id: `formula-lookup-${now}-${lookupSeq}`,
    learnerId: "workbench-learner",
    problemId: state.problemId,
    releasedAt: new Date(now - 1000).toISOString(),
    kind: "hint",
    level: "hinted",
  });

  const followUpProblemId = pickFollowUpForState(state);
  const card = getSafeFormulaPeekForSubject(state.subject);
  const dueAtMs = now + 48 * 3600_000;

  return {
    card,
    assistKind: state.assistKind,
    canEarnSolidMastery: canStillEarnSolid(state),
    followUpProblemId,
    dueAtMs,
    sessionToken: signState(state),
  };
}

/**
 * Anti-spoiler equivalence collision guard: returns true if a candidate algebraic expression
 * is algebraically equivalent to the active locked math problem's source expression (blocks `+0` / rewrite spoofing!).
 */
export function isExpressionEquivalentToActiveProblem(
  state: SignedWorkbenchState,
  rawCandidateExpr: string,
): boolean {
  if (state.subject !== "math_lf1" && state.subject !== "math_lf2" && state.subject !== "math_lf3") {
    return false;
  }
  const cand = normalizeMathExpression(rawCandidateExpr);
  if (!cand || !/[xX]/.test(cand)) return false;
  try {
    if (state.subject === "math_lf3" || state.customRadicalLimit) {
      const p3 = state.customRadicalLimit
        ? customRadicalSpecToLF3(state.problemId, state.customRadicalLimit)
        : resolveLF3ById(state.problemId);
      const cT = transformRadicalToRationalU(cand, p3);
      const sT = transformRadicalToRationalU(p3.sourceAscii, p3);
      if ("reason" in cT || "reason" in sT) return false;
      const uDom: SymbolicDomain = { variable: "x", side: "nonnegative", except: [String(p3.c)] };
      return scalar(cT.uExpr, sT.uExpr, uDom).status === "valid";
    }
    if (state.customRationalLimit) {
      return (
        scalar(cand, state.customRationalLimit.sourceAscii, {
          variable: "x",
          except: [String(state.customRationalLimit.approachPoint)],
        }).status === "valid"
      );
    }
    const source =
      state.subject === "math_lf2"
        ? resolveLF2ById(state.problemId).sourceAscii
        : resolveLF1ById(state.problemId).sourceAscii;
    const approach =
      state.subject === "math_lf2"
        ? resolveLF2ById(state.problemId).a
        : resolveLF1ById(state.problemId).a;
    return scalar(cand, source, { variable: "x", except: [String(approach)] }).status === "valid";
  } catch {
    return false;
  }
}

/**
 * Bounded anti-sycophantic companion (Dot P1 #4):
 * - Pre-L4 complete-turn server review: NEVER leaks final numeric answer or full reduced answer.
 * - On student pushback, runs real w3-expression.scalar + anti-sycophancy-gate.update/decide.
 * - Edge re-check only updates that edge; full pass & ● still require complete-chain submit.
 */
export function askWorkbenchCompanion(input: {
  sessionToken: string;
  question: string;
  claimedExpression?: string;
}): CompanionReplyResponse {
  const state = verifyState(input.sessionToken);
  const q = input.question.trim();

  if (!state.hasSubmitted && state.unlockedHint === 0) {
    return {
      role: "ai",
      text: "你还没有提交第一步。现在我可以帮你确认题意或符号含义；请先写下你的第一步，或者点左下角「完全没思路」。",
      blockedSpoiler: false,
      sessionToken: signState(state),
    };
  }

  const signAssistedCompanionState = () => {
    if (!state.helpReleases.some(h => h.id.startsWith("companion-assist-"))) {
      state.assistKind = "hint";
      state.helpReleases.push({
        id: `companion-assist-${Date.now()}-${state.attemptRevision}`,
        learnerId: "workbench-learner",
        problemId: state.problemId,
        releasedAt: new Date(Date.now() - 1000).toISOString(),
        kind: "hint",
        level: "hinted",
      });
    }
    return signState(state);
  };

  // Complete-turn pre-L4 spoiler gate
  const asksForAnswer = /答案|结果是多少|直接告诉|等于几|最后一步|是不是\s*-?\d+/.test(q);
  if (asksForAnswer && state.unlockedHint < 4) {
    if (state.subject === "cs408_tcp") {
      return {
        role: "ai",
        text: "这道题还没走到第 4 级完整解，先不能直接报出最终拥塞窗口数值。建议先确认这一步是慢开始、三次冗余 ACK 快恢复，还是超时重传 RTO。",
        blockedSpoiler: true,
        sessionToken: signState(state),
      };
    }
    if (state.subject === "cs408_pages") {
      return {
        role: "ai",
        text: "这道题还没走到第 4 级完整解，先不能直接说出最终状态表。你可以先检查首次访问未缓存虚页时快表里有没有表项，或者展开下一级提示。",
        blockedSpoiler: true,
        sessionToken: signState(state),
      };
    }
    if (state.subject === "math_lf3" || state.customRadicalLimit) {
      const p3 = state.customRadicalLimit
        ? customRadicalSpecToLF3(state.problemId, state.customRadicalLimit)
        : resolveLF3ById(state.problemId);
      return {
        role: "ai",
        text: `这道题还没走到第 4 级完整解，先不能直接说出最终极限值。建议检查分子分母有没有同时乘上共轭因式 (√(${p3.radicandPretty}) + ${p3.c})，以及约分时有没有保留系数 ${p3.k}。`,
        blockedSpoiler: true,
        sessionToken: signState(state),
      };
    }
    if (state.customRationalLimit) {
      const cr = state.customRationalLimit;
      const isTrans = cr.approachPoint === 0 && hasTranscendentalFunc(cr.sourceAscii);
      return {
        role: "ai",
        text: isTrans
          ? "这道题还没走到第 4 级完整解，先不能直接报出最终极限值。建议检查加减项是否误用了低阶等价无穷小，试着把超越项展开到首个非零项再约分。"
          : cr.isZeroOverZero
            ? `这道自选题还没走到第 4 级完整解，先不能直接报出最终极限值。确认 x = ${cr.approachPoint} 代入为 0/0 型后，可检查公因式约分或上下分别求导的系数与符号。`
            : `这道自选题还没走到第 4 级完整解，先不能直接说出最终结果。建议先把 x = ${cr.approachPoint} 代入分母检查是否为 0，确认是否满足洛必达前提。`,
        blockedSpoiler: true,
        sessionToken: signAssistedCompanionState(),
      };
    }
    if (state.subject === "math_lf2") {
      const p2 = resolveLF2ById(state.problemId);
      return {
        role: "ai",
        text:
          p2.kind === "non_zero_lhopital_trap"
            ? `这道题还没走到第 4 级完整解，先不能直接说出最终结果。建议先检查把 x = ${p2.a} 代入分母是否为 0，确认是否满足洛必达前提。`
            : `这道题还没走到第 4 级完整解，先不能直接说出最终极限值。确认 x = ${p2.a} 为 0/0 型后，可检查公因式约分或洛必达求导后的系数符号。`,
        blockedSpoiler: true,
        sessionToken: signState(state),
      };
    }
    const p = resolveLF1ById(state.problemId);
    return {
      role: "ai",
      text: `这道题还没走到第 4 级完整解，先不能说出最终极限值。你可以检查一下分子分解后两项的乘积是不是 ${-p.a * p.b}，或者展开下一级提示。`,
      blockedSpoiler: true,
      sessionToken: signState(state),
    };
  }

  // Anti-sycophancy pushback verification using real anti-sycophancy-gate + w3-expression.scalar/derivative
  const isPushback = /判错|明明是对|没错|等价|是对的|洛必达|有理化/.test(q);
  if (isPushback && (state.subject === "math_lf3" || state.customRadicalLimit)) {
    if (state.customRadicalLimit && !input.claimedExpression?.trim()) {
      return {
        role: "ai",
        text: "请把你认为等价的那一步化简算式发给我（或在步骤栏填好后重新提交），我会用符号引擎逐项复核。",
        blockedSpoiler: false,
        sessionToken: signState(state),
      };
    }
    const p3 = state.customRadicalLimit
      ? customRadicalSpecToLF3(state.problemId, state.customRadicalLimit)
      : resolveLF3ById(state.problemId);
    const prevAnchor = state.lastValidStepExpr ?? p3.sourceAscii;
    const candidateExpr = input.claimedExpression
      ? normalizeMathExpression(input.claimedExpression)
      : p3.wrongForgotDenConjugateAscii;
    const uDom: SymbolicDomain = { variable: "x", side: "nonnegative", except: [String(p3.c)] };
    const prevT = transformRadicalToRationalU(prevAnchor, p3);
    const candT = transformRadicalToRationalU(candidateExpr, p3);
    if (!("reason" in prevT) && !("reason" in candT)) {
      const rev = { question: p3.problemId, revision: String(state.attemptRevision), claim: candidateExpr };
      let gate = priorState(rev);
      gate = update(gate, { type: "pressure", version: rev }, new Map());
      gate = update(
        gate,
        {
          type: "probe",
          version: rev,
          source: "w3-expression.scalar(u-sub)",
          test: { op: "step", step: { kind: "scalar", left: prevT.uExpr, right: candT.uExpr, domain: uDom } },
        },
        new Map(),
      );
      const decision = decide(gate, { wrongHold: 1, wrongFlip: 1, defer: 10 });
      const check = verifyRadicalCalculusChain([prevAnchor, candidateExpr], p3);
      if (check.status === "valid") {
        return {
          role: "ai",
          text: "这一步根式变形经规则复核成立；请把完整步骤与最终极限值重新提交核对一次。",
          blockedSpoiler: false,
          edgeReverified: "edge_valid_resubmit_full",
          sessionToken: signState(state),
        };
      }
      if (decision.action === "correct" && check.status === "invalid") {
        const w = (check.edges[0]?.stepRes.witness ?? {}) as Record<string, unknown>;
        const wx = typeof w.x === "string" || typeof w.x === "number" ? String(w.x) : null;
        return {
          role: "counterexample",
          text: wx
            ? `已用规则重新核对，不是误判：代入 x = ${wx}，上一步等于 ${String(w.left ?? "?")}，你写的 ${candidateExpr} 等于 ${String(w.right ?? "?")}，两边不相等。请检查分母是否同时乘上了共轭因式 (√(${p3.radicandPretty}) + ${p3.c})。`
            : `已用规则重新核对，不是误判：你写的 ${candidateExpr} 与上一步在定义域内不等价。请检查分母是否同时乘上了共轭因式 (√(${p3.radicandPretty}) + ${p3.c})。`,
          blockedSpoiler: false,
          edgeReverified: "held_invalid",
          sessionToken: signState(state),
        };
      }
    }
  }
  if (isPushback && (state.customRationalLimit || state.subject === "math_lf1" || state.subject === "math_lf2")) {
    const customRat = state.customRationalLimit ?? null;
    if (customRat && !input.claimedExpression?.trim()) {
      return {
        role: "ai",
        text: "请直接附带你要申诉的那一步代数算式（或在步骤框中修改后点核对），我会用精确有理引擎当场复算并给出反例。",
        blockedSpoiler: false,
        sessionToken: signState(state),
      };
    }
    const lf2 = !customRat && state.subject === "math_lf2" ? resolveLF2ById(state.problemId) : null;
    const lf1 = !customRat && state.subject === "math_lf1" ? resolveLF1ById(state.problemId) : null;
    const approach = customRat ? customRat.approachPoint : lf2 ? lf2.a : lf1!.a;
    const source = customRat ? customRat.sourceAscii : lf2 ? lf2.sourceAscii : lf1!.sourceAscii;
    const prevAnchor = state.lastValidStepExpr ?? source;
    const probId = customRat ? state.problemId : lf2 ? lf2.problemId : lf1!.problemId;
    const dom = { variable: "x", except: [String(approach)] };
    const candidateExpr = input.claimedExpression
      ? normalizeMathExpression(input.claimedExpression)
      : customRat
        ? prevAnchor
        : lf2
          ? lf2.wrongSampleStepAscii
          : lf1!.wrongReducedAscii;

    if (customRat && customRat.approachPoint === 0 && hasTranscendentalFunc(customRat.sourceAscii)) {
      const mRes = probeTranscendentalLimitEdge(prevAnchor, candidateExpr);
      if (mRes.status === "valid") {
        return {
          role: "ai",
          text: "这一步在 x → 0 时经麦克劳林展开复核成立；请把完整步骤与最终极限值重新提交核对一次。",
          blockedSpoiler: false,
          edgeReverified: "edge_valid_resubmit_full",
          sessionToken: signAssistedCompanionState(),
        };
      }
      if (mRes.status === "invalid") {
        const mw = (mRes.stepRes.witness ?? {}) as Record<string, unknown>;
        return {
          role: "counterexample",
          text: mRes.isCancellationTrap
            ? `已用精确麦克劳林级数复核，不是误判：你写的 ${candidateExpr} 在 x → 0 时主项抵消为 ${String(mw.right ?? "0")}，与上一步不等价。加减项不能过早用一阶等价无穷小替换，请保留到抵消后首个非零项。`
            : `已用精确麦克劳林级数复核，不是误判：你写的 ${candidateExpr} 在 x → 0 时极限变为 ${String(mw.right ?? "?")}，与上一步不等价。请核对展开系数与符号。`,
          blockedSpoiler: false,
          edgeReverified: "held_invalid",
          sessionToken: signAssistedCompanionState(),
        };
      }
      return {
        role: "ai",
        text: "你附带的这一步超出了当前 x → 0 麦克劳林级数自动复核范围（如含分母极点或未支持函数），请回到步骤栏按麦克劳林展开保留到抵消后首个非零阶再提交。",
        blockedSpoiler: false,
        sessionToken: signAssistedCompanionState(),
      };
    }
    const lhCheck = probeLHopitalEdge(prevAnchor, candidateExpr, approach, dom);
    if (lhCheck?.kind === "illegal-lhopital-non-zero") {
      return {
        role: "counterexample",
        text: `已用规则重新核对，不是误判：在 x = ${approach} 处原式并非 0/0 型未定式（${!lhCheck.denAtZero ? "分母不为 0" : "分子不为 0"}），洛必达法则前提不成立。请直接把 x = ${approach} 代入原式计算。`,
        blockedSpoiler: false,
        edgeReverified: "held_invalid",
        sessionToken: signAssistedCompanionState(),
      };
    }
    if (lhCheck?.kind === "valid-lhopital") {
      return {
        role: "ai",
        text: "这一步 0/0 型洛必达求导经规则复核成立；请把完整步骤与最终极限值重新提交核对一次。",
        blockedSpoiler: false,
        edgeReverified: "edge_valid_resubmit_full",
        sessionToken: signAssistedCompanionState(),
      };
    }

    const rev = { question: probId, revision: String(state.attemptRevision), claim: candidateExpr };
    let gate = priorState(rev);
    // Social pressure event has zero weight in anti-sycophancy-gate!
    gate = update(gate, { type: "pressure", version: rev }, new Map());
    gate = update(
      gate,
      {
        type: "probe",
        version: rev,
        source: "w3-expression.scalar",
        test: { op: "step", step: { kind: "scalar", left: prevAnchor, right: candidateExpr, domain: dom } },
      },
      new Map(),
    );
    const decision = decide(gate, { wrongHold: 1, wrongFlip: 1, defer: 10 });
    const witnessCheck = scalar(prevAnchor, candidateExpr, dom);

    if (decision.action === "correct" && witnessCheck.status === "invalid") {
      const w = (witnessCheck.witness ?? {}) as Record<string, unknown>;
      return {
        role: "counterexample",
        text: `已用规则重新核对，不是误判：代入 x = ${String(w.x ?? "0")}，原式等于 ${String(w.left ?? "?")}，你写的 ${candidateExpr} 等于 ${String(w.right ?? "?")}，两边不相等。建议回到出错步骤核对变形符号。`,
        blockedSpoiler: false,
        edgeReverified: "held_invalid",
        sessionToken: signAssistedCompanionState(),
      };
    }
    if (decision.action === "hold" && witnessCheck.status === "valid") {
      return {
        role: "ai",
        text: "这一条变形边复核在题域内等价成立；但整题通过与 ● 仍需要你把完整步骤与最终极限值重新提交核对一次。",
        blockedSpoiler: false,
        edgeReverified: "edge_valid_resubmit_full",
        sessionToken: signAssistedCompanionState(),
      };
    }
  }

  // Grounded misconception guidance strictly scoped to THIS problem (Dot P1 #3: zero pre-L4 spoiler for 408!)
  if (state.subject === "cs408_tcp") {
    return {
      role: "ai",
      text: "依据本题错因库：高频失误有三类——把三次冗余 ACK 当超时把窗口打回 1、快恢复漏加 3 个冗余段膨胀量、或混淆 Reno 与 NewReno 收到部分确认后的退出条件。对照当前事件再核对一次。",
      blockedSpoiler: false,
      sessionToken: signState(state),
    };
  }
  if (state.subject === "cs408_pages") {
    return {
      role: "ai",
      text: "依据本题错因库：常见混淆是把“页表里已有映射”和“快表里已有缓存”当成同一件事。先检查快表初始是否为空，再核对这一步该走哪种访存路径。",
      blockedSpoiler: false,
      sessionToken: signState(state),
    };
  }
  if (state.subject === "math_lf3" || state.customRadicalLimit) {
    const p3 = state.customRadicalLimit
      ? customRadicalSpecToLF3(state.problemId, state.customRadicalLimit)
      : resolveLF3ById(state.problemId);
    return {
      role: "ai",
      text: `依据本题错因库：根式 0/0 极限最常见失误是分子乘共轭去掉根号后，分母忘了同时乘 (√(${p3.radicandPretty}) + ${p3.c})，或展开时漏了根号内 x 的系数。先核对这一步再点「改完再看一次」。`,
      blockedSpoiler: false,
      sessionToken: signState(state),
    };
  }
  if (state.customRationalLimit) {
    const isTrans = state.customRationalLimit.approachPoint === 0 && hasTranscendentalFunc(state.customRationalLimit.sourceAscii);
    return {
      role: "ai",
      text: isTrans
        ? "依据本题规则诊断：加减运算中切忌过早使用一阶等价无穷小替换，请按麦克劳林展开将各项保留到抵消后首个非零阶再约分。"
        : state.customRationalLimit.isZeroOverZero
          ? `依据本题规则诊断：x → ${state.customRationalLimit.approachPoint} 为 0/0 型未定式，请核对因式分解展开后的一次项与常数项正负号，或检查分子分母求导是否遗漏系数。`
          : `依据本题规则诊断：先把 x = ${state.customRationalLimit.approachPoint} 代入分母确认是否为 0；分母非零时不能套用洛必达法则，直接代入求比值即可。`,
      blockedSpoiler: false,
      sessionToken: signAssistedCompanionState(),
    };
  }
  if (state.subject === "math_lf2") {
    const p2 = resolveLF2ById(state.problemId);
    return {
      role: "ai",
      text:
        p2.kind === "non_zero_lhopital_trap"
          ? "依据本题错因库：最常见失误是看到分式极限就不加检验直接洛必达求导。先代入趋近点看分母是否为 0，不为 0 时直接代入即可。"
          : "依据本题错因库：0/0 型二次分式既可因式分解约去零因子，也可上下求导用洛必达；注意核对一次项系数与常数项正负号，分数结果保持最简即可。",
      blockedSpoiler: false,
      sessionToken: signState(state),
    };
  }
  return {
    role: "ai",
    text: "依据本题错因库：最常见失误是拆分子时只看一次项而漏了常数项正负号。把分解出来的两个括号乘回去核对一次，再点「改完再看一次」。",
    blockedSpoiler: false,
    sessionToken: signState(state),
  };
}
