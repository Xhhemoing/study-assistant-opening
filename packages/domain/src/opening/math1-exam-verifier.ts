export type Math1VerifierKind =
  | "scalar"
  | "vector"
  | "line_eq"
  | "points_set"
  | "expression"
  | "extrema_pair"
  | "proof_check";

export type Math1VerificationCapability =
  | "step_verified"
  | "final_only"
  | "ai_review_pending"
  | "self_check_only";

export type Math1TrapMatcher = Readonly<{
  expr: string;
  diagnosisZh: string;
}>;

export type Math1VerifyRequest = Readonly<{
  kind: Math1VerifierKind;
  userInput: string;
  expectedExpr: string;
  expectedNumeric?: number;
  acceptedEquivalents?: readonly string[];
  requireUnitVector?: boolean;
  commonTraps?: readonly Math1TrapMatcher[];
  checkedJustifyIds?: readonly string[];
  requiredJustifyCount?: number;
  usedHint?: boolean;
}>;

export type Math1MasteryOutcome = "solid" | "hollow" | "retry";

export type Math1VerifyResult = Readonly<{
  ok: boolean;
  mathCorrect: boolean;
  justifyComplete: boolean;
  masteryOutcome: Math1MasteryOutcome;
  capability: Math1VerificationCapability;
  feedbackZh: string;
  trapMatched?: string;
  normalizedInput: string;
}>;

type Token =
  | { type: "num"; value: number }
  | { type: "id"; value: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" };

// Before whitespace removal or fraction expansion, a mixed number can look
// like either concatenation or implicit multiplication. Ask for an operator.
export function hasAmbiguousNumberJoin(raw: string): boolean {
  return /[\d.]\s+[\d.]|\d\s*\\[dt]?frac\s*\{\s*\d+\s*\}\s*\{\s*\d+\s*\}/.test(raw);
}

function preprocessLatex(raw: string): string {
  let s = raw
    .trim()
    // Remove one complete math wrapper only. An interior delimiter must not join digits.
    .replace(/^(\${1,2})([^$]+)\1$/, "$2")
    .replace(/^\\\(([\s\S]+)\\\)$/, "$1")
    .replace(/^\\\[([\s\S]+)\\\]$/, "$1")
    .replace(/\\left|\\right/g, "")
    .replace(/−|–|—/g, "-")
    .replace(/[×·⋅]|\\cdot|\\times/g, "*")
    .replace(/÷/g, "/")
    .replace(/π|\\pi\b/gi, " pi ")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/，/g, ",")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/θ|\\theta\b/gi, "theta")
    .replace(/φ|\\phi\b/gi, "phi")
    .replace(/ρ|\\rho\b/gi, "rho")
    .replace(/√\s*\(/g, "sqrt(")
    .replace(/√\s*([0-9]+(?:\.[0-9]+)?|pi\b|theta\b|phi\b|rho\b|[a-zA-Z])/g, "sqrt($1)")
    .replace(/\\sqrt\s*([0-9a-zA-Z])/g, "sqrt($1)")
    .replace(/\\ln\b/g, "ln")
    .replace(/\\log\b/g, "log")
    .replace(/\\sin\b/g, "sin")
    .replace(/\\cos\b/g, "cos")
    .replace(/\\tan\b/g, "tan")
    .replace(/\\exp\b/g, "exp")
    .replace(/\*\*/g, "^");

  // A whole number followed by a numerical fraction can be a mixed number.
  // Require an explicit + or multiplication sign instead of guessing a product.
  if (/\d\s*\\[dt]?frac\s*\{\s*\d+\s*\}\s*\{\s*\d+\s*\}/.test(s)) return "";

  // Expand from the inside so radicals and fractions can enclose each other.
  for (let pass = 0; pass < 4; pass += 1) {
    const next = s
      .replace(/(?:\\sqrt|√)\s*\{([^{}]+)\}/g, "sqrt($1)")
      .replace(/\\[dt]?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "(($1)/($2))");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\{/g, "(").replace(/\}/g, ")");
}

const KNOWN_FUNCS = new Set(["sqrt", "abs", "sin", "cos", "tan", "ln", "log", "exp"]);

function tokenize(input: string): Token[] {
  if (hasAmbiguousNumberJoin(input)) throw new Error("Missing operator");
  const s = preprocessLatex(input);
  const raw: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j]!)) j += 1;
      const num = Number(s.slice(i, j));
      if (!Number.isFinite(num)) throw new Error(`Invalid number: ${s.slice(i, j)}`);
      raw.push({ type: "num", value: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-zA-Z_0-9]/.test(s[j]!)) j += 1;
      const word = s.slice(i, j).toLowerCase();
      if (
        KNOWN_FUNCS.has(word) ||
        word === "pi" ||
        word === "theta" ||
        word === "phi" ||
        word === "rho" ||
        word.length === 1
      ) {
        raw.push({ type: "id", value: word });
      } else {
        // Split implicit single-letter variable products like "xy" or "2xy"
        for (const c of word) {
          raw.push({ type: "id", value: c });
        }
      }
      i = j;
      continue;
    }
    if ("+-*/^".includes(ch)) {
      raw.push({ type: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "(") {
      raw.push({ type: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      raw.push({ type: "rparen" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      raw.push({ type: "comma" });
      i += 1;
      continue;
    }
    throw new Error(`Unexpected character: ${ch}`);
  }

  // Insert implicit multiplication tokens
  const out: Token[] = [];
  for (let idx = 0; idx < raw.length; idx += 1) {
    const prev = out[out.length - 1];
    const curr = raw[idx]!;
    if (prev) {
      const prevIsValue =
        prev.type === "num" ||
        prev.type === "rparen" ||
        (prev.type === "id" && !KNOWN_FUNCS.has(prev.value));
      const currStartsValue =
        curr.type === "num" ||
        curr.type === "id" ||
        curr.type === "lparen";
      if (prev.type === "num" && curr.type === "num") throw new Error("Missing operator");
      if (prevIsValue && currStartsValue) {
        out.push({ type: "op", value: "*" });
      }
    }
    out.push(curr);
  }
  return out;
}

export function evaluateMathExpression(
  expr: string,
  vars: Readonly<Record<string, number>> = {},
): number | null {
  const result = parseMathExpression(expr, vars, false);
  return typeof result === "number" ? result : null;
}

// An imported key may depend on a variable with a restricted domain. Validate
// its syntax and constant subexpressions without guessing values for variables.
type Operand = number | "symbolic";
export function isReadableMathTarget(expr: string): boolean {
  return parseMathExpression(expr, {}, true) !== null;
}

function parseMathExpression(
  expr: string,
  vars: Readonly<Record<string, number>>,
  allowSymbols: boolean,
): Operand | null {
  try {
    const tokens = tokenize(expr);
    if (tokens.length === 0) return null;
    let pos = 0;
    // A later reciprocal or zero exponent can mask division by zero, a domain
    // error, or overflow. Reject the first invalid intermediate value.
    function finite(value: Operand): Operand {
      if (value !== "symbolic" && !Number.isFinite(value)) throw new Error("Non-finite result");
      return value;
    }

    function peek(): Token | undefined {
      return tokens[pos];
    }
    function consume(): Token {
      const t = tokens[pos];
      if (!t) throw new Error("Unexpected end");
      pos += 1;
      return t;
    }

    function parseExpr(): Operand {
      let left = parseTerm();
      while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[+-]$/)) {
        const op = (consume() as { value: string }).value;
        const right = parseTerm();
        left = left === "symbolic" || right === "symbolic" ? "symbolic" : finite(op === "+" ? left + right : left - right);
      }
      return left;
    }

    function parseTerm(): Operand {
      let left = parseUnary();
      while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[*/]$/)) {
        const op = (consume() as { value: string }).value;
        const right = parseUnary();
        if (op === "/" && right === 0) throw new Error("Division by zero");
        left = left === "symbolic" || right === "symbolic" ? "symbolic" : finite(op === "*" ? left * right : left / right);
      }
      return left;
    }

    function parseUnary(): Operand {
      if (peek()?.type === "op" && (peek() as { value: string }).value === "+") {
        consume();
        return parseUnary();
      }
      if (peek()?.type === "op" && (peek() as { value: string }).value === "-") {
        consume();
        const operand = parseUnary();
        return operand === "symbolic" ? operand : -operand;
      }
      return parsePower();
    }

    function parsePower(): Operand {
      const base = finite(parsePrimary());
      if (peek()?.type === "op" && (peek() as { value: string }).value === "^") {
        consume();
        const exp = parseUnary();
        return base === "symbolic" || exp === "symbolic" ? "symbolic" : finite(Math.pow(base, exp));
      }
      return base;
    }

    function parsePrimary(): Operand {
      const t = peek();
      if (!t) throw new Error("Expected primary");
      if (t.type === "num") {
        consume();
        return t.value;
      }
      if (t.type === "id") {
        consume();
        if (KNOWN_FUNCS.has(t.value)) {
          if (peek()?.type !== "lparen") throw new Error("Expected (");
          consume();
          const arg = parseExpr();
          if (peek()?.type !== "rparen") throw new Error("Expected )");
          consume();
          if (arg === "symbolic") return arg;
          switch (t.value) {
            case "sqrt":
              return Math.sqrt(arg);
            case "abs":
              return Math.abs(arg);
            case "sin":
              return Math.sin(arg);
            case "cos":
              return Math.cos(arg);
            case "tan":
              return Math.tan(arg);
            case "ln":
            case "log":
              return Math.log(arg);
            case "exp":
              return Math.exp(arg);
            default:
              throw new Error(`Unknown fn ${t.value}`);
          }
        }
        if (t.value === "pi") return Math.PI;
        if (t.value === "e") return Math.E;
        if (t.value in vars) return vars[t.value]!;
        if (allowSymbols && IMPORT_VARIABLES.has(t.value)) return "symbolic";
        throw new Error(`Unknown symbol ${t.value}`);
      }
      if (t.type === "lparen") {
        consume();
        const val = parseExpr();
        if (peek()?.type !== "rparen") throw new Error("Expected )");
        consume();
        return val;
      }
      throw new Error("Unexpected token");
    }

    const result = parseExpr();
    return pos === tokens.length ? finite(result) : null;
  } catch {
    return null;
  }
}

function splitTopLevelCommas(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(raw.slice(start).trim());
  return parts;
}

function parseVectorParts(raw: string): string[] | null {
  let cleaned = preprocessLatex(raw).trim();
  // Strip outer ( ... ) or [ ... ] or < ... >
  if (
    (cleaned.startsWith("(") && cleaned.endsWith(")")) ||
    (cleaned.startsWith("[") && cleaned.endsWith("]")) ||
    (cleaned.startsWith("<") && cleaned.endsWith(">"))
  ) {
    // Only strip if the opening bracket matches the final closing bracket
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < cleaned.length - 1; i += 1) {
      const ch = cleaned[i]!;
      if (ch === "(" || ch === "[" || ch === "<") depth += 1;
      else if (ch === ")" || ch === "]" || ch === ">") depth -= 1;
      if (depth === 0) {
        wrapsAll = false;
        break;
      }
    }
    if (wrapsAll) cleaned = cleaned.slice(1, -1).trim();
  }
  const parts = splitTopLevelCommas(cleaned);
  return parts.length >= 2 ? parts : null;
}

const BASE_IRRATIONAL_OFFSETS: readonly number[] = [
  0.314159265, 1.414213562, -0.718281828, 2.236067977,
  -1.618033988, 0.866025403, 1.732050807, -0.577215664,
];

const VAR_NAMES = ["x", "y", "z", "t", "r", "theta", "u", "v", "a", "b", "c", "h", "phi", "rho"] as const;

const IMPORT_VARIABLES = new Set<string>([...VAR_NAMES, "n", "m", "k", "i", "j"]);

function buildRandomizedSamplePoints(): Array<Record<string, number>> {
  const pts: Array<Record<string, number>> = [];
  for (let i = 0; i < BASE_IRRATIONAL_OFFSETS.length; i += 1) {
    const pt: Record<string, number> = {};
    for (let j = 0; j < VAR_NAMES.length; j += 1) {
      const base = BASE_IRRATIONAL_OFFSETS[(i + j) % BASE_IRRATIONAL_OFFSETS.length]!;
      const jitter = (Math.random() - 0.5) * 0.17;
      // Keep positive-domain vars (r, rho, phi, a, b) strictly positive
      const name = VAR_NAMES[j]!;
      if (name === "r" || name === "rho" || name === "phi" || name === "a" || name === "b") {
        pt[name] = Math.abs(base) + 0.45 + Math.abs(jitter);
      } else {
        pt[name] = base + (j + 1) * 0.13 + jitter;
      }
    }
    pts.push(pt);
  }
  return pts;
}

function expressionsEquivalent(a: string, b: string, tol = 1e-4): boolean {
  // Curriculum alternatives can include solution prose. Both sides must evaluate
  // even for identical text, and removing spaces here can merge numeric tokens.
  const va0 = evaluateMathExpression(a);
  const vb0 = evaluateMathExpression(b);
  if (va0 !== null && vb0 !== null) {
    return Math.abs(va0 - vb0) <= tol * Math.max(1, Math.abs(vb0));
  }
  const samplePoints = buildRandomizedSamplePoints();
  let matched = 0;
  for (const pt of samplePoints) {
    const va = evaluateMathExpression(a, pt);
    const vb = evaluateMathExpression(b, pt);
    if (va === null || vb === null) return false;
    if (Math.abs(va - vb) > tol * Math.max(1, Math.abs(vb))) return false;
    matched += 1;
  }
  return matched === samplePoints.length;
}

function vectorsEquivalent(
  userRaw: string,
  expectedRaw: string,
  requireUnit?: boolean,
): { matched: boolean; trapDiagnosis?: string } {
  const uParts = parseVectorParts(userRaw);
  const eParts = parseVectorParts(expectedRaw);
  if (!uParts || !eParts || uParts.length !== eParts.length) {
    return { matched: false };
  }
  const allMatch = uParts.every((u, idx) => expressionsEquivalent(u, eParts[idx]!));
  if (allMatch) return { matched: true };

  // Diagnose unnormalized or opposite-sign vectors for numeric vectors
  const uNums = uParts.map((p) => evaluateMathExpression(p));
  const eNums = eParts.map((p) => evaluateMathExpression(p));
  if (uNums.every((v): v is number => v !== null) && eNums.every((v): v is number => v !== null)) {
    const uNorm = Math.hypot(...uNums);
    const eNorm = Math.hypot(...eNums);
    if (uNorm > 1e-6 && eNorm > 1e-6) {
      const dot = uNums.reduce((acc, v, idx) => acc + v * eNums[idx]!, 0);
      const cos = dot / (uNorm * eNorm);
      if (cos > 0.9999 && requireUnit && Math.abs(uNorm - 1) > 1e-3) {
        return {
          matched: false,
          trapDiagnosis: "方向完全正确，但题目明确要求「单位向量（unit vector）」，请除以它的模长进行单位化。",
        };
      }
      if (cos < -0.9999) {
        return {
          matched: false,
          trapDiagnosis: "你算出的向量与标准答案正好反号（差一个负号），请检查题目要求的定向（如向上 / 逆时针 / 外法向）。",
        };
      }
    }
  }
  return { matched: false };
}

function lineEquationsEquivalent(userRaw: string, expectedRaw: string): boolean {
  const splitEq = (raw: string): [string, string] | null => {
    const cleaned = preprocessLatex(raw);
    const parts = cleaned.split("=");
    if (parts.length !== 2) return null;
    return [parts[0]!.trim(), parts[1]!.trim()];
  };
  const uEq = splitEq(userRaw);
  const eEq = splitEq(expectedRaw);
  if (!uEq || !eEq) return false;

  const evalResidual = (eq: [string, string], x: number, y: number): number | null => {
    const l = evaluateMathExpression(eq[0], { x, y });
    const r = evaluateMathExpression(eq[1], { x, y });
    if (l === null || r === null) return null;
    return l - r;
  };

  // Extract linear coefficients a*x + b*y + c = 0 by 3-point finite difference
  const extractCoeffs = (eq: [string, string]): [number, number, number] | null => {
    const c = evalResidual(eq, 0, 0);
    const ax = evalResidual(eq, 1, 0);
    const ay = evalResidual(eq, 0, 1);
    if (c === null || ax === null || ay === null) return null;
    const a = ax - c;
    const b = ay - c;
    const norm = Math.hypot(a, b);
    if (!Number.isFinite(norm) || norm === 0) return null;
    // Check the fitted line away from the three interpolation points.
    for (const point of buildRandomizedSamplePoints()) {
      const x = point.x!;
      const y = point.y!;
      const actual = evalResidual(eq, x, y);
      if (actual === null) return null;
      const error = Math.abs(a * x + b * y + c - actual);
      if (!Number.isFinite(error) || error > 1e-4 * norm) return null;
    }
    return [a / norm, b / norm, c / norm];
  };

  const uc = extractCoeffs(uEq);
  const ec = extractCoeffs(eEq);
  if (!uc || !ec) return false;

  const sameSign =
    Math.abs(uc[0] - ec[0]) < 1e-4 &&
    Math.abs(uc[1] - ec[1]) < 1e-4 &&
    Math.abs(uc[2] - ec[2]) < 1e-4;
  const oppSign =
    Math.abs(uc[0] + ec[0]) < 1e-4 &&
    Math.abs(uc[1] + ec[1]) < 1e-4 &&
    Math.abs(uc[2] + ec[2]) < 1e-4;
  return sameSign || oppSign;
}

function parsePointsList(raw: string): Array<[number, number]> | null {
  const cleaned = preprocessLatex(raw.trim().replace(/^\{(.*)\}$/s, "$1")).replace(/;|；|\band\b/gi, ",");
  const pts: Array<[number, number]> = [];
  for (const point of splitTopLevelCommas(cleaned)) {
    if (!point.startsWith("(") || !point.endsWith(")")) return null;
    const coords = splitTopLevelCommas(point.slice(1, -1));
    if (coords.length !== 2) return null;
    const x = evaluateMathExpression(coords[0]!);
    const y = evaluateMathExpression(coords[1]!);
    if (x === null || y === null) return null;
    pts.push([x, y]);
  }
  return pts;
}

function pointsSetsEquivalent(
  userRaw: string,
  expectedRaw: string,
): { matched: boolean; missingCount?: number } {
  const uPts = parsePointsList(userRaw);
  const ePts = parsePointsList(expectedRaw);
  if (!uPts || !ePts) return { matched: false };

  const matchedExpected = new Set<number>();
  for (const [ux, uy] of uPts) {
    let found = false;
    for (let i = 0; i < ePts.length; i += 1) {
      if (matchedExpected.has(i)) continue;
      const [ex, ey] = ePts[i]!;
      if (Math.hypot(ux - ex, uy - ey) < 1e-3) {
        matchedExpected.add(i);
        found = true;
        break;
      }
    }
    if (!found) return { matched: false };
  }
  if (matchedExpected.size < ePts.length) {
    return { matched: false, missingCount: ePts.length - matchedExpected.size };
  }
  return { matched: true };
}

type ExtremaEntry = Readonly<{ value: number; point: [number, number] }>;

function extractBalancedParen(text: string, openIdx: number): string | null {
  if (text[openIdx] !== "(") return null;
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return null;
}

function parseExtremaPair(raw: string): { max: ExtremaEntry; min: ExtremaEntry } | null {
  // Consume both clauses in order. A correct substring does not establish the
  // answer if a conflicting claim remains before or after it.
  let rest = preprocessLatex(raw).trim();
  let max: ExtremaEntry | undefined;
  let min: ExtremaEntry | undefined;
  for (let i = 0; i < 2; i++) {
    if (i === 1) {
      const join = /^\s*(?:[,;；、]\s*)?(?:and\b|和|且|与)?\s*/i.exec(rest);
      if (!join?.[0]) return null;
      rest = rest.slice(join[0].length);
    }
    const label = /^(?:absolute\s+|绝对)?(maximum|minimum|max|min|最大值|最小值)(?:_\w+)?(?:\s+f(?=\s*[=:：]))?/i.exec(rest);
    if (!label) return null;
    rest = rest.slice(label[0].length).replace(/^\s*(?:=|:|：|is\b|为|是)?\s*/i, "");
    const valuePart = /^([^@;,；\n]+?)\s*,?\s*(?:@|\bat\b|在)\s*(?=\()/i.exec(rest);
    if (!valuePart) return null;
    const value = evaluateMathExpression(valuePart[1]!);
    const point = extractBalancedParen(rest, valuePart[0].length);
    if (value === null || !point) return null;
    const coords = parsePointsList(point);
    if (!coords || coords.length !== 1) return null;
    const entry = { value, point: coords[0]! };
    if (/^(?:max|最大值)/i.test(label[1]!)) max = entry;
    else min = entry;
    rest = rest.slice(valuePart[0].length + point.length);
  }
  if (!max || !min || !/^[.。;；]?$/.test(rest.trim())) return null;
  return { max, min };
}

function extremaPairEquivalent(
  userRaw: string,
  expectedRaw: string,
): { matched: boolean; trapDiagnosis?: string } {
  const expected = parseExtremaPair(expectedRaw);
  if (!expected) return { matched: false };
  const { max: eMax, min: eMin } = expected;
  const submitted = parseExtremaPair(userRaw);
  if (!submitted) {
    const scalar = evaluateMathExpression(userRaw);
    if (scalar !== null && Math.abs(scalar - eMax.value) <= 1e-4 * Math.max(1, Math.abs(eMax.value))) {
      return {
        matched: false,
        trapDiagnosis:
          "你只写出了最大值，但本题同时要求绝对最大值、绝对最小值及各自取到的点（格式如 max=5@(1,2); min=-5@(-1,-2)）。",
      };
    }
    return {
      matched: false,
      trapDiagnosis:
        "请同时写出最大值、最小值以及各自取到的坐标点（格式如 max=5@(1,2); min=-5@(-1,-2)）。",
    };
  }

  const { max: uMax, min: uMin } = submitted;
  const tol = (a: number, b: number) => Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(b));
  const ptClose = (p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-3;
  const valuesOk = tol(uMax.value, eMax.value) && tol(uMin.value, eMin.value);
  if (valuesOk && ptClose(uMax.point, eMax.point) && ptClose(uMin.point, eMin.point)) {
    return { matched: true };
  }
  if (valuesOk && ptClose(uMax.point, eMin.point) && ptClose(uMin.point, eMax.point)) {
    return {
      matched: false,
      trapDiagnosis: "最大与最小值的对应点写反了！请把两个候选点分别代回目标函数 f(x,y) 核对正负号。",
    };
  }
  return { matched: false };
}

export function verifyMath1Subpart(req: Math1VerifyRequest): Math1VerifyResult {
  const normalizedInput = req.userInput.trim();
  const requiredJustifyCount = req.requiredJustifyCount ?? 0;
  const checkedCount = new Set(req.checkedJustifyIds).size;
  const justifyComplete = requiredJustifyCount === 0 || checkedCount >= requiredJustifyCount;

  if (req.kind === "proof_check") {
    return {
      ok: false,
      mathCorrect: false,
      justifyComplete,
      masteryOutcome: "retry",
      capability: "self_check_only",
      feedbackZh: !normalizedInput
        ? "请先写出你的设式或论证，再对照清单自检。"
        : !justifyComplete
          ? "请逐项检查理由，缺少的前提请补在草稿里。"
          : "仅可自检：机器无法核验英文证明步骤与定理前提，不会自动记为通过；请对照英文范解逐条复核。",
      normalizedInput,
    };
  }

  if (!normalizedInput || hasAmbiguousNumberJoin(normalizedInput)) {
    return {
      ok: false,
      mathCorrect: false,
      justifyComplete,
      masteryOutcome: "retry",
      capability: "final_only",
      feedbackZh: normalizedInput
        ? "请在相邻的数之间写明运算符，带分数可以写成整数加分数。"
        : "请先输入你的计算结果或表达式再进行确定性验算。",
      normalizedInput,
    };
  }

  const candidates = [req.expectedExpr, ...(req.acceptedEquivalents ?? [])];
  let mathCorrect = false;
  let trapMatched: string | undefined;

  if (req.kind === "scalar") {
    const userVal = evaluateMathExpression(normalizedInput);
    if (userVal !== null) {
      if (
        typeof req.expectedNumeric === "number" &&
        Math.abs(userVal - req.expectedNumeric) <= 1e-4 * Math.max(1, Math.abs(req.expectedNumeric))
      ) {
        mathCorrect = true;
      } else {
        mathCorrect = candidates.some((c) => expressionsEquivalent(normalizedInput, c));
      }
    }
    if (!mathCorrect && req.commonTraps) {
      for (const trap of req.commonTraps) {
        if (expressionsEquivalent(normalizedInput, trap.expr)) {
          trapMatched = trap.diagnosisZh;
          break;
        }
      }
    }
  } else if (req.kind === "vector") {
    for (const c of candidates) {
      const res = vectorsEquivalent(normalizedInput, c, req.requireUnitVector);
      if (res.matched) {
        mathCorrect = true;
        break;
      }
      if (res.trapDiagnosis && !trapMatched) {
        trapMatched = res.trapDiagnosis;
      }
    }
  } else if (req.kind === "line_eq") {
    mathCorrect = candidates.some((c) => lineEquationsEquivalent(normalizedInput, c));
  } else if (req.kind === "points_set") {
    const res = pointsSetsEquivalent(normalizedInput, req.expectedExpr);
    mathCorrect = res.matched;
    if (!mathCorrect && res.missingCount && res.missingCount > 0) {
      trapMatched = `你找出的候选点都正确，但漏掉了 ${res.missingCount} 个对称候选点（Lagrange 方程组开方时别忘了 ± 号）。`;
    }
  } else if (req.kind === "extrema_pair") {
    const res = extremaPairEquivalent(normalizedInput, req.expectedExpr);
    mathCorrect = res.matched;
    if (!mathCorrect && req.commonTraps) {
      for (const trap of req.commonTraps) {
        if (expressionsEquivalent(normalizedInput, trap.expr)) {
          trapMatched = trap.diagnosisZh;
          break;
        }
      }
    }
    if (!mathCorrect && !trapMatched && res.trapDiagnosis) {
      trapMatched = res.trapDiagnosis;
    }
  } else {
    mathCorrect = candidates.some((c) => expressionsEquivalent(normalizedInput, c));
    if (!mathCorrect && req.commonTraps) {
      for (const trap of req.commonTraps) {
        if (expressionsEquivalent(normalizedInput, trap.expr)) {
          trapMatched = trap.diagnosisZh;
          break;
        }
      }
    }
  }

  if (!mathCorrect) {
    return {
      ok: true,
      mathCorrect: false,
      justifyComplete,
      masteryOutcome: "retry",
      capability: "final_only",
      feedbackZh:
        trapMatched ??
        "确定性验算未通过：数值或等价形式与标准解不一致。可先核对符号、系数或打开 L1 提示定位卡点。",
      trapMatched,
      normalizedInput,
    };
  }

  if (req.usedHint) {
    return {
      ok: true,
      mathCorrect: true,
      justifyComplete,
      masteryOutcome: "hollow",
      capability: "final_only",
      feedbackZh: justifyComplete ? "借助提示算对了。收起讲解，再试一道同考点新题。" : "借助提示算对了，还需要核对定理条件。",
      normalizedInput,
    };
  }

  if (!justifyComplete) {
    return {
      ok: true,
      mathCorrect: true,
      justifyComplete: false,
      masteryOutcome: "hollow",
      capability: "final_only",
      feedbackZh: `计算结果正确，还有 ${requiredJustifyCount - checkedCount} 条理由待检查。`,
      normalizedInput,
    };
  }

  return {
    ok: true,
    mathCorrect: true,
    justifyComplete: true,
    masteryOutcome: "solid",
    capability: "final_only",
    feedbackZh: "本次最终结果已验算通过。书面推导步骤请对照范解复核。",
    normalizedInput,
  };
}
