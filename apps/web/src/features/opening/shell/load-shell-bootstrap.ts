import "server-only";

import { headers } from "next/headers";
import { cache } from "react";
import type { OpeningCapabilitiesResponse } from "@aistudy/config/public";
import { openingCapabilitiesResponse } from "../../../server/opening-config";
import { ApiError } from "../../auth/service";
import type { SessionIdentity } from "../../auth/session-identity";
import { countDueReviewsForPrincipal } from "../../review/review-service";
import { requireOpeningScope } from "../runtime";

export type OpeningShellBootstrap = { userLabel: string; dueCount: number | null };

// Layout and Today can render in parallel within the same server request.
export const loadOpeningPageScope = cache(async () =>
  requireOpeningScope(new Request("http://opening.local/", { headers: await headers() })),
);

type ShellBootstrapResult =
  | { kind: "loggedOut" | "unavailable" }
  | {
    kind: "ready";
    identity: SessionIdentity;
    summary: OpeningShellBootstrap;
    capabilities: OpeningCapabilitiesResponse;
  };

export async function loadOpeningShellBootstrap(): Promise<ShellBootstrapResult> {
  try {
    const { principal, runtime, scope } = await loadOpeningPageScope();
    const [user, dueReviews] = await Promise.all([
      runtime.identity.findUserById(scope.ownerUserId),
      countDueReviewsForPrincipal(runtime, principal).catch(() => null),
    ]);
    if (!user) return { kind: "unavailable" };
    return {
      kind: "ready",
      identity: { id: principal.userId, workspaceId: scope.workspaceId },
      summary: { userLabel: user.displayName, dueCount: dueReviews?.count ?? null },
      capabilities: openingCapabilitiesResponse(principal.userId),
    };
  } catch (error) {
    return { kind: error instanceof ApiError && error.status === 401 ? "loggedOut" : "unavailable" };
  }
}
