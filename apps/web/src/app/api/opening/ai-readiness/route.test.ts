import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OPENING_AI_SETTINGS } from "@aistudy/contracts";
import type { Sql } from "postgres";

const mocks = vi.hoisted(() => ({
  scope: vi.fn(),
  catalog: vi.fn(),
  getSettings: vi.fn(),
  listModels: vi.fn(),
  getPlanning: vi.fn(),
  readParserHealth: vi.fn(),
  readWorkerBacklog: vi.fn(),
}));

vi.mock("../../../../features/opening/runtime", () => ({
  requireOpeningScope: mocks.scope,
}));

vi.mock("../../../../features/opening/server/worker-backlog", () => ({
  readOpeningWorkerBacklog: mocks.readWorkerBacklog,
}));

vi.mock("@aistudy/config", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/config")>(),
  loadOpeningModelCatalog: mocks.catalog,
}));

vi.mock("@aistudy/database", async importOriginal => ({
  ...await importOriginal<typeof import("@aistudy/database")>(),
  readOpeningWorkerBacklog: mocks.readWorkerBacklog,
  createOpeningAiSettingsRepository: () => ({ get: mocks.getSettings }),
  createOpeningModelProvidersRepository: () => ({ listResolvableModels: mocks.listModels }),
  createOpeningPlanningSettingsRepository: () => ({ get: mocks.getPlanning }),
  createOpeningParserHealthRepository: () => ({ read: mocks.readParserHealth }),
}));

import { ApiError } from "../../../../features/auth/service";
import { GET } from "./route";

const secretKey = "sk-never-leak-this-key";
const secretEndpoint = "https://private-endpoint.example/v1";
const model = {
  id: "one",
  providerId: "p",
  providerLabel: "P",
  modelName: "opaque-model",
  label: "One",
  baseUrl: secretEndpoint,
  apiKey: secretKey,
  inputCentsPerMillion: 10,
  outputCentsPerMillion: 20,
  availability: "available" as const,
  supportsVision: false,
};
const scope = { workspaceId: "w", ownerUserId: "u" };

function createSqlMock(
  backlog: { stale_pending: number; stale_queued: number; failed_outbox: number } | Error = { stale_pending: 0, stale_queued: 0, failed_outbox: 0 },
  calls: string[] = [],
) {
  return async (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const q = strings.join("?");
    calls.push(q);
    if (q.includes("sum(amount_cents)")) return [{ used: 0 }];
    if (q.includes("24 hours")) return [{ n: 0 }];
    if (q.includes("stale_pending") || q.includes("opening_outbox")) {
      if (backlog instanceof Error) throw backlog;
      return [backlog];
    }
    return [];
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.scope.mockResolvedValue({ sql: createSqlMock(), scope });
  mocks.catalog.mockReturnValue({ models: [model], defaultModelId: "one", dailyCapCents: 0 });
  mocks.getSettings.mockResolvedValue({
    settings: DEFAULT_OPENING_AI_SETTINGS,
    saved: false,
    invalidStoredSettings: false,
  });
  mocks.listModels.mockResolvedValue([]);
  mocks.readParserHealth.mockResolvedValue(null);
  mocks.readWorkerBacklog.mockResolvedValue({ stale_pending: 0, stale_queued: 0, failed_outbox: 0 });
  mocks.getPlanning.mockResolvedValue({
    settings: { timeZone: "Asia/Shanghai" },
    saved: true,
    invalidStoredSettings: false,
  });
  delete process.env.PARSER_OCR_MODEL_DIR;
});

describe("AI readiness HTTP boundary", () => {
  it("separates delayed material processing from teaching availability", async () => {
    mocks.readWorkerBacklog.mockResolvedValue({ stale_pending: 0, stale_queued: 0, failed_outbox: 0, delayed_materials: 1 });
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "worker_backlog", ok: true, severity: "hard" }),
      expect.objectContaining({ key: "material_backlog", ok: false, severity: "soft" }),
    ]));
  });

  it("marks unreadable worker backlog as unknown, not a confirmed hard failure", async () => {
    mocks.readWorkerBacklog.mockRejectedValue(new Error("connection interrupted"));
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    expect(body.items.find((item: { key: string }) => item.key === "worker_backlog")).toMatchObject({ ok: false, severity: "hard", status: "unknown" });
  });

  it("keeps an actually measured worker backlog as a hard failure", async () => {
    mocks.readWorkerBacklog.mockResolvedValue({ stale_pending: 2, stale_queued: 1, failed_outbox: 0 });
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    const worker = body.items.find((item: { key: string }) => item.key === "worker_backlog");
    expect(worker).toMatchObject({ ok: false, severity: "hard", detail: expect.stringContaining("超时 outbox 2") });
    expect(worker.status).not.toBe("unknown");
  });

  it("reports failed outbox rows as a hard worker backlog", async () => {
    mocks.readWorkerBacklog.mockResolvedValue({ stale_pending: 0, stale_queued: 0, failed_outbox: 2 });
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    const worker = body.items.find((item: { key: string }) => item.key === "worker_backlog");
    expect(worker).toMatchObject({ ok: false, severity: "hard", detail: expect.stringContaining("失败 outbox 2") });
  });

  it("joins active jobs when measuring outbox backlog", async () => {
    const calls: string[] = [];
    const { readOpeningWorkerBacklog } = await vi.importActual<typeof import("@aistudy/database")>("@aistudy/database");

    await readOpeningWorkerBacklog(createSqlMock(undefined, calls) as unknown as Sql);

    const backlogQuery = calls.find(query => query.includes("stale_pending"));
    expect(backlogQuery).toContain("JOIN opening_jobs");
    expect(backlogQuery).toContain("j.state = 'queued'");
    expect(backlogQuery).toContain("NOT EXISTS (SELECT 1 FROM opening_outbox newer");
    expect(backlogQuery).toContain("(newer.created_at, newer.id) > (o.created_at, o.id)");
    expect(backlogQuery).toContain("o.state = 'failed'");
    expect(backlogQuery).toContain("AS failed_outbox");
  });

  it.each([
    ["queued latest outbox", { stale_pending: 1, stale_queued: 0, failed_outbox: 0 }, false],
    ["cancelled parent", { stale_pending: 0, stale_queued: 0, failed_outbox: 0 }, true],
    ["terminal parent", { stale_pending: 0, stale_queued: 0, failed_outbox: 0 }, true],
    ["superseded outbox", { stale_pending: 0, stale_queued: 0, failed_outbox: 0 }, true],
  ] as const)("treats %s according to the active latest-row backlog measurement", async (_label, backlog, ready) => {
    mocks.readWorkerBacklog.mockResolvedValue(backlog);

    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    const worker = body.items.find((item: { key: string }) => item.key === "worker_backlog");
    expect(worker.ok).toBe(ready);
  });

  it.each(["limited", "unlimited"])("accepts an available free-only catalog with %s daily quota", async dailyQuotaMode => {
    mocks.catalog.mockReturnValue({ models: [{ ...model, billing: "free_tier", dailyRequestCap: 200, inputCentsPerMillion: 0, outputCentsPerMillion: 0 }], defaultModelId: "one", dailyCapCents: 0, dailyQuotaMode });
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    expect(body.items.filter((item: { severity: string; ok: boolean }) => item.severity === "hard" && !item.ok)).toEqual([]);
  });

  it("does not use free-tier readiness pricing to authorize a paid daily cap", async () => {
    mocks.catalog.mockReturnValue({ models: [{ ...model, billing: "free_tier", dailyRequestCap: 200, inputCentsPerMillion: 0, outputCentsPerMillion: 0 }], defaultModelId: "one", dailyCapCents: 0, dailyQuotaMode: "limited" });
    mocks.getSettings.mockResolvedValue({ settings: { ...DEFAULT_OPENING_AI_SETTINGS, dailyCapCents: 200, budgetConfirmedAt: new Date().toISOString() }, saved: true, invalidStoredSettings: false });
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    expect(body.items.find((item: { key: string }) => item.key === "daily_budget")).toMatchObject({ ok: true, detail: expect.stringContaining("按量计费额度未开启") });
  });

  it("does not treat an unconfigured free request cap as ready", async () => {
    mocks.catalog.mockReturnValue({ models: [{ ...model, billing: "free_tier", dailyRequestCap: null, inputCentsPerMillion: 0, outputCentsPerMillion: 0 }], defaultModelId: "one", dailyCapCents: 0, dailyQuotaMode: "unlimited" });
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    expect(body.items.find((item: { key: string }) => item.key === "available_model")).toMatchObject({ ok: false, severity: "hard" });
    expect(body.items.find((item: { key: string }) => item.key === "default_pricing")).toMatchObject({ ok: false, severity: "hard" });
  });

  it("reads Worker measurements even without Web OCR config and never trusts Web config alone", async () => {
    mocks.readParserHealth.mockResolvedValue({ status: "ready", checkedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString(), missingFiles: [] });
    let body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    expect(body.items.find((item: { key: string }) => item.key === "parser_ocr")).toMatchObject({ ok: true, status: "ready", severity: "soft" });
    process.env.PARSER_OCR_MODEL_DIR = "/web-only/not-evidence";
    try {
      mocks.readParserHealth.mockResolvedValue(null);
      body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
      expect(body.items.find((item: { key: string }) => item.key === "parser_ocr")).toMatchObject({ ok: false, status: "unknown" });
      expect(JSON.stringify(body)).not.toContain("/web-only");
    } finally { delete process.env.PARSER_OCR_MODEL_DIR; }
  });

  it("reports unknown rather than ready when Worker health storage cannot be read", async () => {
    mocks.readParserHealth.mockRejectedValue(new Error("DB unavailable"));
    const body = await (await GET(new Request("http://localhost/api/opening/ai-readiness"))).json();
    expect(body.items.find((item: { key: string }) => item.key === "parser_ocr")).toMatchObject({ ok: false, status: "unknown", severity: "soft" });
  });

  it("requires authentication before reading readiness", async () => {
    mocks.scope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "Authentication required", 401));
    const response = await GET(new Request("http://localhost/api/opening/ai-readiness"));
    expect(response.status).toBe(401);
    expect(mocks.getSettings).not.toHaveBeenCalled();
    expect(mocks.readParserHealth).not.toHaveBeenCalled();
  });

  it("returns 200 items shape with Cache-Control no-store and no secrets", async () => {
    mocks.catalog.mockReturnValue({ models: [model], defaultModelId: "one", dailyCapCents: 500 });
    const response = await GET(new Request("http://localhost/api/opening/ai-readiness"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(item).toEqual(expect.objectContaining({
        key: expect.any(String),
        ok: expect.any(Boolean),
        detail: expect.any(String),
      }));
    }
    const text = JSON.stringify(body);
    expect(text).not.toContain(secretKey);
    expect(text).not.toContain(secretEndpoint);
    expect(text).not.toContain("apiKey");
    expect(text).not.toContain("sk-");
  });

  it("marks daily_budget failed when effective cap is disabled (env 0, unconfirmed)", async () => {
    mocks.catalog.mockReturnValue({ models: [model], defaultModelId: "one", dailyCapCents: 0 });
    mocks.getSettings.mockResolvedValue({
      settings: { ...DEFAULT_OPENING_AI_SETTINGS, dailyCapCents: null, budgetConfirmedAt: null },
      saved: false,
      invalidStoredSettings: false,
    });
    const response = await GET(new Request("http://localhost/api/opening/ai-readiness"));
    expect(response.status).toBe(200);
    const body = await response.json();
    const daily = body.items.find((item: { key: string }) => item.key === "daily_budget");
    expect(daily).toBeDefined();
    expect(daily.ok).toBe(false);
    const text = JSON.stringify(body);
    expect(text).not.toContain(secretKey);
    expect(text).not.toContain(secretEndpoint);
  });
});
