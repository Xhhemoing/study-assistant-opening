import "server-only";
import crypto from "node:crypto";
import {
  areScalarMathExpressionsEquivalent,
  BLIND_DELAY_MS,
  checkExamFields,
  compileArbitraryExamPack,
  evaluateMathExpression,
  hasAmbiguousNumberJoin,
  type CompiledExamPack,
  type MaterialCoverageCapability,
  type SealedSpoilerEntry,
} from "@aistudy/domain";

function deriveVaultKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const secret = env.AUTH_SECRET?.trim();
  if (!secret) {
    if (env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET is required in production for exam-pack spoiler vault encryption");
    }
    return crypto.createHash("sha256").update("aistudy-exam-vault-local-dev").digest();
  }
  return crypto.createHash("sha256").update(`exam-vault:${secret}`).digest();
}

export function sealExamVaultToken(
  packId: string,
  vault: Readonly<Record<string, SealedSpoilerEntry>>,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const key = deriveVaultKey(env);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(packId, "utf8"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(vault), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function unsealExamVaultToken(
  packId: string,
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): Readonly<Record<string, SealedSpoilerEntry>> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) return null;
  try {
    const key = deriveVaultKey(env);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
    decipher.setAAD(Buffer.from(packId, "utf8"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plain) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, SealedSpoilerEntry>) : null;
  } catch {
    return null;
  }
}

// Guest and pre-sync packs keep their original format. Signed-in packs and
// their variants can only be read in the workspace that received them.
export function sealHandout(packId: string, vault: Readonly<Record<string, SealedSpoilerEntry>>, owner?: string) {
  return owner ? "acct." + sealExamVaultToken(JSON.stringify([owner, packId]), vault) : sealExamVaultToken(packId, vault);
}

export function readHandout(packId: string, token: string, owner?: string) {
  if (!token.startsWith("acct.")) return unsealExamVaultToken(packId, token);
  return owner ? unsealExamVaultToken(JSON.stringify([owner, packId]), token.slice(5)) : null;
}

export function compileAndSealExamPack(input: {
  asProof?: boolean;
  title?: string;
  rawText: string;
  daysUntilExam?: number;
}, owner?: string): { publicPack: CompiledExamPack; vaultToken: string } {
  const { publicPack, sealedVault } = compileArbitraryExamPack(input);
  const vaultRev = crypto
    .createHmac("sha256", deriveVaultKey())
    .update(JSON.stringify(sealedVault), "utf8")
    .digest("hex")
    .slice(0, 10);
  const versionedPack: CompiledExamPack = {
    ...publicPack,
    packId: `${publicPack.packId}_v${vaultRev}`,
  };
  return {
    publicPack: versionedPack,
    vaultToken: sealHandout(versionedPack.packId, sealedVault, owner),
  };
}

export function variantReceipt(packId: string, itemId: string, dueAt: number, owner?: string) {
  return crypto.createHmac("sha256", deriveVaultKey())
    .update(JSON.stringify(["exam-variant", packId, itemId, dueAt, ...(owner ? [owner] : [])])).digest("hex");
}

export function matchesPlan(plan: { packId: string; itemId: string; dueAt: number; receipt: string }, owner?: string) {
  const expected = variantReceipt(plan.packId, plan.itemId, plan.dueAt, owner);
  return /^[a-f0-9]{64}$/.test(plan.receipt) && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(plan.receipt));
}

export function challengeKey(prompt: string) {
  return crypto.createHash("sha256").update(prompt).digest("hex");
}

export function openCompiledVariant(input: {
  packId: string; itemId: string; vaultToken: string;
  receipt: string; dueAt: number; round: "now" | "retest";
}, owner?: string) {
  const { packId, itemId, dueAt, round } = input;
  if (!matchesPlan(input, owner) && !(owner && !input.vaultToken.startsWith("acct.") && matchesPlan(input))) {
    return { error: "复测凭据无效，请重新提交原题。", status: 400 } as const;
  }
  if (round === "retest" && Date.now() < dueAt) {
    return { error: "还没到复测时间。", status: 409 } as const;
  }
  const source = readHandout(packId, input.vaultToken, owner)?.[itemId];
  const variant = source?.variants?.[round === "now" ? 0 : 1];
  if (!variant) return { error: "没有找到这道题的变式。", status: 400 } as const;
  const variantId = `${itemId}-${round}`;
  const variantPackId = `${packId}-${variantId}`;
  return {
    packId: variantPackId, itemId: variantId, prompt: variant.prompt,
    practiceFocus: source.practiceFocus, check: variant.check,
    vaultToken: sealHandout(variantPackId, {
      [variantId]: { rawSpoiler: variant.answer, choiceOption: null, capability: "final_only",
        acceptedExprs: [variant.answer], numericTarget: source.numericTarget, practiceFocus: source.practiceFocus,
        check: variant.check, explanation: variant.explanation,
        ...(variant.check && round === "retest" ? { transferKey: challengeKey(variant.prompt) } : {}) },
    }, owner),
  };
}

export function gradeCompiledExamItem(input: {
  packId: string;
  vaultToken: string;
  itemId: string;
  capability: MaterialCoverageCapability;
  userAnswer: string;
  assisted?: boolean;
  revealSpoiler?: boolean;
}, owner?: string):
  | { ok: false; error: string; code?: "missing_operator" | "motion_format" | "field_format" }
  | {
      ok: true;
      verified: boolean;
      correct: boolean | null;
      masteryOutcome: "hollow" | "retry" | "self_check";
      revealedSpoiler: string | null;
      feedbackZh: string;
      mismatched?: number[];
      variantPlan?: { dueAt: number; receipt: string };
    } {
  const vault = readHandout(input.packId, input.vaultToken, owner);
  if (!vault) {
    return { ok: false, error: "试卷封存凭据无效或已损坏，请重新导入试卷。" };
  }
  const entry = Object.hasOwn(vault, input.itemId) ? vault[input.itemId] : undefined;
  if (!entry?.proofPrompt && input.userAnswer.length > 400) return { ok: false, error: "答案过长。" };
  const answer = input.userAnswer.trim();
  const trimmed = entry?.numericTarget === "x" ? answer.replace(/^x\s*=\s*/, "") : answer;
  const selfCheck = entry?.capability === "unverified_refused" ||
    !entry || (!entry.structuredPrompt && !entry.choiceOption && entry.acceptedExprs.length === 0);
  if (!trimmed && (selfCheck || !input.revealSpoiler)) {
    return { ok: false, error: "请先作答后再提交核验。" };
  }
  if (selfCheck) {
    const reference = entry?.rawSpoiler || null;
    return {
      ok: true,
      verified: false,
      correct: null,
      masteryOutcome: "self_check",
      revealedSpoiler: reference,
      feedbackZh: reference
        ? "请对照参考解析检查你的思路。本题不自动判分。"
        : "没有找到参考答案，请自行核对。本题不自动判分。",
    };
  }

  let matched = false;
  let mismatched: number[] | undefined;
  if (trimmed && !input.revealSpoiler) {
    if (entry.structuredPrompt) {
      const wrong = checkExamFields(entry.structuredPrompt, entry.rawSpoiler, input.userAnswer);
      if (!wrong) return { ok: false, code: "field_format", error: "分项格式不匹配，请按每一栏分别作答。" };
      mismatched = wrong;
      matched = !wrong.length;
    } else if (entry.check) {
      const expected = entry.acceptedExprs[0]!.split(";").map(s => s.trim());
      const parts = answer.split(/[;；]/).map(s => s.trim());
      if (parts.length !== expected.length || parts.some(s => !s)) {
        return { ok: false, code: "field_format", error: "请把判断依据和结果都填完，再一起核对。" };
      }
      mismatched = expected.flatMap((value, i) => {
        const part = parts[i]!;
        if (entry.check === "form" && i === 2) return part === value ? [] : [i];
        const number = hasAmbiguousNumberJoin(part) ? null : evaluateMathExpression(part);
        return number !== null && Math.abs(number - evaluateMathExpression(value)!) < 1e-8 ? [] : [i];
      });
      matched = !mismatched.length;
    } else if (!entry.choiceOption && hasAmbiguousNumberJoin(trimmed)) {
      return { ok: false, code: "missing_operator", error: "请在相邻的数之间写明运算符，带分数可以写成整数加分数。" };
    } else if (entry.choiceOption) {
      matched = trimmed.toUpperCase() === entry.choiceOption;
    } else if (entry.practiceFocus === "motion") {
      const values = trimmed.split(/[;；]/).map((part, i) =>
        evaluateMathExpression(part.trim().replace(i === 0 ? /\s*m$/ : /\s*m\s*\/\s*s$/, "")));
      if (values.length !== 3 || values.includes(null)) {
        return { ok: false, code: "motion_format", error: "请分别填写路程（m）、平均速度和平均速率（m/s）。可用分数。" };
      }
      mismatched = entry.acceptedExprs[0]!.split(";").flatMap((part, i) =>
        Math.abs(values[i]! - evaluateMathExpression(part)!) < 1e-8 ? [] : [i]);
      matched = mismatched.length === 0;
    } else if (entry.numericTarget) {
      // A relative tolerance can admit an adjacent integer on large definite integrals.
      const value = evaluateMathExpression(trimmed);
      const target = evaluateMathExpression(entry.acceptedExprs[0]!);
      matched = value !== null && target !== null && Math.abs(value - target) < 1e-8;
    } else {
      const hasUpperTokens = (s: string) =>
        /[A-Z]/.test(s.replace(/\\[A-Za-z]+|\b(?:sin|cos|tan|sqrt|abs|ln|log|exp|det|tr|inv|pi)\b/gi, ""));
      const numUser = hasUpperTokens(trimmed) ? null : evaluateMathExpression(trimmed);
      matched = entry.acceptedExprs.some((exp) => {
        if (exp.startsWith("0x")) return trimmed.toLowerCase() === exp;
        if (areScalarMathExpressionsEquivalent(trimmed, exp)) return true;
        if (hasUpperTokens(exp) || hasUpperTokens(trimmed)) return false;
        const numExp = evaluateMathExpression(exp);
        return numUser !== null && numExp !== null && Math.abs(numUser - numExp) <= 1e-5 * Math.max(1, Math.abs(numExp));
      });
    }
  }

  const shouldReveal = matched || Boolean(input.revealSpoiler);
  const dueAt = Date.now() + BLIND_DELAY_MS;
  const spoilerDisplay =
    entry.rawSpoiler ||
    (entry.choiceOption
      ? `标准选项：${entry.choiceOption}`
      : entry.acceptedExprs[0]
        ? `参考答案：${entry.acceptedExprs[0]}`
        : null);

  return {
    ok: true,
    verified: true,
    correct: matched,
    ...(mismatched?.length ? { mismatched } : {}),
    // A same-method variant is practice even after the delay, never independent transfer evidence.
    masteryOutcome: matched ? "hollow" : "retry",
    ...(entry.variants && trimmed && !input.revealSpoiler && (matched || !entry.variants[1].check) ? {
      variantPlan: { dueAt, receipt: variantReceipt(input.packId, input.itemId, dueAt, owner) },
    } : {}),
    revealedSpoiler: shouldReveal ? [spoilerDisplay, entry.explanation].filter(Boolean).join("\n") || null : null,
    feedbackZh: matched
      ? input.assisted
        ? "核验通过（受助零权，仅记入练习记录，不计独立掌握）。"
        : "答案正确，已记为本次练习。"
      : input.revealSpoiler
        ? "已解封参考解析（本次记为受助查看，建议遮住解析后独立重推一遍）。"
        : "核验未通过，答案仍保持封存防剧透；请先定位关键步骤重练，或主动点击解封参考解析。",
  };
}
