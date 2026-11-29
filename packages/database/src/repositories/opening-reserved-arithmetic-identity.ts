import { evaluateArithmeticQuestion } from "../../../domain/src/opening/arithmetic-check";

const arithmeticPrefix = /^(?:计算|求值|(?:calculate|evaluate)\b)\s*[:：]?\s*/i;
const examplePrefix = /^(?:example|hint|例题|例|示例|提示)\s*[:：]\s*/i;

/** Identity is the supported expression, never its result (2+3 is not 1+4). */
export function reservedArithmeticIdentity(text: string) {
  let expression = text.trim().replace(arithmeticPrefix, "")
    .replace(/\s*(?:=\s*[?？]?|[?？。])\s*$/, "");
  // Only balanced outer math delimiters are aliases; partial delimiters stay unsupported.
  expression = expression.replace(/^\$\$([^$]*)\$\$$/, "$1").replace(/^\$([^$]*)\$$/, "$1")
    .replace(/^\\\(([\s\S]*)\\\)$/, "$1").replace(/^\\\[([\s\S]*)\\\]$/, "$1")
    // A question suffix can be inside the balanced math delimiter as well.
    .replace(/\s*(?:=\s*[?？]?|[?？。])\s*$/, "")
    .replace(/\\(?:dfrac|tfrac|frac)\{(-?\d{1,18})\}\{(-?\d{1,18})\}/g, "($1/$2)")
    .replace(/(\d)\s*[xX]\s*(?=\d)/g, "$1*")
    .replace(/\\times|×|·/g, "*").replace(/\\div|÷/g, "/").replace(/−/g, "-");
  // Do not let the evaluator silently strip any further prefix/suffix: the
  // stored identity must be the exact complete grammar that it validates.
  if (!/^[\d.()+*/\s-]+$/.test(expression)) return null;
  // Validate before removing spaces: mixed fractions must not become different numbers.
  const value = evaluateArithmeticQuestion(expression);
  if (!value || text.length > 400) return null;
  // Only unary + is an identity alias. Token context preserves binary +,
  // unary -, number spelling and parentheses; validation above must come first.
  const tokens = expression.replace(/\s/g, "").match(/\d+(?:\.\d+)?|\.\d+|[()+*/-]/g)!;
  const canonical: string[] = [];
  let expectsOperand = true;
  for (const token of tokens) {
    if (token === "+" && expectsOperand) continue;
    canonical.push(token);
    expectsOperand = token !== ")" && !/^[\d.]/.test(token);
  }
  expression = canonical.join("");
  return { expression, familyId: `arithmetic:${[...new Set(expression.match(/[+*/-]/g))].sort().join("")}`,
    value: `${value.n}/${value.d}` };
}

/** Check the original Markdown before using its canonical arithmetic for grading. */
export function reservedArithmeticGradingPrompt(body: string, expression: string): string | null {
  if (/[\r\n]/.test(body) || /^\s*(?:-+|[+*]|\d{1,9}[.)])(?:\s|$)/.test(body)) return null;
  const outsideMath = body.replace(/\$\$[^$\r\n]*\$\$|\$[^$\r\n]*\$/g, "");
  // One literal '*' survives rendering. Multiple unprotected stars can become emphasis.
  if ((outsideMath.match(/\*/g)?.length ?? 0) > 1) return null;
  return expression.replace(/\*/g, "×");
}

/** A label is not a condition. Arbitrary prose/partial matches cannot certify completeness. */
export function reservedArithmeticExposureText(text: string) {
  text = text.trim();
  const whole = reservedArithmeticIdentity(text);
  if (whole) return { complete: true, identity: whole };
  if (examplePrefix.test(text)) {
    const identity = reservedArithmeticIdentity(text.replace(examplePrefix, ""));
    return { complete: !!identity, identity };
  }
  // Non-mathematical prose/metadata carries no expression. Never partially parse
  // conditions, truncated arithmetic, symbolic problems, math delimiters or figures.
  const metadata = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(text)
    || /^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(text);
  const unresolved = arithmeticPrefix.test(text)
    || /[+*/×÷·−=$^<>≤≥{}]|\\(?:frac|dfrac|tfrac|times|div|sqrt|begin|\(|\[)|\d\s*x(?=\s|\d|\W|$)|(?:^|\W)x\s*\d|\d\s*-|-\s*\d|[a-z]\s*-\s*[a-z]|\d.*[()]|[()].*\d|未解|未知|截断|未完成|图中|见图|条件|truncated|unsolved|unknown|pending|streaming|figure|diagram/i.test(text);
  return { complete: metadata || !unresolved, identity: null };
}
