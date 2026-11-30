import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParseSourceVisualPageInput } from "../jobs/parse-source";
import { createSourceVisualRecognition } from "./source-visual-recognition";
import type { ModelGateway } from "@aistudy/ai";
import { fileURLToPath } from "node:url";

afterEach(() => vi.unstubAllEnvs());

describe("visual recognition residency", () => {
  it.each([[undefined, "eu-west"], [undefined, null], ["cn-mainland", null], ["cn-mainland", "eu-west"]] as const)(
    "rejects an unapproved source region %s / %s before rendering or model work", async (currentRegion, processingRegion) => {
    vi.stubEnv("OPENING_SOURCE_REGION", currentRegion);
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", "[]");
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
  it.each(["completed", "unknown"] as const)("handles an earlier %s recognition after reauthorization", async previous => {
    vi.stubEnv("OPENING_SOURCE_REGION", "region-a");
    const sourceId = "11111111-1111-4111-8111-111111111111";
    const output = { text: JSON.stringify({ transcription: "readable", description: "", uncertainties: [], contentKinds: ["text"] }),
      requestId: null, citedChunkIds: [], candidates: [], inputTokens: 1, outputTokens: 1 };
    const modelSnapshot = { id: "vision", providerId: "regional", modelName: "vision", inputCentsPerMillion: 1, outputCentsPerMillion: 1 };
    const send = vi.fn();
    const call = vi.fn<ModelGateway["call"]>(async (_scope, _task, options) => {
      await options.budget.reserve({ requestId: options.operationId } as never);
      send();
      options.onModel?.({ modelSnapshot, inputCentsPerMillion: 1, outputCentsPerMillion: 1,
        provider: { complete: async () => output } }, { fallback: false });
      await options.persistResult?.(output, { reservationId: "reservation", settledCents: 1 });
      return output;
    });
    const reserve = vi.fn();
    const visual = createSourceVisualRecognition({
      gateway: { call }, budget: () => ({ reserve } as never), storage: { finalKey: () => "original" },
      renderPdf: async (_bytes, requests) => requests.map(request => ({
        ...request, mediaType: "image/png", data: "data:image/png;base64,cGFnZQ==",
      })),
      repository: { read: async () => null, assertCurrent: vi.fn(), save: vi.fn(), releasedReservation: vi.fn(),
        ledger: async (_scope, key) => key.startsWith("source-visual:v1:") ? previous : "unsent" },
    });
    const input: ParseSourceVisualPageInput = {
      scope: { workspaceId: "workspace", ownerUserId: "owner" }, job: {} as ParseSourceVisualPageInput["job"],
      sourceId, sourceVersion: 1, physicalPage: 7, localFilePath: fileURLToPath(import.meta.url),
      mime: "application/pdf", nativeText: "", visualKinds: ["scan"], signal: new AbortController().signal,
      policy: { processingPolicy: "regional_cloud", processingRegion: "region-a", policyRevision: 3 },
    };
    if (previous === "unknown") {
      await expect(visual.recognizePage(input)).rejects.toMatchObject({ code: "SOURCE_VISUAL_OUTCOME_PENDING" });
      expect(send).not.toHaveBeenCalled();
    } else {
      await expect(visual.recognizePage(input)).resolves.toMatchObject({ imageObjectKey: "original" });
      expect(reserve).toHaveBeenCalledWith({ requestId: `source-visual:v2:workspace:${sourceId}:1:7:policy:3` });
      expect(send).toHaveBeenCalledOnce();
    }
  });
});
