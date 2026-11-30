import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOpeningSourceEmbeddingsRepository, type OpeningJobRecord, type SourceIndexSnapshot } from "@aistudy/database";
import type { Sql } from "postgres";
import type { BudgetedRepository } from "@aistudy/ai";
import { createIndexSourceHandler, type IndexSourceDeps } from "./index-source";

const config = { modelKey: "test-model:3", baseUrl: "https://models.example.test/v1", modelName: "embedding", apiKey: "test",
  dimensions: 3, inputCentsPerMillion: 1, billing: "metered" as const, dailyRequestCap: null, requestDimensions: true };
const job = { id: "job", workspaceId: "workspace", ownerUserId: "owner", privacyEpoch: 1 } as OpeningJobRecord;
const snapshot: SourceIndexSnapshot = { sourceId: "source", sourceVersion: 2, privacyEpoch: 1,
  policy: { processingPolicy: "regional_cloud", policyRevision: 3, processingRegion: "region-a" }, chunks: [{
  id: "chunk", sourceId: "source", sourceVersion: 2, page: 1, slideLabel: null, startMs: null, endMs: null,
  imageObjectKey: null, text: "汉".repeat(70_000) + "tail",
}] };
function fixture() {
  const authorizeSend = vi.fn<IndexSourceDeps["repository"]["authorizeSend"]>(async (_scope, _pin, send) => send());
  const repository: IndexSourceDeps["repository"] = { snapshot: vi.fn(async () => snapshot), authorizeSend,
    listIndexedKeys: vi.fn(async () => []), store: vi.fn(async () => {}) };
  const embed = vi.fn<NonNullable<IndexSourceDeps["embed"]>>(async input => {
    await input.authorizeAndStartSend?.(async () => {});
    const result = { vectors: input.inputs.map(() => [1, 0, 0]), inputTokens: 20, requestId: "request" };
    await input.persistResult?.(result, { reservationId: "budget", settledCents: 1 });
    return result;
  });
  return { repository, authorizeSend, embed, handler: createIndexSourceHandler({ repository, embed, config, budget: () => ({} as BudgetedRepository) }) };
}
beforeEach(() => {
  vi.stubEnv("OPENING_SOURCE_REGION", "region-a");
  vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", JSON.stringify([{
    region: "region-a", providerId: "embedding", baseUrl: config.baseUrl, modelName: config.modelName,
  }]));
});
afterEach(() => vi.unstubAllEnvs());
describe("source indexing", () => {
  it("embeds every long-page segment in bounded batches and persists after rechecking", async () => {
    const f = fixture();
    expect(await f.handler(job, { sourceId: "source", sourceVersion: 2 })).toMatchObject({ indexed: true, segments: 36 });
    expect(f.embed.mock.calls.map(([input]) => input.inputs.length)).toEqual([32, 4]);
    expect(f.embed.mock.calls.flatMap(([input]) => input.inputs).join("")).toBe(snapshot.chunks[0]!.text);
    expect(f.authorizeSend).toHaveBeenCalledTimes(2);
    expect(f.repository.store).toHaveBeenCalledTimes(2);
    expect(f.embed.mock.calls[1]![0].operationId).toContain("chunk:32");
  });
  it("uses a stable remaining-batch key on recovery rather than reusing the first reservation", async () => {
    const f = fixture();
    vi.mocked(f.repository.listIndexedKeys).mockResolvedValue(Array.from({ length: 32 }, (_, index) => `chunk:${index}`));
    await f.handler(job, { sourceId: "source", sourceVersion: 2 });
    expect(f.embed).toHaveBeenCalledTimes(1);
    expect(f.embed.mock.calls[0]![0].operationId).toContain("chunk:32");
  });
  it("does not send when the parsed version or privacy snapshot is obsolete", async () => {
    const f = fixture();
    vi.mocked(f.repository.snapshot).mockResolvedValue({ ...snapshot, privacyEpoch: 2 });
    expect(await f.handler(job, { sourceId: "source", sourceVersion: 2 })).toMatchObject({ indexed: false });
    expect(f.embed).not.toHaveBeenCalled();
  });
  it("does not send legacy PDF answer chunks to the embedding callback", async () => {
    const db = (strings: TemplateStringsArray) => {
      const query = strings.join("?");
      if (query.includes("SELECT s.id,s.version")) return [{ id: "source", version: 2, privacy_epoch: 1, policy_revision: 3, processing_region: "region-a" }];
      if (query.includes("SELECT c.*,s.mime")) return [
        { ...snapshot.chunks[0], source_id: "source", source_version: 2, mime: "application/pdf", text: "Official Answer 1\nx = 3." },
        { ...snapshot.chunks[0], source_id: "source", source_version: 2, id: "public", mime: "application/pdf", text: "Public explanation." },
      ];
      return { query };
    };
    const f = fixture();
    const repository = { ...f.repository, snapshot: createOpeningSourceEmbeddingsRepository(db as unknown as Sql).snapshot };
    const handler = createIndexSourceHandler({ repository, embed: f.embed, config, budget: () => ({} as BudgetedRepository) });
    await expect(handler(job, { sourceId: "source", sourceVersion: 2 })).resolves.toMatchObject({ indexed: true, segments: 1 });
    expect(f.embed.mock.calls[0]?.[0].inputs).toEqual(["Public explanation."]);
  });

  it("does not claim semantic indexing for an image with no extracted text", async () => {
    const f = fixture();
    vi.mocked(f.repository.snapshot).mockResolvedValue({ ...snapshot, chunks: [{ ...snapshot.chunks[0]!, text: "", imageObjectKey: "photo" }] });
    expect(await f.handler(job, { sourceId: "source", sourceVersion: 2 })).toEqual({ indexed: false, reason: "no_text" });
    expect(f.embed).not.toHaveBeenCalled();
  });
  it("does not persist after a source changed before sending", async () => {
    const f = fixture();
    f.authorizeSend.mockRejectedValue(new Error("source changed"));
    await expect(f.handler(job, { sourceId: "source", sourceVersion: 2 })).rejects.toThrow("source changed");
    expect(f.repository.store).not.toHaveBeenCalled();
  });
  it.each([
    { processingPolicy: "regional_cloud", processingRegion: null },
    { processingPolicy: "regional_cloud", processingRegion: "elsewhere" },
    { processingPolicy: "read_only", processingRegion: "region-a" },
    { processingPolicy: "local_only", processingRegion: "region-a" },
  ] as const)("does not send for $processingPolicy in $processingRegion", async policy => {
    const f = fixture();
    vi.mocked(f.repository.snapshot).mockResolvedValue({ ...snapshot, policy: { ...policy, policyRevision: 3 } });
    await expect(f.handler(job, { sourceId: "source", sourceVersion: 2 })).resolves.toMatchObject({ indexed: false });
    expect(f.embed).not.toHaveBeenCalled();
  });
  it("does not send through an endpoint absent from the approved routes", async () => {
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", "[]");
    const f = fixture();
    await expect(f.handler(job, { sourceId: "source", sourceVersion: 2 })).resolves.toMatchObject({ indexed: false });
    expect(f.embed).not.toHaveBeenCalled();
  });
  it("embeds unbound cloud sources on the unrestricted legacy worker", async () => {
    vi.stubEnv("OPENING_SOURCE_REGION", undefined);
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", undefined);
    const f = fixture();
    vi.mocked(f.repository.snapshot).mockResolvedValue({ ...snapshot, policy: { ...snapshot.policy, processingRegion: null } });
    await expect(f.handler(job, { sourceId: "source", sourceVersion: 2 })).resolves.toMatchObject({ indexed: true });
    expect(f.embed).toHaveBeenCalled();
  });
});
