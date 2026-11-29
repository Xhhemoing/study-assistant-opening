import { afterEach, describe, expect, it, vi } from "vitest";

const requirePrincipal = vi.fn();
vi.mock("../../../../../server/runtime", () => ({ getAuthRuntime: () => ({}) }));
vi.mock("../../../../../features/auth/service", async orig => {
  const actual = await orig<typeof import("../../../../../features/auth/service")>();
  return { ...actual, requirePrincipal: (...args: unknown[]) => requirePrincipal(...args) };
});

import { ApiError } from "../../../../../features/auth/service";
import { stack408WorkbenchPayloadSchema } from "../../../../../features/opening/cartridges/stack-408-client";
import { GET } from "./route";

describe("GET /api/opening/cartridges/stack-408", () => {
  afterEach(() => {
    requirePrincipal.mockReset();
  });

  it("returns 401 with no-store when unauthenticated", async () => {
    requirePrincipal.mockRejectedValue(new ApiError("UNAUTHENTICATED", "Authentication required", 401));
    const response = await GET(new Request("http://opening.local/api/opening/cartridges/stack-408"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns sanitized 408 stack cartridge probes with no-store and zero answer leakage", async () => {
    requirePrincipal.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });
    const response = await GET(new Request("http://opening.local/api/opening/cartridges/stack-408"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const rawText = await response.text();
    const parsed = stack408WorkbenchPayloadSchema.parse(JSON.parse(rawText));
    expect(parsed.manifest.id).toBe("408.stack.v1");
    expect("level" in parsed.manifest).toBe(false);
    expect(parsed.probes).toHaveLength(3);
    expect(parsed.summary.completedSteps).toBe(0);
    expect(parsed.summary.totalSteps).toBe(3);

    expect(rawText).not.toContain("L4_EVIDENCE");
    expect(rawText).not.toContain("expectedResponse");
    expect(rawText).not.toContain("correctModel");
    expect(rawText).not.toContain("hypotheses");
    expect(rawText).not.toContain("H_FIFO_QUEUE_CONFUSION");
    expect(rawText).not.toContain("M_CORRECT_LIFO");
    expect(rawText).not.toContain("catalan-invalid");
    expect(parsed.probes.map(p => p.probeId)).toEqual([
      "stack-408-probe-1",
      "stack-408-probe-2",
      "stack-408-probe-3",
    ]);
  });
});
