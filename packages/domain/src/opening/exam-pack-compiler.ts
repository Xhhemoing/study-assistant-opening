/**
 * Wave 3A — Pure Universal Exam-Pack Auto-Compiler (Arbitrary Kaoyan Math / CS 408 Text -> Sealed Pack)
 *
 * Strictly pure domain module (zero I/O, zero ambient clock, zero `node:*`):
 *   1. Deterministic split & 3-pass physical answer/solution spoiler sealing (tail key, block/inline spoilers, MCQ blank scrub)
 *   2. Honest 3-tier verifiability classification (`step_verifiable` / `final_only` / `unverified_refused`)
 *   3. Produces sanitized `CompiledExamPack` + separate `sealedVault` (never embedded in client prompt fields)
 */

import {
  buildMaterialCoverageManifest,
  classifyStudyMaterialTemplate,
  matchMath1AtomsFromText,
  type MaterialAdaptationDecision,
  type MaterialCoverageCapability,
  type MaterialCoverageItem,
} from "./adaptive-template-engine";
import { normalizeCaseAwareMathTarget } from "./study-packs/engine";
import { classifyForm, formVariants, matchExamExercise, selectExamVariants, type ExamVariant } from "./exam-pack-variants";
import { evaluateMathExpression, hasAmbiguousNumberJoin, isReadableMathTarget } from "./math1-exam-verifier";
import { structuredExamAnswer, type ExamField } from "./exam-pack-structured";

export type CompiledExamOracleFamily =
  | "math_mv"
  | "lhopital"
  | "substitution"
  | "improper"
  | "page_bits"
  | "stack_seq"
  | "list_unlink"
  | "pv";

export type PublicCompiledExamItem = Readonly<{
  id: string;
  label: string;
  /** Physically scrubbed of all inline/trailing answer, solution, and filled MCQ option leaks. */
  prompt: string;
  subject: "math1" | "cs408" | "general";
  options?: readonly Readonly<{ id: "A" | "B" | "C" | "D"; text: string }>[];
  interactionKind: "mcq" | "free_expr" | "step_slots" | "self_check";
  fields?: readonly ExamField[];
  freeProof?: true;
  capability: MaterialCoverageCapability;
  verifierTier: "V1_SYMPY_NUMERIC" | "V2_BLIND_SOLVE_RUBRIC" | "V3_SELF_CHECK";
  oracleFamily: CompiledExamOracleFamily | null;
  matchedAtomIds: readonly string[];
  hasSealedSpoiler: boolean;
  engineLabelZh: string;
  reasonZh: string;
  variantStatus?: "ready" | "conflict" | "limited";
  practiceFocus?: "motion" | "cramer" | "volume" | "rowOps" | "form";
  changedCondition?: true;
}>;

export type SealedSpoilerEntry = Readonly<{
  /** Older saved packs predate the per-item grading mode. */
  capability?: MaterialCoverageCapability;
  rawSpoiler: string;
  structuredPrompt?: string;
  proofPrompt?: string;
  choiceOption: "A" | "B" | "C" | "D" | null;
  acceptedExprs: readonly string[];
  variants?: readonly [ExamVariant, ExamVariant];
  check?: ExamVariant["check"];
  transferKey?: string;
  explanation?: string;
  numericTarget?: "value" | "x";
  practiceFocus?: PublicCompiledExamItem["practiceFocus"];
}>;

export type CompiledExamPack = Readonly<{
  packId: string;
  title: string;
  adaptation: MaterialAdaptationDecision;
  items: readonly PublicCompiledExamItem[];
}>;

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const EXPLICIT_TAIL_ANSWER_KEY_RE =
  /(?:^|\n)\s*(?:#{1,4}\s*)?(?:参考答案(?:及解析)?|标准答案|Answer\s+Key|Answers?\s+and\s+Solutions?)\s*[:：]?\s*(?:\n|$)([\s\S]*)$/i;
const SOLUTIONS_SECTION_HEADER_RE =
  /(?:^|\n)\s*(?:#{1,4}\s*)?(?:Solutions?|解答|解析)\s*[:：]?\s*(?:\n|$)/gi;
const MAX_FREE_TEXT_QUESTIONS = 12;
const PROBLEM_SPLIT_RE =
  /(?:^|\n)\s*((?:#{1,4}\s*)?(?:\*{1,2})?(?:(?:Problem|Question|Exercise|Example)\s*\d+|Q\d+\s*[:.、．)）]|题\s*\d+\s*[:：]|第[一二三四五六七八九十百\d]+[题道]|例(?:题)?\s*\d+|练习\s*\d+|\d+\s*[.、．)）](?!\d)|【\d+】))/gi;
const SUBSEQUENT_NAMED_PROBLEM_RE =
  /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*{1,2})?(?:(?:Problem|Question|Exercise|Example)\s*\d+|Q\d+\s*[:.、．)）]|题\s*\d+\s*[:：]|第[一二三四五六七八九十百\d]+[题道]|例(?:题)?\s*\d+|练习\s*\d+|【\d+】)/i;
const BLOCK_SPOILER_RE =
  /(?:(?:^(?!解方程)|\n)\s*\*{0,2}(?:【?(?:参考|标准)?(?:答案|解析|解答|详解|证明(?:过程)?)】?|(?:Official\s+|Reference\s+|Model\s+)?(?:Answer|Solution|Proof(?:\s*Sketch)?)|解|证)\*{0,2}\s*[:：.]?\*{0,2}\s*(?=\S|\n)|【(?:参考|标准)?(?:答案|解析|解答|详解|Answer|Solution)】\s*[:：]?\s*)([\s\S]*)$/i;
const INLINE_SPOILER_HEAD_RE =
  /^\s*\*{0,2}(?:(?:参考|标准)?答案\*{0,2}\s*[:：]?\*{0,2}\s*|(?:Official\s+|Reference\s+|Model\s+)?Answer\*{0,2}(?:\s*[:：]\*{0,2}\s*|\s+))/i;
const SENTENCE_END_SPOILER_RE =
  /(?<=[.。！？!?；;])\s*\*{0,2}(?:【?(?:参考|标准)?(?:答案|解析|解答)】?|(?:Official\s+|Reference\s+|Model\s+)?(?:Answer|Solution))\*{0,2}\s*[:：]\*{0,2}\s*([\s\S]+)$/i;
const MCQ_FILLED_BLANK_RE =
  /(?<![A-Za-z0-9_\\])(?<!\b(?:det|rank|tr|trace|dim|ker|diag|adj|inv|sin|cos|tan|sec|csc|cot|ln|log|exp|sqrt|abs|lim|P|V|f|g|h|O)[ \t]+)([（(])\s*([A-D])\s*([)）])(?![ \t]*[=<>+\-*/^!])/g;
const PROOF_RE = /求证|证明|试证|推导|证得|证出|\b(?:prove|disprove|derive|justify|show\s+that|give\s+a\s+proof)\b/i;
const isOpenEnded = (prompt: string) => PROOF_RE.test(prompt) || /简述|论述|设计算法/.test(prompt);

// “证明” can introduce the actual claim, especially on a new line after the hypotheses.
function findSolutionBlock(text: string) {
  const block = BLOCK_SPOILER_RE.exec(text);
  if (!block || !/^\s*\*{0,2}证/.test(block[0])) return block;
  const before = text.slice(0, block.index);
  if (PROOF_RE.test(before) || (before && /^\s*\*{0,2}证(?:明(?:过程)?)?\*{0,2}[ \t]*(?:[:：.]|\n)/.test(block[0])
      && !/(?:^|[。；])\s*(?:已知|给定|假设|设|令)[^?？]*$/.test(before))) return block;
  const start = text.indexOf("证", block.index) + 1;
  const next = BLOCK_SPOILER_RE.exec(text.slice(start));
  if (next) next.index += start;
  return next;
}

// Rebuild the predicates from the sealed prompt and answer cell only. Neither the
// client's claimed capability nor numbers in an explanation determine correctness.
export function checkExamFields(prompt: string, spoiler: string, answer: string) {
  return structuredExamAnswer(prompt, spoiler.split("\n", 1)[0]!, isOpenEnded(prompt))?.check(answer);
}

export function proofGuideFields(entry: SealedSpoilerEntry) {
  if (!entry.structuredPrompt || !isOpenEnded(entry.structuredPrompt)) return;
  return structuredExamAnswer(entry.structuredPrompt, entry.rawSpoiler.split("\n", 1)[0]!, true)?.fields;
}

const OPEN_TO_CLOSE_BRACKET: Readonly<Record<string, string>> = {
  "(": ")",
  "（": "）",
  "【": "】",
  "[": "]",
};

function stripBalancedInlineSpoilers(input: string, spoilerParts: string[]): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    const expectedClose = OPEN_TO_CLOSE_BRACKET[ch];
    if (expectedClose) {
      const rest = input.slice(i + 1);
      const headMatch = INLINE_SPOILER_HEAD_RE.exec(rest);
      if (headMatch) {
        let j = i + 1 + headMatch[0].length;
        let matchedEnd = -1;
        if (ch === "(") {
          let parenDepth = 1;
          let unclosedSquare = 0;
          const lineEnd = input.indexOf("\n", j);
          const scanLimit = lineEnd === -1 ? input.length : lineEnd;
          while (j < scanLimit) {
            const c = input[j]!;
            if (c === "(") parenDepth += 1;
            else if (c === "[") unclosedSquare += 1;
            else if (c === "]") {
              if (unclosedSquare > 0) unclosedSquare -= 1;
              else if (parenDepth > 1) parenDepth -= 1;
            } else if (c === ")") {
              if (unclosedSquare > 0 && input.slice(j + 1, scanLimit).includes(")")) {
                unclosedSquare -= 1;
              } else {
                parenDepth -= 1;
                if (parenDepth === 0) {
                  matchedEnd = j;
                  break;
                }
              }
            }
            j += 1;
          }
        } else {
          let depth = 1;
          while (j < input.length) {
            const c = input[j]!;
            if (c === "\n") break;
            if (c === ch) depth += 1;
            else if (c === expectedClose) {
              depth -= 1;
              if (depth === 0) {
                matchedEnd = j;
                break;
              }
            }
            j += 1;
          }
        }
        if (matchedEnd !== -1) {
          const captured = input.slice(i + 1 + headMatch[0].length, matchedEnd).trim();
          if (captured) {
            spoilerParts.push(captured);
            i = matchedEnd + 1;
            continue;
          }
        }
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

const CN_DIGIT_MAP: Readonly<Record<string, number>> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function parseChineseOrArabicPositiveInt(token: string): number | null {
  if (/^\d+$/.test(token)) {
    const n = Number(token);
    return Number.isInteger(n) && n >= 1 ? n : null;
  }
  if (token === "十") return 10;
  if (token.length === 1 && CN_DIGIT_MAP[token]) return CN_DIGIT_MAP[token]!;
  if (token.length === 2 && token.startsWith("十") && CN_DIGIT_MAP[token[1]!]) return 10 + CN_DIGIT_MAP[token[1]!]!;
  if (token.length === 2 && token.endsWith("十") && CN_DIGIT_MAP[token[0]!]) return CN_DIGIT_MAP[token[0]!]! * 10;
  if (token.length === 3 && token[1] === "十" && CN_DIGIT_MAP[token[0]!] && CN_DIGIT_MAP[token[2]!]) {
    return CN_DIGIT_MAP[token[0]!]! * 10 + CN_DIGIT_MAP[token[2]!]!;
  }
  return null;
}

function extractExplicitProblemNumber(rawBlock: string): number | null {
  const head = rawBlock.replace(/^\s*(?:#{1,4}\s*)?(?:\*{1,2})?\s*/, "");
  const named = /^(?:Problem|Question|Exercise|Example|Q|例(?:题)?|练习|题(?=\s*\d+\s*[:：]))\s*(\d+)\b/i.exec(head);
  if (named) return Number(named[1]);
  const bracket = /^【(\d+)】/.exec(head);
  if (bracket) return Number(bracket[1]);
  const cn = /^第([一二三四五六七八九十\d]+)[题道]/.exec(head);
  if (cn) return parseChineseOrArabicPositiveInt(cn[1]!);
  const numDot = /^(\d+)\s*[.、．)）](?!\d)/.exec(head);
  if (numDot) return Number(numDot[1]);
  return null;
}

function collectProblemNumbersInText(text: string): Set<number> {
  const nums = new Set<number>();
  for (const m of text.matchAll(PROBLEM_SPLIT_RE)) {
    const idx = m.index ?? 0;
    const n = extractExplicitProblemNumber(text.slice(idx, idx + 32));
    if (n !== null) nums.add(n);
  }
  return nums;
}

function splitTailAnswerKey(normalizedInput: string): { bodyWithoutTail: string; tailKeyText: string } {
  const explicit = EXPLICIT_TAIL_ANSWER_KEY_RE.exec(normalizedInput);
  if (explicit) {
    return {
      bodyWithoutTail: normalizedInput.slice(0, explicit.index).trim(),
      tailKeyText: explicit[1]?.trim() ?? "",
    };
  }
  const sectionMatches = [...normalizedInput.matchAll(SOLUTIONS_SECTION_HEADER_RE)];
  for (let idx = sectionMatches.length - 1; idx >= 0; idx -= 1) {
    const m = sectionMatches[idx]!;
    const cutAt = m.index ?? 0;
    const before = normalizedInput.slice(0, cutAt).trim();
    const after = normalizedInput.slice(cutAt + m[0].length).trim();
    if (!before || !after || SUBSEQUENT_NAMED_PROBLEM_RE.test(after)) continue;
    const tailNums = [
      ...after.matchAll(/(?:^|\n)\s*(?:第)?(\d+)\s*(?:[题道]\s*[:：.、．)）]?|[.、．)）:：])\s*\S/g),
    ].map((x) => Number(x[1]));
    if (tailNums.length === 0) continue;
    const beforeNums = collectProblemNumbersInText(before);
    const matchesEarlierProblems = beforeNums.size > 0 && tailNums.every((n) => beforeNums.has(n));
    if (matchesEarlierProblems || (beforeNums.size === 0 && tailNums.length >= 2)) {
      return { bodyWithoutTail: before, tailKeyText: after };
    }
  }
  return { bodyWithoutTail: normalizedInput, tailKeyText: "" };
}

function parseMcqOptions(text: string): {
  options: ReadonlyArray<Readonly<{ id: "A" | "B" | "C" | "D"; text: string }>>;
  firstOptionIndex: number;
} | undefined {
  // Find labels before slicing. In “... eigenvalues of A. D. ...”, the A
  // belongs to option C and must not swallow the following option.
  const labels: { id: "A" | "B" | "C" | "D"; start: number; end: number }[] = [];
  for (const m of text.matchAll(/(?<!\S)(?<![（(]\s*)([A-D])\s*[.、．)）](?=\s*\S)/g)) {
    const id = m[1] as "A" | "B" | "C" | "D";
    if (id === "A" && labels.length === 1 && /(?:[?？]\s*|\n\s*|^\s*)$/.test(text.slice(labels[0]!.end, m.index))) labels.pop();
    if (id !== "ABCD"[labels.length]) continue;
    labels.push({ id, start: m.index, end: m.index + m[0].length });
  }
  if (labels.length < 2) return undefined;
  const options = labels.map(({ id, end }, i) => ({ id, text: text.slice(end, labels[i + 1]?.start).trim() }));
  return options.every(option => option.text) ? { options, firstOptionIndex: labels[0]!.start } : undefined;
}

const ALLOWED_CLOSED_LATEX_CMD_RE =
  /^\\(?:frac|dfrac|tfrac|sqrt|sin|cos|tan|sec|csc|cot|ln|log|exp|pi|cdot|times|div|left|right)$/i;

function isVerifiedClosedConstantExpr(raw: string): boolean {
  const t = raw.trim();
  if (!t) return false;
  if (/^0x[0-9a-f]+$/i.test(t)) return true;
  if (!/[0-9π]|\bpi\b/i.test(t)) return false;
  const latexCmds = t.match(/\\[A-Za-z]+/g) ?? [];
  if (latexCmds.some((cmd) => !ALLOWED_CLOSED_LATEX_CMD_RE.test(cmd))) return false;
  const stripped = t
    .replace(/\\[A-Za-z]+/g, " ")
    .replace(/\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|sqrt|abs|ln|log|exp|pi)\b/gi, " ");
  if (/[\p{L}]/u.test(stripped)) return false;
  return /^[0-9+\-*/^().\s{}[\]|−·×÷π]+$/u.test(stripped);
}

function isProseOrMultiChoiceTarget(raw: string): boolean {
  const t = raw.trim();
  if (/^[A-D](?:\s*[,，、/&]\s*[A-D])+$/i.test(t)) return true;
  if (/[.!?。！？]$/.test(t) && /[A-Za-z]{2,}/.test(t)) return true;
  const withoutMathCalls = t
    .replace(/\\[A-Za-z]+/g, "")
    .replace(/\b(?:sin|cos|tan|sec|csc|cot|sqrt|abs|ln|log|exp|det|tr|inv|lim|max|min|mod)(?=\s*[(0-9A-Za-z\\])/gi, "");
  return /[A-Za-z]{2,}\s+[A-Za-z0-9]/.test(withoutMathCalls);
}

function extractTargetFromSinglePart(
  part: string,
  fromDirectAnswerTag = false,
): { choiceOption: "A" | "B" | "C" | "D" | null; acceptedExprs: string[] } {
  const trimmed = part.trim().replace(/^\*{1,2}|\*{1,2}$/g, "").trim().replace(/。$/, "").trimEnd();
  if (!trimmed) return { choiceOption: null, acceptedExprs: [] };

  if (/^(?:(?:答案|选|Answer)\s*[:：]?\s*)?[A-D](?:\s*[,，、/&]\s*[A-D])+$/i.test(trimmed)) {
    return { choiceOption: null, acceptedExprs: [] };
  }

  const choiceMatch =
    trimmed.match(/(?:答案|选|Answer)\*{0,2}\s*[:：]?\s*([A-D])(?![A-Za-z0-9,，、/&])/i) ??
    trimmed.match(/^([A-D])$/);
  const choiceOption = choiceMatch ? (choiceMatch[1]!.toUpperCase() as "A" | "B" | "C" | "D") : null;

  const exprs = new Set<string>();
  const explicitAns = trimmed.match(
    /(?:答案|结果为|等于|Answer)\*{0,2}\s*[:：=]\*{0,2}\s*([+-]?(?:0x[0-9a-f]+|[^\n。；;]+))/i,
  );
  const hasExplicitTag = Boolean(explicitAns) || fromDirectAnswerTag;
  let candidate = (
    explicitAns?.[1]?.trim() ??
    (hasExplicitTag && trimmed.length <= 48 && !trimmed.includes("\n")
      ? trimmed
      : isVerifiedClosedConstantExpr(trimmed)
        ? trimmed
        : "")
  )
    .replace(/^\*{1,2}|\*{1,2}$/g, "")
    .trim();

  if (candidate && candidate.includes("=") && !/[<>!=]=/.test(candidate)) {
    const eqParts = candidate.split("=");
    if (eqParts.length === 2 && !/[,，;；]/.test(candidate)) {
      const lhs = eqParts[0]!.trim();
      const rhs = eqParts[1]!.trim();
      const lhsIsLabelOrConstantEval =
        isVerifiedClosedConstantExpr(lhs) ||
        /^(?:结果|原式|极限|值|ans(?:wer)?|result|value|lim(?:it)?)$/i.test(lhs);
      if (rhs && isVerifiedClosedConstantExpr(rhs) && lhsIsLabelOrConstantEval) {
        candidate = rhs;
      }
    }
  }

  if (candidate && !/^[A-D]$/.test(candidate) && !isProseOrMultiChoiceTarget(candidate)) {
    if (/^0x[0-9a-f]+$/i.test(candidate)) {
      exprs.add(candidate.toLowerCase());
    } else if (
      /^[+-]?\d+(?:\.\d+)?(?:\/\d+)?$/.test(candidate.replace(/\s+/g, "")) ||
      /[a-z0-9π√∞α-ωΑ-Ω\\[\]()]/i.test(candidate)
    ) {
      const norm = normalizeCaseAwareMathTarget(candidate);
      // Equations, intervals and multi-coordinate answers have their own comparison rules.
      const nonScalar = /[=,[\]α-ωΑ-Ω]/.test(norm) || /\\(?:alpha|beta|theta|phi|rho)\b/.test(candidate);
      if (norm && norm.length <= 48 && !/[\u4e00-\u9fff]/.test(norm) &&
          (nonScalar || /^-?oo$/.test(norm) || isReadableMathTarget(candidate))) {
        exprs.add(norm);
      }
    }
  }
  return { choiceOption, acceptedExprs: [...exprs] };
}

type TaggedSpoilerPart = Readonly<{ text: string; directAnswer: boolean }>;

function extractAcceptedTargets(parts: readonly TaggedSpoilerPart[]): {
  choiceOption: "A" | "B" | "C" | "D" | null;
  acceptedExprs: string[];
} {
  let choiceOption: "A" | "B" | "C" | "D" | null = null;
  const exprs = new Set<string>();
  for (const part of parts) {
    const parsed = extractTargetFromSinglePart(part.text, part.directAnswer);
    if (!choiceOption && parsed.choiceOption) choiceOption = parsed.choiceOption;
    for (const e of parsed.acceptedExprs) exprs.add(e);
  }
  return { choiceOption, acceptedExprs: [...exprs] };
}

function mentionsSemaphore(prompt: string): boolean {
  if (/信号量|PV\s*操作|\bsemaphores?\b/i.test(prompt)) return true;
  // A lone P(A) or v(t) can be probability or velocity. Look for paired operations.
  const operations = new Map<string, string>();
  for (const [, op, name] of prompt.matchAll(/\b([PV])\s*\(\s*([A-Za-z_]\w*)\s*\)/g)) {
    const previous = operations.get(name!);
    if (previous && previous !== op) return true;
    operations.set(name!, op!);
  }
  return false;
}

function detectOracleFamily(
  prompt: string,
  matchedAtomIds: readonly string[],
): { subject: "math1" | "cs408" | "general"; family: CompiledExamOracleFamily | null } {
  if (/页表|页大小|页内偏移|TLB|快表|虚(?:拟)?地址|物理地址|page\s*table/i.test(prompt)) {
    return { subject: "cs408", family: "page_bits" };
  }
  if (/入栈|出栈序列|栈序列|stack\s*sequence/i.test(prompt)) {
    return { subject: "cs408", family: "stack_seq" };
  }
  if (/单链表|双链表|链表.*删除|链表.*指针|head\s*->|unlink/i.test(prompt)) {
    return { subject: "cs408", family: "list_unlink" };
  }
  if (mentionsSemaphore(prompt)) {
    return { subject: "cs408", family: "pv" };
  }
  if (/洛必达|l['’]?h[oô]pital|lim\b|极限/i.test(prompt)) {
    return { subject: "math1", family: "lhopital" };
  }
  if (/广义积分|反常积分|improper\s+integral/i.test(prompt)) {
    return { subject: "math1", family: "improper" };
  }
  if (/换元|雅可比|jacobian|substitution/i.test(prompt)) {
    return { subject: "math1", family: "substitution" };
  }
  if (matchedAtomIds.length > 0 && /[=^/*+\-()]|f\(|∇|∫|∂/i.test(prompt)) {
    return { subject: "math1", family: "math_mv" };
  }
  if (matchedAtomIds.length > 0) {
    return { subject: "math1", family: null };
  }
  return { subject: "general", family: null };
}

export class ExamTableError extends Error {}

// Column boundaries are authoritative. A new chapter may restart its numbering.
function readExamTable(text: string) {
  const [header, ...rows] = text.split("\n").filter(row => row.trim());
  if (!/^\s*(?:题面|题干|问题|question)\s*\t/i.test(header ?? "")) return;
  const fields = header!.split("\t").map(s => s.trim());
  if (!fields[0] || !/^(?:答案|answer)$/i.test(fields[1] ?? "") || fields.length > 3 ||
      (fields.length === 3 && !/^(?:解析|explanation|solution)$/i.test(fields[2]!)) || !rows.length) {
    throw new ExamTableError("请用「题面、答案、解析」分列，首行写列名。Use Question, Answer and optional Explanation columns.");
  }
  const seen = new Map<string, string>();
  return rows.map((row, index) => {
    const cells = row.split("\t").map(s => s.trim());
    const [prompt, answer, notes] = cells;
    if (!prompt || cells.length !== fields.length || answer === undefined) {
      throw new ExamTableError("请检查第 " + (index + 1) + " 题的分列。Check the columns in question " + (index + 1) + ".");
    }
    const key = prompt.replace(/\s+/g, " ");
    if (seen.has(key) && seen.get(key) !== answer) throw new ExamTableError("同一题有不同答案。Check conflicting answers.");
    seen.set(key, answer);
    return { prompt, answer, notes };
  });
}

export function compileArbitraryExamPack(input: {
  asProof?: boolean;
  title?: string;
  rawText: string;
  daysUntilExam?: number;
}): {
  publicPack: CompiledExamPack;
  sealedVault: Readonly<Record<string, SealedSpoilerEntry>>;
} {
  const title = input.title?.trim() || "导入试卷冲刺包";
  const normalizedInput = input.rawText.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  const table = readExamTable(normalizedInput);

  // Pass 1: Cut trailing answer-key section before splitting problems
  const { bodyWithoutTail, tailKeyText } = splitTailAnswerKey(table ? "" : normalizedInput.trim());
  const tailAnswers = new Map<number, string>();
  const tailSources = new Map<number, Set<string>>();
  const ambiguousTailIndices = new Set<number>();
  if (tailKeyText) {
    for (const m of tailKeyText.matchAll(/(?:^|\n)\s*(?:第)?(\d+)\s*(?:[题道]\s*[:：.、．)）]?|[.．](?!\d)|[、)）:：])\s*([^\n]+)/g)) {
      const idx = Number(m[1]);
      const val = m[2]!.trim();
      if (!Number.isInteger(idx) || idx < 1 || !val) continue;
      const entries = tailSources.get(idx) ?? new Set<string>();
      entries.add(val);
      tailSources.set(idx, entries);
      if (ambiguousTailIndices.has(idx)) continue;
      const prev = tailAnswers.get(idx);
      if (prev !== undefined && prev !== val) {
        tailAnswers.delete(idx);
        ambiguousTailIndices.add(idx);
      } else {
        tailAnswers.set(idx, val);
      }
    }
  }

  // A successful preview must account for every detected question. Tables have explicit rows.
  const headers = [...bodyWithoutTail.matchAll(PROBLEM_SPLIT_RE)];
  // Never discard a condition before question 1 or copy an answer section to every question.
  const prefix = headers.length ? bodyWithoutTail.slice(0, headers[0]!.index).trim() : "";
  if (/(?:答案|解析|解答|(?:^|\s)解[:：]|【解】|\b(?:solutions?|answers?(?!\s+the\s+following))\b|\bkey\s*:)/i.test(prefix)) {
    throw new ExamTableError("题号前可能含答案，请把答案移到题末再导入。 Move answers below the numbered questions.");
  }
  const common = /^(?:review exercises?|exercises?|期末试卷|试题)$/i.test(prefix) ? "" : prefix;
  if (headers.length > MAX_FREE_TEXT_QUESTIONS) {
    throw new ExamTableError(
      `识别到 ${headers.length} 个题号。请分段导入，每次最多 ${MAX_FREE_TEXT_QUESTIONS} 题。`
      + ` Found ${headers.length} question markers. Import up to ${MAX_FREE_TEXT_QUESTIONS} questions at a time.`,
    );
  }
  const rawBlocks: string[] = table?.map(row => row.prompt) ?? [];
  if (headers.length > 0) {
    for (const [i, header] of headers.entries()) {
      const chunk = bodyWithoutTail.slice(header.index, headers[i + 1]?.index).trim();
      if (chunk === header[1]) {
        throw new ExamTableError(`第 ${i + 1} 处题号后缺少题面。Check the text after question marker ${i + 1}.`);
      }
      rawBlocks.push(chunk);
    }
  } else if (bodyWithoutTail.length > 0) {
    rawBlocks.push(bodyWithoutTail);
  }

  const explicitNumbers = rawBlocks.map((b, i) => table ? i + 1 : extractExplicitProblemNumber(b));
  const seenExplicit = new Set<number>();
  const duplicateExplicit = new Set<number>();
  for (const n of explicitNumbers) {
    if (n === null) continue;
    if (seenExplicit.has(n)) duplicateExplicit.add(n);
    else seenExplicit.add(n);
  }
  const anyExplicitNumber = explicitNumbers.some((n) => n !== null);
  const items: PublicCompiledExamItem[] = [];
  const sealedVault: Record<string, SealedSpoilerEntry> = {};
  const matched = new Map<string, NonNullable<ReturnType<typeof matchExamExercise>>>();
  const forms = new Map<string, NonNullable<ReturnType<typeof classifyForm>>>();

  for (let i = 0; i < rawBlocks.length; i += 1) {
    const id = `exam-${i + 1}`;
    let working = rawBlocks[i]!;
    const taggedParts: TaggedSpoilerPart[] = [];

    // Pass 2A: Balanced bracket/parenthesis inline spoiler strip (arbitrary nesting depth + optional colon + half-open intervals)
    const inlineCaptures: string[] = [];
    working = stripBalancedInlineSpoilers(working, inlineCaptures);
    for (const c of inlineCaptures) taggedParts.push({ text: c, directAnswer: true });

    // Pass 2B: Trailing Answer/Solution/Proof/解/证 block strip
    const blockMatch = findSolutionBlock(working);
    if (blockMatch) {
      if (blockMatch[1]?.trim()) {
        const headerToken = working.slice(blockMatch.index, blockMatch.index + (blockMatch[0].length - blockMatch[1].length));
        const isDirectAnsHeader = /(?:答案|Answer)】?\*{0,2}\s*[:：.]?\*{0,2}\s*$/i.test(headerToken.trim());
        taggedParts.push({ text: blockMatch[1].trim(), directAnswer: isDirectAnsHeader });
      }
      working = working.slice(0, blockMatch.index).trim();
    }

    // Pass 2C: Same-line sentence-end inline spoiler (e.g. "Problem 2. Compute 1 + 1. Answer: 2")
    const proofBlock = /(?<=[。！？!?；;])\s*(?:证明|证|Proof)\s*[:：]\s*([\s\S]+)$/i.exec(working);
    const sentenceMatch = SENTENCE_END_SPOILER_RE.exec(working)
      ?? (proofBlock && PROOF_RE.test(working.slice(0, proofBlock.index)) ? proofBlock : null);
    if (sentenceMatch) {
      if (sentenceMatch[1]?.trim()) {
        const headerToken = working.slice(sentenceMatch.index, sentenceMatch.index + (sentenceMatch[0].length - sentenceMatch[1].length));
        const isDirectAnsHeader = /(?:答案|Answer)】?\*{0,2}\s*[:：]\*{0,2}\s*$/i.test(headerToken.trim());
        taggedParts.push({ text: sentenceMatch[1].trim(), directAnswer: isDirectAnsHeader });
      }
      working = working.slice(0, sentenceMatch.index).trim();
    }

    const localExtracted = extractAcceptedTargets(taggedParts);
    const localHasVerifiableTarget = Boolean(localExtracted.choiceOption || localExtracted.acceptedExprs.length > 0);

    const explicitNo = explicitNumbers[i] ?? null;
    const isDuplicateExplicit = explicitNo !== null && duplicateExplicit.has(explicitNo);
    const tailKeyIndex = isDuplicateExplicit
      ? null
      : explicitNo !== null
        ? explicitNo
        : !anyExplicitNumber
          ? i + 1
          : null;
    const tailEntry = tailKeyIndex !== null ? tailAnswers.get(tailKeyIndex) : undefined;
    const tailConflict = tailKeyIndex !== null && ambiguousTailIndices.has(tailKeyIndex);
    if (tailEntry && !localHasVerifiableTarget) {
      taggedParts.push({ text: tailEntry, directAnswer: true });
    }

    const parsedMcq = parseMcqOptions(working);
    const options = parsedMcq?.options;
    let stemChoice: "A" | "B" | "C" | "D" | null = null;
    let multipleChoices = false;
    // Pass 3: MCQ filled blank scrub ONLY in stem before option A, never touching math calls like det(A) or det (A)
    if (parsedMcq) {
      const stemPart = working.slice(0, parsedMcq.firstOptionIndex).replace(
        MCQ_FILLED_BLANK_RE,
        (_m, open: string, letter: string, close: string) => {
          if (stemChoice && stemChoice !== letter.toUpperCase()) multipleChoices = true;
          stemChoice = letter.toUpperCase() as "A" | "B" | "C" | "D";
          return `${open}   ${close}`;
        },
      );
      working = stemPart + working.slice(parsedMcq.firstOptionIndex);
    }

    const cleanPrompt = (common ? common + "\n" + working : working).replace(/\s+/g, " ").trim();
    const firstLine = working.split("\n")[0]?.trim() || `第 ${i + 1} 题`;
    const label = firstLine.slice(0, 42);
    const row = table?.[i];
    const extraKeys = tailKeyIndex !== null && (tailConflict || localHasVerifiableTarget)
      ? [...(tailSources.get(tailKeyIndex) ?? [])] : [];
    // A lone decimal like 1.5 is not a numbered key. Keep it for review without guessing its target.
    const unassignedKey = rawBlocks.length === 1 && !tailSources.size ? tailKeyText : "";
    const rawSpoiler = [...taggedParts.map(p => p.text), ...extraKeys, unassignedKey, row?.answer, row?.notes].filter(Boolean).join("\n").trim();
    // Do not mine a worked explanation for numbers or treat dimensions such as 2×7 as a scalar.
    const key = row?.answer.replace(/−/g, "-");
    const extracted = row ? {
      choiceOption: options?.find(o => o.id === key?.toUpperCase())?.id ?? null,
      acceptedExprs: !options && key && /^[+-]?\d+(?:\.\d+)?(?:\/[1-9]\d*)?$/.test(key) ? [key] : [],
    } : localHasVerifiableTarget ? localExtracted : extractAcceptedTargets(taggedParts);
    let choiceOption = extracted.choiceOption ?? stemChoice;
    const matchedAtomIds = matchMath1AtomsFromText(cleanPrompt);
    const { subject, family } = detectOracleFamily(cleanPrompt, matchedAtomIds);
    const freeProof = !options && !!cleanPrompt && (input.asProof || PROOF_RE.test(cleanPrompt));
    const isOpenProof = freeProof || (!options && isOpenEnded(cleanPrompt));
    const targets = extracted.acceptedExprs;
    const stem = parsedMcq && !common ? working.slice(0, parsedMcq.firstOptionIndex).trim() : cleanPrompt;
    const form = !isOpenProof && classifyForm(stem);
    if (form) forms.set(id, form);
    const candidate = isOpenProof || (choiceOption && !options) ? null : matchExamExercise(stem, [
      ...targets, ...(tailEntry && localHasVerifiableTarget ? [tailEntry] : []),
    ]);
    // A scalar derivation only resolves a choice if every option is numeric and exactly one matches.
    const exercise = !options || candidate?.hint === "volume" || candidate?.hint === "rowOps" ? candidate : null;
    let choiceConflict = false;
    if (options && form) {
      const hits = options.filter(o => o.text.replace(/[.]$/, "") === form.label);
      choiceConflict = hits.length !== 1 || !!(choiceOption && choiceOption !== hits[0]?.id)
        || !!targets.length || isDuplicateExplicit || tailConflict || (!!key && !choiceOption);
      if (!choiceConflict) choiceOption = hits[0]!.id;
    }
    if (options && exercise) {
      const values = options.map(o => !hasAmbiguousNumberJoin(o.text) && /^-?\d+(?:\/[1-9]\d*)?$/.test(o.text.replace(/−/g, "-"))
        ? evaluateMathExpression(o.text) : null);
      const matches = options.filter((_, j) => values[j] === Number(exercise.answer));
      choiceConflict = values.includes(null) || matches.length !== 1 || Boolean(choiceOption && choiceOption !== matches[0]?.id);
      if (!choiceConflict) choiceOption = matches[0]!.id;
    }
    const keyChoices = [stemChoice, ...taggedParts.map(p => extractTargetFromSinglePart(p.text, p.directAnswer).choiceOption),
      ...extraKeys.map(t => extractTargetFromSinglePart(t, true).choiceOption)].filter(c => c !== null);
    const disagrees = !row && Boolean(tailEntry && localHasVerifiableTarget) && (() => {
      const tail = extractTargetFromSinglePart(tailEntry!, true);
      return !(tail.choiceOption && tail.choiceOption === extracted.choiceOption) &&
        !tail.acceptedExprs.some(t => targets.some(k => (evaluateMathExpression(t) ?? t) === (evaluateMathExpression(k) ?? k)));
    })();
    const conflictingSource = !row && (multipleChoices || tailConflict || disagrees || new Set(keyChoices).size > 1 ||
      Boolean(options && choiceOption && !options.some(o => o.id === choiceOption)));
    const conflict = conflictingSource || choiceConflict || Boolean(row && (taggedParts.length || (stemChoice && stemChoice !== extracted.choiceOption))) ||
      exercise && (choiceConflict || exercise.conflict || (Boolean(row ? key : rawSpoiler) && !targets.length && !extracted.choiceOption) ||
      isDuplicateExplicit || (tailKeyIndex !== null && ambiguousTailIndices.has(tailKeyIndex)));
    if (exercise) matched.set(id, exercise);
    // Preserve an explicit inline key for manual comparison, never for grading a disputed question.
    const acceptedExprs = conflictingSource && localHasVerifiableTarget && !options && !exercise ? targets
      : conflict || options ? [] : exercise ? [exercise.answer] : targets;
    const structured = key && !conflict && !options && !acceptedExprs.length
      ? structuredExamAnswer(cleanPrompt, key, isOpenProof) : undefined;
    const hasSealedSpoiler = Boolean(rawSpoiler || choiceOption || acceptedExprs.length);

    let capability: MaterialCoverageCapability;
    let verifierTier: PublicCompiledExamItem["verifierTier"];
    let interactionKind: PublicCompiledExamItem["interactionKind"];
    let engineLabelZh: string;
    let reasonZh: string;

    if (conflict) {
      capability = "unverified_refused";
      verifierTier = "V3_SELF_CHECK";
      interactionKind = "self_check";
      engineLabelZh = "请自核";
      reasonZh = "没能核对讲义答案或题号，请检查原文。这道题不判分，也不生成变式。";
    } else if (structured) {
      const multi = structured.fields.length > 1;
      capability = multi ? "step_verifiable" : "final_only";
      verifierTier = "V2_BLIND_SOLVE_RUBRIC";
      interactionKind = "step_slots";
      engineLabelZh = isOpenProof ? "自由证明或分步练习" : multi ? "分项核对" : "核对结果";
      reasonZh = isOpenProof ? "登录后可逐行检查证明，也可以按提示分步练习。" : "按题目要求核对各栏，答错后可修改。";
    } else if (isOpenProof) {
      capability = "unverified_refused";
      verifierTier = "V3_SELF_CHECK";
      interactionKind = "self_check";
      engineLabelZh = freeProof ? "自由证明 · 不计分" : "仅自核";
      reasonZh = freeProof ? "登录后可检查证明或推导，每次只指出第一处需要修改的地方。" : "论述题请自行核对。";
    } else if (options && choiceOption) {
      capability = "final_only";
      verifierTier = "V2_BLIND_SOLVE_RUBRIC";
      interactionKind = "mcq";
      engineLabelZh = "仅终值已验算 · 选择题";
      reasonZh = "已抹去题干选项泄露并封存标准选项，支持独立选择终值判分。";
    } else if (acceptedExprs.length > 0) {
      capability = "final_only";
      verifierTier = "V2_BLIND_SOLVE_RUBRIC";
      interactionKind = "free_expr";
      engineLabelZh = "仅终值已验算";
      reasonZh = "已封存闭式终值目标，仅核对最终表达式/数值，不对中间推导步骤做硬承诺。";
    } else {
      capability = "unverified_refused";
      verifierTier = "V3_SELF_CHECK";
      interactionKind = "self_check";
      engineLabelZh = "诚实拒判 · 仅自核";
      reasonZh = "未提取到可自动核对的闭式标准答案，系统不伪装可判分，仅保留无剧透题干自检。";
    }

    if (hasSealedSpoiler || freeProof) {
      sealedVault[id] = {
        rawSpoiler: rawSpoiler || acceptedExprs[0] || "", choiceOption, acceptedExprs, capability,
        ...(!conflict && { explanation: form ? form.explanation : exercise?.explanation }),
        ...(structured ? { structuredPrompt: cleanPrompt } : {}),
        ...(freeProof && !structured ? { proofPrompt: cleanPrompt } : {}),
        ...(exercise && !conflict ? { numericTarget: exercise.family === "linear" || exercise.family === "cramer" ? "x" : "value" } : {}),
        ...(exercise?.hint && !conflict ? { practiceFocus: exercise.hint } : {}),
      };
    }
    items.push({
      id,
      label,
      prompt: cleanPrompt,
      ...(structured ? { fields: structured.fields } : {}),
      ...(freeProof ? { freeProof: true as const } : {}),
      ...(exercise?.hint && !conflict ? { practiceFocus: exercise.hint } : {}),
      ...(conflict ? { variantStatus: "conflict" as const } : {}),
      subject,
      ...(options ? { options } : {}),
      interactionKind,
      capability,
      verifierTier,
      oracleFamily: isOpenProof ? null : family,
      matchedAtomIds,
      hasSealedSpoiler,
      engineLabelZh,
      reasonZh,
    });
  }

  // Reserve all source results before allocating pairs, including later questions in the handout.
  const used = new Set([...matched.values()].map(m => m.family + m.answer));
  const usedForms = new Set([...forms.values()].map(f => f.id));
  items.forEach((item, i) => {
    const exercise = matched.get(item.id);
    const form = forms.get(item.id);
    const source = sealedVault[item.id];
    if (!source || item.variantStatus === "conflict" || exercise?.family === "sharedMatrix") return;
    const variants = exercise ? selectExamVariants(exercise, used)
      : form && item.options && source.choiceOption ? formVariants(form.sign, usedForms) : undefined;
    if (!exercise && !variants) return;
    const focus = form ? { practiceFocus: "form" as const } : {};
    items[i] = { ...item, ...focus, variantStatus: variants ? "ready" : "limited",
      ...(variants?.[1].check ? { changedCondition: true as const } : {}) };
    if (variants) sealedVault[item.id] = { ...source, ...focus, variants };
  });
  const sanitizedCombined = items.map((item) => item.prompt).join("\n");
  const baseAdaptation = classifyStudyMaterialTemplate({
    title,
    rawText: sanitizedCombined || bodyWithoutTail,
    daysUntilExam: input.daysUntilExam,
  });

  const coverageItems: MaterialCoverageItem[] = items.map((item) => ({
    id: item.id,
    label: item.label,
    capability: item.capability,
    engineLabelZh: item.engineLabelZh,
    reasonZh: item.reasonZh,
  }));

  const coverage = buildMaterialCoverageManifest(coverageItems);
  const proofs = items.filter(item => item.freeProof).length;
  const adaptation: MaterialAdaptationDecision = {
    ...baseAdaptation,
    extractedProblemSnippets: items.map((item) => ({
      id: item.id,
      label: item.label,
      prompt: item.prompt,
      matchedAtomIds: item.matchedAtomIds,
    })),
    coverageManifest: proofs ? { ...coverage,
      honestSummaryZh: `共 ${items.length} 题，其中 ${proofs} 题可逐行检查证明或推导。批改只供练习，不计分。`,
    } : coverage,
  };

  return {
    publicPack: {
      packId: `pack_${fnv1aHex(`${title}::${sanitizedCombined}`)}`,
      title,
      adaptation,
      items,
    },
    sealedVault,
  };
}
