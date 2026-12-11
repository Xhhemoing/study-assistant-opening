import { z } from "zod";
import { classifyStudyMaterialTemplate, verifyMath1Subpart } from "@aistudy/domain";
import { getMath1Curriculum } from "../../../../../features/opening/practice/math1/math1-curriculum-loader";
import { MATH1_ATOM_LESSONS } from "../../../../../features/opening/practice/math1/math1-lessons-data";
import { computeMath1DiagnosticReport } from "../../../../../features/opening/practice/math1-exam-store";

const headers = { "Cache-Control": "no-store" };

const requestSchema = z.discriminatedUnion("action", [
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

export async function GET() {
  return Response.json(
    {
      curriculum: getMath1Curriculum(),
      liveModelReady: isLiveModelConfigured(),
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
  if (data.action === "score_diagnostic") {
    const report = computeMath1DiagnosticReport(getMath1Curriculum(), data.answers);
    return Response.json({ report }, { headers });
  }
  if (data.action === "adapt_material") {
    const adaptation = classifyStudyMaterialTemplate({
      title: data.title,
      rawText: data.rawText,
      daysUntilExam: data.daysUntilExam,
    });
    return Response.json({ adaptation }, { headers });
  }
  if (data.action === "ask_lesson_tutor") {
    const curriculum = getMath1Curriculum();
    const atom = curriculum.atoms.find((a) => a.id === data.atomId);
    const lesson = MATH1_ATOM_LESSONS[data.atomId];
    if (!atom || !lesson) {
      return Response.json({ error: `Unknown atom: ${data.atomId}` }, { status: 404, headers });
    }
    const liveReply = await askLiveBackendModel(
      `${atom.id} ${atom.titleZh} (${atom.titleEn})`,
      `Core formula: ${atom.coreFormula}\nTheorem: ${atom.theoremStatementEn}`,
      lesson.hookIntuitionZh,
      lesson.coreBlocks.map((b) => `${b.label}: ${b.formula} (${b.noteZh})`).join(" | "),
      atom.commonTraps.join("; "),
      data.question,
    );
    if (liveReply) {
      return Response.json({ reply: liveReply, source: "live_model" }, { headers });
    }
    const fallback = [
      `针对「${atom.id} ${atom.titleZh}」的通俗拆解：`,
      `1. 核心直觉：${lesson.hookIntuitionZh}`,
      `2. 关键公式：$${atom.coreFormula}$`,
      `3. 考场避坑：${atom.commonTraps[0] ?? "注意先逐条验证定理前提再计算。"}`,
    ].join("\n");
    return Response.json({ reply: fallback, source: "deterministic" }, { headers });
  }

  const found = findItem(data.itemKind, data.itemId);
  if (!found) {
    return Response.json({ error: `Unknown item: ${data.itemId}` }, { status: 404, headers });
  }

  if (data.action === "verify_item") {
    const item = found.item;
    const result = verifyMath1Subpart({
      kind: item.verifierKind,
      userInput: data.userInput,
      expectedExpr: item.expectedAnswerExpr,
      expectedNumeric: item.expectedNumeric,
      acceptedEquivalents: item.acceptedEquivalents,
      requireUnitVector: item.requireUnitVector,
      commonTraps: item.commonTraps,
      checkedJustifyIds: data.checkedJustifyIds ?? [],
      requiredJustifyCount: item.justifyChecklist.length,
      usedHint: data.usedHint ?? false,
    });
    return Response.json({ result }, { headers });
  }

  // ask_tutor
  const item = found.item;
  const liveReply = await askLiveBackendModel(
    found.problemTitle,
    item.promptEn,
    item.l1Hint,
    item.l2Hint,
    "trapNote" in item ? item.trapNote : item.twistNote,
    data.question,
    data.userDraft,
  );

  if (liveReply) {
    return Response.json({ reply: liveReply, source: "live_model" }, { headers });
  }

  const trap = "trapNote" in item ? item.trapNote : item.twistNote;
  const fallbackReply = [
    `针对「${found.problemTitle}」的定向点拨（不直接剧透最终数）：`,
    `1. 破题思路：${item.l1Hint}`,
    `2. 关键定理与公式：${item.l2Hint}`,
    `3. 考场避坑提醒：${trap}`,
    `4. 记得对照右侧 ${item.justifyChecklist.length} 条 Justify 必写前提逐条核验。`,
  ].join("\n");

  return Response.json({ reply: fallbackReply, source: "deterministic" }, { headers });
}
