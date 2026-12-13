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
import { normalizeMathExpr } from "./study-packs/engine";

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
  capability: MaterialCoverageCapability;
  verifierTier: "V1_SYMPY_NUMERIC" | "V2_BLIND_SOLVE_RUBRIC" | "V3_SELF_CHECK";
  oracleFamily: CompiledExamOracleFamily | null;
  matchedAtomIds: readonly string[];
  hasSealedSpoiler: boolean;
  engineLabelZh: string;
  reasonZh: string;
}>;

export type SealedSpoilerEntry = Readonly<{
  rawSpoiler: string;
  choiceOption: "A" | "B" | "C" | "D" | null;
  acceptedExprs: readonly string[];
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

const TAIL_ANSWER_KEY_RE =
  /(?:^|\n)\s*(?:参考答案(?:及解析)?|标准答案|Answer\s+Key|Solutions?)\s*[:：]?\s*(?:\n|$)([\s\S]*)$/i;
const PROBLEM_SPLIT_RE =
  /(?:^|\n)\s*(?=(?:Problem|Question|Exercise)\s*\d+|第[一二三四五六七八九十\d]+题|\d+\s*[.、．)）](?!\d)|【\d+】)/gi;
const BLOCK_SPOILER_RE =
  /(?:(?:^|\n)\s*(?:【?(?:参考|标准)?(?:答案|解析|解答|详解|证明(?:过程)?)】?|(?:Answer|Solution|Proof(?:\s*Sketch)?)|解|证)\s*[:：.]?\s*|【(?:参考|标准)?(?:答案|解析|解答|详解)】\s*[:：]?\s*)([\s\S]*)$/i;
const INLINE_SPOILER_RE =
  /[（(【[]\s*(?:参考|标准)?(?:答案|Answer)\s*[:：]?\s*([^）)】\]]+)[）)】\]]/gi;
const MCQ_FILLED_BLANK_RE = /([（(])\s*([A-D])\s*([)）])/g;
const PROOF_OR_ESSAY_RE = /(?:求证|证明|prove\b|show\s+that|简述|论述|设计算法)/i;

function parseMcqOptions(text: string): ReadonlyArray<Readonly<{ id: "A" | "B" | "C" | "D"; text: string }>> | undefined {
  const matches = [...text.matchAll(/(?:^|[\s\n])([A-D])\s*[.、．)）]\s*([^A-D\n][^\n]*?)(?=(?:\s+[A-D]\s*[.、．)）])|\n|$)/g)];
  if (matches.length < 2) return undefined;
  const seen = new Set<string>();
  const out: Array<Readonly<{ id: "A" | "B" | "C" | "D"; text: string }>> = [];
  for (const m of matches) {
    const id = m[1] as "A" | "B" | "C" | "D";
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, text: m[2]!.trim() });
  }
  return out.length >= 2 ? out : undefined;
}

function extractAcceptedTargets(rawSpoiler: string): { choiceOption: "A" | "B" | "C" | "D" | null; acceptedExprs: string[] } {
  const trimmed = rawSpoiler.trim();
  if (!trimmed) return { choiceOption: null, acceptedExprs: [] };

  const choiceMatch = trimmed.match(/(?:答案|选|Answer)\s*[:：]?\s*([A-D])\b/i) ?? trimmed.match(/^([A-D])$/);
  const choiceOption = choiceMatch ? (choiceMatch[1]!.toUpperCase() as "A" | "B" | "C" | "D") : null;

  const exprs = new Set<string>();
  const explicitAns = trimmed.match(/(?:答案|结果为|等于|Answer)\s*[:：=]?\s*([+-]?(?:0x[0-9a-f]+|[^\n，。；,;]+))/i);
  const candidate = explicitAns?.[1]?.trim() ?? (trimmed.length <= 40 ? trimmed : "");
  if (candidate) {
    if (/^0x[0-9a-f]+$/i.test(candidate)) {
      exprs.add(candidate.toLowerCase());
    } else if (/^[+-]?\d+(?:\.\d+)?(?:\/\d+)?$/.test(candidate.replace(/\s+/g, "")) || /[a-z0-9π√]/i.test(candidate)) {
      const norm = normalizeMathExpr(candidate);
      if (norm && norm.length <= 48 && !/[\u4e00-\u9fff]/.test(norm)) {
        exprs.add(norm);
      }
    }
  }
  return { choiceOption, acceptedExprs: [...exprs] };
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
  if (/信号量|PV\s*操作|P\(|V\(|semaphore/i.test(prompt)) {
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

export function compileArbitraryExamPack(input: {
  title?: string;
  rawText: string;
  daysUntilExam?: number;
}): {
  publicPack: CompiledExamPack;
  sealedVault: Readonly<Record<string, SealedSpoilerEntry>>;
} {
  const title = input.title?.trim() || "导入试卷冲刺包";
  const normalizedInput = input.rawText.replace(/\r\n/g, "\n").trim();

  // Pass 1: Cut trailing answer-key section before splitting problems
  const tailMatch = TAIL_ANSWER_KEY_RE.exec(normalizedInput);
  const bodyWithoutTail = tailMatch ? normalizedInput.slice(0, tailMatch.index).trim() : normalizedInput;
  const tailKeyText = tailMatch?.[1]?.trim() ?? "";
  const tailAnswers = new Map<number, string>();
  if (tailKeyText) {
    for (const m of tailKeyText.matchAll(/(?:^|\n)\s*(?:第)?(\d+)\s*[题.、．)）:：]?\s*([^\n]+)/g)) {
      const idx = Number(m[1]);
      if (Number.isInteger(idx) && idx >= 1) tailAnswers.set(idx, m[2]!.trim());
    }
  }

  // Split problem blocks (max 12)
  const splitIndices = [...bodyWithoutTail.matchAll(PROBLEM_SPLIT_RE)].map((m) => m.index ?? 0);
  const rawBlocks: string[] = [];
  if (splitIndices.length > 0) {
    for (let i = 0; i < Math.min(12, splitIndices.length); i += 1) {
      const start = splitIndices[i]!;
      const end = i + 1 < splitIndices.length ? splitIndices[i + 1]! : bodyWithoutTail.length;
      const chunk = bodyWithoutTail.slice(start, end).trim();
      if (chunk.length >= 6) rawBlocks.push(chunk);
    }
  } else if (bodyWithoutTail.length > 0) {
    rawBlocks.push(bodyWithoutTail);
  }

  const items: PublicCompiledExamItem[] = [];
  const sealedVault: Record<string, SealedSpoilerEntry> = {};

  for (let i = 0; i < rawBlocks.length; i += 1) {
    const id = `exam-${i + 1}`;
    let working = rawBlocks[i]!;
    const spoilerParts: string[] = [];

    // Pass 2A: Inline parenthesized/bracketed spoiler strip
    working = working.replace(INLINE_SPOILER_RE, (_full, captured: string) => {
      if (captured?.trim()) spoilerParts.push(captured.trim());
      return "";
    });

    // Pass 2B: Trailing Answer/Solution/Proof/解/证 block strip
    const blockMatch = BLOCK_SPOILER_RE.exec(working);
    if (blockMatch) {
      if (blockMatch[1]?.trim()) spoilerParts.push(blockMatch[1].trim());
      working = working.slice(0, blockMatch.index).trim();
    }

    const tailEntry = tailAnswers.get(i + 1);
    if (tailEntry) spoilerParts.push(tailEntry);

    const options = parseMcqOptions(working);
    let stemChoice: "A" | "B" | "C" | "D" | null = null;
    // Pass 3: MCQ filled blank scrub (e.g. "（ C ）" -> "（   ）")
    if (options) {
      working = working.replace(MCQ_FILLED_BLANK_RE, (_m, open: string, letter: string, close: string) => {
        if (!stemChoice) stemChoice = letter.toUpperCase() as "A" | "B" | "C" | "D";
        return `${open}   ${close}`;
      });
    }

    const cleanPrompt = working.replace(/\s+/g, " ").trim();
    const firstLine = working.split("\n")[0]?.trim() || `第 ${i + 1} 题`;
    const label = firstLine.slice(0, 42);
    const rawSpoiler = spoilerParts.join("\n").trim();
    const extracted = extractAcceptedTargets(rawSpoiler);
    const choiceOption = stemChoice ?? extracted.choiceOption;
    const acceptedExprs = extracted.acceptedExprs;
    const hasSealedSpoiler = Boolean(rawSpoiler || choiceOption);

    if (hasSealedSpoiler) {
      sealedVault[id] = { rawSpoiler, choiceOption, acceptedExprs };
    }

    const matchedAtomIds = matchMath1AtomsFromText(cleanPrompt);
    const { subject, family } = detectOracleFamily(cleanPrompt, matchedAtomIds);
    const isOpenProof = PROOF_OR_ESSAY_RE.test(cleanPrompt) && !options;

    let capability: MaterialCoverageCapability;
    let verifierTier: PublicCompiledExamItem["verifierTier"];
    let interactionKind: PublicCompiledExamItem["interactionKind"];
    let engineLabelZh: string;
    let reasonZh: string;

    if (isOpenProof) {
      capability = "unverified_refused";
      verifierTier = "V3_SELF_CHECK";
      interactionKind = "self_check";
      engineLabelZh = "诚实拒判 · 仅自核";
      reasonZh = "开放证明或论述题无法由规则引擎可靠判分，已封存解析仅作提交后对照自检。";
    } else if (options && choiceOption) {
      capability = "final_only";
      verifierTier = "V2_BLIND_SOLVE_RUBRIC";
      interactionKind = "mcq";
      engineLabelZh = "选择题闭环核验";
      reasonZh = "已抹去题干选项泄露并封存标准选项，支持独立选择判分。";
    } else if (family) {
      capability = "step_verifiable";
      verifierTier = "V1_SYMPY_NUMERIC";
      interactionKind = "step_slots";
      engineLabelZh = subject === "cs408" ? "408 状态机确定性轨迹" : "高数符号逐步验算";
      reasonZh = `命中 ${family} 确定性验算族，支持分步验算与受助零权记录。`;
    } else if (choiceOption || acceptedExprs.length > 0 || matchedAtomIds.length > 0) {
      capability = "final_only";
      verifierTier = "V2_BLIND_SOLVE_RUBRIC";
      interactionKind = choiceOption ? "mcq" : "free_expr";
      engineLabelZh = matchedAtomIds.length > 0 && acceptedExprs.length === 0 ? "Units 7–12 终值/前提对标" : "终值等价核验";
      reasonZh = matchedAtomIds.length > 0 && acceptedExprs.length === 0
        ? `关联考点 ${matchedAtomIds.join("/")}，可核对同类终值与前提清单，但不对任意新题步骤做硬承诺。`
        : "已封存闭式终值目标，仅核对最终表达式/数值，不对中间步骤做硬承诺。";
    } else {
      capability = "unverified_refused";
      verifierTier = "V3_SELF_CHECK";
      interactionKind = "self_check";
      engineLabelZh = "诚实拒判 · 仅自核";
      reasonZh = "未命中现有确定性验算器且无闭式终值，系统不伪装可判分，仅保留无剧透题干自检。";
    }

    items.push({
      id,
      label,
      prompt: cleanPrompt,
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

  const adaptation: MaterialAdaptationDecision = {
    ...baseAdaptation,
    extractedProblemSnippets: items.map((item) => ({
      id: item.id,
      label: item.label,
      prompt: item.prompt,
      matchedAtomIds: item.matchedAtomIds,
    })),
    coverageManifest: buildMaterialCoverageManifest(coverageItems),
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
