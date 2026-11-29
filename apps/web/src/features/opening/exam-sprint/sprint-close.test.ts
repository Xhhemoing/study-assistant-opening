import { describe, expect, it } from "vitest";
import { sprintPlanCommandSchema, sprintPlanResultSchema } from "./sprint-close";

const id = "11111111-1111-4111-8111-111111111111";

describe("course sprint commands", () => {
  it("requires preview confirmation and rejects duplicated or extra asset input", () => {
    expect(sprintPlanCommandSchema.safeParse({ action: "archive", previewId: id, assetIds: [id] }).success).toBe(true);
    expect(sprintPlanCommandSchema.safeParse({ action: "archive", assetIds: [] }).success).toBe(false);
    expect(sprintPlanCommandSchema.safeParse({ action: "archive", previewId: id, assetIds: [id, id] }).success).toBe(false);
    expect(sprintPlanCommandSchema.safeParse({ action: "restore", previewId: id, taskIds: [id] }).success).toBe(false);
  });

  it("accepts a zero-minute explicit selection and rejects invalid estimates or duplicate task IDs", () => {
    const command = { action: "save", expectedVersion: 0, selection: { minutes: 0, edits: [{ key: id, tier: "skip" }], taskIds: [] } };
    expect(sprintPlanCommandSchema.safeParse(command).success).toBe(true);
    expect(sprintPlanCommandSchema.safeParse({ ...command, selection: { ...command.selection, edits: [{ key: id, minutes: 0 }] } }).success).toBe(false);
    expect(sprintPlanCommandSchema.safeParse({ ...command, selection: { ...command.selection, taskIds: [id, id] } }).success).toBe(false);
    expect(sprintPlanResultSchema.safeParse({ plan: { version: 0, archived: null, selection: null }, preview: null }).success).toBe(true);
  });
});
