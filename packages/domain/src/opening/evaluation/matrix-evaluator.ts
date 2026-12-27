import { matrixExerciseSpecSchema, type MatrixExerciseSpec, type LearningObservation, type CalculationReview } from "@aistudy/contracts";

import { requestsOneTutorQuestion } from "../composer-intent";
import { readCalculationValue } from "../arithmetic-check";

export const MATRIX_EVALUATOR_VERSION = "matrix-exact-v1" as const;
type Rational = { n: bigint; d: bigint };
export type MatrixEvaluation = {
  decision: "correct" | "incorrect" | "abstain";
  outcome: "correct" | "incorrect" | "unverified";
  reasonCodes: string[];
  work?: CalculationReview;
  evaluatorVersion: typeof MATRIX_EVALUATOR_VERSION;
};
const result = (decision: MatrixEvaluation["decision"], reason: string): MatrixEvaluation => ({
  decision, outcome: decision === "abstain" ? "unverified" : decision,
  reasonCodes: [reason], evaluatorVersion: MATRIX_EVALUATOR_VERSION,
});

/** Canonical decimal coefficient and power of ten, without expanding exponents. */
function decimalParts(token: string): { coefficient: string; power: number } {
  const [, sign, whole, fraction = "", exponent = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token)!;
  const digits = (whole! + fraction).replace(/^0+/, "");
  if (!digits.length) return { coefficient: "0", power: 0 };
  let last = digits.length;
  while (digits[last - 1] === "0") last -= 1;
  return { coefficient: sign + digits.slice(0, last), power: Number(exponent) - fraction.length + digits.length - last };
}

/** JSON.parse validates syntax. Scan only unquoted numeric tokens for rounding. */
export function preservesMatrixNumericLiterals(answer: string): boolean {
  const tokens = /\\[\s\S]|"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/g;
  let quoted = false;
  for (const [token] of answer.matchAll(tokens)) {
    if (token === '"') quoted = !quoted;
    if (quoted || token === '"' || token.startsWith("\\")) continue;

    const number = Number(token);
    if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number))) return false;
    const literal = decimalParts(token);
    const decoded = decimalParts(String(number));
    if (literal.coefficient !== decoded.coefficient || literal.power !== decoded.power) return false;
  }
  return true;
}

function rational(value: unknown): Rational | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Math.abs(value) > 1_000_000) return null;
    // The lexical guard ensures this decimal is exactly the learner's value.
    const { coefficient, power } = decimalParts(String(value));
    const n = BigInt(coefficient);
    return power < 0 ? { n, d: 10n ** BigInt(-power) } : { n: n * 10n ** BigInt(power), d: 1n };
  }
  if (typeof value !== "string") return null;
  const match = /^([+-]?\d{1,7})(?:\/([+-]?\d{1,7}))?$/.exec(value.trim());
  if (!match) return null;
  const n = BigInt(match[1]!), d = BigInt(match[2] ?? "1");
  return d === 0n ? null : d < 0n ? { n: -n, d: -d } : { n, d };
}
export function isSupportedMatrixEntry(value: unknown): boolean {
  return rational(value) !== null;
}

const add = (a: Rational, b: Rational): Rational => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const multiply = (a: Rational, b: Rational): Rational => ({ n: a.n * b.n, d: a.d * b.d });
const equal = (a: Rational, b: Rational) => a.n * b.d === b.n * a.d;

/** A finite catalogue keeps operands and interpretation outside user/model control. */
export function createMatrixExerciseSpec(exerciseKey: MatrixExerciseSpec["exerciseKey"], variant = 0): MatrixExerciseSpec {
  if (!Number.isInteger(variant) || variant < 0 || variant > 8) throw new Error("matrix variant out of range");
  const shift = (base: number, row: number, col: number) => ((base + variant * (row + col + 1)) % 9 + 9) % 9 - 4;
  const matrix = (values: number[][]) => values.map((row, r) => row.map((v, c) => shift(v + 4, r, c)));
  const common = { kind: "matrix_arithmetic" as const, specVersion: "matrix-arithmetic-v1" as const, exerciseKey, variant };
  // Rows are the target and direction. Each triple moves from an explicit
  // exercise to a line in context and then a ray with a domain restriction.
  if (exerciseKey === "nearest") return { ...common, matrixA: [
    [[5, 1], [1, 3]], [[7, 1], [2, 1]], [[-4, 1], [2, 1]],
    [[3, -2], [1, 1]], [[1, 8], [-1, 2]], [[2, 7], [1, 2]],
    [[2, 5], [3, -1]], [[-3, 4], [2, -1]], [[-5, -2], [1, -2]],
  ][variant]! };
  if (exerciseKey === "dimensions") return { ...common, matrixA: matrix([[1, -2, 3], [0, 4, 2]]) };
  if (exerciseKey === "addition") return { ...common, matrixA: matrix([[1, -2], [3, 0]]), matrixB: matrix([[2, 4], [-1, 4]]) };
  if (exerciseKey === "scalar") return { ...common, matrixA: matrix([[1, -2], [3, 0]]), scalar: variant % 2 === 0 ? "1/2" : "-2" };
  return { ...common, matrixA: matrix([[1, 2, -1], [0, 3, 2]]), matrixB: matrix([[2, 0], [-1, 1], [3, 2]]) };
}

/** Stored JSON is a trust boundary; unsupported or altered operands never acquire a verdict. */
export function parseCanonicalMatrixExercise(raw: unknown): MatrixExerciseSpec | null {
  const parsed = matrixExerciseSpecSchema.safeParse(raw);
  if (!parsed.success) return null;
  const expected = createMatrixExerciseSpec(parsed.data.exerciseKey, parsed.data.variant);
  return JSON.stringify(parsed.data) === JSON.stringify(expected) ? expected : null;
}

export function matrixExerciseRequirement(spec: MatrixExerciseSpec): string {
  return `matrix:${spec.specVersion}:${spec.exerciseKey}`;
}
export function matrixExerciseSkillLabel(key: MatrixExerciseSpec["exerciseKey"]): string {
  return { dimensions: "矩阵维数", addition: "矩阵加法", scalar: "矩阵标量乘法", multiplication: "矩阵乘法", nearest: "平面上的最近点" }[key];
}
/** The same explicit topic selects an optional exercise and scopes a later record lookup. */
export function matchingMatrixTopic(question: string): MatrixExerciseSpec["exerciseKey"] | undefined {
  const topics = (["nearest", "dimensions", "addition", "scalar", "multiplication"] as const).filter(key =>
    question.includes(matrixExerciseSkillLabel(key)) || (key === "nearest" && /正交投影|投影向量|直线上的最近点|射线上的最近点/.test(question))
    || (key === "scalar" && question.includes("矩阵数乘")));
  return topics.length === 1 ? topics[0] : undefined;
}
export function matrixExerciseStem(spec: MatrixExerciseSpec): string {
  if (spec.exerciseKey === "nearest") {
    const [p, v] = spec.matrixA.map(row => "(" + row.join(", ") + ")");
    const route = spec.variant % 3 === 2 ? `从原点出发、朝 ${v} 延伸的射线` : `过原点与 ${v} 的直线`;
    const question = spec.variant % 3 === 0 ? `求向量 ${p} 在方向 ${v} 上的正交投影向量。`
      : `导航站位于 ${p}。检修车只能沿${route}行驶。它停在哪一点离导航站最近？`;
    return question + " 写出两个坐标，分数可以直接写成 a/b。";
  }
  const a = `A=${JSON.stringify(spec.matrixA)}`;
  if (spec.exerciseKey === "dimensions") return `${a}。写出矩阵A的行数与列数，答案格式：[行数,列数]。`;
  if (spec.exerciseKey === "scalar") return `${a}。计算(${spec.scalar})A。答案用二维数组，每个分数加引号，例如[["1/2",2],[3,4]]。`;
  return `${a}，B=${JSON.stringify(spec.matrixB)}。计算${spec.exerciseKey === "addition" ? "A+B" : "AB"}。答案用二维数组，例如[[1,2],[3,4]]。`;
}

/** The grading path and the card shown after an error use the same feasible set. */
export function nearestPoint(spec: MatrixExerciseSpec) {
  const u = spec.matrixA[0]!, v = spec.matrixA[1]!;
  const dot = (row: number[]) => row.reduce((sum, x, i) => sum + x * v[i]!, 0);
  const numerator = spec.variant % 3 === 2 ? Math.max(0, dot(u)) : dot(u);
  return v.map(x => ({ n: BigInt(numerator * x), d: BigInt(dot(v)) }));
}

/** Check notation before freezing a submission, without computing an answer. */
export function readPointCoordinates(answer: string) {
  if (answer.length > 2000) return null;
  const lines = answer.trim().split(/\r\n?|\n/u);
  const last = lines.pop()!.trim();
  const marker = /^(?:最终)?(?:结果|答案|坐标)\s*[:：]\s*/u;
  if (lines.some(line => marker.test(line.trim()))) return null;
  if (!marker.test(last) && lines.some(line => parsePair(line.trim()))) return null;
  return parsePair(last.replace(marker, ""));
}

function parsePair(value: string) {
  const text = value.replaceAll("（","(").replaceAll("）",")").replaceAll("，",",").replaceAll("−","-");
  const pair = text.startsWith("(") && text.endsWith(")") || text.startsWith("[") && text.endsWith("]")
    ? text.slice(1,-1) : text;
  const parts = pair.split(",").map(x=>x.trim());
  if (parts.length !== 2) return null;
  const numbers = parts.map(value => {
    if (value.startsWith('"') && value.endsWith('"')) return rational(value.slice(1,-1));
    if (/^[+-]?\d{1,7}\.\d{1,12}$/.test(value) && preservesMatrixNumericLiterals(value)) return rational(Number(value));
    return rational(value);
  });
  return numbers.every(x=>x!==null) ? numbers : null;
}

type Issue = NonNullable<CalculationReview["issue"]>;

/** Read the actual equalities in order. A label alone never assigns a value to an
 * unknown variable. Vector names acquire meaning only from a preceding definition. */
function checkCalculations(lines: string[], spec?: MatrixExerciseSpec) {
  const vectors = new Map<string, Rational[]>();
  const dot = (a: Rational[], b: Rational[]) => add(multiply(a[0]!, b[0]!), multiply(a[1]!, b[1]!));
  const [target, direction] = spec?.matrixA.map(row => row.map(x => rational(x)!)) ?? [];
  // Connect a coefficient to prior work only when the writer declared the
  // projected vector and the direction (or both matching dot products).
  let parameter: { scalar: string; vector: string } | undefined;
  const products = new Map<string, Rational>();
  let checked = 0;
  const restart = lines.reduce((last, row, i) =>
    /^(?:重新推导|重算|更正|重新计算)\s*[:：]?\s*$/u.test(row.trim()) ? i : last, -1);
  for (let i = restart + 1; i < lines.length; i++) {
    const row = lines[i]!.trim().replaceAll("（", "(").replaceAll("）", ")").replaceAll("＝", "=");
    if (row.length > 256) continue;
    const projection = /^(?:设|记|令)?投影(?:点|向量)?\s*(?:为|是|=)\s*([a-z])\s*[*·×]?\s*([a-z])$/u.exec(row);
    if (projection) {
      parameter = { scalar: projection[1]!, vector: projection[2]! };
      continue;
    }
    if (!row.includes("=")) continue;
    const sides = row.split("=").map(x => x.trim());
    if (sides.length > 17 || sides.some(x => !x)) continue;
    const label = sides[0]!.replace(/\s/g, "");
    const name = /^(?:设|记|令)?([a-z])$/u.exec(label)?.[1];
    if (name) {
      if (vectors.has(name) || name === parameter?.vector) products.clear();
      const pair = sides.length === 2 && parsePair(sides[1]!);
      if (pair) { vectors.set(name, pair); continue; }
      vectors.delete(name);
    }
    const product = /^([a-z])(?:[·⋅]|ᵀ|\^T)([a-z])$/u.exec(label);
    const norm = /^(?:\|\||‖)([a-z])(?:\|\||‖)(?:²|\^2)$/u.exec(label);
    let kind: Issue["kind"] = "arithmetic";
    let productKey: string | undefined;
    let left = readCalculationValue(sides[0]!);
    if (product || norm) {
      const a = product?.[1] ?? norm![1]!, b = product?.[2] ?? a;
      kind = a === b ? "norm" : "dot";
      productKey = [a, b].sort().join("");
      products.delete(productKey);
      const u = vectors.get(a), v = vectors.get(b);
      if (u && v) left = dot(u, v);
    } else if (direction && /^方向向量的?(?:长度|模长)的?平方$/u.test(label)) {
      kind = "norm";
      left = dot(direction, direction);
    } else if (spec && target && direction && parameter && label === parameter.scalar && spec.variant % 3 !== 2) {
      const v = parameter.vector, declared = vectors.get(v);
      const normValue = products.get(v + v);
      const identified = declared ? declared.every((x, j) => equal(x, direction[j]!))
        : normValue && equal(normValue, dot(direction, direction)) && [...products].some(([key, value]) =>
          key.includes(v) && key !== v + v && equal(value, dot(target, direction)));
      if (identified) {
        kind = "scale";
        left = { n: dot(target, direction).n, d: dot(direction, direction).n };
      }
    } else if (target && direction && /^(?:原向量与方向向量的点积|投影系数)$/u.test(label)) {
      left = dot(target, direction);
      kind = "dot";
      if (label === "投影系数") {
        if (spec!.variant % 3 === 2) continue; // A negative line parameter may precede clamping to the ray.
        kind = "scale";
        left = { n: left.n, d: dot(direction, direction).n };
      }
    } else if (!left && !name && !/^(?:点积|分子|分母|系数|原式)$/u.test(label)) continue;
    const values = sides.slice(1).map(readCalculationValue);
    if (values.some(x => !x)) continue;
    const start = left ? 0 : 1;
    left ??= values[0]!;
    if (productKey) products.set(productKey, left);
    if (start >= values.length) continue;
    for (let j = start; j < values.length; j++) {
      if (!equal(left, values[j]!)) {
        return { checked, issue: { line: i + 1, equality: j + 1, kind } };
      }
    }
    checked++;
  }
  return checked ? { checked, issue: undefined } : undefined;
}

function calculationQuestion({ line, equality, kind }: Issue) {
  const focus = "先看第 " + line + " 行" + (equality > 1 ? "的第 " + equality + " 个等号" : "的第一个等号") + "。";
  if (kind === "norm") return focus + "把两个分量各自平方后再相加，和你写的数一致吗？";
  if (kind === "dot") return focus + "把对应分量的乘积分别写出来，符号和数值都对得上吗？";
  if (kind === "scale") return focus + "用你写的系数得到投影点后，原向量减去它，还和方向向量垂直吗？";
  return focus + "把等号两边分开算，得到的值一样吗？";
}

/** Pasted calculations take precedence over a previous submission. Never grade chat. */
export function currentCalculationQuestion(text: string) {
  if (text.length > 2000 || !/[=＝]/u.test(text) || !wantsCalculationCheck(text)
    || !requestsOneTutorQuestion(text)) return undefined;
  const review = checkCalculations(text.split(/\r\n?|\n/u));
  return review?.issue && calculationQuestion(review.issue);
}

/** An explicit request to look back may reveal a finding. Practice and no-hint requests never do. */
export function wantsCoordinateReview(question: string) {
  return !/[=＝]/u.test(question) && wantsCalculationCheck(question);
}

function wantsCalculationCheck(question: string) {
  const request = question.replace(/(?:别|不要|不用|不必)(?:直接)?(?:给|说|讲|告诉我|透露)(?:出)?(?:最终)?(?:答案|结果|解法)/gu, "");
  return /错在|错因|哪里错|哪一步|哪一?行|最先.{0,4}(?:错|不对)|第一处.{0,4}(?:错|不对)|为什么错|哪里有误|哪儿错|哪里不对|怎么错|错了什么|分析.{0,6}错误/u.test(question)
    && !/(?:别|不要|不想|不用|不需要|不准|不|禁止).{0,6}(?:提示|剧透|给|说|讲|透露|泄露|分析|指出|告诉)|下次|下一步|新题|再出|独立练习|先自己/u.test(request);
}

export function coordinateReviewQuestion(finding: NonNullable<ReturnType<typeof coordinateReview>>["finding"], work?: CalculationReview) {
  if (work?.issue) return calculationQuestion(work.issue);
  if (finding === "坐标在行驶方向的反侧") return "先看行驶方向。你写的点在车能走的那一侧吗？";
  if (finding === "坐标等于点积乘方向向量") return "你写的结果正好是点积乘方向向量。把方向向量拉长一倍，最近点应该跟着变吗？";
  return undefined;
}

export function requestsOneProjectionStep(question: string) {
  return matchingMatrixTopic(question) === "nearest" && wantsCoordinateReview(question)
    && /(?:追问|反问|只问|问我|提示|引导)(?:我)?(?:一|1)(?:步|句|个问题)/u.test(question);
}

/** Forward only server-checked facts bound to the submitted record. */
export function coordinateReview(record: LearningObservation) {
  const verdict = record.serverEvaluation;
  if (verdict?.evaluatorVersion !== MATRIX_EVALUATOR_VERSION || verdict.decision === "abstain"
    || record.verdictSource !== "deterministic" || record.requirementKey !== "matrix:matrix-arithmetic-v1:nearest"
    || verdict.requirementKey !== record.requirementKey || verdict.observationId !== record.id
    || verdict.itemVersionId !== record.itemVersionId || verdict.attemptId !== record.attemptId
    || verdict.problemId !== record.problemId || verdict.decision !== record.outcome) return undefined;
  const { work } = verdict;
  const finding = verdict.decision === "correct" || work?.coordinatesCorrect ? "坐标正确" : verdict.reasonCodes.includes("outside_ray")
    ? "坐标在行驶方向的反侧" : verdict.reasonCodes.includes("unscaled_dot") ? "坐标等于点积乘方向向量" : "坐标有误";
  return { hasWork: /[\r\n]/.test(record.answer.trim()), finding, ...(work ? { work } : {}) } as const;
}

/** Exact integer/rational arithmetic, no expression execution or float tolerance. */
export function evaluateMatrixAnswer(rawSpec: unknown, answer: string): MatrixEvaluation {
  const spec = parseCanonicalMatrixExercise(rawSpec);
  if (!spec) return result("abstain", "missing_or_unsupported_spec");
  if (answer.length > 2000) return result("abstain", "resource_limit");
  if (spec.exerciseKey === "nearest") {
    const point = readPointCoordinates(answer);
    if (!point) return result("abstain", "ambiguous_input");
    const expected = nearestPoint(spec);
    const correct = point.every((x, i) => equal(x!, expected[i]!));
    const review = checkCalculations(answer.trimEnd().split(/\r\n?|\n/u).slice(0, -1), spec);
    const compared = (reason: string): MatrixEvaluation => ({
      ...result(correct && !review?.issue ? "correct" : "incorrect", reason),
      ...(review && { work: { ...review, coordinatesCorrect: correct } }),
    });
    if (review?.issue) return compared("calculation_mismatch");
    if (!correct) {
      const v = spec.matrixA[1]!;
      const dot = spec.matrixA[0]!.reduce((sum,x,i) => sum + x*v[i]!,0);
      const matches = (d: bigint) => point.every((x,i) => equal(x!,{n:BigInt(dot*v[i]!),d}));
      if (spec.variant % 3 === 2 && dot < 0 && matches(expected[0]!.d)) return compared("outside_ray");
      if (matches(1n)) return compared("unscaled_dot");
    }
    return compared("nearest_point_compared");
  }
  let decoded: unknown;
  try { decoded = JSON.parse(answer); } catch { return result("abstain", "ambiguous_input"); }
  if (!preservesMatrixNumericLiterals(answer)) return result("abstain", "unsupported_number");
  if (spec.exerciseKey === "dimensions") {
    if (!Array.isArray(decoded) || decoded.length !== 2 || !decoded.every(Number.isSafeInteger)) return result("abstain", "ambiguous_input");
    return result(decoded[0] === spec.matrixA.length && decoded[1] === spec.matrixA[0]!.length ? "correct" : "incorrect", "dimensions_compared");
  }
  if (!Array.isArray(decoded) || decoded.length < 1 || decoded.length > 4
    || !decoded.every(row => Array.isArray(row) && row.length > 0 && row.length <= 4)) return result("abstain", "ambiguous_input");
  if (!decoded.every(row => row.length === decoded[0].length)) return result("abstain", "ambiguous_input");
  const actual = (decoded as unknown[][]).map(row => row.map(rational));
  if (actual.some(row => row.some(cell => cell === null))) return result("abstain", "unsupported_number");
  const a = spec.matrixA.map(row => row.map(value => rational(value)!));
  const b = spec.matrixB?.map(row => row.map(value => rational(value)!));
  const expected = spec.exerciseKey === "scalar" ? a.map(row => row.map(cell => multiply(cell, rational(spec.scalar)!)))
    : spec.exerciseKey === "addition" ? a.map((row, r) => row.map((cell, c) => add(cell, b![r]![c]!)))
    : a.map(row => b![0]!.map((_, c) => row.reduce((sum, cell, k) => add(sum, multiply(cell, b![k]![c]!)), { n: 0n, d: 1n })));
  if (actual.length !== expected.length || actual[0]!.length !== expected[0]!.length) return result("incorrect", "matrix_shape_mismatch");
  return result(actual.every((row, r) => row.every((cell, c) => equal(cell!, expected[r]![c]!))) ? "correct" : "incorrect", "matrix_entries_compared");
}
