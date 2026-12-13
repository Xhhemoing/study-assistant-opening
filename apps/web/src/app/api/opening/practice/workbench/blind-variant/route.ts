import { z } from "zod";
import { handleStructuralBlindVariant } from "../../../../../../features/opening/practice/structural-blind-variant-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

const familySchema = z.enum([
  "lhopital",
  "substitution",
  "improper",
  "page_bits",
  "list_unlink",
  "pv",
]);

const syncCodeSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{5,47}$/).optional();

const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("schedule"),
    family: familySchema,
    problemId: z.string().min(1).max(64),
    syncCode: syncCodeSchema,
  }).strict(),
  z.object({
    action: z.literal("issue"),
    family: familySchema,
    problemId: z.string().min(1).max(64),
    syncCode: syncCodeSchema,
  }).strict(),
  z.object({
    action: z.literal("submit"),
    family: familySchema,
    problemId: z.string().min(1).max(64),
    itemId: z.string().min(1).max(160),
    reservationToken: z.string().min(16).max(512),
    mutationId: z.string().min(1).max(96),
    rawAnswer: z.unknown(),
    assisted: z.boolean().optional(),
    syncCode: syncCodeSchema,
  }).strict(),
]);

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid request payload.", issues: parsed.error.issues }, { status: 400, headers });
  }
  return handleStructuralBlindVariant(request, parsed.data);
}
