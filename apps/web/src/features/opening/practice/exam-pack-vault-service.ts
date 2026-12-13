import "server-only";
import crypto from "node:crypto";
import {
  compileArbitraryExamPack,
  evaluateMathExpression,
  normalizeMathExpr,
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

export function compileAndSealExamPack(input: {
  title?: string;
  rawText: string;
  daysUntilExam?: number;
}): { publicPack: CompiledExamPack; vaultToken: string } {
  const { publicPack, sealedVault } = compileArbitraryExamPack(input);
  return {
    publicPack,
    vaultToken: sealExamVaultToken(publicPack.packId, sealedVault),
  };
}

export function gradeCompiledExamItem(input: {
  packId: string;
  vaultToken: string;
  itemId: string;
  capability: MaterialCoverageCapability;
  userAnswer: string;
  assisted?: boolean;
}):
  | { ok: false; error: string }
  | {
      ok: true;
      verified: boolean;
      correct: boolean | null;
      masteryOutcome: "hollow" | "retry" | "self_check";
      revealedSpoiler: string | null;
      feedbackZh: string;
    } {
  const vault = unsealExamVaultToken(input.packId, input.vaultToken);
  if (!vault) {
    return { ok: false, error: "试卷封存凭据无效或已损坏，请重新导入试卷。" };
  }
  const entry = vault[input.itemId];
  if (input.capability === "unverified_refused") {
    return {
      ok: true,
      verified: false,
      correct: null,
      masteryOutcome: "self_check",
      revealedSpoiler: entry?.rawSpoiler || null,
      feedbackZh: "本题超出确定性验算范围，系统不伪造机器判分；请对照已解封解析自行核验，不计入独立掌握认证。",
    };
  }
  const trimmed = input.userAnswer.trim();
  if (!trimmed) {
    return { ok: false, error: "请先作答后再提交核验。" };
  }
  if (!entry || (!entry.choiceOption && entry.acceptedExprs.length === 0)) {
    return {
      ok: true,
      verified: false,
      correct: null,
      masteryOutcome: "self_check",
      revealedSpoiler: entry?.rawSpoiler || null,
      feedbackZh: "该题未提取到闭式标准答案，已切换为对照自核模式。",
    };
  }

  let matched = false;
  if (entry.choiceOption) {
    matched = trimmed.toUpperCase() === entry.choiceOption;
  } else {
    const normUser = normalizeMathExpr(trimmed);
    const numUser = evaluateMathExpression(trimmed);
    matched = entry.acceptedExprs.some((exp) => {
      if (exp.startsWith("0x")) return trimmed.toLowerCase() === exp;
      if (normUser === exp) return true;
      const numExp = evaluateMathExpression(exp);
      return numUser !== null && numExp !== null && Math.abs(numUser - numExp) <= 1e-5 * Math.max(1, Math.abs(numExp));
    });
  }

  return {
    ok: true,
    verified: true,
    correct: matched,
    // Public compiled-pack practice caps at hollow (no 48h blind transfer evidence here); assisted is always zero-weight
    masteryOutcome: matched ? "hollow" : "retry",
    revealedSpoiler: entry.rawSpoiler || null,
    feedbackZh: matched
      ? input.assisted
        ? "核验通过（受助零权，仅记入练习记录，不计独立掌握）。"
        : "本次核验通过（空心练习记录）；独立掌握需通过 48 小时后无提示新变式复测。"
      : "核验未通过，请对照思路检查关键步骤后重练。",
  };
}
