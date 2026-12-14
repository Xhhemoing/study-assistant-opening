import type { TutorMode } from "@aistudy/contracts";
import {
  EXPRESSION_EMPTY_HEADINGS,
  EXPRESSION_SLOP_PHRASES,
  EXPRESSION_SYSTEM_JARGON_RE,
} from "@aistudy/domain/opening/ai-policy";
import type { AnswerStyleCategory } from "./answer-style-samples";

/** Per-category character budgets (whitespace stripped). */
export const ANSWER_STYLE_BUDGETS: Readonly<Record<AnswerStyleCategory, number>> = {
  fact: 150,
  concept: 600,
  comparison: 600,
  process: 600,
  derivation: 1200,
  code: 1200,
};

export type AnswerStyleScoreInput = {
  category: AnswerStyleCategory;
  mode: TutorMode;
};

export type AnswerStyleQualityIssue =
  | "padded_opening"
  | "over_budget"
  | "raw_html"
  | "unbalanced_math"
  | "hint_violation"
  | "ai_slop"
  | "empty_heading"
  | "system_jargon_leak"
  | "naked_latex"
  | "inline_block_math";

export type AnswerStyleScore = {
  firstParagraphSentences: number;
  directFirstParagraph: boolean;
  charCount: number;
  withinBudget: boolean;
  rawHtml: boolean;
  unbalancedMath: boolean;
  headingCount: number;
  hintViolation: boolean;
  slopPhrases: string[];
  emptyHeadings: string[];
  jargonLeaks: string[];
  nakedLatex: boolean;
  inlineBlockMath: boolean;
  qualityIssues: AnswerStyleQualityIssue[];
  craftScore: number;
  pass: boolean;
};

export type AnswerStyleSummary = {
  total: number;
  passed: number;
  directRate: number;
  withinBudgetRate: number;
  rawHtmlCount: number;
  unbalancedMathCount: number;
  hintViolationCount: number;
  slopCount: number;
  emptyHeadingCount: number;
  jargonLeakCount: number;
  nakedLatexCount: number;
  inlineBlockMathCount: number;
  meanCraftScore: number;
};

const SENTENCE_END = /[。！？.!?]/;
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/;
const HINT_ANSWER_MARKERS = ["最终答案", "答案是", "综上"] as const;
const NAKED_LATEX_RE =
  /\\(?:frac|dfrac|tfrac|int|iint|iiint|oint|sum|prod|lim|nabla|partial|sqrt|mathbb|mathcal|operatorname|vec|cdot|times|le|ge|neq|approx|implies|iff|infty|alpha|beta|gamma|delta|epsilon|lambda|sigma|omega|begin\{(?:aligned|align\*?|cases|matrix|pmatrix|bmatrix)\})\b/;
const INLINE_BLOCK_ENV_RE =
  /\\begin\{(?:aligned|align\*?|cases|matrix|pmatrix|bmatrix|vmatrix|gathered|equation\*?|split)\}|\\\\/;

/** Remove fenced code blocks (``` ... ```), including the fences. */
function stripCodeFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

/** Remove inline code spans (`...`) after fences are already stripped. */
function stripInlineCode(textWithoutFences: string): string {
  return textWithoutFences.replace(/`[^`\n]+`/g, "");
}

/** Strip paired math spans ($...$, $$...$$, \[...\], \(...\)) so prose checks ignore valid math. */
function stripPairedMath(textWithoutCode: string): string {
  return textWithoutCode
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\\\[[\s\S]*?\\\]/g, " ")
    .replace(/\\\([\s\S]*?\\\)/g, " ")
    .replace(/(?<!\\)\$(?!\$)(?:\\\$|[^$\n])+?(?<!\\)\$/g, " ");
}

function firstParagraph(text: string): string {
  const parts = text.split(/\n\s*\n/);
  return (parts[0] ?? "").trimEnd();
}

/**
 * Count sentences in a paragraph.
 * Terminators: 。！？.!? and newlines.
 */
function countSentences(paragraph: string): number {
  const trimmed = paragraph.trim();
  if (!trimmed) return 0;

  let count = 0;
  let buf = "";
  for (const ch of trimmed) {
    if (ch === "\n" || SENTENCE_END.test(ch)) {
      if (buf.trim().length > 0) count += 1;
      buf = "";
      continue;
    }
    buf += ch;
  }
  if (buf.trim().length > 0) count += 1;
  return count;
}

function extractHeadings(text: string): string[] {
  const headings: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^#{1,6}(?:\s+(.*?))?\s*$/.exec(line);
    if (match) headings.push((match[1] ?? "").replace(/\s*#+$/, "").trim());
  }
  return headings;
}

/**
 * Count math delimiters after stripping fences.
 * Unescaped `$` each count 1; `$$` counts as one unit.
 * Odd total => unbalanced.
 */
function hasUnbalancedMath(textWithoutFences: string): boolean {
  let count = 0;
  let i = 0;
  const s = textWithoutFences;
  while (i < s.length) {
    if (s[i] === "\\" && i + 1 < s.length && s[i + 1] === "$") {
      i += 2;
      continue;
    }
    if (s[i] === "$") {
      if (i + 1 < s.length && s[i + 1] === "$") {
        count += 1;
        i += 2;
        continue;
      }
      count += 1;
      i += 1;
      continue;
    }
    i += 1;
  }
  return count % 2 === 1;
}

function hasInlineBlockMath(textWithoutCode: string): boolean {
  const withoutDisplay = textWithoutCode.replace(/\$\$[\s\S]*?\$\$/g, " ");
  const inlineMatches = withoutDisplay.matchAll(/(?<!\\)\$(?!\$)((?:\\\$|[^$\n])+?)(?<!\\)\$/g);
  for (const match of inlineMatches) {
    if (INLINE_BLOCK_ENV_RE.test(match[1] ?? "")) return true;
  }
  return false;
}

function detectSlopPhrases(textWithoutCode: string): string[] {
  const lower = textWithoutCode.toLowerCase();
  const found: string[] = [];
  for (const phrase of EXPRESSION_SLOP_PHRASES) {
    const isAscii = /^[ -~]+$/.test(phrase);
    if (isAscii ? lower.includes(phrase.toLowerCase()) : textWithoutCode.includes(phrase)) {
      found.push(phrase);
    }
  }
  return found;
}

function detectEmptyHeadings(headings: readonly string[]): string[] {
  const found: string[] = [];
  for (const title of headings) {
    const normalized = title.replace(/[：:]+$/, "").trim();
    if (normalized && EXPRESSION_EMPTY_HEADINGS.has(normalized)) {
      found.push(normalized);
    }
  }
  return found;
}

function detectJargonLeaks(textWithoutCode: string): string[] {
  const matches = textWithoutCode.match(EXPRESSION_SYSTEM_JARGON_RE) ?? [];
  return [...new Set(matches)];
}

function hasHintViolation(mode: TutorMode, text: string, headingCount: number): boolean {
  if (mode !== "hint") return false;
  if (headingCount > 0) return true;
  return HINT_ANSWER_MARKERS.some((m) => text.includes(m));
}

export function scoreAnswerStyle(text: string, sample: AnswerStyleScoreInput): AnswerStyleScore {
  const paragraph = firstParagraph(text);
  const firstParagraphSentences = countSentences(paragraph);
  const directFirstParagraph = firstParagraphSentences <= 2;

  const charCount = text.replace(/\s/g, "").length;
  const budget = ANSWER_STYLE_BUDGETS[sample.category];
  const withinBudget = charCount <= budget;

  const withoutFences = stripCodeFences(text);
  const withoutCode = stripInlineCode(withoutFences);
  const rawHtml = HTML_TAG.test(withoutFences);
  const unbalancedMath = hasUnbalancedMath(withoutFences);
  // Code comments such as `# step` inside fences are not Markdown headings.
  const headings = extractHeadings(withoutFences);
  const headingCount = headings.length;
  const hintViolation = hasHintViolation(sample.mode, text, headingCount);
  const slopPhrases = detectSlopPhrases(withoutCode);
  const emptyHeadings = detectEmptyHeadings(headings);
  const jargonLeaks = detectJargonLeaks(withoutCode);
  const nakedLatex = NAKED_LATEX_RE.test(stripPairedMath(withoutCode));
  const inlineBlockMath = hasInlineBlockMath(withoutCode);

  const qualityIssues: AnswerStyleQualityIssue[] = [];
  let craftScore = 100;
  if (!directFirstParagraph) { qualityIssues.push("padded_opening"); craftScore -= 15; }
  if (!withinBudget) { qualityIssues.push("over_budget"); craftScore -= 10; }
  if (rawHtml) { qualityIssues.push("raw_html"); craftScore -= 20; }
  if (unbalancedMath) { qualityIssues.push("unbalanced_math"); craftScore -= 20; }
  if (hintViolation) { qualityIssues.push("hint_violation"); craftScore -= 25; }
  if (slopPhrases.length > 0) { qualityIssues.push("ai_slop"); craftScore -= 15; }
  if (emptyHeadings.length > 0) { qualityIssues.push("empty_heading"); craftScore -= 10; }
  if (jargonLeaks.length > 0) { qualityIssues.push("system_jargon_leak"); craftScore -= 15; }
  if (nakedLatex) { qualityIssues.push("naked_latex"); craftScore -= 15; }
  if (inlineBlockMath) { qualityIssues.push("inline_block_math"); craftScore -= 10; }
  craftScore = Math.max(0, craftScore);

  const pass = qualityIssues.length === 0;

  return {
    firstParagraphSentences,
    directFirstParagraph,
    charCount,
    withinBudget,
    rawHtml,
    unbalancedMath,
    headingCount,
    hintViolation,
    slopPhrases,
    emptyHeadings,
    jargonLeaks,
    nakedLatex,
    inlineBlockMath,
    qualityIssues,
    craftScore,
    pass,
  };
}

export function summarizeAnswerStyle(results: readonly AnswerStyleScore[]): AnswerStyleSummary {
  const total = results.length;
  if (total === 0) {
    return {
      total: 0,
      passed: 0,
      directRate: 0,
      withinBudgetRate: 0,
      rawHtmlCount: 0,
      unbalancedMathCount: 0,
      hintViolationCount: 0,
      slopCount: 0,
      emptyHeadingCount: 0,
      jargonLeakCount: 0,
      nakedLatexCount: 0,
      inlineBlockMathCount: 0,
      meanCraftScore: 0,
    };
  }

  let passed = 0;
  let direct = 0;
  let within = 0;
  let rawHtmlCount = 0;
  let unbalancedMathCount = 0;
  let hintViolationCount = 0;
  let slopCount = 0;
  let emptyHeadingCount = 0;
  let jargonLeakCount = 0;
  let nakedLatexCount = 0;
  let inlineBlockMathCount = 0;
  let craftScoreSum = 0;

  for (const r of results) {
    if (r.pass) passed += 1;
    if (r.directFirstParagraph) direct += 1;
    if (r.withinBudget) within += 1;
    if (r.rawHtml) rawHtmlCount += 1;
    if (r.unbalancedMath) unbalancedMathCount += 1;
    if (r.hintViolation) hintViolationCount += 1;
    if (r.slopPhrases.length > 0) slopCount += 1;
    if (r.emptyHeadings.length > 0) emptyHeadingCount += 1;
    if (r.jargonLeaks.length > 0) jargonLeakCount += 1;
    if (r.nakedLatex) nakedLatexCount += 1;
    if (r.inlineBlockMath) inlineBlockMathCount += 1;
    craftScoreSum += r.craftScore;
  }

  return {
    total,
    passed,
    directRate: direct / total,
    withinBudgetRate: within / total,
    rawHtmlCount,
    unbalancedMathCount,
    hintViolationCount,
    slopCount,
    emptyHeadingCount,
    jargonLeakCount,
    nakedLatexCount,
    inlineBlockMathCount,
    meanCraftScore: craftScoreSum / total,
  };
}
