import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OPENING_AI_SETTINGS } from "@aistudy/contracts";
const mocks = vi.hoisted(() => ({ get: vi.fn(), local: vi.fn(), model: vi.fn(), epoch: vi.fn(), excluded: vi.fn(), gateway: {}, budget: {} }));
vi.mock("@aistudy/database", async original => ({ ...await original<typeof import("@aistudy/database")>(),
  createOpeningAiSettingsRepository: () => ({ get: mocks.get }),
}));
vi.mock("./model-gateway", () => ({
  createDbModelGateway: () => mocks.gateway, createRegionalSourceGateway: () => mocks.gateway, scopeBudget: () => mocks.budget,
}));
vi.mock("../parsers/transcribe-adapter", () => ({ createPythonTranscribeAdapter: () => mocks.local }));
vi.mock("../parsers/model-transcribe-adapter", () => ({ createModelTranscribeAdapter: mocks.model }));
import { createMediaTranscribeWorkerDeps } from "./media-transcribe-wiring";

const scope = { workspaceId: "workspace", ownerUserId: "owner" };
const job = { id: "job", ...scope, privacyEpoch: 3 } as never;
const adapter = vi.fn();
function deps() {
  return createMediaTranscribeWorkerDeps({} as never, { budget: {} as never,
    privacy: { getWorkspaceEpoch: mocks.epoch, isSourceExcluded: mocks.excluded } });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENING_SOURCE_REGION", "region-a");
  mocks.get.mockResolvedValue({ settings: DEFAULT_OPENING_AI_SETTINGS, invalidStoredSettings: false });
  mocks.epoch.mockResolvedValue(3);
  mocks.excluded.mockResolvedValue(false);
  mocks.model.mockReturnValue(adapter);
});
afterEach(() => vi.unstubAllEnvs());

describe("workspace media transcription wiring", () => {
  it("uses only local recognition for local-only and rejects read-only before loading preferences", async () => {
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, transcription: { engine: "model" } }, invalidStoredSettings: false });
    const wiring = deps();
    await expect(wiring.resolveTranscribe!(scope, job, "source", { sourceVersion: 2, policyRevision: 3, processingPolicy: "local_only", processingRegion: "region-a" })).resolves.toBe(mocks.local);
    await expect(wiring.resolveTranscribe!(scope, job, "source", { sourceVersion: 2, policyRevision: 4, processingPolicy: "read_only" })).rejects.toThrow("read-only");
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });
  it("defaults old workspaces to local transcription, and reads the engine afresh per job", async () => {
    const wiring = deps();
    expect(await wiring.resolveTranscribe!(scope, job, "source")).toBe(mocks.local);
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, transcription: { engine: "model" } }, invalidStoredSettings: false });
    expect(await wiring.resolveTranscribe!(scope, job, "source", { sourceVersion: 2, policyRevision: 3,
      processingPolicy: "regional_cloud", processingRegion: "region-a" })).toBe(adapter);
    expect(mocks.model).toHaveBeenCalledWith({ scope, jobId: "job", gateway: { call: expect.any(Function) }, budget: mocks.budget, beforeSend: expect.any(Function), checkpoints: { load: expect.any(Function), save: expect.any(Function) } });
  });

  it.each([undefined, "region-a"])("rejects model transcription for an unbound source on a restricted worker %s", async region => {
    vi.stubEnv("OPENING_SOURCE_REGION", region);
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", "[]");
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, transcription: { engine: "model" } }, invalidStoredSettings: false });
    await expect(deps().resolveTranscribe!(scope, job, "source", { sourceVersion: 2, policyRevision: 3,
      processingPolicy: "regional_cloud", processingRegion: null })).rejects.toThrow(/region/u);
    expect(mocks.model).not.toHaveBeenCalled();
  });
  it("keeps legacy model transcription on an unrestricted single-region worker", async () => {
    vi.stubEnv("OPENING_SOURCE_REGION", undefined);
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", undefined);
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, transcription: { engine: "model" } }, invalidStoredSettings: false });
    await expect(deps().resolveTranscribe!(scope, job, "source", { sourceVersion: 2, policyRevision: 0,
      processingPolicy: "regional_cloud", processingRegion: null })).resolves.toBe(adapter);
  });

  it("refuses invalid saved preferences instead of silently changing engine", async () => {
    mocks.get.mockResolvedValue({ settings: DEFAULT_OPENING_AI_SETTINGS, invalidStoredSettings: true });
    await expect(deps().resolveTranscribe!(scope, job, "source")).rejects.toThrow("重新保存");
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each(["epoch", "excluded"])("blocks sending/publishing after the %s privacy fence changes", async (change) => {
    const wiring = deps();
    await expect(wiring.assertPrivacyCurrent!(scope, job, "source")).resolves.toBeUndefined();
    if (change === "epoch") mocks.epoch.mockResolvedValue(4);
    else mocks.excluded.mockResolvedValue(true);
    await expect(wiring.assertPrivacyCurrent!(scope, job, "source")).rejects.toThrow("privacy settings changed");
  });

  it("checks unresolved :retry:model-* reservations before reusing transcription checkpoints", async () => {
    const queries: string[] = [];
    const sqlMock = ((strings: TemplateStringsArray) => {
      queries.push(strings.join("?"));
      return Promise.resolve([{ id: "res-retry" }]);
    }) as never;
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, transcription: { engine: "model" } }, invalidStoredSettings: false });
    const wiring = createMediaTranscribeWorkerDeps(sqlMock, {
      budget: {} as never,
      privacy: { getWorkspaceEpoch: mocks.epoch, isSourceExcluded: mocks.excluded },
    });
    await wiring.resolveTranscribe!(scope, job, "source", {
      sourceVersion: 2, policyRevision: 3, processingPolicy: "regional_cloud", processingRegion: "region-a",
    });
    const checkpoints = mocks.model.mock.calls[0]?.[0]?.checkpoints as { load: (chunk: unknown) => Promise<unknown> };
    await expect(checkpoints.load({ sourceId: "source", sourceVersion: 2, index: 0 })).rejects.toThrow("unresolved");
    expect(queries[0]).toContain(":retry:model-");
  });
});
