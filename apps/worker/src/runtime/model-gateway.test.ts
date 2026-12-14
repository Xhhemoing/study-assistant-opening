import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OPENING_AI_SETTINGS } from "@aistudy/contracts";
const mocks = vi.hoisted(() => ({ catalog: vi.fn(), get: vi.fn(), provider: vi.fn(), models: vi.fn() }));
vi.mock("@aistudy/config", async original => ({ ...await original<typeof import("@aistudy/config")>(), loadOpeningModelCatalog: mocks.catalog }));
vi.mock("@aistudy/database", async original => ({
  ...await original<typeof import("@aistudy/database")>(),
  createOpeningAiSettingsRepository: () => ({ get: mocks.get }),
  createOpeningModelProvidersRepository: () => ({ listResolvableModels: mocks.models }),
}));
vi.mock("@aistudy/ai", async original => ({ ...await original<typeof import("@aistudy/ai")>(), createOpeningProvider: mocks.provider }));
vi.mock("../../../../packages/database/src/repositories/opening-ai-settings", () => ({ createOpeningAiSettingsRepository: () => ({ get: mocks.get }) }));
vi.mock("../../../../packages/database/src/repositories/opening-model-providers", () => ({ createOpeningModelProvidersRepository: () => ({ listResolvableModels: mocks.models }) }));
import { isMonthlyFirewallError, OpeningProviderError } from "@aistudy/ai";
import {
  callMath1TutorGateway,
  createDbModelGateway,
  createRegionalSourceGateway,
  probeDbModel,
  resolveTaskModel,
  resolveTutorModel,
  teachingBlindSolveConfig,
  resolveFallbackTaskModel,
} from "./model-gateway";
const scope = { workspaceId: "workspace", ownerUserId: "owner" };
const model = { id: "chosen", providerId: "secondary", providerLabel: "Secondary", label: "Chosen", modelName: "actual-model", availability: "available", inputCentsPerMillion: 5, outputCentsPerMillion: 7, apiKey: "private", baseUrl: "https://provider.example/v1", supportsVision: true };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.catalog.mockReturnValue({ models: [model], defaultModelId: "chosen", dailyCapCents: 100 });
  mocks.get.mockResolvedValue({ settings: DEFAULT_OPENING_AI_SETTINGS, saved: false, invalidStoredSettings: false });
  mocks.provider.mockReturnValue({ complete: vi.fn() });
  mocks.models.mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());
describe("regional source model routing", () => {
  it("uses an approved available vision route after a 503 and skips other routes", async () => {
    const crossRegion = { ...model, id: "different-region", modelName: "external" };
    const text = { ...model, id: "text", modelName: "text", supportsVision: false };
    const offline = { ...model, id: "offline", modelName: "offline", apiKey: "", availability: "missing_key" };
    const backup = { ...model, id: "backup", modelName: "same-region" };
    const catalog = [model, crossRegion, text, offline, backup];
    mocks.catalog.mockReturnValue({ models: catalog, defaultModelId: model.id, dailyCapCents: 100 });
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS,
      taskRoutes: { "materials.recognize-page": { primary: model.id, fallback: null } } }, saved: true, invalidStoredSettings: false });
    vi.stubEnv("OPENING_SOURCE_REGION", "cn-mainland");
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", JSON.stringify(catalog.map(({ baseUrl, modelName, providerId, id }) =>
      ({ baseUrl, modelName, providerId, region: id === crossRegion.id ? "eu-west" : "cn-mainland" }))));
    const output = { text: "{}", inputTokens: 1, outputTokens: 1 };
    mocks.provider.mockReturnValueOnce({ complete: async () => { throw new OpeningProviderError("PROVIDER_UNAVAILABLE", "503", true, true, 503); } })
      .mockReturnValueOnce({ complete: async () => output });
    const reserve = vi.fn().mockResolvedValue({ id: "res" });
    const release = vi.fn(), settle = vi.fn();
    await expect(createRegionalSourceGateway({} as never).call(scope, "materials.recognize-page", {
      budget: { reserve, release, claimExecution: async () => true, settle, markUnknown: vi.fn() },
      operationId: "regional-503", requiredRegion: "cn-mainland",
      input: { instruction: "Describe", text: "Test", mode: "listen", chunks: [], imageParts: [],
        mediaCapability: "text_only", outputFormat: "json", maxOutputTokens: 16 },
    })).resolves.toBe(output);
    expect(mocks.provider.mock.calls.map(([options]) => options.model)).toEqual([model.modelName, backup.modelName]);
    expect(release).toHaveBeenCalledExactlyOnceWith("regional-503", "not_sent");
    expect(settle).toHaveBeenCalledOnce();
  });
  it.each([undefined, "cn-mainland", "eu-west"])("uses only a matching route in deployment region %s", async region => {
    vi.stubEnv("OPENING_SOURCE_REGION", region);
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", JSON.stringify([{
      region: "cn-mainland", baseUrl: model.baseUrl, providerId: model.providerId, modelName: model.modelName,
    }]));
    mocks.get.mockResolvedValue({
      settings: { ...DEFAULT_OPENING_AI_SETTINGS, taskRoutes: { "materials.recognize-page": { primary: model.id, fallback: null } } },
      saved: true, invalidStoredSettings: false,
    });
    const reserve = vi.fn().mockRejectedValue(new Error("stop at reservation"));
    await expect(createRegionalSourceGateway({} as never).call(scope, "materials.recognize-page", {
      budget: { reserve } as never, operationId: "regional-test",
      ...(region ? { requiredRegion: region } : {}),
      input: { instruction: "Describe", text: "Test", mode: "listen", chunks: [], imageParts: [],
        mediaCapability: "text_only", outputFormat: "json", maxOutputTokens: 16 },
    })).rejects.toThrow(region === "cn-mainland" ? /stop at reservation/u : /区域授权/u);
    expect(mocks.provider).toHaveBeenCalledTimes(region === "cn-mainland" ? 1 : 0);
  });
});
describe("blind solve server identity", () => {
  it("unconfigured or same-family does not construct providers or load routing", async () => {
    vi.stubEnv("OPENING_TEACHING_SOLVER_PROVIDER_ID", "");
    expect(teachingBlindSolveConfig()).toBeNull();
    await expect(resolveTaskModel({} as never, scope, "teaching.solve")).rejects.toThrow(/未配置/);
    expect(mocks.catalog).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
    expect(await resolveFallbackTaskModel({} as never, scope, "teaching.solve")).toBeNull();
    expect(teachingBlindSolveConfig({ OPENING_TEACHING_SOLVER_PROVIDER_ID: "p", OPENING_TEACHING_SOLVER_MODEL: "s", OPENING_TEACHING_SOLVER_FAMILY: " A ",
      OPENING_TEACHING_GENERATOR_PROVIDER_ID: "g", OPENING_TEACHING_GENERATOR_MODEL: "g", OPENING_TEACHING_GENERATOR_FAMILY: "a" })).toBeNull();
  });
  it("selects the explicit server provider/model, not a manual workspace lock", async () => {
    for (const [name, value] of Object.entries({ OPENING_TEACHING_SOLVER_PROVIDER_ID: model.providerId, OPENING_TEACHING_SOLVER_MODEL: model.modelName,
      OPENING_TEACHING_SOLVER_FAMILY: "family-b", OPENING_TEACHING_GENERATOR_PROVIDER_ID: "generator", OPENING_TEACHING_GENERATOR_MODEL: "g", OPENING_TEACHING_GENERATOR_FAMILY: "family-a" })) vi.stubEnv(name, value);
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, mode: "manual", manualModelId: "removed" }, saved: true, invalidStoredSettings: false });
    expect((await resolveTaskModel({} as never, scope, "teaching.solve")).modelSnapshot.id).toBe(model.id);
  });
});
describe("shared tutor model selection", () => {
  it("joins one owner-scoped choice to provider options and the exact ledger prices", async () => {
    const selected = await resolveTutorModel({} as never, scope, "hint");
    expect(mocks.get).toHaveBeenCalledWith(scope);
    expect(mocks.provider).toHaveBeenCalledWith({ baseUrl: model.baseUrl, apiKey: model.apiKey, model: model.modelName, supportsVision: true, supportsAudio: undefined, answerStyle: true, timeoutMs: 60_000, idleTimeoutMs: 60_000 });
    expect(selected.modelSnapshot).toEqual({ id: "chosen", providerId: "secondary", modelName: "actual-model", inputCentsPerMillion: 5, outputCentsPerMillion: 7 });
    expect(selected.inputCentsPerMillion).toBe(5);
    expect(selected.outputCentsPerMillion).toBe(7);
    expect(JSON.stringify(selected.modelSnapshot)).not.toContain("private");
  });
  it("honors stored mappings over the deployment default", async () => {
    const other = { ...model, id: "default", modelName: "different-model" };
    mocks.catalog.mockReturnValue({ models: [other, model], defaultModelId: "default", dailyCapCents: 100 });
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, routes: { ...DEFAULT_OPENING_AI_SETTINGS.routes, explain: "chosen" } }, saved: true, invalidStoredSettings: false });
    expect((await resolveTutorModel({} as never, scope, "explain")).modelSnapshot.id).toBe("chosen");
    expect((await resolveTutorModel({} as never, scope, "listen")).modelSnapshot.id).toBe("default");
  });
  it("blocks invalid stored settings before constructing a provider", async () => {
    mocks.get.mockResolvedValue({ settings: DEFAULT_OPENING_AI_SETTINGS, saved: true, invalidStoredSettings: true });
    await expect(resolveTutorModel({} as never, scope, "hint")).rejects.toThrow(/重新保存/);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("probes the exact model even when another model is manually locked", async () => {
    const custom = { ...model, id: "probe-model", modelName: "probe-actual-model", providerId: "probe-provider", supportsAudio: false, createdAt: new Date().toISOString(), vaultConfigBroken: false };
    mocks.models.mockResolvedValue([custom]);
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, mode: "manual", manualModelId: "chosen" }, saved: true, invalidStoredSettings: false });
    // Stop at reservation: selection must already have constructed only the probe provider.
    const budget = { reserve: vi.fn().mockRejectedValue(new Error("stop at reservation")) };
    await expect(probeDbModel({} as never, scope, "probe-provider", "probe-model", {
      budget: budget as never, operationId: "probe:exact-model", input: { instruction: "Reply OK", text: "Test", mode: "listen", chunks: [], imageParts: [], mediaCapability: "text_only", outputFormat: "json", maxOutputTokens: 16 },
    })).rejects.toThrow();
    expect(mocks.provider).toHaveBeenCalledTimes(1);
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ model: custom.modelName }));
    expect(budget.reserve).toHaveBeenCalledWith(expect.objectContaining({ modelSnapshot: expect.objectContaining({ id: "probe-model" }), purpose: "probe" }));
  });
  it("blocks a removed manual selection instead of using the deployment default", async () => {
    mocks.get.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, mode: "manual", manualModelId: "removed" }, saved: true, invalidStoredSettings: false });
    await expect(resolveTutorModel({} as never, scope, "hint")).rejects.toThrow(/重新选择/);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("prefers workspace Lant/glm when env default is a missing_key stub and workspace budget is on", async () => {
    const stub = {
      id: "default", providerId: "default", providerLabel: "默认供应商", label: "gpt-4o-mini",
      modelName: "gpt-4o-mini", availability: "missing_key" as const, inputCentsPerMillion: 0, outputCentsPerMillion: 0,
      apiKey: "", baseUrl: "https://api.openai.com/v1", supportsVision: false,
    };
    const lant = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      providerId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      providerLabel: "Lant", label: "Lant GLM 5.3", modelName: "glm-5.3",
      baseUrl: "https://lant.example/v1", apiKey: "lant-key", supportsVision: true,
      inputCentsPerMillion: 10, outputCentsPerMillion: 20,
    };
    mocks.catalog.mockReturnValue({ models: [stub], defaultModelId: "default", dailyCapCents: 0 });
    mocks.models.mockResolvedValue([lant]);
    mocks.get.mockResolvedValue({
      settings: {
        ...DEFAULT_OPENING_AI_SETTINGS,
        dailyCapCents: 500,
        budgetConfirmedAt: "2026-10-10T00:00:00.000Z",
      },
      saved: true,
      invalidStoredSettings: false,
    });
    const selected = await resolveTutorModel({} as never, scope, "explain");
    expect(selected.modelSnapshot).toEqual({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      providerId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      modelName: "glm-5.3",
      inputCentsPerMillion: 10,
      outputCentsPerMillion: 20,
    });
    expect(mocks.provider).toHaveBeenCalledWith({
      baseUrl: lant.baseUrl, apiKey: lant.apiKey, model: "glm-5.3", supportsVision: true, supportsAudio: false, answerStyle: true, timeoutMs: 60_000, idleTimeoutMs: 60_000,
    });
  });
  it("keeps budget 0 as a hard block even when a workspace Lant key exists", async () => {
    const stub = {
      id: "default", providerId: "default", providerLabel: "默认供应商", label: "gpt-4o-mini",
      modelName: "gpt-4o-mini", availability: "missing_key" as const, inputCentsPerMillion: 0, outputCentsPerMillion: 0,
      apiKey: "", baseUrl: "https://api.openai.com/v1", supportsVision: false,
    };
    const lant = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      providerId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      providerLabel: "Lant", label: "Lant GLM 5.3", modelName: "glm-5.3",
      baseUrl: "https://lant.example/v1", apiKey: "lant-key", supportsVision: true,
      inputCentsPerMillion: 10, outputCentsPerMillion: 20,
    };
    mocks.catalog.mockReturnValue({ models: [stub], defaultModelId: "default", dailyCapCents: 0 });
    mocks.models.mockResolvedValue([lant]);
    mocks.get.mockResolvedValue({ settings: DEFAULT_OPENING_AI_SETTINGS, saved: false, invalidStoredSettings: false });
    await expect(resolveTutorModel({} as never, scope, "explain")).rejects.toThrow(/不会自动切换供应商|暂不可用/);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
});

it.each([
  ["teaching.compile", 240_000], ["knowledge.extract", 240_000], ["practice.grade-text", 120_000],
  ["practice.grade-photo", 120_000], ["settings.probe", 30_000],
] as const)("gives %s its own request deadline", async (task, timeoutMs) => {
  mocks.get.mockResolvedValue({
    settings: { ...DEFAULT_OPENING_AI_SETTINGS, taskRoutes: { [task]: { primary: model.id, fallback: null } } },
    saved: true, invalidStoredSettings: false,
  });
  await resolveTaskModel({} as never, scope, task);
  expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs, idleTimeoutMs: 60_000 }));
});

it("rejects an unconfigured default photo model instead of silently selecting another vision provider", async () => {
  await expect(resolveTaskModel({} as never, scope, "practice.grade-photo")).rejects.toThrow(/请先配置 gpt-6-luna/);
  expect(mocks.provider).not.toHaveBeenCalled();
});

it("wires stored workspace media bounds into provider options, snapshot and reservation model", async () => {
  const media = { mediaInputTokenUpperBound: 128000, mediaMaxInputBytes: 1048576, mediaInputCentsPerMillion: 9 };
  const custom = { ...model, ...media, id: "workspace-media", providerId: "workspace-provider", supportsAudio: true, createdAt: new Date().toISOString(), vaultConfigBroken: false };
  mocks.catalog.mockReturnValue({ models: [], defaultModelId: null, dailyCapCents: 100 });
  mocks.models.mockResolvedValue([custom]);
  const selected = await resolveTutorModel({} as never, scope, "explain");
  expect(selected).toMatchObject(media);
  expect(selected.modelSnapshot).toMatchObject(media);
  expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining(media));
});

describe("monthly three-bucket firewall and Math I tutor gateway", () => {
  const baseInput = {
    instruction: "Guide", text: "Question", mode: "hint" as const, chunks: [], imageParts: [],
    mediaCapability: "text_only" as const, outputFormat: "markdown" as const, maxOutputTokens: 64,
  };
  const stoppedFirewall = {
    inspectUsage: vi.fn(),
    authorize: vi.fn().mockResolvedValue({
      kind: "stopped" as const,
      period: { month: "2026-12", day: "2026-12-13" },
      usage: { productCommittedFen: { ingest: 0, blind: 0, companion: 200 }, productCommittedAllFen: 200, blindSolveAuthorizedCountToday: 0 },
      decision: { kind: "stop" as const, reason: "bucket_cap" as const, fallback: "unavailable" as const },
    }),
  };

  it("stops createDbModelGateway and createRegionalSourceGateway with zero provider calls on firewall stop", async () => {
    const complete = vi.fn();
    mocks.provider.mockReturnValue({ complete });
    const budget = { reserve: vi.fn(), release: vi.fn(), claimExecution: vi.fn(), settle: vi.fn(), markUnknown: vi.fn() };
    await expect(
      createDbModelGateway({} as never, { firewall: stoppedFirewall }).call(scope, "tutor.hint", {
        budget, operationId: "fw-stop-1", input: baseInput,
      }),
    ).rejects.toSatisfy((err: unknown) => isMonthlyFirewallError(err) && err.reason === "bucket_cap");
    expect(complete).not.toHaveBeenCalled();

    vi.stubEnv("OPENING_SOURCE_REGION", "cn-mainland");
    vi.stubEnv("OPENING_SOURCE_REGIONAL_MODEL_ROUTES", JSON.stringify([{ region: "cn-mainland", baseUrl: model.baseUrl, providerId: model.providerId, modelName: model.modelName }]));
    mocks.get.mockResolvedValue({
      settings: { ...DEFAULT_OPENING_AI_SETTINGS, taskRoutes: { "materials.recognize-page": { primary: model.id, fallback: null } } },
      saved: true, invalidStoredSettings: false,
    });
    await expect(
      createRegionalSourceGateway({} as never, { firewall: stoppedFirewall }).call(scope, "materials.recognize-page", {
        budget, operationId: "fw-stop-2", requiredRegion: "cn-mainland", input: baseInput,
      }),
    ).rejects.toSatisfy((err: unknown) => isMonthlyFirewallError(err));
    expect(complete).not.toHaveBeenCalled();
  });

  it("fails closed in production even if OPENING_MONTHLY_FIREWALL_ENABLED=0", async () => {
    const complete = vi.fn();
    mocks.provider.mockReturnValue({ complete });
    const budget = { reserve: vi.fn(), release: vi.fn(), claimExecution: vi.fn(), settle: vi.fn(), markUnknown: vi.fn() };
    await expect(
      createDbModelGateway({} as never, { env: { NODE_ENV: "production", OPENING_MONTHLY_FIREWALL_ENABLED: "0" } }).call(scope, "tutor.hint", {
        budget, operationId: "fw-prod-failclosed", input: baseInput,
      }),
    ).rejects.toSatisfy((err: unknown) => isMonthlyFirewallError(err));
    expect(complete).not.toHaveBeenCalled();
  });

  it("routes Math I tutor through unified gateway and distinguishes auth_required vs monthly_firewall", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    mocks.provider.mockReturnValue({ complete: vi.fn().mockResolvedValue({ text: "先检验梯度是否为零。", inputTokens: 10, outputTokens: 12 }) });
    const anon = await callMath1TutorGateway({
      task: "tutor.hint", operationId: "math1-anon-1", systemPrompt: "sys", userPrompt: "q",
    });
    expect(anon).toEqual({ text: "先检验梯度是否为零。", firewallBlocked: false, blockedReason: null });
    expect(fetchSpy).not.toHaveBeenCalled();

    const prodAnon = await callMath1TutorGateway({
      task: "tutor.hint", operationId: "math1-prod-anon-1", systemPrompt: "sys", userPrompt: "q",
      gatewayOptions: { env: { NODE_ENV: "production" } },
    });
    expect(prodAnon).toEqual({ text: null, firewallBlocked: false, blockedReason: "auth_required" });

    const blocked = await callMath1TutorGateway({
      sql: {} as never, scope, task: "tutor.explain", operationId: "math1-blocked-1",
      systemPrompt: "sys", userPrompt: "q", gatewayOptions: { firewall: stoppedFirewall },
    });
    expect(blocked).toEqual({ text: null, firewallBlocked: true, blockedReason: "monthly_firewall" });
    fetchSpy.mockRestore();
  });
});
