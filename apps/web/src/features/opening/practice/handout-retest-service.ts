import "server-only";
import { handoutRetests } from "@aistudy/database";
import { ExamTableError, proofGuideFields } from "@aistudy/domain";
import { z } from "zod";
import { tryResolveMath1TutorContext } from "./math1-cloud-service";
import { recordCoverageGaps } from "../public-try/partner-cohort";
import {
  challengeKey, compileAndSealExamPack, gradeCompiledExamItem, matchesPlan, openCompiledVariant, readHandout, sealHandout, variantReceipt,
} from "./exam-pack-vault-service";

const packId = z.string().min(1).max(80);
const itemId = z.string().min(1).max(32);
const vaultToken = z.string().min(16).max(32_000);
const title = z.string().trim().max(160);
const plan = z.object({
  itemId, dueAt: z.number().int().positive().max(8.64e15 - 1), receipt: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const handoutActions = [
  z.object({ action: z.literal("open_proof_guide"), packId, vaultToken, itemId }).strict(),
  z.object({
    action: z.literal("adapt_material"), title: title.optional(),
    asProof: z.boolean().optional(),
    rawText: z.string().min(1).max(20_000), daysUntilExam: z.number().int().min(0).max(365).optional(),
  }).strict().refine(input => input.rawText.trim().length >= (input.asProof ? 1 : 10)),
  plan.extend({
    action: z.literal("open_compiled_variant"), packId, vaultToken: vaultToken.optional(), synced: z.literal(true).optional(), round: z.enum(["now", "retest"]),
  }).strict(),
  z.object({
    action: z.literal("grade_compiled_item"), packId, itemId, vaultToken, title: title.optional(),
    capability: z.enum(["step_verifiable", "final_only", "unverified_refused"]),
    userAnswer: z.string().max(8000), assisted: z.boolean().optional(), revealSpoiler: z.boolean().optional(),
    firstSight: z.boolean().optional(),
  }).strict(),
  z.object({
    action: z.literal("sync_handout_retests"),
    legacy: z.array(z.object({ packId, vaultToken, title, plans: z.array(plan).max(500) }).strict()).max(20).optional(),
  }).strict(),
] as const;

type HandoutAction = z.infer<(typeof handoutActions)[number]>;
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function handoutAction(request: Request, data: HandoutAction) {
  const expected = request.headers.get("x-opening-session-namespace");
  const session = expected ? await tryResolveMath1TutorContext(request) : null;
  const owner = session?.scope ? `${session.scope.ownerUserId}:${session.scope.workspaceId}` : undefined;
  if ((expected !== null || data.action === "sync_handout_retests") && expected !== owner) {
    return reply({ error: "请确认当前账号后再试。" }, 401);
  }
  if (data.action === "open_proof_guide") {
    const entry = readHandout(data.packId, data.vaultToken, owner)?.[data.itemId];
    const fields = entry && proofGuideFields(entry);
    return fields ? reply({ fields }) : reply({ error: "question" }, 400);
  }
  if (data.action === "adapt_material") {
    try {
      const { publicPack, vaultToken } = compileAndSealExamPack(data, owner);
      if (vaultToken.length > 32_000) return reply({ error: "解析较长，请分段导入。 Please import shorter sections." }, 413);
      // Guided prompts can disclose the proof strategy before the student asks for help.
      const items = publicPack.items.map(item => item.freeProof ? { ...item, fields: undefined } : item);
      if (session?.scope) recordCoverageGaps(session.scope.workspaceId, items);
      return reply({ adaptation: publicPack.adaptation, publicPack: { ...publicPack, items }, vaultToken });
    } catch (error) {
      if (error instanceof ExamTableError) return reply({ error: error.message }, 400);
      throw error;
    }
  }
  const queue = session?.sql && session.scope ? handoutRetests(session.sql, session.scope) : null;
  if (data.action === "sync_handout_retests") {
    if (!queue) return reply({ error: "请先登录。" }, 401);
    // Only the old authenticated browser namespace supplies these pre-sync
    // plans. Never accept browser verdicts, answers or a client-chosen deadline.
    const migrated = new Set<string>();
    for (const old of data.legacy ?? []) {
      const vault = readHandout(old.packId, old.vaultToken);
      if (!vault) continue;
      for (const item of old.plans) {
        if (migrated.has(item.receipt)) continue;
        const source = vault[item.itemId];
        if (!source?.variants || !matchesPlan({ ...item, packId: old.packId })) continue;
        await queue.schedule({
          ...item, packId: old.packId, title: old.title || "讲义",
          vaultToken: sealHandout(old.packId, { [item.itemId]: source }, owner),
        });
        migrated.add(item.receipt);
      }
    }
    const rows = await queue.outstanding();
    return reply({ history: await queue.recentResults(), ...(migrated.size ? { migrated: [...migrated] } : {}), retests: rows.map(({ dueAt, ...row }) => ({
      ...row, plan: { dueAt, receipt: variantReceipt(row.packId, row.itemId, dueAt, owner), synced: true },
    })) });
  }
  if (data.action === "open_compiled_variant") {
    const token = data.vaultToken ?? await queue?.findVault(data);
    if (!token) return reply({ error: "这项复测已结束或不可用，请刷新复习页。" }, 404);
    const variant = openCompiledVariant({ ...data, vaultToken: token }, owner);
    return "error" in variant ? reply({ error: variant.error }, variant.status) : reply(variant);
  }
  const graded = gradeCompiledExamItem(data, owner);
  if (!graded.ok) return reply({ error: graded.error, code: graded.code }, 400);
  if (queue && graded.variantPlan) {
    const source = readHandout(data.packId, data.vaultToken, owner)![data.itemId]!;
    const later = source.variants![1];
    const dueAt = await queue.schedule({
      ...(later.check && data.vaultToken.startsWith("acct.") ? {
        change: { key: challengeKey(later.prompt), sourceAssisted: !!data.assisted },
      } : {}),
      packId: data.packId, itemId: data.itemId, title: data.title || "讲义", dueAt: graded.variantPlan.dueAt,
      vaultToken: sealHandout(data.packId, { [data.itemId]: source }, owner),
    });
    const saved = { dueAt, receipt: variantReceipt(data.packId, data.itemId, dueAt, owner), synced: true };
    return reply({ result: { ...graded, variantPlan: saved } });
  }
  if (queue && graded.verified && data.itemId.endsWith("-retest") && data.vaultToken.startsWith("acct.")) {
    const packId = data.packId.slice(0, -data.itemId.length - 1);
    const itemId = data.itemId.slice(0, -"-retest".length);
    const state = data.assisted || data.revealSpoiler ? "assisted" : graded.correct ? "complete" : "retry";
    const key = readHandout(data.packId, data.vaultToken, owner)?.[data.itemId]?.transferKey;
    if (key) {
      const firstResult = await queue.recordChange({ packId, itemId }, key, state, data.firstSight === true);
      return reply({ result: { ...graded, firstResult } });
    }
    await queue.record({ packId, itemId }, state);
  }
  return reply({ result: graded });
}
