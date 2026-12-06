/**
 * v4.6 IELTS Writing Draft Authenticity Guard (R9/R10):
 * Document-level 5-gram similarity against AI reference passages shown in the current session.
 * Never blocks or falsely flags learners pasting their own draft from Word/Notion.
 */

export type IeltsDraftCheckResult = {
  /** Overlap ratio in [0, 1] between learner draft 5-grams and session AI reference 5-grams. */
  overlapRatio: number;
  /** True only when overlap exceeds 45% (0.45) AND draft has enough tokens to compare fairly. */
  flaggedAsAiReferenceCopy: boolean;
  /** Calm, non-accusatory learner receipt copy. */
  receiptLabel: string;
};

const MIN_COMPARABLE_WORDS = 12;
const OVERLAP_THRESHOLD = 0.45;

function tokenizeNormalizedWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function buildFiveGrams(words: readonly string[]): Set<string> {
  const grams = new Set<string>();
  if (words.length < 5) return grams;
  for (let i = 0; i <= words.length - 5; i += 1) {
    grams.add(words.slice(i, i + 5).join(" "));
  }
  return grams;
}

export function evaluateIeltsDraftOverlap(
  draftText: string,
  sessionAiReferenceTexts: readonly string[],
): IeltsDraftCheckResult {
  const draftWords = tokenizeNormalizedWords(draftText);
  if (draftWords.length < MIN_COMPARABLE_WORDS || sessionAiReferenceTexts.length === 0) {
    return {
      overlapRatio: 0,
      flaggedAsAiReferenceCopy: false,
      receiptLabel: "独立草稿 · 正常进入写作批改",
    };
  }

  const draftGrams = buildFiveGrams(draftWords);
  if (draftGrams.size === 0) {
    return {
      overlapRatio: 0,
      flaggedAsAiReferenceCopy: false,
      receiptLabel: "独立草稿 · 正常进入写作批改",
    };
  }

  const refGrams = new Set<string>();
  for (const refText of sessionAiReferenceTexts) {
    for (const gram of buildFiveGrams(tokenizeNormalizedWords(refText))) {
      refGrams.add(gram);
    }
  }

  if (refGrams.size === 0) {
    return {
      overlapRatio: 0,
      flaggedAsAiReferenceCopy: false,
      receiptLabel: "独立草稿 · 正常进入写作批改",
    };
  }

  let matched = 0;
  for (const gram of draftGrams) {
    if (refGrams.has(gram)) matched += 1;
  }

  const overlapRatio = Number((matched / draftGrams.size).toFixed(3));
  const flaggedAsAiReferenceCopy = overlapRatio > OVERLAP_THRESHOLD;

  return {
    overlapRatio,
    flaggedAsAiReferenceCopy,
    receiptLabel: flaggedAsAiReferenceCopy
      ? "检测到较高比例与本轮 AI 参考范文重合，本轮记录为辅助改写练习，不计入独立评估。"
      : "独立草稿 · 正常进入写作批改",
  };
}
