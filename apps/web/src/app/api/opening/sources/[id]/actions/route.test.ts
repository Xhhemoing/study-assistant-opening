import { describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const { principal, actOnSource } = vi.hoisted(() => ({ principal: {}, actOnSource: vi.fn() }));
vi.mock("../../../../../../features/opening/runtime", () => ({ requireOpeningScope: async () => ({ principal, sql: {} }) }));
vi.mock("../../../../../../features/opening/sources/source-service", () => ({ createOpeningSourceService: () => ({ actOnSource }) }));

const id = "c8b0ad81-4b66-43ea-a64f-b11a001a9073";
const input = { action: "set_processing_policy", expectedVersion: 2, expectedMembershipIds: [], expectedPolicyRevision: 4, processingPolicy: "local_only" };
function request(value: unknown) {
  return POST(new Request("http://localhost/actions", { method: "POST", body: JSON.stringify(value) }), { params: Promise.resolve({ id }) });
}

describe("source actions route", () => {
  it("passes owned policy confirmation through the existing action endpoint", async () => {
    actOnSource.mockResolvedValueOnce({ sourceId: id, aiExcluded: true, deleted: false, cleanupPending: 0, retryAfter: null, policyRevision: 5, processingPolicy: "local_only" });
    const response = await request(input);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processingPolicy: "local_only", policyRevision: 5 });
    expect(actOnSource).toHaveBeenCalledExactlyOnceWith(principal, id, input);
  });

  it("rejects client-assigned residency before touching the service", async () => {
    actOnSource.mockClear();
    expect((await request({ ...input, processingRegion: "region-b" })).status).toBe(400);
    expect(actOnSource).not.toHaveBeenCalled();
  });
});
