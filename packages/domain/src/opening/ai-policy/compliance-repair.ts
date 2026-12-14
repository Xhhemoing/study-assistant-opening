import type {
  CompiledExplanationContract,
  ExplanationForm,
  TutorMode,
} from "@aistudy/contracts";
import {
  verifyExplanationCompliance,
  type ComplianceVerdict,
} from "./compliance-verifier";
import { EXPLANATION_FORM_SPECS, JINGWEI_SCENE_SCHEMA_GUIDE } from "./style-registry";

export type RepairInvariantResult = {
  accepted: boolean;
  reason?: string;
  repairedVerdict: ComplianceVerdict;
};

/**
 * Targeted 1-shot surgical rewrite prompt: fixes ONLY the listed compliance violations
 * while strictly preserving all `[n]` citations, mathematical formulas/values, and P0 safety redlines.
 */
export function buildSurgicalRepairPrompt(
  rawDraft: string,
  verdict: ComplianceVerdict,
  contract: CompiledExplanationContract,
  mode: TutorMode,
  outputFormat: "markdown" | "json_summary" = "markdown",
): { system: string; user: string } {
  const isSpoilerGuarded = mode === "hint" || Boolean(contract.spoilerForbiddenTokens?.length);
  const violationList = verdict.violations.map((v, i) => `${i + 1}. [${v.code}] ${v.message}`).join("\n");
  const system = [
    "你是 AIstudy 讲解表达外科修订器。任务：在不改变任何数学/408 事实、计算结果与材料引用编号 `[n]` 的前提下，仅修复下面列出的合规与表达缺陷。",
    "硬约束：",
    "1. 保留原稿中全部已出现的材料引用标号（如 [1]、[2]）与全部正确数学公式/数值结论，不得编造新引用或篡改推导结论。",
    "2. 严禁输出裸 HTML 标签、装饰性表情包、内部字段名或空洞 AI 套话；所有公式严格闭合 `$...$` / `$$...$$`。",
    isSpoilerGuarded
      ? "3. 当前为不剧透提示模式：严禁泄露最终数值答案、选项或完整解答，只保留启发式下一步提示。"
      : "3. 严格满足以下学习者讲解习惯契约：",
    contract.systemContractSuffix,
    outputFormat === "json_summary"
      ? "4. 仅输出改写后的纯 Markdown 正文文本（不要包 JSON 或外层代码围栏）。"
      : "4. 直接输出修订后的完整 Markdown 正文，不加任何解释性前言或元评论。",
  ].join("\n");

  const user = [
    "【检测到必须修复的违规项】",
    violationList,
    verdict.preservedCitations.length > 0
      ? `【必须原样保留的引用编号】：${verdict.preservedCitations.join(" ")}`
      : "",
    "",
    "【原始草稿】",
    rawDraft,
  ]
    .filter(Boolean)
    .join("\n");

  return { system, user };
}

/**
 * Zero-CLS streaming additive slot prompt: generates ONLY the missing modular Callout/Table/Flow block
 * to append smoothly at the tail of an already-streamed answer.
 */
export function buildAdditiveSlotPrompt(
  rawDraft: string,
  missingForms: readonly ExplanationForm[],
  contract: CompiledExplanationContract,
  mode: TutorMode,
): { system: string; user: string } {
  const isSpoilerGuarded = mode === "hint" || Boolean(contract.spoilerForbiddenTokens?.length);
  const specs = missingForms.map((f) => `- ${EXPLANATION_FORM_SPECS[f].label}：${EXPLANATION_FORM_SPECS[f].slotInstruction}`);
  const needsSceneGuide = missingForms.includes("flow_diagram") || missingForms.includes("state_trace");
  const system = [
    "你是 AIstudy 讲解模块补全器。正文本身已完整输出，现在只需紧接正文末尾补写缺失的学习者偏好模块，做到自然衔接、零重复、零套话、零表情包。",
    "硬约束：",
    "1. 不要重复前文已经讲过的大段内容，直接用 1 句极短过渡（或直接起卡片/表格/jingwei-scene）输出缺失模块。",
    "2. 严禁输出裸 HTML，严禁使用空洞标题，公式严格闭合 `$...$` / `$$...$$`。",
    isSpoilerGuarded ? "3. 当前为 hint 模式，严禁剧透最终答案。" : "",
    "【待补写的缺失模块】",
    ...specs,
    needsSceneGuide ? JINGWEI_SCENE_SCHEMA_GUIDE : "",
  ]
    .filter(Boolean)
    .join("\n");

  const user = `【已输出的正文】\n${rawDraft}\n\n请只输出需要追加到末尾的缺失模块 Markdown：`;
  return { system, user };
}

/**
 * Verifies that a 1-shot repaired draft preserves all citations, core math integrity,
 * zero spoiler leakage, balanced LaTeX, and strictly improves compliance/expression quality.
 */
export function verifyRepairInvariants(
  rawDraft: string,
  repairedDraft: string,
  originalVerdict: ComplianceVerdict,
  contract: CompiledExplanationContract,
  mode: TutorMode,
): RepairInvariantResult {
  const trimmed = repairedDraft.trim();
  const repairedVerdict = verifyExplanationCompliance(trimmed, contract, { mode });

  if (!trimmed) {
    return { accepted: false, reason: "empty_repair", repairedVerdict };
  }
  if (repairedVerdict.spoilerLeaked) {
    return { accepted: false, reason: "spoiler_still_leaked", repairedVerdict };
  }
  if (repairedVerdict.ast.rawHtml || repairedVerdict.ast.unbalancedMath) {
    return { accepted: false, reason: "broken_markup_or_math", repairedVerdict };
  }
  // Every citation `[n]` present in original must survive
  const repairedCiteSet = new Set(repairedVerdict.preservedCitations);
  const lostCitations = originalVerdict.preservedCitations.filter((c) => !repairedCiteSet.has(c));
  if (lostCitations.length > 0) {
    return { accepted: false, reason: `lost_citations:${lostCitations.join(",")}`, repairedVerdict };
  }
  // Preserve core math fingerprints & exact variable assignments (both delimited and bare):
  // Reject numeric prefix collisions (x=2 -> x=20 / x=2.5), mutated bare values (x=2 -> x=3),
  // and appended contradictory conclusions (x=2 -> x=2, 故 x=3).
  if (!originalVerdict.spoilerLeaked) {
    const stripDelimiters = (text: string) =>
      text
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`[^`\n]+`/g, " ")
        .replace(/\*\*|__/g, "")
        .replace(/\$\$|\$/g, " ");
    const extractAssignments = (text: string): Map<string, Set<string>> => {
      const out = new Map<string, Set<string>>();
      const cleaned = stripDelimiters(text);
      for (const m of cleaned.matchAll(/(?<![a-zA-Z0-9_\\])([a-zA-Z]|\\[a-zA-Z]+)\s*=\s*([+-]?\d+(?:\.\d+|\/\d+)?)(?![\d.])/g)) {
        const lhs = m[1]!;
        const rhs = m[2]!;
        let vals = out.get(lhs);
        if (!vals) {
          vals = new Set<string>();
          out.set(lhs, vals);
        }
        vals.add(rhs);
      }
      return out;
    };
    const origAssignments = extractAssignments(rawDraft);
    const repAssignments = extractAssignments(repairedDraft);
    for (const [lhs, origVals] of origAssignments.entries()) {
      const repVals = repAssignments.get(lhs);
      if (!repVals) {
        if (!contract.mustNotCodes.includes("no_formula_first")) {
          return { accepted: false, reason: `dropped_math_assignment:${lhs}`, repairedVerdict };
        }
        continue;
      }
      for (const origVal of origVals) {
        if (!repVals.has(origVal)) {
          return { accepted: false, reason: `mutated_math_value:${lhs}=${origVal}`, repairedVerdict };
        }
      }
      const addingExampleSlot = originalVerdict.violations.some(
        (v) => v.code === "missing_form:tiny_example" || v.code === "missing_form:state_trace",
      );
      if (!addingExampleSlot) {
        for (const repVal of repVals) {
          if (!origVals.has(repVal)) {
            return { accepted: false, reason: `contradictory_math_value:${lhs}=${repVal}`, repairedVerdict };
          }
        }
      }
    }

    if (originalVerdict.protectedMathFingerprints.length >= 1) {
      const repairedNorm = stripDelimiters(repairedDraft).replace(/\s+/g, "");
      const repairedPrints = new Set(repairedVerdict.protectedMathFingerprints);
      const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      let preserved = 0;
      for (const fp of originalVerdict.protectedMathFingerprints) {
        if (repairedPrints.has(fp)) {
          preserved += 1;
        } else {
          const boundaryRe = new RegExp(`(?<![0-9a-zA-Z.])${escapeRe(fp)}(?![0-9a-zA-Z.])`);
          if (boundaryRe.test(repairedNorm)) {
            preserved += 1;
          }
        }
      }
      const minRequired = Math.ceil(originalVerdict.protectedMathFingerprints.length * 0.5);
      if (preserved < minRequired && !contract.mustNotCodes.includes("no_formula_first")) {
        return { accepted: false, reason: "wiped_or_mutated_math_fingerprints", repairedVerdict };
      }
    }
  }
  // Reject repairs that leave any P0 redline or hard-locked violation unresolved
  if (repairedVerdict.hardViolations.length > 0) {
    return {
      accepted: false,
      reason: `remaining_hard_violations:${repairedVerdict.hardViolations.map((v) => v.code).join(",")}`,
      repairedVerdict,
    };
  }
  // Require strict net improvement
  const originalTotal = originalVerdict.adherenceScore + originalVerdict.expressionScore;
  const repairedTotal = repairedVerdict.adherenceScore + repairedVerdict.expressionScore;
  const clearedHard =
    repairedVerdict.hardViolations.length < originalVerdict.hardViolations.length;
  const improved = repairedTotal > originalTotal || (clearedHard && repairedTotal >= originalTotal);
  if (!improved && rawDraft.trim().length > 0) {
    return { accepted: false, reason: "no_net_improvement", repairedVerdict };
  }

  return { accepted: true, repairedVerdict };
}

/** Zero-cost deterministic fallback when a hint reply leaks a spoiler and repair cannot run. */
export function deterministicHintSpoilerFallback(hintLead?: string): string {
  const lead = hintLead?.trim();
  return lead
    ? `先不直接揭晓最终结果，把注意力收束到最关键的下一步：${lead}\n\n请先写出这一步的中间变形或验证条件，我再帮你核对。`
    : "当前处于不剧透提示模式，请先检查题干给出的已知条件与对应定理的前提是否满足，写出你的第一步变形，我再沿着你的思路往下点拨。";
}
