import { z } from "zod";
import {
  buildMaterialCoverageManifest,
  classifyStudyMaterialTemplate,
  verifyMath1Subpart,
  type MaterialCoverageItem,
} from "@aistudy/domain";
import { matchCapturedProblem } from "../../../../../features/opening/practice/lf1-verifier-service";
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

const headers = { "Cache-Control": "no-store" };

const requestSchema = z.discriminatedUnion("action", [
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
      userInput: z.string().max(400),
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
  z
    .object({
      action: z.literal("adapt_material"),
      title: z.string().max(160).optional(),
      rawText: z.string().min(10).max(20_000),
      daysUntilExam: z.number().int().min(0).max(365).optional(),
    })
    .strict(),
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

function isLiveModelConfigured(): boolean {
  return Boolean(
    process.env.OPENING_MODEL_API_KEY?.trim() &&
      process.env.OPENING_MODEL_BASE_URL?.trim() &&
      process.env.OPENING_MODEL_NAME?.trim(),
  );
}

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

async function askLiveBackendModel(
  problemTitle: string,
  promptEn: string,
  l1Hint: string,
  l2Hint: string,
  trapNote: string,
  question: string,
  userDraft?: string,
): Promise<string | null> {
  if (!isLiveModelConfigured()) return null;
  const baseUrl = process.env.OPENING_MODEL_BASE_URL!.replace(/\/+$/, "");
  const apiKey = process.env.OPENING_MODEL_API_KEY!;
  const model = process.env.OPENING_MODEL_NAME!;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 450,
        messages: [
          {
            role: "system",
            content:
              "You are a rigorous Mathematics I (Calculus of Several Variables, Units 7–12) final-exam tutor. Answer in concise Chinese with exact English mathematical terms/hypotheses. Never flatter wrong steps. Guide the student without dumping the final numeric answer unless they explicitly ask for verification of a theorem statement.",
          },
          {
            role: "user",
            content: [
              `Problem: ${problemTitle}`,
              `Statement: ${promptEn}`,
              `Key direction (L1): ${l1Hint}`,
              `Theorem/Formula (L2): ${l2Hint}`,
              `Exam trap: ${trapNote}`,
              userDraft ? `Student current draft: ${userDraft}` : "",
              `Student question: ${question}`,
            ]
              .filter(Boolean)
              .join("\n"),
          },
        ],
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content?.trim();
    return content && content.length > 0 ? content : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: Request) {
  const userId = await tryResolveAuthenticatedUserId(request);
  return Response.json(
    {
      curriculum: getMath1Curriculum(),
      liveModelReady: isLiveModelConfigured(),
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
  if (data.action === "review_math1") return reviewMath1(request, data.review, data.syncCode);
  if (data.action === "score_diagnostic") {
    const report = computeMath1DiagnosticReport(getMath1Curriculum(), data.answers);
    return Response.json({ report }, { headers });
  }
  if (data.action === "adapt_material") {
    const baseAdaptation = classifyStudyMaterialTemplate({
      title: data.title,
      rawText: data.rawText,
      daysUntilExam: data.daysUntilExam,
    });
    const curriculum = getMath1Curriculum();
    const verifiableAtomIds = new Set(curriculum.atoms.map((a) => a.id));
    const coverageItems: MaterialCoverageItem[] = baseAdaptation.extractedProblemSnippets.map((snip) => {
      const captured = matchCapturedProblem(snip.prompt);
      if (captured.kind === "matched") {
        return {
          id: snip.id,
          label: snip.label,
          capability: "step_verifiable",
          engineLabelZh: captured.subject.startsWith("cs408") ? "408 状态机确定性轨迹" : "高数符号逐步验算",
          reasonZh: `实测命中确定性题族 ${captured.problemId}，支持逐步反例裁决。`,
        };
      }
      const matchedKnownAtoms = snip.matchedAtomIds.filter((aid) => verifiableAtomIds.has(aid));
      if (matchedKnownAtoms.length > 0) {
        return {
          id: snip.id,
          label: snip.label,
          capability: "final_only",
          engineLabelZh: "Units 7–12 终值/前提对标",
          reasonZh: `关联考点 ${matchedKnownAtoms.join("/")}，可核对同类终值与前提清单，但不对任意新题步骤做硬承诺。`,
        };
      }
      return {
        id: snip.id,
        label: snip.label,
        capability: "unverified_refused",
        engineLabelZh: "超出确定性覆盖 · 主动拒答",
        reasonZh: "未命中现有高数/408 确定性验算器，系统不伪装可判分，仅保留摘录供自检。",
      };
    });
    const adaptation = {
      ...baseAdaptation,
      coverageManifest: buildMaterialCoverageManifest(coverageItems),
    };
    return Response.json({ adaptation }, { headers });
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
    const liveReply = rate.allowed
      ? await askLiveBackendModel(
          `${atom.id} ${atom.titleZh} (${atom.titleEn})`,
          `Core formula: ${atom.coreFormula}\nTheorem: ${atom.theoremStatementEn}`,
          lesson.hookIntuitionZh,
          lesson.coreBlocks.map((b) => `${b.label}: ${b.formula} (${b.noteZh})`).join(" | "),
          atom.commonTraps.join("; "),
          data.question,
        )
      : null;
    if (liveReply) {
      return Response.json(
        { reply: liveReply, source: "live_model", remainingQuota: rate.remainingShort },
        { headers },
      );
    }
    const fallback = [
      rate.allowed ? null : `> ${rate.reason}`,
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
  const liveReply = rate.allowed
    ? await askLiveBackendModel(
        found.problemTitle,
        item.promptEn,
        item.l1Hint,
        item.l2Hint,
        "trapNote" in item ? item.trapNote : item.twistNote,
        data.question,
        data.userDraft,
      )
    : null;

  if (liveReply) {
    return Response.json(
      { reply: liveReply, source: "live_model", remainingQuota: rate.remainingShort },
      { headers },
    );
  }

  const trap = "trapNote" in item ? item.trapNote : item.twistNote;
  const fallbackReply = [
    rate.allowed ? null : `> ${rate.reason}`,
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
    },
    { headers },
  );
}
