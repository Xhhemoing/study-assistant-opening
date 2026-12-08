import { z } from "zod";
import { jsonError, mapDomainError } from "../../../../../features/auth/service";
import { readOpeningJsonBody } from "../../../../../features/opening/request-body";
import {
  createDualLedgerStore,
  recordExposureHeartbeat,
  undoRecentReviewGrade,
} from "../../../../../features/opening/review/opening-card-variant-grade";
import { requireOpeningScope } from "../../../../../features/opening/runtime";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const serverDualLedgerStore = createDualLedgerStore();

const dualLedgerBodySchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("exposure_heartbeat"),
      cardId: z.string().trim().min(1).max(160),
      familyKey: z.string().trim().min(1).max(160),
      sessionId: z.string().trim().min(1).max(160),
      surface: z.enum(["bilingual", "hint", "ai_explanation", "explain"]),
      dwellMs: z.number().int().nonnegative().max(3_600_000),
      variantSkinId: z.string().trim().min(1).max(160).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("undo_grade"),
      undoToken: z.string().trim().min(1).max(160),
    })
    .strict(),
]);

/**
 * Authenticated dual-ledger endpoint for durable >=5s exposure heartbeats and 10s gentle undo.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const { scope } = await requireOpeningScope(request);
    const body = dualLedgerBodySchema.parse(await readOpeningJsonBody(request, 16 * 1024));

    if (body.action === "exposure_heartbeat") {
      const event = recordExposureHeartbeat(serverDualLedgerStore, {
        userId: scope.ownerUserId,
        cardId: body.cardId,
        familyKey: body.familyKey,
        sessionId: body.sessionId,
        surface: body.surface,
        dwellMs: body.dwellMs,
        variantSkinId: body.variantSkinId,
      });
      return Response.json({ ok: true, event }, { status: 200, headers: NO_STORE });
    }

    const undone = undoRecentReviewGrade(serverDualLedgerStore, {
      undoToken: body.undoToken,
    });
    return Response.json(undone, {
      status: undone.undone ? 200 : 409,
      headers: NO_STORE,
    });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}
