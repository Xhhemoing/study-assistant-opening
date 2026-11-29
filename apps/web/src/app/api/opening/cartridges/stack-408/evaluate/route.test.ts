import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requirePrincipal = vi.fn();
vi.mock("../../../../../../server/runtime", () => ({ getAuthRuntime: () => ({}) }));
vi.mock("../../../../../../features/auth/service", async orig => {
  const actual = await orig<typeof import("../../../../../../features/auth/service")>();
  return { ...actual, requirePrincipal: (...args: unknown[]) => requirePrincipal(...args) };
});

import { ApiError } from "../../../../../../features/auth/service";
import { stack408EvaluateResponseSchema } from "../../../../../../features/opening/cartridges/stack-408-client";
import { POST } from "./route";

const TEST_AUTH_SECRET = "unit-test-strong-secret-key-0123456789abcdef";

function postEvaluate(body: unknown) {
  return POST(
    new Request("http://opening.local/api/opening/cartridges/stack-408/evaluate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("POST /api/opening/cartridges/stack-408/evaluate", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", TEST_AUTH_SECRET);
  });

  afterEach(() => {
    requirePrincipal.mockReset();
    vi.unstubAllEnvs();
  });

  it("returns 401 with no-store when unauthenticated", async () => {
    requirePrincipal.mockRejectedValue(new ApiError("UNAUTHENTICATED", "Authentication required", 401));
    const response = await postEvaluate({
      probeId: "stack-408-probe-1",
      response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 500 CONFIGURATION_ERROR with no-store when AUTH_SECRET is missing, placeholder, short, or low-entropy", async () => {
    requirePrincipal.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });

    for (const badSecret of [
      "",
      "dev-only-change-me-to-a-long-random-secret",
      "too-short-secret",
      "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
    ]) {
      vi.stubEnv("AUTH_SECRET", badSecret);
      const response = await postEvaluate({
        probeId: "stack-408-probe-1",
        response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
      });
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        error: {
          code: "CONFIGURATION_ERROR",
          message: "服务密钥配置无效，暂时无法评估练习。",
        },
      });
    }

    // CI secret passes configuration check.
    vi.stubEnv("AUTH_SECRET", "ci-test-auth-secret-at-least-32-chars");
    const ciRes = await postEvaluate({
      probeId: "stack-408-probe-1",
      response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
    });
    expect(ciRes.status).toBe(200);
    expect(ciRes.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 400 on malformed JSON, unknown probeId, or invalid response payload, and 413 on oversized body", async () => {
    requirePrincipal.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });

    const invalidJson = await postEvaluate("{not-json");
    expect(invalidJson.status).toBe(400);
    expect(invalidJson.headers.get("cache-control")).toBe("no-store");

    const oversized = await postEvaluate(`{"probeId":"stack-408-probe-1","pad":"${"x".repeat(33_000)}"}`);
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("cache-control")).toBe("no-store");

    const unknownProbe = await postEvaluate({
      probeId: "408.stack.pop-sequence.catalan-invalid.v1",
      response: { verdict: "infeasible", firstViolationIndex: 2 },
    });
    expect(unknownProbe.status).toBe(400);

    const invalidFeasibility = await postEvaluate({
      probeId: "stack-408-probe-3",
      response: { verdict: "infeasible", firstViolationIndex: null },
    });
    expect(invalidFeasibility.status).toBe(400);
  });

  it("evaluates all 3 probes sequentially using server-signed continuityState up to 3/3", async () => {
    requirePrincipal.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });

    // First attempt with misconception keeps completedSteps at 0.
    const misconceptionRes = await postEvaluate({
      probeId: "stack-408-probe-1",
      response: { outputs: ["1", "2", "3", "UNDERFLOW"], finalTop: -1 },
    });
    expect(misconceptionRes.status).toBe(200);
    expect(misconceptionRes.headers.get("cache-control")).toBe("no-store");
    const misconceptionBody = stack408EvaluateResponseSchema.parse(await misconceptionRes.json());
    expect(misconceptionBody.evaluation.probeId).toBe("stack-408-probe-1");
    expect(misconceptionBody.evaluation.outcome).toBe("incorrect");
    expect(misconceptionBody.evaluation.matchedHypothesisId).toBe("H_FIFO_QUEUE_CONFUSION");
    expect(misconceptionBody.evaluation.misconceptionLabel).toBe("队列混淆");
    expect(misconceptionBody.summary.completedSteps).toBe(0);
    expect(misconceptionBody.continuityState.startsWith("s408.v2.")).toBe(true);

    // Correct submission for probe 1 -> 1/3.
    const step1Res = await postEvaluate({
      probeId: "stack-408-probe-1",
      response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
      continuityState: misconceptionBody.continuityState,
    });
    expect(step1Res.status).toBe(200);
    const step1Body = stack408EvaluateResponseSchema.parse(await step1Res.json());
    expect(step1Body.evaluation.outcome).toBe("correct");
    expect(step1Body.summary.completedSteps).toBe(1);

    // Correct submission for probe 2 carrying signed token -> 2/3.
    const step2Res = await postEvaluate({
      probeId: "stack-408-probe-2",
      response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
      continuityState: step1Body.continuityState,
    });
    expect(step2Res.status).toBe(200);
    const step2Body = stack408EvaluateResponseSchema.parse(await step2Res.json());
    expect(step2Body.evaluation.outcome).toBe("correct");
    expect(step2Body.summary.completedSteps).toBe(2);

    // Correct submission for probe 3 carrying signed token -> 3/3.
    const step3Res = await postEvaluate({
      probeId: "stack-408-probe-3",
      response: { verdict: "infeasible", firstViolationIndex: 2 },
      continuityState: step2Body.continuityState,
    });
    expect(step3Res.status).toBe(200);
    expect(step3Res.headers.get("cache-control")).toBe("no-store");
    const step3Body = stack408EvaluateResponseSchema.parse(await step3Res.json());
    expect(step3Body.evaluation.outcome).toBe("correct");
    expect(step3Body.summary.completedSteps).toBe(3);
    expect(step3Body.summary.totalSteps).toBe(3);
    expect(step3Body.summary.headline).toContain("3/3");
  });

  it("rejects self-reported priorAttempts, unsigned continuityState, tampered signatures, and cross-user tokens with 400", async () => {
    requirePrincipal.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });

    // Obtain a genuine signed token for user-1/ws-1.
    const genuineRes = await postEvaluate({
      probeId: "stack-408-probe-1",
      response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
    });
    expect(genuineRes.status).toBe(200);
    const genuineBody = stack408EvaluateResponseSchema.parse(await genuineRes.json());

    // 1) Self-reported priorAttempts is rejected with 400 VALIDATION.
    const forgedPriorRes = await postEvaluate({
      probeId: "stack-408-probe-3",
      response: { verdict: "infeasible", firstViolationIndex: 2 },
      priorAttempts: [
        { probeId: "stack-408-probe-1", outcome: "correct", occurredAt: "2026-11-28T09:00:00.000Z" },
        { probeId: "stack-408-probe-2", outcome: "correct", occurredAt: "2026-11-28T09:01:00.000Z" },
      ],
    });
    expect(forgedPriorRes.status).toBe(400);
    expect(forgedPriorRes.headers.get("cache-control")).toBe("no-store");

    // 2) Structurally valid unsigned JSON continuityState is rejected with 400 VALIDATION.
    const unsignedJson = JSON.stringify({
      schemaVersion: 1,
      cartridgeId: "408.stack.v1",
      currentRequirementKey: "408.ds.stack.pop-sequence-feasibility",
      probeHistory: [
        {
          probeId: "stack-408-probe-1",
          requirementKey: "408.ds.stack.lifo-trace",
          outcome: "correct",
          diagnosis: "correct_model",
          matchedHypothesisId: null,
          at: "2026-11-28T09:00:00.000Z",
        },
        {
          probeId: "stack-408-probe-2",
          requirementKey: "408.ds.stack.pointer-convention",
          outcome: "correct",
          diagnosis: "correct_model",
          matchedHypothesisId: null,
          at: "2026-11-28T09:01:00.000Z",
        },
      ],
    });
    const unsignedRes = await postEvaluate({
      probeId: "stack-408-probe-3",
      response: { verdict: "infeasible", firstViolationIndex: 2 },
      continuityState: unsignedJson,
    });
    expect(unsignedRes.status).toBe(400);

    // 3) Tampered signature is rejected with 400 VALIDATION.
    const lastChar = genuineBody.continuityState.slice(-1);
    const tamperedToken = `${genuineBody.continuityState.slice(0, -1)}${lastChar === "A" ? "B" : "A"}`;
    const tamperedRes = await postEvaluate({
      probeId: "stack-408-probe-2",
      response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
      continuityState: tamperedToken,
    });
    expect(tamperedRes.status).toBe(400);

    // 4) Cross-user replay of user-1's signed token as user-2 is rejected with 400 VALIDATION.
    requirePrincipal.mockResolvedValue({ userId: "user-2", workspaceId: "ws-2" });
    const crossUserRes = await postEvaluate({
      probeId: "stack-408-probe-2",
      response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
      continuityState: genuineBody.continuityState,
    });
    expect(crossUserRes.status).toBe(400);
  });
});
