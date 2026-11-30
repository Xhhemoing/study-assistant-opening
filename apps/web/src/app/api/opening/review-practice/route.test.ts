import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../features/auth/service";
import {
  clearReviewPracticeGateFallbackForTests,
  setReviewPracticeGateRedisForTests,
  type ReviewPracticeGateRedisClient,
} from "../../../../features/opening/server/review-practice-score";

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

const OTHER_SCOPE = {
  workspaceId: "99999999-9999-4999-8999-999999999999",
  ownerUserId: "22222222-2222-4222-8222-222222222222",
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function createMockSharedRedis(options?: {
  onGet?: (key: string) => Promise<void>;
  onBeforeEval?: (key: string, candidateArg: string) => Promise<void>;
}): ReviewPracticeGateRedisClient & {
  clear: () => void;
  entries: Map<string, { value: string; expiresAt: number }>;
} {
  const entries = new Map<string, { value: string; expiresAt: number }>();

  const readLive = (key: string): string | null => {
    const found = entries.get(key);
    if (!found) return null;
    if (found.expiresAt <= Date.now()) {
      entries.delete(key);
      return null;
    }
    return found.value;
  };

  return {
    entries,
    clear() {
      entries.clear();
    },
    async get(key: string) {
      if (options?.onGet) await options.onGet(key);
      return readLive(key);
    },
    async eval(script: string, numkeys: number, ...args: Array<string | number>) {
      if (numkeys !== 1) throw new Error("Expected 1 key");
      if (
        !script.includes("tonumber(redis.call('GET', KEYS[1]))")
        || !script.includes("arg < best")
        || !script.includes("'PX'")
      ) {
        throw new Error("Unexpected Lua script for atomic MIN gate");
      }
      const key = String(args[0]);
      const rawArg = String(args[1] ?? "");
      if (options?.onBeforeEval) await options.onBeforeEval(key, rawArg);
      const parsedArg = /^\d+$/.test(rawArg) ? Number(rawArg) : Number.NaN;
      const ttlMs = Number(args[2]);
      const curRaw = readLive(key);
      const curNum = curRaw !== null && /^\d+$/.test(curRaw) ? Number(curRaw) : Number.NaN;
      let best = Number.isFinite(curNum) ? curNum : null;
      if (Number.isFinite(parsedArg) && (best === null || parsedArg < best)) {
        best = parsedArg;
      }
      if (best !== null) {
        entries.set(key, { value: String(best), expiresAt: Date.now() + ttlMs });
        return String(best);
      }
      return false;
    },
  };
}

function buildSignedGateCookieForTest(
  authSecret: string,
  scope: { workspaceId: string; ownerUserId: string },
  timestampMs: number,
): string {
  const key = createHmac("sha256", authSecret)
    .update("aistudy:review-practice-followup-gate:v1")
    .digest();
  const sigHex = createHmac("sha256", key)
    .update(`v1:${scope.workspaceId}:${scope.ownerUserId}:${timestampMs}`)
    .digest("hex");
  return `aistudy_review_practice_gate=v1.${timestampMs}.${sigHex}`;
}

const sharedTestRedis = createMockSharedRedis();

function makeReq(url: string, method: "GET" | "POST", body?: string, cookie?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  return new Request(url, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
  });
}

function extractCookiePair(setCookie: string | null): string {
  expect(setCookie).toBeTruthy();
  return setCookie!.split(";")[0]!;
}

function clearGateStoreForTests() {
  sharedTestRedis.clear();
  clearReviewPracticeGateFallbackForTests();
}

describe("/api/opening/review-practice route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    setReviewPracticeGateRedisForTests(sharedTestRedis);
    clearGateStoreForTests();
    mocks.requireOpeningScope.mockResolvedValue({
      sql: {},
      scope: SCOPE,
      runtime: { sessionCookieSecure: false },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    clearGateStoreForTests();
    setReviewPracticeGateRedisForTests(null);
  });

  it("enforces authentication and private no-store caching on GET", async () => {
    mocks.requireOpeningScope.mockRejectedValueOnce(
      new ApiError("UNAUTHENTICATED", "Authentication required", 401),
    );
    const unauth = await route.GET(makeReq("http://localhost/api/opening/review-practice", "GET"));
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toBe("private, no-store");
  });

  it("returns sanitized core cases on initial GET, hides followup drafts until unlocked, and validates query params", async () => {
    const res = await route.GET(makeReq("http://localhost/api/opening/review-practice", "GET"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");

    const body = (await res.json()) as {
      cases: Array<Record<string, unknown>>;
      followupGate: { unlocked: boolean; unlockAt: string | null };
    };
    expect(body.cases.length).toBeGreaterThanOrEqual(4);
    expect(body.cases.some((c) => c.caseId === "reading-room-hours-handover")).toBe(true);
    expect(body.cases.every((c) => c.stage === "core")).toBe(true);
    expect(body.cases.some((c) => c.caseId === "campus-shuttle-followup")).toBe(false);
    expect(body.followupGate).toEqual({
      unlocked: false,
      unlockAt: null,
      serverNowMs: expect.any(Number),
    });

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
      "campus-shuttle-followup",
    ]) {
      expect(raw).not.toContain(forbidden);
    }

    // Explicit ?stage=followup while locked returns 403 FOLLOWUP_LOCKED without leaking the followup draft.
    const lockedFollowupRes = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET"),
    );
    expect(lockedFollowupRes.status).toBe(403);
    expect(lockedFollowupRes.headers.get("cache-control")).toBe("private, no-store");
    const lockedFollowupBody = (await lockedFollowupRes.json()) as {
      error: { code: string };
      followupGate: { unlocked: boolean; unlockAt: string | null; serverNowMs: number };
    };
    expect(lockedFollowupBody.error.code).toBe("FOLLOWUP_LOCKED");
    expect(lockedFollowupBody.followupGate).toEqual({
      unlocked: false,
      unlockAt: null,
      serverNowMs: expect.any(Number),
    });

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

  it("enforces the 7-day signed cookie gate across GET and POST, rejects tampering/cross-workspace reuse, and unlocks after 7 days", async () => {
    const startMs = Date.parse("2026-11-29T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(startMs);

    const followupPayload = {
      caseId: "campus-shuttle-followup",
      elapsedMs: 16_000,
      decisions: [
        { claimId: "sh-c1", verdict: "supported", action: "keep", selectedSourceIds: ["sh-src-fleet-v3"] },
        { claimId: "sh-c2", verdict: "contradicted", action: "revise", selectedSourceIds: ["sh-src-fleet-v3"] },
        { claimId: "sh-c3", verdict: "insufficient", action: "abstain", selectedSourceIds: [] },
      ],
    };

    // 1. Before any core submission, POST to followup is blocked with 403 FOLLOWUP_LOCKED.
    const earlyFollowupPost = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(followupPayload)),
    );
    expect(earlyFollowupPost.status).toBe(403);
    expect(earlyFollowupPost.headers.get("cache-control")).toBe("private, no-store");
    expect(await earlyFollowupPost.json()).toEqual({
      error: { code: "FOLLOWUP_LOCKED", message: "隔周陌生材料复测尚未到解锁时间。" },
      followupGate: { unlocked: false, unlockAt: null, serverNowMs: startMs },
    });

    // 2. Completing a core draft issues the HttpOnly signed gate cookie and returns unlockAt (+7 days).
    const corePayload = {
      caseId: "lab-safety-handover",
      elapsedMs: 12_000,
      decisions: [
        { claimId: "lab-c1", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-sop-v3"] },
        { claimId: "lab-c2", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-vent-v2"] },
        { claimId: "lab-c3", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-roster-v1"] },
      ],
    };
    const corePostRes = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(corePayload)),
    );
    expect(corePostRes.status).toBe(200);
    const setCookie = corePostRes.headers.get("set-cookie");
    expect(setCookie).toContain("aistudy_review_practice_gate=v1.");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/api/opening/review-practice");
    expect(setCookie).toContain("SameSite=Lax");
    const cookiePair = extractCookiePair(setCookie);
    const expectedUnlockAt = new Date(startMs + SEVEN_DAYS_MS).toISOString();
    const coreBody = (await corePostRes.json()) as {
      followupGate: { unlocked: boolean; unlockAt: string | null; serverNowMs: number };
    };
    expect(coreBody.followupGate).toEqual({
      unlocked: false,
      unlockAt: expectedUnlockAt,
      serverNowMs: startMs,
    });

    // 3. Before 7 days have elapsed (e.g., +6 days), GET/POST followup remain locked with 403 and original unlockAt.
    const almostUnlockedMs = startMs + SEVEN_DAYS_MS - 60_000;
    vi.setSystemTime(almostUnlockedMs);
    const stillLockedGet = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET", undefined, cookiePair),
    );
    expect(stillLockedGet.status).toBe(403);
    expect((await stillLockedGet.json()) as unknown).toEqual(
      expect.objectContaining({
        error: expect.objectContaining({ code: "FOLLOWUP_LOCKED" }),
        followupGate: {
          unlocked: false,
          unlockAt: expectedUnlockAt,
          serverNowMs: almostUnlockedMs,
        },
      }),
    );

    const stillLockedPost = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(followupPayload), cookiePair),
    );
    expect(stillLockedPost.status).toBe(403);

    // Repeating a core submission preserves the original timestamp and emits the same earliest cookie.
    const secondCoreRes = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(corePayload), cookiePair),
    );
    expect(secondCoreRes.status).toBe(200);
    expect(extractCookiePair(secondCoreRes.headers.get("set-cookie"))).toBe(cookiePair);
    expect(((await secondCoreRes.json()) as { followupGate: { unlockAt: string } }).followupGate.unlockAt).toBe(
      expectedUnlockAt,
    );

    // 4. Forged/tampered cookie cannot unlock early or survive a process restart, and cross-workspace reuse is rejected.
    const tamperedSignatureCookie = `${cookiePair.slice(0, -1)}${cookiePair.endsWith("a") ? "b" : "a"}`;
    const tamperedEarlyGet = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET", undefined, tamperedSignatureCookie),
    );
    expect(tamperedEarlyGet.status).toBe(403);

    vi.setSystemTime(startMs + SEVEN_DAYS_MS + 1_000);
    clearGateStoreForTests();
    const tamperedAfterRestartGet = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET", undefined, tamperedSignatureCookie),
    );
    expect(tamperedAfterRestartGet.status).toBe(403);

    mocks.requireOpeningScope.mockResolvedValueOnce({
      sql: {},
      scope: OTHER_SCOPE,
      runtime: { sessionCookieSecure: false },
    });
    const crossWorkspaceGet = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET", undefined, cookiePair),
    );
    expect(crossWorkspaceGet.status).toBe(403);

    // 5. After 7 days with the valid signed cookie for the owning scope (even after server memory restart), GET, ?stage=followup, and POST all succeed!
    const unlockedDefaultGet = await route.GET(
      makeReq("http://localhost/api/opening/review-practice", "GET", undefined, cookiePair),
    );
    expect(unlockedDefaultGet.status).toBe(200);
    const unlockedDefaultBody = (await unlockedDefaultGet.json()) as {
      cases: Array<{ caseId: string; stage: string }>;
      followupGate: { unlocked: boolean; unlockAt: string | null };
    };
    expect(unlockedDefaultBody.followupGate).toEqual({
      unlocked: true,
      unlockAt: expectedUnlockAt,
      serverNowMs: startMs + SEVEN_DAYS_MS + 1_000,
    });
    expect(unlockedDefaultBody.cases.some((c) => c.caseId === "campus-shuttle-followup")).toBe(true);

    const unlockedFollowupGet = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET", undefined, cookiePair),
    );
    expect(unlockedFollowupGet.status).toBe(200);
    const unlockedFollowupBody = (await unlockedFollowupGet.json()) as {
      cases: Array<{ caseId: string; stage: string }>;
      followupGate: { unlocked: boolean; unlockAt: string | null; serverNowMs: number };
    };
    expect(unlockedFollowupBody.cases).toHaveLength(1);
    expect(unlockedFollowupBody.cases[0]!.caseId).toBe("campus-shuttle-followup");
    expect(unlockedFollowupBody.followupGate.unlocked).toBe(true);

    const unlockedFollowupPost = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(followupPayload), cookiePair),
    );
    expect(unlockedFollowupPost.status).toBe(200);
    const unlockedEval = (await unlockedFollowupPost.json()) as {
      caseId: string;
      metrics: { requiredFixHitRate: number; locatorAccuracyRate: number; reasonableAbstentionRate: number };
      followupGate: { unlocked: boolean; unlockAt: string | null; serverNowMs: number };
    };
    expect(unlockedEval.caseId).toBe("campus-shuttle-followup");
    expect(unlockedEval.metrics.requiredFixHitRate).toBe(1);
    expect(unlockedEval.metrics.locatorAccuracyRate).toBe(1);
    expect(unlockedEval.metrics.reasonableAbstentionRate).toBe(1);
    expect(unlockedEval.followupGate).toEqual({
      unlocked: true,
      unlockAt: expectedUnlockAt,
      serverNowMs: startMs + SEVEN_DAYS_MS + 1_000,
    });
  });

  it("preserves the earliest first-core timestamp across concurrent cookie-less multi-tab submissions", async () => {
    const t1 = Date.parse("2026-11-29T12:00:00.000Z");
    const t2 = t1 + 30_000;
    const expectedUnlockAt = new Date(t1 + SEVEN_DAYS_MS).toISOString();
    vi.useFakeTimers();

    const corePayload = {
      caseId: "lab-safety-handover",
      elapsedMs: 9_000,
      decisions: [
        { claimId: "lab-c1", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-sop-v3"] },
        { claimId: "lab-c2", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-vent-v2"] },
        { claimId: "lab-c3", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-roster-v1"] },
      ],
    };

    const followupPayload = {
      caseId: "campus-shuttle-followup",
      elapsedMs: 14_000,
      decisions: [
        { claimId: "sh-c1", verdict: "supported", action: "keep", selectedSourceIds: ["sh-src-fleet-v3"] },
        { claimId: "sh-c2", verdict: "contradicted", action: "revise", selectedSourceIds: ["sh-src-fleet-v3"] },
        { claimId: "sh-c3", verdict: "insufficient", action: "abstain", selectedSourceIds: [] },
      ],
    };

    // Tab 1 submits without any cookie at T1.
    vi.setSystemTime(t1);
    const tab1Res = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(corePayload)),
    );
    expect(tab1Res.status).toBe(200);
    const tab1Cookie = extractCookiePair(tab1Res.headers.get("set-cookie"));
    const tab1Body = (await tab1Res.json()) as {
      followupGate: { unlocked: boolean; unlockAt: string; serverNowMs: number };
    };
    expect(tab1Body.followupGate).toEqual({
      unlocked: false,
      unlockAt: expectedUnlockAt,
      serverNowMs: t1,
    });

    // Tab 2 (opened before Tab 1 completed, so still without any cookie) submits at T2 = T1 + 30s.
    vi.setSystemTime(t2);
    const tab2Res = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(corePayload)),
    );
    expect(tab2Res.status).toBe(200);
    const tab2Cookie = extractCookiePair(tab2Res.headers.get("set-cookie"));
    const tab2Body = (await tab2Res.json()) as {
      followupGate: { unlocked: boolean; unlockAt: string; serverNowMs: number };
    };
    // Both responses bind the exact same earliest timestamp T1 so late Tab 2 Set-Cookie cannot push unlockAt to T2 + 7d.
    expect(tab2Cookie).toBe(tab1Cookie);
    expect(tab2Body.followupGate).toEqual({
      unlocked: false,
      unlockAt: expectedUnlockAt,
      serverNowMs: t2,
    });

    // Exactly at T1 + 7d (still 30s before T2 + 7d), both Tab 2's cookie and a cookie-less same-process tab unlock cleanly.
    vi.setSystemTime(t1 + SEVEN_DAYS_MS);
    const getWithTab2Cookie = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET", undefined, tab2Cookie),
    );
    expect(getWithTab2Cookie.status).toBe(200);

    const getWithoutCookie = await route.GET(
      makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET"),
    );
    expect(getWithoutCookie.status).toBe(200);

    const postWithTab2Cookie = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(followupPayload), tab2Cookie),
    );
    expect(postWithTab2Cookie.status).toBe(200);

    const postWithoutCookie = await route.POST(
      makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(followupPayload)),
    );
    expect(postWithoutCookie.status).toBe(200);
  });

  it("preserves earliest timestamp across interleaved separate web processes sharing Redis, heals later signed cookies, survives restarts, and fails closed with 503 when Redis is unreachable", async () => {
    const t1 = Date.parse("2026-11-29T12:00:00.000Z");
    const t2 = t1 + 30_000;
    const expectedUnlockAt = new Date(t1 + SEVEN_DAYS_MS).toISOString();
    const sharedAuthSecret = "test-shared-review-practice-secret-0123456789";
    const prevAuthSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = sharedAuthSecret;

    // Barrier so Process A (T1) and Process B (T2) both complete their initial Redis GET seeing null
    // before either runs the atomic Lua MIN eval, reproducing a true interleaved cross-process race.
    let releaseFirstEval!: () => void;
    let firstEvalPaused!: () => void;
    const firstEvalPausedPromise = new Promise<void>((resolve) => {
      firstEvalPaused = resolve;
    });
    const firstEvalGatePromise = new Promise<void>((resolve) => {
      releaseFirstEval = resolve;
    });
    let evalCount = 0;

    const clusterRedis = createMockSharedRedis({
      onBeforeEval: async (_key, candidateArg) => {
        evalCount += 1;
        if (evalCount === 1 && candidateArg === String(t1)) {
          firstEvalPaused();
          await firstEvalGatePromise;
        }
      },
    });
    const corePayload = {
      caseId: "lab-safety-handover",
      elapsedMs: 8_000,
      decisions: [
        { claimId: "lab-c1", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-sop-v3"] },
        { claimId: "lab-c2", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-vent-v2"] },
        { claimId: "lab-c3", verdict: "supported", action: "keep", selectedSourceIds: ["lab-src-roster-v1"] },
      ],
    };
    const followupPayload = {
      caseId: "campus-shuttle-followup",
      elapsedMs: 13_000,
      decisions: [
        { claimId: "sh-c1", verdict: "supported", action: "keep", selectedSourceIds: ["sh-src-fleet-v3"] },
        { claimId: "sh-c2", verdict: "contradicted", action: "revise", selectedSourceIds: ["sh-src-fleet-v3"] },
        { claimId: "sh-c3", verdict: "insufficient", action: "abstain", selectedSourceIds: [] },
      ],
    };

    vi.useFakeTimers();
    try {
      vi.resetModules();
      const scoreModA = await import("../../../../features/opening/server/review-practice-score");
      scoreModA.setReviewPracticeGateRedisForTests(clusterRedis);
      const routeProcessA = await import("./route");

      vi.resetModules();
      const scoreModB = await import("../../../../features/opening/server/review-practice-score");
      scoreModB.setReviewPracticeGateRedisForTests(clusterRedis);
      const routeProcessB = await import("./route");

      // Process A starts at T1 and pauses just before its Redis Lua eval.
      vi.setSystemTime(t1);
      const promiseA = routeProcessA.POST(
        makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(corePayload)),
      );
      await firstEvalPausedPromise;

      // Process B starts at T2 = T1 + 30s while Redis is still empty, commits T2 first via Lua MIN.
      vi.setSystemTime(t2);
      const resB = await routeProcessB.POST(
        makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(corePayload)),
      );
      expect(resB.status).toBe(200);
      const cookieBFromRace = extractCookiePair(resB.headers.get("set-cookie"));

      // Now Process A finishes its Lua MIN eval with T1 (< T2): atomic Lua MIN overwrites T2 down to T1!
      releaseFirstEval();
      const resA = await promiseA;
      expect(resA.status).toBe(200);
      const cookieA = extractCookiePair(resA.headers.get("set-cookie"));
      const bodyA = (await resA.json()) as {
        followupGate: { unlocked: boolean; unlockAt: string; serverNowMs: number };
      };
      expect(bodyA.followupGate).toEqual({
        unlocked: false,
        unlockAt: expectedUnlockAt,
        serverNowMs: t1,
      });

      // Even if a client carries a validly signed later cookie (T2 > T1) after out-of-order delivery,
      // and both processes restart into Process C, at T1 + 7d (30s before T2 + 7d) Redis T1 wins AND heals the cookie to T1!
      const laterSignedT2Cookie = buildSignedGateCookieForTest(sharedAuthSecret, SCOPE, t2);
      expect(cookieBFromRace).toBe(laterSignedT2Cookie);

      vi.resetModules();
      const scoreModC = await import("../../../../features/opening/server/review-practice-score");
      scoreModC.setReviewPracticeGateRedisForTests(clusterRedis);
      const routeProcessC = await import("./route");

      vi.setSystemTime(t1 + SEVEN_DAYS_MS);
      const restartedGet = await routeProcessC.GET(
        makeReq("http://localhost/api/opening/review-practice?stage=followup", "GET", undefined, laterSignedT2Cookie),
      );
      expect(restartedGet.status).toBe(200);
      expect(extractCookiePair(restartedGet.headers.get("set-cookie"))).toBe(cookieA);

      const restartedPost = await routeProcessC.POST(
        makeReq("http://localhost/api/opening/review-practice", "POST", JSON.stringify(followupPayload), laterSignedT2Cookie),
      );
      expect(restartedPost.status).toBe(200);
      expect(extractCookiePair(restartedPost.headers.get("set-cookie"))).toBe(cookieA);

      // Fail-closed: if shared Redis errors, route returns 503 SERVICE_UNAVAILABLE instead of silently degrading.
      scoreModC.setReviewPracticeGateRedisForTests({
        get: async () => {
          throw new Error("ECONNREFUSED");
        },
        eval: async () => {
          throw new Error("ECONNREFUSED");
        },
      });
      const unavailableGet = await routeProcessC.GET(
        makeReq("http://localhost/api/opening/review-practice", "GET"),
      );
      expect(unavailableGet.status).toBe(503);
      expect(unavailableGet.headers.get("cache-control")).toBe("private, no-store");
      expect(await unavailableGet.json()).toEqual(
        expect.objectContaining({ error: expect.objectContaining({ code: "SERVICE_UNAVAILABLE" }) }),
      );
      scoreModC.setReviewPracticeGateRedisForTests(null);
    } finally {
      if (prevAuthSecret === undefined) {
        delete process.env.AUTH_SECRET;
      } else {
        process.env.AUTH_SECRET = prevAuthSecret;
      }
      vi.useRealTimers();
    }
  });
});
