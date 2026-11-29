import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../features/auth/service";

const mocks = vi.hoisted(() => ({
  requireOpeningScope: vi.fn(),
}));

vi.mock("../../../../features/opening/runtime", () => ({
  requireOpeningScope: mocks.requireOpeningScope,
}));

import * as route from "./route";

const SCOPE = {
  workspaceId: "11111111-1111-4111-8111-111111111111",
  ownerUserId: "22222222-2222-4222-8222-222222222222",
};

function makeReq(url: string, method: "GET" | "POST", body?: string) {
  return new Request(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body }),
  });
}

describe("/api/opening/review-practice route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireOpeningScope.mockResolvedValue({ sql: {}, scope: SCOPE });
  });

  it("enforces authentication and private no-store caching on GET", async () => {
    mocks.requireOpeningScope.mockRejectedValueOnce(
      new ApiError("UNAUTHENTICATED", "Authentication required", 401),
    );
    const unauth = await route.GET(makeReq("http://localhost/api/opening/review-practice", "GET"));
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toBe("private, no-store");
  });

  it("returns sanitized practice cases on GET without leaking canonical answers or origin keys", async () => {
    const res = await route.GET(makeReq("http://localhost/api/opening/review-practice", "GET"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");

    const body = (await res.json()) as { cases: Array<Record<string, unknown>> };
    expect(body.cases.length).toBeGreaterThanOrEqual(5);
    expect(body.cases.some((c) => c.caseId === "reading-room-hours-handover")).toBe(true);
    expect(body.cases.some((c) => c.stage === "followup")).toBe(true);

    const raw = JSON.stringify(body);
    for (const forbidden of [
      "expectedVerdict",
      "expectedActions",
      "acceptableSourceIds",
      "originKey",
      "su-minutes-2026-11",
      "caseKind",
      "requiresLocator",
      "explanation",
    ]) {
      expect(raw).not.toContain(forbidden);
    }

    const followupRes = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET"),
    );
    expect(followupRes.status).toBe(200);
    const followupBody = (await followupRes.json()) as { cases: Array<{ stage: string }> };
    expect(followupBody.cases.length).toBeGreaterThanOrEqual(1);
    expect(followupBody.cases.every((c) => c.stage === "followup")).toBe(true);

    const badStage = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=invalid", "GET"),
    );
    expect(badStage.status).toBe(400);
    expect(badStage.headers.get("cache-control")).toBe("private, no-store");
    expect(await badStage.json()).toEqual(
      expect.objectContaining({ error: expect.objectContaining({ code: "VALIDATION" }) }),
    );

    for (const invalidUrl of [
      "http://localhost/api/opening/review-practice?typo=1",
      "http://localhost/api/opening/review-practice?stage=core&typo=1",
      "http://localhost/api/opening/review-practice?stage=core&stage=invalid",
      "http://localhost/api/opening/review-practice?stage=core&stage=followup",
      "http://localhost/api/opening/review-practice?stage=",
    ]) {
      const invalidRes = await route.GET(makeReq(invalidUrl, "GET"));
      expect(invalidRes.status).toBe(400);
      expect(invalidRes.headers.get("cache-control")).toBe("private, no-store");
      expect(await invalidRes.json()).toEqual(
        expect.objectContaining({ error: expect.objectContaining({ code: "VALIDATION" }) }),
      );
    }
  });

  it("validates POST input strictly and rejects malformed JSON, invalid enums, extra fields, and unknown cases", async () => {
    mocks.requireOpeningScope.mockRejectedValueOnce(
      new ApiError("UNAUTHENTICATED", "Authentication required", 401),
    );
    const unauth = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify({})),
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toBe("private, no-store");

    const badJson = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", "{bad-json"),
    );
    expect(badJson.status).toBe(400);
    expect(badJson.headers.get("cache-control")).toBe("private, no-store");

    const invalidBodies = [
      { caseId: "", elapsedMs: 1000, decisions: [] },
      {
        caseId: "reading-room-hours-handover",
        elapsedMs: -1,
        decisions: [
          { claimId: "rr-c1", verdict: "supported", action: "keep", selectedSourceIds: [] },
        ],
      },
      {
        caseId: "reading-room-hours-handover",
        elapsedMs: 1000,
        extra: true,
        decisions: [
          { claimId: "rr-c1", verdict: "supported", action: "keep", selectedSourceIds: [] },
        ],
      },
      {
        caseId: "reading-room-hours-handover",
        elapsedMs: 1000,
        decisions: [
          { claimId: "rr-c1", verdict: "guessed", action: "keep", selectedSourceIds: [] },
        ],
      },
      {
        // Incomplete claims
        caseId: "reading-room-hours-handover",
        elapsedMs: 1000,
        decisions: [
          { claimId: "rr-c1", verdict: "supported", action: "keep", selectedSourceIds: [] },
        ],
      },
      {
        // Unknown sourceId
        caseId: "lab-safety-handover",
        elapsedMs: 1000,
        decisions: [
          { claimId: "lab-c1", verdict: "supported", action: "keep", selectedSourceIds: ["bad-src"] },
          { claimId: "lab-c2", verdict: "supported", action: "keep", selectedSourceIds: [] },
          { claimId: "lab-c3", verdict: "supported", action: "keep", selectedSourceIds: [] },
        ],
      },
    ];

    for (const payload of invalidBodies) {
      const res = await route.POST(
        makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(payload)),
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }

    const notFound = await route.POST(
      makeReq(
        "http://localhost/api/opening/review-practice",
        "POST",
        JSON.stringify({
          caseId: "non-existent-case",
          elapsedMs: 5000,
          decisions: [
            { claimId: "c1", verdict: "supported", action: "keep", selectedSourceIds: [] },
          ],
        }),
      ),
    );
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("cache-control")).toBe("private, no-store");
  });

  it("evaluates a valid POST submission and returns all five metrics and claim diagnostics", async () => {
    const payload = {
      caseId: "reading-room-hours-handover",
      elapsedMs: 28_400,
      decisions: [
        {
          claimId: "rr-c1",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["rr-src-sec-v1"],
        },
        {
          claimId: "rr-c2",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["rr-src-post-a", "rr-src-post-b"],
        },
        {
          claimId: "rr-c3",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["rr-src-lib-v2"],
        },
        {
          claimId: "rr-c4",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: [],
        },
      ],
    };

    const res = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(payload)),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");

    const body = (await res.json()) as {
      caseId: string;
      caseKind: string;
      metrics: {
        requiredFixHitRate: number;
        falseEditRate: number;
        locatorAccuracyRate: number;
        reasonableAbstentionRate: number;
        elapsedMs: number;
      };
      claims: Array<{ claimId: string; homologousParaphraseDetected: boolean }>;
    };
    expect(body.caseId).toBe("reading-room-hours-handover");
    expect(body.caseKind).toBe("multi_fix");
    expect(body.metrics.requiredFixHitRate).toBe(1);
    expect(body.metrics.falseEditRate).toBe(0);
    expect(body.metrics.locatorAccuracyRate).toBe(0.6667);
    expect(body.metrics.reasonableAbstentionRate).toBe(1);
    expect(body.metrics.elapsedMs).toBe(28_400);
    expect(
      body.claims.find((claim) => claim.claimId === "rr-c2")?.homologousParaphraseDetected,
    ).toBe(true);
  });
});
