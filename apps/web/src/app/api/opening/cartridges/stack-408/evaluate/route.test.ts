import { afterEach, describe, expect, it, vi } from "vitest";

const requirePrincipal = vi.fn();
vi.mock("../../../../../../server/runtime", () => ({ getAuthRuntime: () => ({}) }));
vi.mock("../../../../../../features/auth/service", async orig => {
  const actual = await orig<typeof import("../../../../../../features/auth/service")>();
  return { ...actual, requirePrincipal: (...args: unknown[]) => requirePrincipal(...args) };
});

import { ApiError } from "../../../../../../features/auth/service";
import { stack408EvaluateResponseSchema } from "../../../../../../features/opening/cartridges/stack-408-client";
import { POST } from "./route";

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
  afterEach(() => {
    requirePrincipal.mockReset();
  });

  it("returns 401 with no-store when unauthenticated", async () => {
    requirePrincipal.mockRejectedValue(new ApiError("UNAUTHENTICATED", "Authentication required", 401));
    const response = await postEvaluate({
      probeId: "408.stack.trace.interleaved-underflow.v1",
      response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 400 on malformed JSON, unknown probeId, or invalid response payload", async () => {
    requirePrincipal.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });

    const invalidJson = await postEvaluate("{not-json");
    expect(invalidJson.status).toBe(400);
    expect(invalidJson.headers.get("cache-control")).toBe("no-store");

    const unknownProbe = await postEvaluate({
      probeId: "408.stack.unknown.v1",
      response: { outputs: [], finalTop: -1 },
    });
    expect(unknownProbe.status).toBe(400);

    const invalidFeasibility = await postEvaluate({
      probeId: "408.stack.pop-sequence.catalan-invalid.v1",
      response: { verdict: "infeasible", firstViolationIndex: null },
    });
    expect(invalidFeasibility.status).toBe(400);
  });

  it("evaluates valid trace and feasibility submissions and computes summary from priorAttempts", async () => {
    requirePrincipal.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });

    const misconceptionRes = await postEvaluate({
      probeId: "408.stack.trace.interleaved-underflow.v1",
      response: { outputs: ["1", "2", "3", "UNDERFLOW"], finalTop: -1 },
    });
    expect(misconceptionRes.status).toBe(200);
    expect(misconceptionRes.headers.get("cache-control")).toBe("no-store");
    const misconceptionBody = stack408EvaluateResponseSchema.parse(await misconceptionRes.json());
    expect(misconceptionBody.evaluation.outcome).toBe("incorrect");
    expect(misconceptionBody.evaluation.matchedHypothesisId).toBe("H_FIFO_QUEUE_CONFUSION");
    expect(misconceptionBody.evaluation.misconceptionLabel).toBe("队列混淆");
    expect(misconceptionBody.summary.completedSteps).toBe(0);

    const correctRes = await postEvaluate({
      probeId: "408.stack.pop-sequence.catalan-invalid.v1",
      response: { verdict: "infeasible", firstViolationIndex: 2 },
      priorAttempts: [
        {
          probeId: "408.stack.trace.interleaved-underflow.v1",
          outcome: "correct",
          occurredAt: "2026-11-28T09:00:00.000Z",
        },
      ],
    });
    expect(correctRes.status).toBe(200);
    expect(correctRes.headers.get("cache-control")).toBe("no-store");
    const correctBody = stack408EvaluateResponseSchema.parse(await correctRes.json());
    expect(correctBody.evaluation.outcome).toBe("correct");
    expect(correctBody.summary.completedSteps).toBe(2);
    expect(correctBody.summary.totalSteps).toBe(3);
  });
});
