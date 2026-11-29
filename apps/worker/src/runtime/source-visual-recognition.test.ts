import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParseSourceVisualPageInput } from "../jobs/parse-source";
import { createSourceVisualRecognition } from "./source-visual-recognition";

afterEach(() => vi.unstubAllEnvs());

describe("visual recognition residency", () => {
  it.each([null, "region-b"])("rejects an unapproved source region %s before rendering or model work", async processingRegion => {
    vi.stubEnv("OPENING_SOURCE_REGION", "region-a");
    const call = vi.fn(), read = vi.fn(), renderPdf = vi.fn();
    const visual = createSourceVisualRecognition({
      gateway: { call }, repository: { read, assertCurrent: vi.fn(), save: vi.fn(), ledger: vi.fn(), releasedReservation: vi.fn() },
      renderPdf, budget: vi.fn(), storage: { finalKey: () => "original" },
    });
    const input: ParseSourceVisualPageInput = {
      scope: { workspaceId: "workspace", ownerUserId: "owner" }, job: {} as ParseSourceVisualPageInput["job"],
      sourceId: "source", sourceVersion: 1, physicalPage: 7, localFilePath: "no-file", mime: "application/pdf",
      nativeText: "", visualKinds: ["scan"], signal: new AbortController().signal,
      policy: { processingPolicy: "regional_cloud", processingRegion, policyRevision: 1 },
    };
    await expect(visual.recognizePage(input)).rejects.toThrow(/区域/u);
    await expect(visual.recognizePages([input], false).next()).resolves.toEqual({ done: false, value: null });
    expect(read).not.toHaveBeenCalled();
    expect(renderPdf).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });
});
