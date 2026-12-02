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

  it("checks unresolved :retry:model-* reservations in both wiring and checkpoint repository transactions", async () => {
    const createQueryMock = (mode: "cross-epoch" | "same-epoch" | "save") => {
      const queries: Array<{ text: string; params: unknown[] }> = [];
      const exec = (strings: TemplateStringsArray, ...params: unknown[]) => {
        const text = strings.join("?");
        const entry = { text, params };
        queries.push(entry);
        if (text.includes("j.privacy_epoch<>")) {
          return Promise.resolve(mode === "cross-epoch" ? [{ id: "res-cross-epoch-retry" }] : []);
        }
        if (text.includes("FOR SHARE OF w, j, s")) {
          return Promise.resolve([{ id: "job" }]);
        }
        if (text.includes("SELECT payload, result, key FROM opening_jobs")) {
          return Promise.resolve([]);
        }
        if (text.includes("b.state <> 'released'")) {
          return Promise.resolve(mode === "same-epoch" ? [{ id: "res-same-epoch-retry" }] : []);
        }
        if (text.includes("SELECT state, pending_reconcile_cents")) {
          return Promise.resolve(mode === "save" ? [{ state: "completed", pending_reconcile_cents: 0, amount_cents: 1, result_ref: null, settlement_cost_basis: "usage_pricing", outcome_unknown_at: null }] : []);
        }
        if (text.includes("INSERT INTO opening_jobs")) {
          return Promise.resolve([]);
        }
        if (text.includes("AS matches")) {
          return Promise.resolve([{ matches: true }]);
        }
        if (text.includes("b.id=") && text.includes("starts_with(b.request_id")) {
          return entry;
        }
        return Promise.resolve([]);
      };
      const sqlMock = Object.assign(
        (strings: TemplateStringsArray, ...params: unknown[]) => exec(strings, ...params),
        {
          begin: <T>(fn: (tx: unknown) => Promise<T>) => fn(Object.assign(
            (strings: TemplateStringsArray, ...params: unknown[]) => exec(strings, ...params),
            { json: (value: unknown) => value },
          )),
        },
      ) as never;
      return { sqlMock, queries };
    };

    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, transcription: { engine: "model" } }, invalidStoredSettings: false });
    const chunk = { sourceId: "source", sourceVersion: 2, index: 0, offsetMs: 0, durationMs: 1000 };

    const cross = createQueryMock("cross-epoch");
    const crossWiring = createMediaTranscribeWorkerDeps(cross.sqlMock, {
      budget: {} as never,
      privacy: { getWorkspaceEpoch: mocks.epoch, isSourceExcluded: mocks.excluded },
    });
    await crossWiring.resolveTranscribe!(scope, job, "source", {
      sourceVersion: 2, policyRevision: 3, processingPolicy: "regional_cloud", processingRegion: "region-a",
    });
    const crossCheckpoints = mocks.model.mock.calls.at(-1)?.[0]?.checkpoints as { load: (item: unknown) => Promise<unknown> };
    await expect(crossCheckpoints.load(chunk)).rejects.toThrow("unresolved");
    expect(cross.queries.some(q => q.text.includes("j.privacy_epoch<>") && q.text.includes(":retry:model-"))).toBe(true);

    const same = createQueryMock("same-epoch");
    const sameWiring = createMediaTranscribeWorkerDeps(same.sqlMock, {
      budget: {} as never,
      privacy: { getWorkspaceEpoch: mocks.epoch, isSourceExcluded: mocks.excluded },
    });
    await sameWiring.resolveTranscribe!(scope, job, "source", {
      sourceVersion: 2, policyRevision: 3, processingPolicy: "regional_cloud", processingRegion: "region-a",
    });
    const sameCheckpoints = mocks.model.mock.calls.at(-1)?.[0]?.checkpoints as {
      load: (item: unknown) => Promise<unknown>;
      save: (item: unknown, output: unknown, receipt: unknown) => Promise<void>;
    };
    await expect(sameCheckpoints.load(chunk)).rejects.toThrow("unresolved");
    expect(same.queries.some(q => q.text.includes("b.state <> 'released'") && q.text.includes(":retry:model-"))).toBe(true);

    const saveCase = createQueryMock("save");
    const saveWiring = createMediaTranscribeWorkerDeps(saveCase.sqlMock, {
      budget: {} as never,
      privacy: { getWorkspaceEpoch: mocks.epoch, isSourceExcluded: mocks.excluded },
    });
    await saveWiring.resolveTranscribe!(scope, job, "source", {
      sourceVersion: 2, policyRevision: 3, processingPolicy: "regional_cloud", processingRegion: "region-a",
    });
    const saveCheckpoints = mocks.model.mock.calls.at(-1)?.[0]?.checkpoints as {
      save: (item: unknown, output: unknown, receipt: unknown) => Promise<void>;
    };
    await expect(saveCheckpoints.save(
      chunk,
      { text: "hello", citedChunkIds: [], requestId: "req-1", candidates: [], inputTokens: 1, outputTokens: 1 },
      { reservationId: "11111111-1111-4111-8111-111111111111", settledCents: 1, costBasis: "usage_pricing" },
    )).resolves.toBeUndefined();
    const ledgerFragment = saveCase.queries.find(q => q.text.includes("starts_with(b.request_id"));
    expect(ledgerFragment?.params.some(p => typeof p === "string" && p.includes(":retry:model-"))).toBe(true);
  });
});
