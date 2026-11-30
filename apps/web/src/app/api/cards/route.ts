import type { CardStagingRepository } from "@aistudy/database";
import {
  admitStagingCardsRequestSchema,
  createCardRequestSchema,
  stagingInboxQuerySchema,
} from "@aistudy/domain/srs/offline-lease-bridge";
import {
  createCardForPrincipal,
  resolveWorkspaceTimeZoneForScope,
  updateCardControlsForPrincipal,
} from "../../../features/review/review-service";
import { jsonError, mapDomainError, requirePrincipal } from "../../../features/auth/service";
import { getAuthRuntime } from "../../../server/runtime";

export async function GET(request: Request): Promise<Response> {
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    const parsed = stagingInboxQuerySchema.parse({
      discipline: new URL(request.url).searchParams.get("discipline") ?? undefined,
    });
    const scope = { workspaceId: principal.workspaceId, ownerUserId: principal.userId };
    const timeZone = await resolveWorkspaceTimeZoneForScope(runtime, scope);
    const summary = await (runtime.cards as CardStagingRepository).getStagingSummary({
      ...scope, discipline: parsed.discipline, timeZone,
    });
    return Response.json(summary);
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    const body: unknown = await request.json();
    const scope = { workspaceId: principal.workspaceId, ownerUserId: principal.userId };
    const cards = runtime.cards as CardStagingRepository;
    if (body && typeof body === "object" && "action" in body && (body as { action?: unknown }).action === "admit_staging") {
      const parsed = admitStagingCardsRequestSchema.parse(body);
      const timeZone = await resolveWorkspaceTimeZoneForScope(runtime, scope);
      return Response.json(await cards.admitStagingCards({
        ...scope, clientKey: parsed.clientKey, maxCards: parsed.maxCards, discipline: parsed.discipline, timeZone,
      }));
    }
    const parsed = createCardRequestSchema.parse(body);
    if (parsed.stageInInbox !== undefined || parsed.enforceDailyCap !== undefined || parsed.discipline !== undefined) {
      const timeZone = parsed.enforceDailyCap ? await resolveWorkspaceTimeZoneForScope(runtime, scope) : undefined;
      const card = await cards.createCard({ ...scope, ...parsed, timeZone });
      return Response.json({ card }, { status: 201 });
    }
    return Response.json(await createCardForPrincipal(runtime, principal, parsed), { status: 201 });
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const runtime = getAuthRuntime();
    const principal = await requirePrincipal(runtime, request);
    const result = await updateCardControlsForPrincipal(runtime, principal, await request.json());
    return Response.json(result);
  } catch (error) {
    return jsonError(mapDomainError(error));
  }
}

