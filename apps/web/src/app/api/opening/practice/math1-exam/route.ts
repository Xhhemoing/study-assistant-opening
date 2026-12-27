import { z } from "zod";
import { cookieAuthBaseUrl } from "../../../../../middleware";
import { isAllowedCookieAuthOrigin } from "../../../../../features/opening/access-policy";
import { reviewProof } from "../../../../../features/opening/practice/proof-review-service";
import { verifyMath1Subpart } from "@aistudy/domain";
import { handoutAction, handoutActions } from "../../../../../features/opening/practice/handout-retest-service";
import {
  checkMath1AiRateLimit,
  loadMath1CloudState,
  math1PersistedStateSchema,
  resolveMath1SyncIdentity,
  saveMath1CloudState,
  tryResolveAuthenticatedUserId,
} from "../../../../../features/opening/practice/math1-cloud-service";
import { getMath1Curriculum } from "../../../../../features/opening/practice/math1/math1-curriculum-loader";
import { MATH1_ATOM_LESSONS } from "../../../../../features/opening/practice/math1/math1-lessons-data";
import { computeMath1DiagnosticReport } from "../../../../../features/opening/practice/math1-exam-store";
import { math1ReviewSchema } from "../../../../../features/opening/practice/math1-exam-types";
import { reviewMath1 } from "../../../../../features/opening/practice/math1-review-service";
import {
  askMath1LiveTutor,
  isMath1LiveModelReady,
  type Math1TutorBlockedReason,
} from "../../../../../features/opening/practice/math1-tutor-service";

function fallbackNoticeForBlockedReason(reason: Math1TutorBlockedReason): string | null {
  if (reason === "auth_required") {
    return "> 免登录模式下实时 AI 导师暂不可用，请登录账号解锁实时追问；以下为离线精讲点拨。";
  }
  if (reason === "monthly_firewall") {
    return "> 本月 AI 伴学额度已达上限，已自动切换为离线精讲点拨。";
  }
  if (reason === "daily_budget") {
    return "> 今日 AI 伴学额度已达上限，已自动切换为离线精讲点拨。";
  }
  if (reason === "provider_unavailable") {
    return "> 实时 AI 服务暂时不可用，已自动切换为离线精讲点拨。";
  }
  return null;
}

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

const proofItem = {
  packId: z.string().min(1).max(80),
  vaultToken: z.string().min(16).max(32_000),
  itemId: z.string().min(1).max(32),
};

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("review_proof"), ...proofItem, proof: z.string().min(1).max(8000) }).strict(),
  z.object({ action: z.literal("review_subpart_proof"), itemId: z.string().min(1).max(32), proof: z.string().min(1).max(8000) }).strict(),
  z.object({
    action: z.literal("review_math1"),
    syncCode: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{5,47}$/).optional(),
    review: math1ReviewSchema,
  }).strict(),
  z
    .object({
      action: z.literal("verify_item"),
      itemKind: z.enum(["subpart", "variant"]),
      itemId: z.string().min(1).max(32),
      userInput: z.string().max(8000),
      checkedJustifyIds: z.array(z.string().max(48)).max(20).optional(),
      usedHint: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("ask_tutor"),
      itemKind: z.enum(["subpart", "variant"]),
      itemId: z.string().min(1).max(32),
      question: z.string().min(1).max(600),
      userDraft: z.string().max(400).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("score_diagnostic"),
      answers: z.record(z.string().max(16), z.enum(["a", "b", "c", "d"])),
    })
    .strict(),
  ...handoutActions,
  z
    .object({
      action: z.literal("ask_lesson_tutor"),
      atomId: z.string().min(1).max(16),
      question: z.string().min(1).max(600),
    })
    .strict(),
  z
    .object({
      action: z.literal("sync_load"),
      syncCode: z.string().max(64).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("sync_save"),
      syncCode: z.string().max(64).optional(),
      state: math1PersistedStateSchema,
    })
    .strict(),
]);

function findItem(itemKind: "subpart" | "variant", itemId: string) {
  const curriculum = getMath1Curriculum();
  if (itemKind === "subpart") {
    for (const p of curriculum.mockProblems) {
      const found = p.subparts.find((s) => s.id === itemId);
      if (found) return { problemTitle: `${p.numberLabel} (${found.label})`, item: found };
    }
    return null;
  }
  const v = curriculum.variantProblems.find((x) => x.id === itemId);
  return v ? { problemTitle: v.titleZh, item: v } : null;
}

export async function GET(request: Request) {
  const userId = await tryResolveAuthenticatedUserId(request);
  return Response.json(
    {
      curriculum: getMath1Curriculum(),
      liveModelReady: isMath1LiveModelReady(),
      authenticated: Boolean(userId),
    },
    { headers },
  );
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }

  const parsed = requestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid request payload.", issues: parsed.error.issues },
      { status: 400, headers },
    );
  }

  const data = parsed.data;
  if (data.action === "review_proof" || data.action === "review_subpart_proof") {
    const base = cookieAuthBaseUrl(process.env, new URL(request.url).origin);
    if (!base || !isAllowedCookieAuthOrigin(request.headers.get("origin"), base)
        || request.headers.get("sec-fetch-site") === "cross-site") {
      return Response.json({ error: "origin" }, { status: 403, headers });
    }
    const input = data.action === "review_proof" ? data : {
      proof: data.proof,
      question: getMath1Curriculum().mockProblems.flatMap(problem => problem.subparts
        .filter(s => s.id === data.itemId && s.verifierKind === "proof_check")
        .map(s => [problem.stemZh, s.promptZh].join("\n")))[0] ?? "",
    };
    const { status, ...body } = await reviewProof(request, input);
    return Response.json(body, { status, headers });
  }
  if (data.action === "review_math1") return reviewMath1(request, data.review, data.syncCode);
  if (data.action === "score_diagnostic") {
    const report = computeMath1DiagnosticReport(getMath1Curriculum(), data.answers);
    return Response.json({ report }, { headers });
  }
  if (data.action === "adapt_material" || data.action === "open_compiled_variant" || data.action === "open_proof_guide" ||
      data.action === "grade_compiled_item" || data.action === "sync_handout_retests") {
    return handoutAction(request, data);
  }
  if (data.action === "sync_load") {
    const identity = await resolveMath1SyncIdentity(request, data.syncCode);
    if (identity.mode === "none") {
      return Response.json(
        { synced: false, mode: "none", state: null, updatedAt: null },
        { headers },
      );
    }
    const loaded = await loadMath1CloudState(identity.scopeHash);
    return Response.json(
      {
        synced: true,
        mode: identity.mode,
        backend: loaded.backend,
        state: loaded.envelope?.state ?? null,
        updatedAt: loaded.envelope?.updatedAt ?? null,
      },
      { headers },
    );
  }
  if (data.action === "sync_save") {
    const identity = await resolveMath1SyncIdentity(request, data.syncCode);
    if (identity.mode === "none") {
      return Response.json(
        { error: "请先登录账号或生成/输入有效个人同步码（6–48 位字母数字）。" },
        { status: 400, headers },
      );
    }
    try {
      const saved = await saveMath1CloudState(identity.scopeHash, data.state);
      return Response.json(
        {
          ok: true,
          mode: identity.mode,
          backend: saved.backend,
          updatedAt: saved.updatedAt,
        },
        { headers },
      );
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "云端保存失败" },
        { status: 400, headers },
      );
    }
  }
  if (data.action === "ask_lesson_tutor") {
    const curriculum = getMath1Curriculum();
    const atom = curriculum.atoms.find((a) => a.id === data.atomId);
    const lesson = MATH1_ATOM_LESSONS[data.atomId];
    if (!atom || !lesson) {
      return Response.json({ error: `Unknown atom: ${data.atomId}` }, { status: 404, headers });
    }
    const authUserId = await tryResolveAuthenticatedUserId(request);
    const rate = checkMath1AiRateLimit(request, authUserId);
    const live = rate.allowed
      ? await askMath1LiveTutor({
          request,
          task: "tutor.explain",
          problemTitle: `${atom.id} ${atom.titleZh} (${atom.titleEn})`,
          promptEn: `Core formula: ${atom.coreFormula}\nTheorem: ${atom.theoremStatementEn}`,
          l1Hint: lesson.hookIntuitionZh,
          l2Hint: lesson.coreBlocks.map((b) => `${b.label}: ${b.formula} (${b.noteZh})`).join(" | "),
          trapNote: atom.commonTraps.join("; "),
          question: data.question,
        })
      : { text: null, firewallBlocked: false, blockedReason: null as Math1TutorBlockedReason };
    if (live.text) {
      return Response.json(
        { reply: live.text, source: "live_model", remainingQuota: rate.remainingShort },
        { headers },
      );
    }
    const fallback = [
      rate.allowed ? null : `> ${rate.reason}`,
      fallbackNoticeForBlockedReason(live.blockedReason),
      `针对「${atom.id} ${atom.titleZh}」的通俗拆解：`,
      `1. 核心直觉：${lesson.hookIntuitionZh}`,
      `2. 关键公式：$${atom.coreFormula}$`,
      `3. 考场避坑：${atom.commonTraps[0] ?? "注意先逐条验证定理前提再计算。"}`,
    ]
      .filter(Boolean)
      .join("\n");
    return Response.json(
      {
        reply: fallback,
        source: rate.allowed ? "deterministic" : "rate_limited_deterministic",
        rateLimited: !rate.allowed,
        ...(live.firewallBlocked ? { firewallBlocked: true } : {}),
        ...(live.blockedReason ? { blockedReason: live.blockedReason } : {}),
      },
      { headers },
    );
  }

  const found = findItem(data.itemKind, data.itemId);
  if (!found) {
    return Response.json({ error: `Unknown item: ${data.itemId}` }, { status: 404, headers });
  }

  if (data.action === "verify_item") {
    const item = found.item;
    if (item.verifierKind !== "proof_check" && data.userInput.length > 400) {
      return Response.json({ error: "Invalid request payload." }, { status: 400, headers });
    }
    const checked = data.checkedJustifyIds ?? [];
    const allowed = new Set(item.justifyChecklist.map(condition => condition.id));
    if (new Set(checked).size !== checked.length || checked.some(id => !allowed.has(id))) {
      return Response.json({ error: "请重新核对本题的证明条件。" }, { status: 400, headers });
    }
    const result = verifyMath1Subpart({
      kind: item.verifierKind,
      userInput: data.userInput,
      expectedExpr: item.expectedAnswerExpr,
      expectedNumeric: item.expectedNumeric,
      acceptedEquivalents: item.acceptedEquivalents,
      requireUnitVector: item.requireUnitVector,
      commonTraps: item.commonTraps,
      checkedJustifyIds: checked,
      requiredJustifyCount: item.justifyChecklist.length,
      usedHint: data.usedHint ?? false,
    });
    // This public practice endpoint has no sealed delayed-transfer evidence.
    return Response.json({
      result: { ...result, masteryOutcome: result.masteryOutcome === "solid" ? "hollow" : result.masteryOutcome },
    }, { headers });
  }

  // ask_tutor
  const item = found.item;
  const authUserId = await tryResolveAuthenticatedUserId(request);
  const rate = checkMath1AiRateLimit(request, authUserId);
  const forbiddenAnswerTokens = [
    item.expectedAnswerExpr,
    item.expectedNumeric !== undefined ? String(item.expectedNumeric) : "",
    ...(item.acceptedEquivalents ?? []),
  ].filter((tok): tok is string => Boolean(tok && tok.trim().length >= 1));
  const live = rate.allowed
    ? await askMath1LiveTutor({
        request,
        task: "tutor.hint",
        problemTitle: found.problemTitle,
        promptEn: item.promptEn,
        l1Hint: item.l1Hint,
        l2Hint: item.l2Hint,
        trapNote: "trapNote" in item ? item.trapNote : item.twistNote,
        question: data.question,
        userDraft: data.userDraft,
        forbiddenAnswerTokens,
      })
    : { text: null, firewallBlocked: false, blockedReason: null as Math1TutorBlockedReason };

  if (live.text) {
    return Response.json(
      { reply: live.text, source: "live_model", remainingQuota: rate.remainingShort },
      { headers },
    );
  }

  const trap = "trapNote" in item ? item.trapNote : item.twistNote;
  const fallbackReply = [
    rate.allowed ? null : `> ${rate.reason}`,
    fallbackNoticeForBlockedReason(live.blockedReason),
    `针对「${found.problemTitle}」的定向点拨（不直接剧透最终数）：`,
    `1. 破题思路：${item.l1Hint}`,
    `2. 关键定理与公式：${item.l2Hint}`,
    `3. 考场避坑提醒：${trap}`,
    `4. 记得对照右侧 ${item.justifyChecklist.length} 条 Justify 必写前提逐条核验。`,
  ]
    .filter(Boolean)
    .join("\n");

  return Response.json(
    {
      reply: fallbackReply,
      source: rate.allowed ? "deterministic" : "rate_limited_deterministic",
      rateLimited: !rate.allowed,
      ...(live.firewallBlocked ? { firewallBlocked: true } : {}),
      ...(live.blockedReason ? { blockedReason: live.blockedReason } : {}),
    },
    { headers },
  );
}
