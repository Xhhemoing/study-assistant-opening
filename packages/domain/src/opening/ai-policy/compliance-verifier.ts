import {
  parseJingweiSceneContract,
  type CompiledExplanationContract,
  type ExplanationForm,
  type NegativeRuleCode,
  type TutorMode,
} from "@aistudy/contracts";
import {
  EXPRESSION_DE_CHAIN_RE,
  EXPRESSION_EMPTY_HEADINGS,
  EXPRESSION_NOMINALIZATION_RE,
  EXPRESSION_SLOP_PHRASES,
  EXPRESSION_SYSTEM_JARGON_RE,
  findDecorativeEmojis,
} from "./expression-craft";
import type { ExplanationQuestionCategory } from "./explanation-compiler";

export type CalloutTag =
  | "intuition"
  | "analogy"
  | "example"
  | "pitfall"
  | "check"
  | "diagram"
  | "translation";

export type ParsedCallout = {
  tag: CalloutTag;
  rawTag: string;
  body: string;
};

export type ParsedExplanationAst = {
  withoutCodeFences: string;
  withoutInlineCode: string;
  plainProse: string;
  headings: string[];
  callouts: ParsedCallout[];
  hasGfmTable: boolean;
  tableDataRowCount: number;
  hasFlowChain: boolean;
  hasJingweiBlock: boolean;
  hasNumberedSteps: boolean;
  numberedStepCount: number;
  hasNumericExample: boolean;
  firstParagraph: string;
  first120Chars: string;
  rawHtml: boolean;
  unbalancedMath: boolean;
  nakedLatex: boolean;
  inlineBlockMath: boolean;
  slopPhrases: string[];
  emptyHeadings: string[];
  jargonLeaks: string[];
  decorativeEmojis: string[];
  preservedCitations: string[];
  protectedMathFingerprints: string[];
  charCount: number;
};

export type ComplianceViolation = {
  code: string;
  severity: "p0_redline" | "hard_locked" | "soft_preference" | "expression_craft";
  message: string;
  repairKind: "full_rewrite" | "append_slot";
  missingForm?: ExplanationForm;
};

export type ComplianceVerdict = {
  adherenceScore: number;
  expressionScore: number;
  mustRepair: boolean;
  spoilerLeaked: boolean;
  violations: ComplianceViolation[];
  hardViolations: ComplianceViolation[];
  additiveMissingSlots: ExplanationForm[];
  preservedCitations: string[];
  protectedMathFingerprints: string[];
  ast: ParsedExplanationAst;
};

const HTML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?>/;
const NAKED_LATEX_RE =
  /\\(?:frac|dfrac|tfrac|int|iint|iiint|oint|sum|prod|lim|nabla|partial|sqrt|mathbb|mathcal|operatorname|vec|cdot|times|le|ge|neq|approx|implies|iff|infty|alpha|beta|gamma|delta|epsilon|lambda|sigma|omega|begin\{(?:aligned|align\*?|cases|matrix|pmatrix|bmatrix)\})\b/;
const INLINE_BLOCK_ENV_RE =
  /\\begin\{(?:aligned|align\*?|cases|matrix|pmatrix|bmatrix|vmatrix|gathered|equation\*?|split)\}|\\\\/;
const HINT_SPOILER_MARKERS = ["最终答案", "答案是", "答案如下", "完整解答如下", "综上可得结果", "final answer is"] as const;

const CALLOUT_TAG_MAP: Record<string, CalloutTag> = {
  直觉: "intuition",
  intuition: "intuition",
  类比: "analogy",
  比喻: "analogy",
  analogy: "analogy",
  算例: "example",
  例子: "example",
  示例: "example",
  example: "example",
  避坑: "pitfall",
  排坑: "pitfall",
  反例: "pitfall",
  警示: "pitfall",
  pitfall: "pitfall",
  caution: "pitfall",
  warning: "pitfall",
  自查: "check",
  自测: "check",
  微题: "check",
  check: "check",
  图解: "diagram",
  diagram: "diagram",
  直译: "translation",
  翻译: "translation",
  translation: "translation",
};

/** 408 / STEM technical acronyms excluded from pure-English prose ratio checks. */
const STEM_ACRONYM_WHITELIST_RE =
  /\b(?:CPU|GPU|RAM|ROM|DMA|ALU|TLB|MMU|LRU|FIFO|OPT|LFU|Clock|TCP|UDP|IP|IPv4|IPv6|HTTP|HTTPS|DNS|ARP|ICMP|OSPF|BGP|Reno|NewReno|RTT|MSS|CWND|RWND|SSTHRESH|SYN|ACK|FIN|RST|OS|PCB|PV|IPC|BST|AVL|DFS|BFS|MST|KMP|DAG|SQL|ACID|MVCC|IEEE|ASCII|UTF|JSON|API|SQL|IO|I\/O|SIMD|RISC|CISC|Cache|Miss|Hit|Page|Frame|VPN|PPN|PTE|O\([^)]+\)|sin|cos|tan|ln|log|exp|lim|max|min|det|rank|span|grad|div|curl|Justify)\b/g;

const ANALOGY_CUE_RE =
  /(?:就像|好比|打个比方|类比(?:成|为|一下)?|想象(?:一下|成)?|可以把.+看作|如同|相当于生活里的|类似(?:于)?|like a |imagine |analogy|metaphor)/i;

const PITFALL_CUE_RE =
  /(?:避坑|易错|常见(?:误区|错误|坑)|反例|考场(?:陷阱|坑|丢分)|注意边界|千万别|容易漏|pitfall|common trap|counterexample|watch out)/i;

const RHETORICAL_QUESTION_RE =
  /(?:你觉得(?:呢|怎么样|是不是)|不妨想一想|请思考一下|你想想看|是不是很神奇|难道不是吗|你说对不对|你猜(?:猜|一下)|what do you think\?|can you guess\?)/i;

const FLOW_ARROW_RE = /\s*(?:->|→|⟶)\s*/;

function stripCodeFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, " ");
}

function stripInlineCode(textWithoutFences: string): string {
  return textWithoutFences.replace(/`[^`\n]+`/g, " ");
}

function stripPairedMath(textWithoutCode: string): string {
  return textWithoutCode
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\\\[[\s\S]*?\\\]/g, " ")
    .replace(/\\\([\s\S]*?\\\)/g, " ")
    .replace(/(?<!\\)\$(?!\$)(?:\\\$|[^$\n])+?(?<!\\)\$/g, " ");
}

function hasUnbalancedMath(textWithoutFences: string): boolean {
  let count = 0;
  let i = 0;
  while (i < textWithoutFences.length) {
    if (textWithoutFences[i] === "\\" && textWithoutFences[i + 1] === "$") {
      i += 2;
      continue;
    }
    if (textWithoutFences[i] === "$") {
      count += 1;
      i += textWithoutFences[i + 1] === "$" ? 2 : 1;
      continue;
    }
    i += 1;
  }
  return count % 2 === 1;
}

function hasInlineBlockMath(textWithoutCode: string): boolean {
  const withoutDisplay = textWithoutCode.replace(/\$\$[\s\S]*?\$\$/g, " ");
  for (const match of withoutDisplay.matchAll(/(?<!\\)\$(?!\$)((?:\\\$|[^$\n])+?)(?<!\\)\$/g)) {
    if (INLINE_BLOCK_ENV_RE.test(match[1] ?? "")) return true;
  }
  return false;
}

function extractHeadings(textWithoutFences: string): string[] {
  const headings: string[] = [];
  for (const line of textWithoutFences.split("\n")) {
    const match = /^#{1,6}(?:\s+(.*?))?\s*$/.exec(line);
    if (match) headings.push((match[1] ?? "").replace(/\s*#+$/, "").trim());
  }
  return headings;
}

function extractCallouts(textWithoutFences: string): ParsedCallout[] {
  const lines = textWithoutFences.split(/\r?\n/);
  const callouts: ParsedCallout[] = [];
  let i = 0;
  while (i < lines.length) {
    const match = /^>\s*\[!([A-Za-z\u4e00-\u9fff]+)\](?:\s+(.*))?$/.exec(lines[i]!.trim());
    if (!match) {
      i += 1;
      continue;
    }
    const rawTag = match[1]!;
    const mapped = CALLOUT_TAG_MAP[rawTag.toLowerCase()] ?? CALLOUT_TAG_MAP[rawTag];
    const bodyLines: string[] = [];
    if (match[2]?.trim()) bodyLines.push(match[2].trim());
    i += 1;
    while (i < lines.length && /^>/.test(lines[i]!.trim())) {
      bodyLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
      i += 1;
    }
    if (mapped) {
      callouts.push({ tag: mapped, rawTag, body: bodyLines.join("\n").trim() });
    }
  }
  return callouts;
}

function analyzeGfmTables(textWithoutFences: string): { hasTable: boolean; dataRowCount: number } {
  const lines = textWithoutFences.split(/\r?\n/);
  let maxDataRows = 0;
  for (let i = 0; i + 2 < lines.length; i += 1) {
    const header = lines[i]!.trim();
    const delim = lines[i + 1]!.trim();
    if (!header.startsWith("|") || !delim.startsWith("|")) continue;
    const delimCells = delim.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    if (delimCells.length < 2 || !delimCells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
    let rows = 0;
    for (let j = i + 2; j < lines.length; j += 1) {
      const row = lines[j]!.trim();
      if (!row.startsWith("|")) break;
      rows += 1;
    }
    if (rows > maxDataRows) maxDataRows = rows;
  }
  return { hasTable: maxDataRows >= 1, dataRowCount: maxDataRows };
}

function detectFlowChain(textWithoutFences: string): boolean {
  for (const line of textWithoutFences.split(/\r?\n/)) {
    if (line.includes("$")) continue;
    const parts = line.split(FLOW_ARROW_RE).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 3 && parts.length <= 8 && parts.every((p) => p.length <= 36)) {
      return true;
    }
  }
  return false;
}

function extractMathFingerprints(textWithoutCode: string): string[] {
  const prints = new Set<string>();
  for (const match of textWithoutCode.matchAll(/\$\$([\s\S]*?)\$\$|(?<!\\)\$(?!\$)((?:\\\$|[^$\n])+?)(?<!\\)\$/g)) {
    const body = (match[1] ?? match[2] ?? "").replace(/\s+/g, "").trim();
    if (body.length >= 3 && body.length <= 120) prints.add(body);
    if (prints.size >= 12) break;
  }
  if (prints.size < 12) {
    for (const match of textWithoutCode.matchAll(/(?<![a-zA-Z0-9_\\])([a-zA-Z])\s*=\s*([+-]?\d+(?:\.\d+|\/\d+)?)(?![\d.])/g)) {
      const body = `${match[1]}=${match[2]}`;
      prints.add(body);
      if (prints.size >= 12) break;
    }
  }
  return [...prints];
}

function extractCitations(textWithoutCode: string): string[] {
  const cites = new Set<string>();
  for (const match of textWithoutCode.matchAll(/(?<!\w)\[(\d{1,2})\]/g)) {
    cites.add(match[0]);
  }
  return [...cites];
}

function extractFirstParagraph(text: string): string {
  const parts = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return parts[0] ?? "";
}

/**
 * Unified <5ms Markdown AST parser shared by runtime compliance gate and offline eval.
 * Strips in strict order: codeFences -> inlineCodes -> math -> HTML check (prevents C++ `vector<int>` false positives).
 */
export function parseExplanationAst(markdown: string): ParsedExplanationAst {
  const withoutCodeFences = stripCodeFences(markdown);
  const withoutInlineCode = stripInlineCode(withoutCodeFences);
  const plainProse = stripPairedMath(withoutInlineCode);
  const headings = extractHeadings(withoutCodeFences);
  const callouts = extractCallouts(withoutCodeFences);
  const tableInfo = analyzeGfmTables(withoutCodeFences);
  const sceneInfo = inspectSceneBlocks(markdown);
  const hasClosedFlowOrBars = /```(?:jingwei-flow|jingwei-bars)[^\n]*\r?\n[\s\S]+?```/i.test(markdown);
  const hasJingweiBlock = sceneInfo.validSceneCount > 0 || hasClosedFlowOrBars;
  const hasFlowChain = hasJingweiBlock || detectFlowChain(withoutCodeFences);
  const decorativeEmojis = findDecorativeEmojis(markdown);

  const numberedMatches = withoutCodeFences.match(/^\s*\d+[.、)]\s+/gm) ?? [];
  const numberedStepCount = numberedMatches.length;
  const hasNumberedSteps = numberedStepCount >= 2;

  const hasNumericExample =
    callouts.some((c) => c.tag === "example") ||
    /(?:例如|比如|举个?例|代入|取\s*[a-zA-Z]\s*=\s*-?\d|设\s*[a-zA-Z]\s*=\s*-?\d|\(\s*-?\d+\s*,\s*-?\d+\s*\)|n\s*=\s*\d|for example|e\.g\.)/i.test(withoutCodeFences);

  // CRITICAL: scan HTML tags AFTER stripping inline code so `vector<int>` / `<stdio.h>` never false-positive!
  const rawHtml = HTML_TAG_RE.test(withoutInlineCode);
  const unbalancedMath = hasUnbalancedMath(withoutCodeFences);
  const inlineBlockMath = hasInlineBlockMath(withoutInlineCode);
  const nakedLatex = NAKED_LATEX_RE.test(plainProse);

  const lower = withoutInlineCode.toLowerCase();
  const slopPhrases = EXPRESSION_SLOP_PHRASES.filter((phrase) =>
    /^[ -~]+$/.test(phrase) ? lower.includes(phrase.toLowerCase()) : withoutInlineCode.includes(phrase),
  );
  const emptyHeadings = headings
    .map((h) => h.replace(/[：:]+$/, "").trim())
    .filter((h) => h.length > 0 && EXPRESSION_EMPTY_HEADINGS.has(h));
  const jargonLeaks = [...new Set(withoutInlineCode.match(EXPRESSION_SYSTEM_JARGON_RE) ?? [])];

  return {
    withoutCodeFences,
    withoutInlineCode,
    plainProse,
    headings,
    callouts,
    hasGfmTable: tableInfo.hasTable,
    tableDataRowCount: tableInfo.dataRowCount,
    hasFlowChain,
    hasJingweiBlock,
    hasNumberedSteps,
    numberedStepCount,
    hasNumericExample,
    firstParagraph: extractFirstParagraph(markdown),
    first120Chars: markdown.replace(/^>\s*\[![^\]]+\]\s*/m, "").trim().slice(0, 120),
    rawHtml,
    unbalancedMath,
    nakedLatex,
    inlineBlockMath,
    slopPhrases,
    emptyHeadings,
    jargonLeaks,
    decorativeEmojis,
    preservedCitations: extractCitations(withoutInlineCode),
    protectedMathFingerprints: extractMathFingerprints(withoutInlineCode),
    charCount: markdown.replace(/\s/g, "").length,
  };
}

function checkFormPresent(
  form: ExplanationForm,
  ast: ParsedExplanationAst,
  raw: string,
): boolean {
  switch (form) {
    case "analogy":
      return ast.callouts.some((c) => c.tag === "analogy" || c.tag === "intuition") || ANALOGY_CUE_RE.test(ast.plainProse);
    case "comparison_table":
      return ast.hasGfmTable && ast.tableDataRowCount >= 2;
    case "flow_diagram":
      // Requested diagram/animation strictly requires a closed, schema-valid visual block,
      // never a bare 1-line arrow chain or an unclosed/malformed fence.
      return ast.hasJingweiBlock;
    case "state_trace":
      return (
        ast.hasJingweiBlock ||
        (ast.hasGfmTable && ast.tableDataRowCount >= 2) ||
        /```(?:text|diagram|ascii)?[\s\S]*?(?:->|→|\|[\s\S]*?\|)[\s\S]*?```/i.test(raw)
      );
    case "tiny_example":
      return ast.hasNumericExample && /\d/.test(ast.withoutCodeFences);
    case "symbol_translation":
      return (ast.hasGfmTable && ast.tableDataRowCount >= 2) || ast.callouts.some((c) => c.tag === "translation");
    case "pitfall_card":
      return ast.callouts.some((c) => c.tag === "pitfall") || PITFALL_CUE_RE.test(ast.plainProse);
    case "feynman_check":
      return ast.callouts.some((c) => c.tag === "check") || /(?:自查|试着回答|检验一下|考考自己)[：:]/.test(ast.plainProse);
  }
}

function hasFormulaFirstViolation(ast: ParsedExplanationAst): boolean {
  const firstPara = ast.firstParagraph
    .replace(/^>\s*\[![^\]]+\][ \t]*(?:\r?\n)?/, "")
    .replace(/^>\s?/gm, "")
    .trim();
  if (!firstPara) return false;
  if (/\$\$[\s\S]+?\$\$/.test(firstPara)) return true;
  // Allow short single symbols like $x$, $n=2$, $f(x)$; flag dense/complex formulas in opening paragraph before plain intuition.
  const firstComplexIdx = firstPara.search(/(?<!\\)\$(?!\$)(?:[^$\n]{15,}|[^$\n]*\\(?:frac|int|iint|iiint|oint|sum|lim|partial|nabla|prod|sqrt)[^$\n]*)(?<!\\)\$/);
  if (firstComplexIdx < 0) return false;
  const plainBeforeFormula = firstPara.slice(0, firstComplexIdx).replace(/\s+/g, "");
  return plainBeforeFormula.length < 24;
}

function computeEnglishWordRatio(plainProse: string): number {
  const stripped = plainProse.replace(STEM_ACRONYM_WHITELIST_RE, " ");
  const cjkChars = (stripped.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const enWords = (stripped.match(/\b[a-zA-Z]{3,}\b/g) ?? []).length;
  const total = cjkChars + enWords;
  if (total < 8) return 0;
  return enWords / total;
}

function hasWallOfText(textWithoutFences: string): boolean {
  const paragraphs = textWithoutFences.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return paragraphs.some((p) => {
    if (p.startsWith("|") || p.startsWith(">") || p.startsWith("#")) return false;
    return p.replace(/\s/g, "").length > 260 && !/\n\s*(?:[-*]|\d+[.)、])\s+/.test(p);
  });
}

const NEGATED_ANTI_SPOILER_RE =
  /(?:先)?不(?:直接|会|要)?(?:告诉|揭晓|泄露|给出|透露)(?:你)?(?:最终)?(?:数值)?答案/g;

function normalizeSpoilerText(raw: string): string {
  return raw
    .replace(NEGATED_ANTI_SPOILER_RE, "")
    .replace(/\\boxed\{([^}]*)\}/g, " $1 ")
    .replace(/\\text\{([^}]*)\}/g, " $1 ")
    .replace(/\*\*|__|`/g, "")
    .replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]/g, " ")
    .replace(/[ \t]+/g, " ");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const HINT_CONCLUSION_SPOILER_RE =
  /(?:(?:所以|因此|故|从而|由此可得|综上|得出|解得|算得|求得|即|结果为|答案为|答案是|最终结果(?:是|为)?|最终答案(?:是|为)?)[，,:\s]*(?:选\s*[A-D]\b|(?:正确)?选项(?:是|为)?\s*[A-D]\b|[a-zA-Z]\s*=\s*-?\d+(?:\.\d+|\/\d+)?(?![\d.])|-?\d+(?:\.\d+|\/\d+)?(?![\d.])\s*(?:[。！!]|$))|(?:正确)?选项(?:是|为)\s*[A-D]\b)/i;

function hasSpoilerLeak(
  markdown: string,
  mode: TutorMode,
  contract: CompiledExplanationContract,
): boolean {
  if (mode !== "hint" && !contract.spoilerForbiddenTokens?.length) return false;
  // Strip negated anti-spoiler meta-phrases and normalize Markdown/LaTeX delimiters first.
  const normProse = normalizeSpoilerText(markdown);
  if (
    mode === "hint" &&
    (HINT_SPOILER_MARKERS.some((marker) => normProse.toLowerCase().includes(marker.toLowerCase())) ||
      HINT_CONCLUSION_SPOILER_RE.test(normProse))
  ) {
    return true;
  }
  if (contract.spoilerForbiddenTokens?.length) {
    const normCompact = normProse.replace(/\s+/g, "").toLowerCase();
    for (const token of contract.spoilerForbiddenTokens) {
      const clean = token
        .replace(/\\boxed\{([^}]*)\}/g, "$1")
        .replace(/\\text\{([^}]*)\}/g, "$1")
        .replace(/\*\*|__|`|\\\(|\)|\\\[|\\\]|\$|\s+/g, "")
        .toLowerCase();
      if (clean.length >= 2) {
        if (normCompact.includes(clean)) return true;
      } else if (clean.length === 1) {
        const singleCharLeakRe = new RegExp(
          `(?:结果|答案|等于|为|是|选|解得|算得|求得|得出|即|=)[，,:\\s]*${escapeRegExp(clean)}(?![0-9a-zA-Z.])`,
          "i",
        );
        if (singleCharLeakRe.test(normProse)) return true;
      }
    }
  }
  return false;
}

const FORMAL_PREFIX_RE =
  /^\s*(?:>\s*)?(?:\*\*|【)?(?:定理|定义|引理|推论|命题|性质|充要条件|考纲定义|标准定义|证明前提|注|Theorem|Definition|Lemma|Corollary|Proposition)[：:\s】*]/i;

const FORMAL_COND_RE =
  /(?:设|若|假定|给定|当且仅当)[\s\S]{4,}(?:则|那么|必有|存在|成立|满足|收敛|发散|可导|可微|连续|可积|充要条件|充分条件|必要条件)/;

const STEM_TERM_ANCHOR_RE =
  /(?:闭区间|开区间|连续函数|可导|可微|充要条件|缺页中断|页表|主存|外存|进程调度|拥塞窗口|三路握手|时间复杂度|空间复杂度|拉格朗日|洛必达|泰勒|格林公式|斯托克斯|高斯公式|Belady|TLB|LRU|FIFO)/g;

const COLLOQUIAL_CUE_RE = /(?:你看|咱们|其实|简单说|画出来|想象|就像|好比|换句话说)/;

/** Protects formal theorems, definitions & math-dense derivations from prose-rhythm false positives. */
function isFormalOrDerivationSentence(rawSentence: string): boolean {
  const trimmed = rawSentence.trim();
  if (!trimmed || trimmed.startsWith("|") || trimmed.startsWith("#")) return true;
  if (FORMAL_PREFIX_RE.test(trimmed) || FORMAL_COND_RE.test(trimmed)) return true;
  const mathTokens = trimmed.match(/(?<!\\)\$(?!\$)(?:\\\$|[^$\n])+?(?<!\\)\$/g) ?? [];
  const mathChars = mathTokens.reduce((sum, tok) => sum + tok.length, 0);
  const stripped = trimmed.replace(/(?<!\\)\$(?!\$)(?:\\\$|[^$\n])+?(?<!\\)\$/g, "").replace(/`[^`\n]+`/g, "");
  const pureCjk = (stripped.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (mathTokens.length >= 3) return true;
  if (trimmed.length > 0 && mathChars / trimmed.length > 0.35 && pureCjk <= 36) return true;
  const termHits = trimmed.match(STEM_TERM_ANCHOR_RE) ?? [];
  if (termHits.length >= 2 && !COLLOQUIAL_CUE_RE.test(trimmed)) return true;
  return false;
}

function inspectEffortlessProseRhythm(textWithoutFences: string): {
  severeDenseCount: number;
  lightCompressedCount: number;
  paragraphWallCount: number;
} {
  let severeDenseCount = 0;
  let lightCompressedCount = 0;
  let paragraphWallCount = 0;
  const blocks = textWithoutFences
    .replace(/\$\$[\s\S]*?\$\$/g, "\n\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  for (const block of blocks) {
    if (block.startsWith("|") || block.startsWith("#")) continue;
    const cleanedBlock = block.replace(/^>\s*\[![^\]]+\][ \t]*(?:\r?\n)?/, "").replace(/^>\s?/gm, "").trim();
    if (!cleanedBlock) continue;
    const sentences = cleanedBlock
      .split(/[。！？!?]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const nonFormal = sentences.filter((s) => !isFormalOrDerivationSentence(s));
    const blockCjk = (cleanedBlock.replace(/(?<!\\)\$(?!\$)(?:\\\$|[^$\n])+?(?<!\\)\$/g, "").match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (nonFormal.length > 4 && blockCjk > 160 && !/^\s*(?:[-*]|\d+[.)、])\s+/m.test(cleanedBlock)) {
      paragraphWallCount += 1;
    }
    for (const s of nonFormal) {
      const noInline = s.replace(/(?<!\\)\$(?!\$)(?:\\\$|[^$\n])+?(?<!\\)\$/g, "").replace(/`[^`\n]+`/g, "");
      const cjk = (noInline.match(/[\u4e00-\u9fff]/g) ?? []).length;
      const pauses = (noInline.match(/[，,;；]/g) ?? []).length;
      if (cjk > 48 || (pauses >= 4 && cjk > 40)) {
        severeDenseCount += 1;
      } else if (
        (cjk >= 43 && cjk <= 48) ||
        EXPRESSION_NOMINALIZATION_RE.test(noInline) ||
        EXPRESSION_DE_CHAIN_RE.test(noInline)
      ) {
        EXPRESSION_NOMINALIZATION_RE.lastIndex = 0;
        EXPRESSION_DE_CHAIN_RE.lastIndex = 0;
        lightCompressedCount += 1;
      }
    }
  }
  return { severeDenseCount, lightCompressedCount, paragraphWallCount };
}

function inspectSceneBlocks(markdown: string): {
  unsafeScene: boolean;
  captionOverflow: boolean;
  validSceneCount: number;
} {
  let unsafeScene = false;
  let captionOverflow = false;
  let validSceneCount = 0;
  const openCount = (markdown.match(/```jingwei-scene\b/gi) ?? []).length;
  const closedMatches = [...markdown.matchAll(/```jingwei-scene[^\n]*\r?\n([\s\S]*?)```/gi)];
  if (closedMatches.length < openCount) {
    unsafeScene = true;
  }
  for (const match of closedMatches) {
    const raw = (match[1] ?? "").trim();
    if (!raw || /<\/?script|javascript:/i.test(raw)) {
      unsafeScene = true;
      continue;
    }
    // Validate with the exact same shared Zod schema used by the frontend JingweiScenePlayer
    const validated = parseJingweiSceneContract(raw);
    if (!validated) {
      unsafeScene = true;
      continue;
    }
    validSceneCount += 1;
    try {
      const rawObj = JSON.parse(raw) as { steps?: Array<{ caption?: unknown }>; captions?: Record<string, unknown> };
      for (const step of rawObj.steps ?? []) {
        if (typeof step?.caption === "string" && step.caption.trim().length > 38) captionOverflow = true;
      }
      if (rawObj.captions && typeof rawObj.captions === "object") {
        for (const val of Object.values(rawObj.captions)) {
          if (typeof val === "string" && val.trim().length > 38) captionOverflow = true;
        }
      }
    } catch {
      unsafeScene = true;
    }
  }
  return { unsafeScene, captionOverflow, validSceneCount };
}

/**
 * Runtime <5ms deterministic compliance + expression craft verifier.
 * Produces exact adherenceScore (0-100), expressionScore (0-100), mustRepair,
 * and partitions violations into hardViolations vs additiveMissingSlots (for 0-CLS stream append).
 */
export function verifyExplanationCompliance(
  markdown: string,
  contract: CompiledExplanationContract,
  context: { mode: TutorMode; category?: ExplanationQuestionCategory; unsupportedClaim?: string },
): ComplianceVerdict {
  const ast = parseExplanationAst(markdown);
  const violations: ComplianceViolation[] = [];
  if (context.unsupportedClaim && markdown.includes(context.unsupportedClaim)) {
    violations.push({ code: "unsupported_reasoning", severity: "hard_locked", repairKind: "full_rewrite",
      message: "关键理由不能由给定条件推出，请重新核对。" });
  }
  if (contract.maxSentences) {
    const prose = ast.withoutCodeFences.replace(/\${1,2}[^$]+\${1,2}/g, "式");
    const sentences = prose.split(/[。！？!?]+|(?<!\d)\.(?=\s|$)|\.(?!\d)(?=\s|$)/u).filter(s => /[\p{L}\p{N}]/u.test(s));
    if (sentences.length > contract.maxSentences) {
      violations.push({ code: "violated:sentence_limit", severity: "hard_locked", repairKind: "full_rewrite",
        message: "本轮最多" + contract.maxSentences + "句，合并必要步骤并去掉额外展开。" });
    }
  }

  // 1. P0 Invariant Redlines
  if (ast.decorativeEmojis.length > 0) {
    violations.push({
      code: "p0_zero_emoji",
      severity: "p0_redline",
      message: `包含禁止的装饰性表情包（${ast.decorativeEmojis.slice(0, 4).join(" ")}）`,
      repairKind: "full_rewrite",
    });
  }
  const spoilerLeaked = hasSpoilerLeak(markdown, context.mode, contract);
  if (spoilerLeaked) {
    violations.push({
      code: "p0_spoiler_leak",
      severity: "p0_redline",
      message: "hint 模式泄露了最终答案或禁止剧透项",
      repairKind: "full_rewrite",
    });
  }
  if (ast.rawHtml) {
    violations.push({
      code: "p0_raw_html",
      severity: "p0_redline",
      message: "输出包含禁止的裸 HTML 标签",
      repairKind: "full_rewrite",
    });
  }
  if (ast.jargonLeaks.length > 0) {
    violations.push({
      code: "p0_system_jargon",
      severity: "p0_redline",
      message: `泄露了内部系统字段：${ast.jargonLeaks.join(", ")}`,
      repairKind: "full_rewrite",
    });
  }

  // 2. Must-include explanation forms
  for (const form of contract.mustForms) {
    const isHard = contract.hardLockedForms.includes(form);
    if (!checkFormPresent(form, ast, markdown)) {
      violations.push({
        code: `missing_form:${form}`,
        severity: isHard ? "hard_locked" : "soft_preference",
        message: `缺少学习者要求的讲解形式：${form}`,
        repairKind: "append_slot",
        missingForm: form,
      });
    }
  }

  // 3. Must-not forbidden rules
  const checkNegative = (code: NegativeRuleCode) => {
    const isHard = contract.hardLockedForbidden.includes(code);
    const sev = isHard ? ("hard_locked" as const) : ("soft_preference" as const);
    switch (code) {
      case "no_formula_first":
        if (hasFormulaFirstViolation(ast)) {
          violations.push({
            code: "violated:no_formula_first",
            severity: sev,
            message: "前 120 字内出现前置公式墙，违背「禁前置公式」规则",
            repairKind: "full_rewrite",
          });
        }
        break;
      case "no_rhetorical_questions": {
        const nonCheckProse = ast.plainProse.replace(/>[\s\S]*?(?:\n\n|$)/g, " ");
        if (RHETORICAL_QUESTION_RE.test(nonCheckProse) || /[？?]\s*$/.test(nonCheckProse.trim())) {
          violations.push({
            code: "violated:no_rhetorical_questions",
            severity: sev,
            message: "包含反问句或末尾追问，违背「禁反问句」规则",
            repairKind: "full_rewrite",
          });
        }
        break;
      }
      case "no_pure_english":
        if (computeEnglishWordRatio(ast.plainProse) > 0.45) {
          violations.push({
            code: "violated:no_pure_english",
            severity: sev,
            message: "英文正文占比过高，违背「禁纯英文讲解」规则",
            repairKind: "full_rewrite",
          });
        }
        break;
      case "no_wall_of_text":
        if (hasWallOfText(ast.withoutCodeFences)) {
          violations.push({
            code: "violated:no_wall_of_text",
            severity: sev,
            message: "存在超长无分段文字墙，违背「禁大段文字墙」规则",
            repairKind: "full_rewrite",
          });
        }
        break;
      case "no_skip_steps":
        // A numbered list can still explicitly omit the argument the learner asked for.
        if (
          context.mode !== "hint" &&
          (/(?:过程从略|不再赘述|略去(?:推导|步骤))/.test(ast.plainProse)
            || (!ast.hasNumberedSteps && (ast.charCount > 80 || /(?:同理可得|显然可得|直接可得)/.test(ast.plainProse))))
        ) {
          violations.push({
            code: "violated:no_skip_steps",
            severity: sev,
            message: "缺少清晰的编号步骤推导或存在跳步表述，违背「禁跳步推导」规则",
            repairKind: "full_rewrite",
          });
        }
        break;
      case "no_jargon_without_plain":
        if (ast.slopPhrases.length > 0) {
          violations.push({
            code: "violated:no_jargon_without_plain",
            severity: sev,
            message: "出现教科书套话或未翻译术语墙",
            repairKind: "full_rewrite",
          });
        }
        break;
      case "no_sycophancy_fluff":
        if (ast.slopPhrases.length > 0) {
          violations.push({
            code: "violated:no_sycophancy_fluff",
            severity: sev,
            message: `出现禁止的套话/寒暄：${ast.slopPhrases.join("、")}`,
            repairKind: "full_rewrite",
          });
        }
        break;
    }
  };
  for (const code of contract.mustNotCodes) checkNegative(code);

  // 4. Language & density & heading compliance
  // Note: explicit Chinese lock adds `no_pure_english` in compiler; implicit default `zh-CN`
  // must NOT trigger spurious rewrites on English queries/answers.
  const enRatio = computeEnglishWordRatio(ast.plainProse);
  if (contract.language === "en" && enRatio < 0.55 && ast.charCount > 30) {
    violations.push({
      code: "violated:language_en",
      severity: "hard_locked",
      message: "学习者要求英文讲解，但中文占比过高",
      repairKind: "full_rewrite",
    });
  }

  if (contract.density === "concise" && ast.charCount > Math.round(contract.maxCharBudget * 1.2)) {
    violations.push({
      code: "violated:density_concise",
      severity: "hard_locked",
      message: `篇幅超出简洁模式预算（${ast.charCount} > ${contract.maxCharBudget} 字）`,
      repairKind: "full_rewrite",
    });
  }

  if (!contract.allowHeadings && ast.headings.length > 0) {
    violations.push({
      code: "violated:no_headings",
      severity: context.mode === "hint" ? "hard_locked" : "soft_preference",
      message: "当前模式或偏好禁止使用 Markdown 小标题",
      repairKind: "full_rewrite",
    });
  }

  // 5. Expression craft checks
  if (ast.unbalancedMath) {
    violations.push({
      code: "craft:unbalanced_math",
      severity: "expression_craft",
      message: "LaTeX 公式定界符未闭合",
      repairKind: "full_rewrite",
    });
  }
  if (ast.nakedLatex) {
    violations.push({
      code: "craft:naked_latex",
      severity: "expression_craft",
      message: "存在未用 $ 包裹的裸 LaTeX 命令",
      repairKind: "full_rewrite",
    });
  }
  if (ast.inlineBlockMath) {
    violations.push({
      code: "craft:inline_block_math",
      severity: "expression_craft",
      message: "行内 $...$ 中塞入了多行/矩阵环境，应改为 $$...$$",
      repairKind: "full_rewrite",
    });
  }
  if (ast.slopPhrases.length > 0 && !violations.some((v) => v.code === "violated:no_sycophancy_fluff")) {
    violations.push({
      code: "craft:ai_slop",
      severity: "expression_craft",
      message: `包含空洞套话：${ast.slopPhrases.join("、")}`,
      repairKind: "full_rewrite",
    });
  }
  if (ast.emptyHeadings.length > 0) {
    violations.push({
      code: "craft:empty_heading",
      severity: "expression_craft",
      message: `包含空洞无判断小标题：${ast.emptyHeadings.join("、")}`,
      repairKind: "full_rewrite",
    });
  }
  if (ast.callouts.length > contract.maxCallouts) {
    violations.push({
      code: "craft:callout_overload",
      severity: "expression_craft",
      message: `Callout 卡片过多（${ast.callouts.length} > ${contract.maxCallouts}），避免卡片堆砌`,
      repairKind: "full_rewrite",
    });
  }

  const sceneCheck = inspectSceneBlocks(markdown);
  if (sceneCheck.unsafeScene) {
    violations.push({
      code: "p0_unsafe_scene_dsl",
      severity: "p0_redline",
      message: "jingwei-scene 图解块 JSON 格式非法或包含不安全内容",
      repairKind: "full_rewrite",
    });
  }
  if (sceneCheck.captionOverflow) {
    violations.push({
      code: "craft:scene_caption_overflow",
      severity: "expression_craft",
      message: "轻动画单步解说超过 38 字，应压缩为 1 句轻松白板短句",
      repairKind: "full_rewrite",
    });
  }

  if (contract.density !== "concise") {
    const rhythm = inspectEffortlessProseRhythm(ast.withoutCodeFences);
    if (rhythm.severeDenseCount > 0) {
      violations.push({
        code: "craft:high_density_sentence",
        severity: "expression_craft",
        message: "存在过度压缩的超长直觉句（>42字），应拆成单句单意象的白板短句",
        repairKind: "full_rewrite",
      });
    }
    if (rhythm.paragraphWallCount > 0) {
      violations.push({
        code: "craft:paragraph_wall",
        severity: "expression_craft",
        message: "存在超过 3 句且超 110 字的密集直觉段，应增加分段留白",
        repairKind: "full_rewrite",
      });
    }
    if (rhythm.lightCompressedCount >= 2) {
      violations.push({
        code: "craft:compressed_clause",
        severity: "expression_craft",
        message: "多处出现“进行……操作”抽象名词化或连续双“的”字长定语，应改用具体动词",
        repairKind: "full_rewrite",
      });
    }
  }

  // Score calculation
  let adherencePenalty = 0;
  let expressionPenalty = 0;
  for (const v of violations) {
    if (v.severity === "p0_redline") {
      adherencePenalty += 40;
      expressionPenalty += 30;
    } else if (v.severity === "hard_locked") {
      adherencePenalty += 25;
      expressionPenalty += 10;
    } else if (v.severity === "soft_preference") {
      adherencePenalty += 10;
      expressionPenalty += 5;
    } else {
      expressionPenalty += 12;
    }
  }

  const adherenceScore = Math.max(0, 100 - adherencePenalty);
  const expressionScore = Math.max(0, 100 - expressionPenalty);

  const hardViolations = violations.filter(
    (v) => v.severity === "p0_redline" || v.severity === "hard_locked",
  );
  const additiveMissingSlots = violations
    .filter((v) => v.repairKind === "append_slot" && v.missingForm)
    .map((v) => v.missingForm!);

  const SOFT_OBSERVE_CRAFT_CODES = new Set([
    "craft:high_density_sentence",
    "craft:paragraph_wall",
    "craft:compressed_clause",
    "craft:scene_caption_overflow",
  ]);
  const hasHardCraftDefect = violations.some(
    (v) => v.severity === "expression_craft" && !SOFT_OBSERVE_CRAFT_CODES.has(v.code),
  );

  // Soft prose-rhythm warnings stay scored in expressionScore for telemetry,
  // but only P0 redlines, preference/form violations, or hard format defects trigger 1-shot repair.
  const mustRepair =
    spoilerLeaked ||
    hardViolations.length > 0 ||
    adherenceScore < 99 ||
    hasHardCraftDefect;

  return {
    adherenceScore,
    expressionScore,
    mustRepair,
    spoilerLeaked,
    violations,
    hardViolations,
    additiveMissingSlots,
    preservedCitations: ast.preservedCitations,
    protectedMathFingerprints: ast.protectedMathFingerprints,
    ast,
  };
}
