export type Math1VerifierKind =
  | "scalar"
  | "vector"
  | "line_eq"
  | "points_set"
  | "expression"
  | "proof_check";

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

function preprocessLatex(raw: string): string {
  let s = raw
    .trim()
    .replace(/\$/g, "")
    .replace(/\\left|\\right/g, "")
    .replace(/−|–|—/g, "-")
    .replace(/×|\\cdot|\\times/g, "*")
    .replace(/÷/g, "/")
    .replace(/π|\\pi\b/gi, "pi")
    .replace(/θ|\\theta\b/gi, "theta")
    .replace(/φ|\\phi\b/gi, "phi")
    .replace(/ρ|\\rho\b/gi, "rho")
    .replace(/√\s*\(/g, "sqrt(")
    .replace(/√\s*([0-9]+(?:\.[0-9]+)?|[a-zA-Z])/g, "sqrt($1)")
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, "sqrt($1)")
    .replace(/\\sqrt\s*([0-9a-zA-Z])/g, "sqrt($1)")
    .replace(/\\ln\b/g, "ln")
    .replace(/\\log\b/g, "log")
    .replace(/\\sin\b/g, "sin")
    .replace(/\\cos\b/g, "cos")
    .replace(/\\tan\b/g, "tan")
    .replace(/\\exp\b/g, "exp")
    .replace(/\*\*/g, "^");

  // Expand simple nested \frac{a}{b} up to 3 passes
  for (let pass = 0; pass < 3; pass += 1) {
    const next = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "(($1)/($2))");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\{/g, "(").replace(/\}/g, ")");
}

const KNOWN_FUNCS = new Set(["sqrt", "abs", "sin", "cos", "tan", "ln", "log", "exp"]);

function tokenize(input: string): Token[] {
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
  try {
    const tokens = tokenize(expr);
    if (tokens.length === 0) return null;
    let pos = 0;

    function peek(): Token | undefined {
      return tokens[pos];
    }
    function consume(): Token {
      const t = tokens[pos];
      if (!t) throw new Error("Unexpected end");
      pos += 1;
      return t;
    }

    function parseExpr(): number {
      let left = parseTerm();
      while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[+-]$/)) {
        const op = (consume() as { value: string }).value;
        const right = parseTerm();
        left = op === "+" ? left + right : left - right;
      }
      return left;
    }

    function parseTerm(): number {
      let left = parseUnary();
      while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[*/]$/)) {
        const op = (consume() as { value: string }).value;
        const right = parseUnary();
        left = op === "*" ? left * right : left / right;
      }
      return left;
    }

    function parseUnary(): number {
      if (peek()?.type === "op" && (peek() as { value: string }).value === "+") {
        consume();
        return parseUnary();
      }
      if (peek()?.type === "op" && (peek() as { value: string }).value === "-") {
        consume();
        return -parseUnary();
      }
      return parsePower();
    }

    function parsePower(): number {
      const base = parsePrimary();
      if (peek()?.type === "op" && (peek() as { value: string }).value === "^") {
        consume();
        const exp = parseUnary();
        return Math.pow(base, exp);
      }
      return base;
    }

    function parsePrimary(): number {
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
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return result;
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
  return parts.filter((p) => p.length > 0);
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
  const normA = preprocessLatex(a).replace(/\s+/g, "").toLowerCase();
  const normB = preprocessLatex(b).replace(/\s+/g, "").toLowerCase();
  if (normA.length > 0 && normA === normB) return true;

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
    const chk = evalResidual(eq, 2, -1.5);
    if (c === null || ax === null || ay === null || chk === null) return null;
    const a = ax - c;
    const b = ay - c;
    // Ensure linearity
    if (Math.abs(a * 2 + b * -1.5 + c - chk) > 1e-4) return null;
    const norm = Math.hypot(a, b);
    if (norm < 1e-6) return null;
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
  const cleaned = preprocessLatex(raw);
  const matches = [...cleaned.matchAll(/\(([^()]+)\)/g)];
  if (matches.length === 0) return null;
  const pts: Array<[number, number]> = [];
  for (const m of matches) {
    const coords = splitTopLevelCommas(m[1]!);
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

export function verifyMath1Subpart(req: Math1VerifyRequest): Math1VerifyResult {
  const normalizedInput = req.userInput.trim();
  const requiredJustifyCount = req.requiredJustifyCount ?? 0;
  const checkedCount = req.checkedJustifyIds?.length ?? 0;
  const justifyComplete = requiredJustifyCount === 0 || checkedCount >= requiredJustifyCount;

  if (req.kind === "proof_check") {
    if (!justifyComplete) {
      return {
        ok: true,
        mathCorrect: false,
        justifyComplete: false,
        masteryOutcome: "retry",
        feedbackZh: `本问为定理前提/严谨证明题，请先逐条核对并勾选右侧全部 ${requiredJustifyCount} 条考场 Justify 必写条件（还差 ${requiredJustifyCount - checkedCount} 条）。`,
        normalizedInput,
      };
    }
    return {
      ok: true,
      mathCorrect: true,
      justifyComplete: true,
      masteryOutcome: req.usedHint ? "hollow" : "solid",
      feedbackZh: req.usedHint
        ? "全部证明前提已自检核对完毕！因本轮查看了提示/解析，暂记 ○，建议脱稿口述一遍英文定理陈述再封 ●。"
        : "全部定理假设与证明步骤已独立通过核验，已封实心掌握章 ●！",
      normalizedInput,
    };
  }

  if (!normalizedInput) {
    return {
      ok: false,
      mathCorrect: false,
      justifyComplete,
      masteryOutcome: "retry",
      feedbackZh: "请先输入你的计算结果或表达式再进行确定性验算。",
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
      feedbackZh: justifyComplete
        ? "计算结果已确定性验算通过！因本轮查看了提示/解析，诚实双账本记为 ○（受助通关），建议做同族变式无提示封 ●。"
        : "计算结果已验算通过，但本轮既看了提示又漏勾了考场必写定理前提（Justify）——已记 ○，请补齐前提话术！",
      normalizedInput,
    };
  }

  if (!justifyComplete) {
    return {
      ok: true,
      mathCorrect: true,
      justifyComplete: false,
      masteryOutcome: "hollow",
      feedbackZh: `计算结果 100% 精确！但本卷硬规要求「Justify every step」：你还有 ${requiredJustifyCount - checkedCount} 条定理前提未勾选自检，考场此处极易扣 40% 步骤分，暂记 ○，补全前提即可封 ●。`,
      normalizedInput,
    };
  }

  return {
    ok: true,
    mathCorrect: true,
    justifyComplete: true,
    masteryOutcome: "solid",
    feedbackZh: "确定性验算 + 考场前提自检双通过！未看提示独立拿下满分，已封实心掌握章 ●。",
    normalizedInput,
  };
}
