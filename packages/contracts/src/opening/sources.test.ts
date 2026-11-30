import { describe, expect, it } from "vitest";
import { sourceActionInputSchema, sourceActionResultSchema, sourceImpactSchema, sourceProcessingPolicySchema } from "./sources";

const sourceId = "c8b0ad81-4b66-43ea-a64f-b11a001a9073";

describe("source processing policy contracts", () => {
  it("accepts old strict impact, result and exclusion payloads", () => {
    expect(sourceImpactSchema.parse({ sourceId, version: 1, aiExcluded: true, courses: [] }).processingPolicy).toBeUndefined();
    expect(sourceActionResultSchema.parse({ sourceId, aiExcluded: true, deleted: false, cleanupPending: 0, retryAfter: null }).policyRevision).toBeUndefined();
    expect(sourceActionInputSchema.parse({ action: "exclude", expectedVersion: 1, expectedMembershipIds: [] }).action).toBe("exclude");
  });

  it.each(sourceProcessingPolicySchema.options)("requires a confirmed revision when selecting %s", processingPolicy => {
    const input = { action: "set_processing_policy", processingPolicy, expectedVersion: 1, expectedMembershipIds: [] };
    expect(sourceActionInputSchema.safeParse(input).success).toBe(false);
    expect(sourceActionInputSchema.parse({ ...input, expectedPolicyRevision: 0 })).toMatchObject(input);
    expect(sourceActionInputSchema.safeParse({ ...input, expectedPolicyRevision: 0, region: "client-controlled" }).success).toBe(false);
  });
});
