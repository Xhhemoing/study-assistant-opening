import type { CompiledExplanationContract, TutorMode } from "@aistudy/contracts";
import {
  parseExplanationAst,
  verifyExplanationCompliance,
  type ComplianceVerdict,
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
const HINT_ANSWER_MARKERS = ["最终答案", "答案是", "综上"] as const;

function firstParagraph(text: string): string {
  const parts = text.split(/\n\s*\n/);
  const head = (parts[0] ?? "").trimEnd();
  // Strip optional leading GFM Callout header line (e.g. `> [!直觉]`) so valid callout cards are not penalized as padded openings.
  return head.replace(/^>\s*\[![^\]]+\][ \t]*(?:\r?\n)?/, "").replace(/^>\s?/gm, "").trimEnd();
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

function hasHintViolation(mode: TutorMode, text: string, headingCount: number): boolean {
  if (mode !== "hint") return false;
  if (headingCount > 0) return true;
  return HINT_ANSWER_MARKERS.some((m) => text.includes(m));
}

export function scoreExplanationCompliance(
  text: string,
  contract: CompiledExplanationContract,
  sample: AnswerStyleScoreInput,
): ComplianceVerdict {
  return verifyExplanationCompliance(text, contract, sample);
}

export function scoreAnswerStyle(text: string, sample: AnswerStyleScoreInput): AnswerStyleScore {
  const ast = parseExplanationAst(text);
  const paragraph = firstParagraph(text);
  const firstParagraphSentences = countSentences(paragraph);
  const directFirstParagraph = firstParagraphSentences <= 2;

  const charCount = ast.charCount;
  const budget = ANSWER_STYLE_BUDGETS[sample.category];
  const withinBudget = charCount <= budget;

  const rawHtml = ast.rawHtml;
  const unbalancedMath = ast.unbalancedMath;
  const headingCount = ast.headings.length;
  const hintViolation = hasHintViolation(sample.mode, text, headingCount);
  const slopPhrases = ast.slopPhrases;
  const emptyHeadings = ast.emptyHeadings;
  const jargonLeaks = ast.jargonLeaks;
  const nakedLatex = ast.nakedLatex;
  const inlineBlockMath = ast.inlineBlockMath;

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
