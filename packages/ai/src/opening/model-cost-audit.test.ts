import { execFile } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { MODEL_TASKS } from "./model-tasks.js";
import {
  DEFAULT_MODEL_PRICING,
  DEMO_BANNER,
  KNOWN_LEDGER_PURPOSES,
  KNOWN_MODEL_TASK_KEYS,
  KNOWN_MODEL_TASKS,
  ModelCostAuditError,
  auditModelCosts,
  createDemoCostDataset,
  formatModelCostMarkdown,
  parseCostRecords,
  parsePricingTable,
  runModelCostAuditCli,
} from "../../../../scripts/qa/model-cost-audit.mjs";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function runAuditCliSubprocess(args: string[], cwd?: string) {
  const entry = fileURLToPath(
    new URL("../../../../scripts/qa/model-cost-audit.mjs", import.meta.url),
  );
  return new Promise<{ code: number | string | undefined; stdout: string; stderr: string }>(
    (resolve) => {
      execFile(
        process.execPath,
        [entry, ...args],
        { cwd, encoding: "utf8", timeout: 10_000 },
        (error, stdout, stderr) => {
          resolve({ code: error ? error.code : 0, stdout, stderr });
        },
      );
    },
  );
}

describe("model-cost-audit core calculations & task registry", () => {
  it("matches all 15 MODEL_TASKS keys and ledger purpose names exactly", () => {
    const expectedKeys = Object.keys(MODEL_TASKS);
    const expectedPurposes = [...new Set(Object.values(MODEL_TASKS).map((spec) => spec.purpose))];

    expect(expectedKeys).toHaveLength(15);
    expect([...KNOWN_MODEL_TASK_KEYS].sort()).toEqual([...expectedKeys].sort());
    expect([...KNOWN_LEDGER_PURPOSES].sort()).toEqual([...expectedPurposes].sort());

    for (const key of expectedKeys) {
      expect(KNOWN_MODEL_TASKS.has(key)).toBe(true);
    }
    for (const purpose of expectedPurposes) {
      expect(KNOWN_MODEL_TASKS.has(purpose)).toBe(true);
    }
    expect(KNOWN_MODEL_TASKS.has("custom.unknown-task")).toBe(false);
  });

  it("handles empty inputs cleanly without NaN or divide-by-zero", () => {
    expect(parseCostRecords("[]")).toEqual([]);
    expect(parseCostRecords("   \n\n  ")).toEqual([]);

    const report = auditModelCosts([]);
    expect(report.summary).toMatchObject({
      demo: false,
      totalCalls: 0,
      okCalls: 0,
      failedCalls: 0,
      errorRate: null,
      unknownTaskCalls: 0,
      retryCallCount: 0,
      totalRetries: 0,
      retryCostCents: 0,
      retryCostShare: null,
      totalInputTokens: 0,
      totalCachedInputTokens: 0,
      totalOutputTokens: 0,
      promptCacheHitRate: null,
      totalCostCents: 0,
      totalCostUsd: 0,
      totalCacheSavingsCents: 0,
      cacheSavingsUnpricedCalls: 0,
      latencyMs: { p50: null, p95: null, p99: null, max: null, mean: null },
      costCentsPerCall: { p50: null, p95: null, mean: null },
    });
    expect(report.learnerDays).toEqual({
      attributedLearnerDays: 0,
      attributedCalls: 0,
      unattributedCalls: 0,
      dailyBudgetCents: 50,
      costCentsPerLearnerDay: null,
      callsPerLearnerDayMean: null,
      exceedingBudgetCount: 0,
      exceedingBudgetRate: null,
    });
    expect(report.byTask).toEqual([]);
    expect(report.byModel).toEqual([]);
    expect(report.fastTierProjection).toBeNull();
  });

  it("computes exact float-cent costs (no Math.ceil drift), cache hit rate, cache savings, retry overhead, and nearest-rank percentiles", () => {
    // Custom pricing with clean round math:
    // model-a: input=100c/M, cached=20c/M, output=400c/M
    // model-b: input=50c/M,  cached=10c/M, output=200c/M
    const pricing = {
      "model-a": { inputCentsPerMillion: 100, cachedInputCentsPerMillion: 20, outputCentsPerMillion: 400 },
      "model-b": { inputCentsPerMillion: 50, cachedInputCentsPerMillion: 10, outputCentsPerMillion: 200 },
    };

    // Call 1 (model-a): uncached 1000*100 + cached 1000*20 + output 500*400 = 320_000 / 1e6 = 0.32c
    //   cache savings = 1000 * (100 - 20) / 1e6 = 0.08c
    // Call 2 (model-a, retry): uncached 500*100 + cached 1500*20 + output 250*400 = 180_000 / 1e6 = 0.18c
    //   cache savings = 1500 * (100 - 20) / 1e6 = 0.12c
    // Call 3 (model-b): uncached 2000*50 + cached 0*10 + output 1000*200 = 300_000 / 1e6 = 0.30c
    //   cache savings = 0
    // Call 4 (model-b, error, unknown task): uncached 1000*50 + cached 1000*10 + output 0 = 60_000 / 1e6 = 0.06c
    //   cache savings = 1000 * (50 - 10) / 1e6 = 0.04c
    // Total cost = 0.32 + 0.18 + 0.30 + 0.06 = 0.86c (note: Math.ceil per call would have inflated this to 4c!)
    const records = [
      {
        task: "tutor.hint",
        model: "model-a",
        inputTokens: 2_000,
        cachedInputTokens: 1_000,
        outputTokens: 500,
        latencyMs: 100,
        status: "ok",
        retryCount: 0,
        isRetry: false,
      },
      {
        task: "tutor.hint",
        model: "model-a",
        inputTokens: 2_000,
        cachedInputTokens: 1_500,
        outputTokens: 250,
        latencyMs: 300,
        status: "ok",
        retryCount: 2,
        isRetry: true,
      },
      {
        task: "tutor", // ledger purpose name -> knownTask: true
        model: "model-b",
        inputTokens: 2_000,
        cachedInputTokens: 0,
        outputTokens: 1_000,
        latencyMs: 200,
        status: "ok",
        retryCount: 0,
        isRetry: false,
      },
      {
        task: "experimental.sidecar", // unknown task -> knownTask: false
        model: "model-b",
        inputTokens: 2_000,
        cachedInputTokens: 1_000,
        outputTokens: 0,
        latencyMs: 1_000,
        status: "timeout",
        retryCount: 1,
        isRetry: false,
      },
    ];

    const report = auditModelCosts(records, { pricing });

    expect(report.summary).toMatchObject({
      totalCalls: 4,
      okCalls: 3,
      failedCalls: 1,
      errorRate: 0.25,
      unknownTaskCalls: 1,
      retryCallCount: 1,
      totalRetries: 3,
      retryCostCents: 0.18,
      retryCostShare: Number((0.18 / 0.86).toFixed(6)),
      totalInputTokens: 8_000,
      totalCachedInputTokens: 3_500,
      totalOutputTokens: 1_750,
      promptCacheHitRate: 0.4375,
      totalCostCents: 0.86,
      totalCostUsd: 0.0086,
      totalCacheSavingsCents: 0.24,
      cacheSavingsUnpricedCalls: 0,
    });

    // Sorted latencies: [100, 200, 300, 1000]
    // Nearest-rank: p50 -> ceil(2)-1=1 (200), p95 -> ceil(3.8)-1=3 (1000), p99 -> 3 (1000), mean=400
    expect(report.summary.latencyMs).toEqual({
      p50: 200,
      p95: 1_000,
      p99: 1_000,
      max: 1_000,
      mean: 400,
    });
    // Sorted costs: [0.06, 0.18, 0.30, 0.32]
    expect(report.summary.costCentsPerCall).toEqual({
      p50: 0.18,
      p95: 0.32,
      mean: 0.215,
    });

    // Per-task sorted by totalCostCents desc: tutor.hint (0.50), tutor (0.30), experimental.sidecar (0.06)
    expect(report.byTask.map((t) => [t.task, t.knownTask, t.totalCostCents])).toEqual([
      ["tutor.hint", true, 0.5],
      ["tutor", true, 0.3],
      ["experimental.sidecar", false, 0.06],
    ]);

    // Per-model sorted by totalCostCents desc: model-a (0.50), model-b (0.36)
    expect(report.byModel.map((m) => [m.model, m.totalCostCents, m.cacheSavingsCents])).toEqual([
      ["model-a", 0.5, 0.2],
      ["model-b", 0.36, 0.04],
    ]);

    const markdown = formatModelCostMarkdown(report);
    expect(markdown).toContain("experimental.sidecar [unknown]");
    expect(markdown).not.toContain(DEMO_BANNER);
  });

  it("sorts tied task/model buckets deterministically by name ascending", () => {
    const records = [
      { task: "tutor.listen", model: "z-model", inputTokens: 1000, outputTokens: 100, latencyMs: 50, status: "ok", costCents: 1.5 },
      { task: "tutor.explain", model: "a-model", inputTokens: 1000, outputTokens: 100, latencyMs: 50, status: "ok", costCents: 1.5 },
    ];
    const report = auditModelCosts(records);
    expect(report.byTask.map((t) => t.task)).toEqual(["tutor.explain", "tutor.listen"]);
    expect(report.byModel.map((m) => m.model)).toEqual(["a-model", "z-model"]);
    expect(report.summary.cacheSavingsUnpricedCalls).toBe(2);
  });

  it("computes learner-day attribution accurately, excludes unattributed calls, handles UTC offsets, and leaks zero raw learnerIds", () => {
    const secretLearnerA = "learner-pii-alpha-987654";
    const secretLearnerB = "learner-pii-beta-123456";
    const records = [
      // (A, 2026-11-18): 30 + 30 = 60c -> exceeds 50c budget
      {
        task: "teaching.compile",
        model: "gpt-6.2-sol",
        inputTokens: 1000,
        outputTokens: 100,
        latencyMs: 400,
        status: "ok",
        costCents: 30,
        learnerId: secretLearnerA,
        day: "2026-11-18",
      },
      {
        task: "tutor.explain",
        model: "gpt-6.2-sol",
        inputTokens: 1000,
        outputTokens: 100,
        latencyMs: 300,
        status: "ok",
        costCents: 30,
        learnerId: secretLearnerA,
        // 2026-11-19T00:30:00+02:00 is 2026-11-18T22:30:00Z -> UTC day 2026-11-18!
        timestamp: "2026-11-19T00:30:00+02:00",
      },
      // (A, 2026-11-19): 20c -> under budget
      {
        task: "tutor.hint",
        model: "gpt-6.2-sol",
        inputTokens: 1000,
        outputTokens: 100,
        latencyMs: 200,
        status: "ok",
        costCents: 20,
        learnerId: secretLearnerA,
        occurredAt: "2026-11-19T14:00:00Z",
      },
      // (B, 2026-11-18): 50c -> exactly on budget (not exceeding)
      {
        task: "practice.grade-text",
        model: "gpt-6.2-sol",
        inputTokens: 1000,
        outputTokens: 100,
        latencyMs: 250,
        status: "ok",
        costCents: 50,
        learnerId: secretLearnerB,
        day: "2026-11-18",
      },
      // Missing learnerId -> unattributed (must NOT dilute learner-day denominator)
      {
        task: "knowledge.extract",
        model: "gpt-6.2-sol",
        inputTokens: 1000,
        outputTokens: 100,
        latencyMs: 500,
        status: "ok",
        costCents: 100,
        day: "2026-11-18",
      },
      // Missing day -> unattributed
      {
        task: "settings.probe",
        model: "gpt-6-luna",
        inputTokens: 100,
        outputTokens: 10,
        latencyMs: 80,
        status: "ok",
        costCents: 0.5,
        learnerId: secretLearnerB,
      },
    ];

    const report = auditModelCosts(records, { dailyBudgetCents: 50 });

    // Attributed learner-days: [20, 50, 60] (3 learner-days, 4 attributed calls, 2 unattributed calls)
    expect(report.learnerDays).toEqual({
      attributedLearnerDays: 3,
      attributedCalls: 4,
      unattributedCalls: 2,
      dailyBudgetCents: 50,
      costCentsPerLearnerDay: {
        mean: Number(((20 + 50 + 60) / 3).toFixed(6)),
        p50: 50,
        p95: 60,
        max: 60,
      },
      callsPerLearnerDayMean: Number((4 / 3).toFixed(6)),
      exceedingBudgetCount: 1,
      exceedingBudgetRate: Number((1 / 3).toFixed(6)),
    });

    const jsonOutput = JSON.stringify(report);
    const mdOutput = formatModelCostMarkdown(report);
    expect(jsonOutput).not.toContain(secretLearnerA);
    expect(jsonOutput).not.toContain(secretLearnerB);
    expect(mdOutput).not.toContain(secretLearnerA);
    expect(mdOutput).not.toContain(secretLearnerB);
  });

  it("computes fast-tier routing projection accurately with explicit caveat", () => {
    const records = [
      // Routed task 1: 1M input (500k cached), 200k output on gpt-6.2-sol
      // Current: (500k*125 + 500k*25 + 200k*500)/1e6 = 62.5 + 12.5 + 100 = 175c
      // Projected on gpt-6-luna: (500k*25 + 500k*5 + 200k*100)/1e6 = 12.5 + 2.5 + 20 = 35c
      {
        task: "tutor.hint",
        model: "gpt-6.2-sol",
        inputTokens: 1_000_000,
        cachedInputTokens: 500_000,
        outputTokens: 200_000,
        latencyMs: 1_200,
        status: "ok",
      },
      // Non-routed task: should NOT be included in fastTierProjection
      {
        task: "teaching.compile",
        model: "gpt-6.2-sol",
        inputTokens: 1_000_000,
        cachedInputTokens: 0,
        outputTokens: 100_000,
        latencyMs: 5_000,
        status: "ok",
      },
    ];

    const report = auditModelCosts(records, {
      fastTierTasks: ["tutor.hint", "tutor.listen"],
      fastTierModel: "gpt-6-luna",
    });

    expect(report.fastTierProjection).toEqual({
      targetModel: "gpt-6-luna",
      tasks: ["tutor.hint", "tutor.listen"],
      affectedCalls: 1,
      currentCostCents: 175,
      projectedCostCents: 35,
      estimatedSavingsCents: 140,
      estimatedSavingsRate: 0.8,
      caveat: expect.stringMatching(/token-preserving projection.*quality calibration/i),
    });

    const md = formatModelCostMarkdown(report);
    expect(md).toContain("## Fast-Tier Routing Projection");
    expect(md).toContain("gpt-6-luna");
    expect(md).toContain("80.00%");
    expect(md).toContain("Caveat:");
  });

  it("produces deterministic demo dataset covering all 8 required Opening tasks with demo watermark", () => {
    const first = createDemoCostDataset();
    const second = createDemoCostDataset();
    expect(first).toEqual(second);

    const tasksPresent = new Set(first.map((r) => r.task));
    for (const requiredTask of [
      "tutor.hint",
      "tutor.explain",
      "tutor.listen",
      "teaching.compile",
      "practice.grade-text",
      "practice.grade-photo",
      "knowledge.extract",
      "materials.recognize-page",
    ]) {
      expect(tasksPresent.has(requiredTask)).toBe(true);
    }

    const report = auditModelCosts(first, { demo: true });
    expect(report.summary.demo).toBe(true);
    expect(report.summary.totalCachedInputTokens).toBeGreaterThan(0);
    expect(report.summary.retryCallCount).toBeGreaterThan(0);
    expect(report.learnerDays.attributedLearnerDays).toBeGreaterThan(1);
    expect(report.learnerDays.exceedingBudgetCount).toBeGreaterThan(0);

    const md = formatModelCostMarkdown(report);
    expect(md).toContain(DEMO_BANNER);
    expect(JSON.stringify(report)).not.toContain("demo-learner-");
    expect(md).not.toContain("demo-learner-");
    expect(DEFAULT_MODEL_PRICING["gpt-6-luna"]).toBeDefined();
  });
});

describe("model-cost-audit fail-closed validation", () => {
  const validBase = {
    task: "tutor.hint",
    model: "gpt-6.2-sol",
    inputTokens: 1000,
    cachedInputTokens: 200,
    outputTokens: 300,
    latencyMs: 500,
    status: "ok",
  };

  it("rejects negative or non-integer tokens and cachedInputTokens > inputTokens", () => {
    expect(() => auditModelCosts([{ ...validBase, inputTokens: -1 }])).toThrow(ModelCostAuditError);
    expect(() => auditModelCosts([{ ...validBase, outputTokens: -5 }])).toThrow(ModelCostAuditError);
    expect(() => auditModelCosts([{ ...validBase, inputTokens: 10.5 }])).toThrow(ModelCostAuditError);
    expect(() => auditModelCosts([{ ...validBase, cachedInputTokens: -1 }])).toThrow(ModelCostAuditError);
    expect(() => auditModelCosts([{ ...validBase, inputTokens: 500, cachedInputTokens: 501 }])).toThrow(
      /cachedInputTokens.*cannot exceed.*inputTokens/i,
    );
  });

  it("rejects invalid calendar dates like 2026-02-30 and timezone-less timestamps", () => {
    expect(() => auditModelCosts([{ ...validBase, day: "2026-02-30" }])).toThrow(
      /not a valid calendar date/i,
    );
    expect(() => auditModelCosts([{ ...validBase, day: "2026-02-29" }])).toThrow(
      /not a valid calendar date/i,
    );
    expect(() => auditModelCosts([{ ...validBase, timestamp: "2026-02-30T12:00:00Z" }])).toThrow(
      /invalid calendar date/i,
    );
    expect(() => auditModelCosts([{ ...validBase, occurredAt: "2026-03-01T12:00:00" }])).toThrow(
      /ISO-8601 with timezone/i,
    );
    // Valid leap day passes:
    expect(() => auditModelCosts([{ ...validBase, day: "2024-02-29" }])).not.toThrow();
  });

  it("rejects invalid latencyMs, invalid status, empty task/model, and invalid learnerId", () => {
    expect(() => auditModelCosts([{ ...validBase, latencyMs: -1 }])).toThrow(/latencyMs/);
    expect(() => auditModelCosts([{ ...validBase, latencyMs: 3_600_001 }])).toThrow(/latencyMs/);
    expect(() => auditModelCosts([{ ...validBase, status: "succeeded" }])).toThrow(/status/);
    expect(() => auditModelCosts([{ ...validBase, task: "  " }])).toThrow(/task/);
    expect(() => auditModelCosts([{ ...validBase, model: "" }])).toThrow(/model/);
    expect(() => auditModelCosts([{ ...validBase, learnerId: "   " }])).toThrow(/learnerId/);
  });

  it("fails closed with actionable model list when costCents is omitted for unpriced models", () => {
    expect(() =>
      auditModelCosts([
        { ...validBase, model: "unknown-zeta" },
        { ...validBase, model: "unknown-alpha" },
      ]),
    ).toThrow(/unknown-alpha, unknown-zeta/);
  });

  it("fails closed on malformed JSON, malformed NDJSON, and invalid pricing tables", () => {
    expect(() => parseCostRecords("[{bad json")).toThrow(/INVALID_JSON|not a valid JSON array/i);
    expect(() => parseCostRecords(`${JSON.stringify(validBase)}\n{not-json}`)).toThrow(
      /Malformed JSON on NDJSON line 2/i,
    );
    expect(() => parseCostRecords(`${JSON.stringify(validBase)}\n[1,2,3]`)).toThrow(
      /NDJSON line 2 must be a JSON object/i,
    );

    expect(() =>
      parsePricingTable({
        "bad-neg": { inputCentsPerMillion: -1, outputCentsPerMillion: 10 },
      }),
    ).toThrow(/non-negative finite number/i);

    expect(() =>
      parsePricingTable({
        "bad-cache": {
          inputCentsPerMillion: 20,
          cachedInputCentsPerMillion: 25,
          outputCentsPerMillion: 50,
        },
      }),
    ).toThrow(/cachedInputCentsPerMillion.*cannot exceed.*inputCentsPerMillion/i);

    expect(() =>
      parsePricingTable('{"__proto__": {"inputCentsPerMillion": 10, "outputCentsPerMillion": 20}}'),
    ).toThrow(/Invalid model key/i);
  });

  it("fails closed when fast-tier model is unpriced or flags are paired improperly", () => {
    expect(() =>
      auditModelCosts([validBase], {
        fastTierTasks: ["tutor.hint"],
        fastTierModel: "missing-fast-model",
      }),
    ).toThrow(/missing-fast-model/);

    expect(() =>
      auditModelCosts([validBase], {
        fastTierTasks: ["tutor.hint"],
      }),
    ).toThrow(/together/i);
  });
});

describe("model-cost-audit CLI & file output safety", () => {
  it("supports --help, --demo JSON/Markdown, NDJSON --input, and --pricing override via subprocess", async () => {
    const helpRes = await runAuditCliSubprocess(["--help"]);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toContain("Usage: node scripts/qa/model-cost-audit.mjs");

    const demoJsonRes = await runAuditCliSubprocess([
      "--demo",
      "--format",
      "json",
      "--fast-tier-tasks",
      "tutor.listen,tutor.hint,practice.grade-text",
      "--fast-tier-model",
      "gpt-6-luna",
    ]);
    expect(demoJsonRes.code, demoJsonRes.stderr).toBe(0);
    const parsed = JSON.parse(demoJsonRes.stdout);
    expect(parsed.summary.demo).toBe(true);
    expect(parsed.fastTierProjection.targetModel).toBe("gpt-6-luna");
    expect(parsed.fastTierProjection.estimatedSavingsCents).toBeGreaterThan(0);

    const dir = await makeTempDir("model-cost-cli-");
    const ndjsonPath = join(dir, "calls.ndjson");
    const pricingPath = join(dir, "pricing.json");
    await writeFile(
      ndjsonPath,
      [
        JSON.stringify({
          task: "tutor.hint",
          model: "custom-model-v1",
          inputTokens: 1_000_000,
          cachedInputTokens: 400_000,
          outputTokens: 100_000,
          latencyMs: 420,
          status: "ok",
          learnerId: "secret-user-cli-42",
          day: "2026-11-21",
        }),
      ].join("\n") + "\n",
      "utf8",
    );
    await writeFile(
      pricingPath,
      JSON.stringify({
        "custom-model-v1": {
          inputCentsPerMillion: 100,
          cachedInputCentsPerMillion: 25,
          outputCentsPerMillion: 300,
        },
      }),
      "utf8",
    );

    const ndjsonRes = await runAuditCliSubprocess([
      "--input",
      ndjsonPath,
      "--pricing",
      pricingPath,
      "--format",
      "json",
    ]);
    expect(ndjsonRes.code, ndjsonRes.stderr).toBe(0);
    const ndjsonReport = JSON.parse(ndjsonRes.stdout);
    // (600k*100 + 400k*25 + 100k*300)/1e6 = 60 + 10 + 30 = 100c
    expect(ndjsonReport.summary.totalCostCents).toBe(100);
    expect(ndjsonReport.summary.totalCacheSavingsCents).toBe(30);
    expect(ndjsonRes.stdout).not.toContain("secret-user-cli-42");

    // Mutually exclusive --input + --demo rejected
    const bothRes = await runAuditCliSubprocess(["--demo", "--input", ndjsonPath]);
    expect(bothRes.code).toBe(1);
    expect(bothRes.stderr).toContain("mutually exclusive");
  });

  it("refuses overwriting existing files without --force, refuses symlinks, and refuses hard links to --input/--pricing", async () => {
    const dir = await makeTempDir("model-cost-safety-");
    const inputPath = join(dir, "input.json");
    const pricingPath = join(dir, "pricing.json");
    const outputPath = join(dir, "report.md");
    const existingOutputContent = "sentinel-existing-output\n";

    const inputContent = JSON.stringify([
      {
        task: "tutor.hint",
        model: "gpt-6.2-sol",
        inputTokens: 1000,
        outputTokens: 200,
        latencyMs: 150,
        status: "ok",
      },
    ]) + "\n";
    const pricingContent = JSON.stringify({
      "gpt-6.2-sol": { inputCentsPerMillion: 100, outputCentsPerMillion: 400 },
    }) + "\n";

    await writeFile(inputPath, inputContent, "utf8");
    await writeFile(pricingPath, pricingContent, "utf8");
    await writeFile(outputPath, existingOutputContent, "utf8");

    const runInProcess = async (cliArgs: string[]) => {
      let stdout = "";
      let stderr = "";
      const code = await runModelCostAuditCli(cliArgs, {
        stdout: { write: (s: string) => { stdout += s; return true; } },
        stderr: { write: (s: string) => { stderr += s; return true; } },
      });
      return { code, stdout, stderr };
    };

    // 1. Refuse overwriting existing regular file without --force
    const noForce = await runInProcess(["--input", inputPath, "--output", outputPath]);
    expect(noForce.code).toBe(1);
    expect(noForce.stderr).toContain("OUTPUT_EXISTS");
    expect(await readFile(outputPath, "utf8")).toBe(existingOutputContent);

    // 2. Allow overwriting regular file with --force
    const withForce = await runInProcess(["--input", inputPath, "--output", outputPath, "--force"]);
    expect(withForce.code, withForce.stderr).toBe(0);
    expect(await readFile(outputPath, "utf8")).toContain("# Model Cost & Task-Tier Budget Audit");
    if (process.platform !== "win32") {
      const info = await stat(outputPath);
      expect(info.mode & 0o777).toBe(0o600);
    }

    // 3. Refuse overwriting --input directly even with --force
    const sameInput = await runInProcess(["--input", inputPath, "--output", inputPath, "--force"]);
    expect(sameInput.code).toBe(1);
    expect(sameInput.stderr).toContain("OUTPUT_CONFLICTS_INPUT");
    expect(await readFile(inputPath, "utf8")).toBe(inputContent);

    // 4. Refuse overwriting hard link to --input even with --force
    const inputHardlink = join(dir, "input-hardlink.json");
    await link(inputPath, inputHardlink);
    const hardlinkInputRes = await runInProcess([
      "--input",
      inputPath,
      "--output",
      inputHardlink,
      "--force",
    ]);
    expect(hardlinkInputRes.code).toBe(1);
    expect(hardlinkInputRes.stderr).toContain("OUTPUT_CONFLICTS_INPUT");
    expect(await readFile(inputPath, "utf8")).toBe(inputContent);

    // 5. Refuse overwriting hard link to --pricing even with --force
    const pricingHardlink = join(dir, "pricing-hardlink.json");
    await link(pricingPath, pricingHardlink);
    const hardlinkPricingRes = await runInProcess([
      "--input",
      inputPath,
      "--pricing",
      pricingPath,
      "--output",
      pricingHardlink,
      "--force",
    ]);
    expect(hardlinkPricingRes.code).toBe(1);
    expect(hardlinkPricingRes.stderr).toContain("OUTPUT_CONFLICTS_INPUT");
    expect(await readFile(pricingPath, "utf8")).toBe(pricingContent);

    // 6. Refuse symlinks (both without and with --force)
    const symlinkTarget = join(dir, "symlink-target.md");
    const symlinkOut = join(dir, "symlink-out.md");
    await writeFile(symlinkTarget, "do-not-overwrite-via-symlink\n", "utf8");
    let createdFileSymlink = false;
    try {
      await symlink(symlinkTarget, symlinkOut, "file");
      createdFileSymlink = true;
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "EPERM")) {
        throw error;
      }
    }
    if (createdFileSymlink) {
      const symRes = await runInProcess(["--input", inputPath, "--output", symlinkOut, "--force"]);
      expect(symRes.code).toBe(1);
      expect(symRes.stderr).toContain("OUTPUT_SYMLINK");
      expect(await readFile(symlinkTarget, "utf8")).toBe("do-not-overwrite-via-symlink\n");
    } else {
      // On unprivileged Windows without Developer Mode, directory junctions are still symlinks to lstat.
      const targetDir = join(dir, "junction-target");
      const junctionPath = join(dir, "junction-out");
      await mkdir(targetDir);
      await symlink(targetDir, junctionPath, "junction");
      const juncRes = await runInProcess(["--input", inputPath, "--output", junctionPath, "--force"]);
      expect(juncRes.code).toBe(1);
      expect(juncRes.stderr).toContain("OUTPUT_SYMLINK");
    }
  });

  it("handles exact decimal budget boundaries, skips already-on-target fast-tier calls, and renders large breakdowns without stack overflow", () => {
    // 1. 500 calls * 0.1c = 50.000000c must NOT exceed a 50c budget due to IEEE-754 float drift
    const exactBoundaryRecords = Array.from({ length: 500 }, () => ({
      task: "tutor.hint",
      model: "gpt-6-luna",
      inputTokens: 100,
      outputTokens: 50,
      latencyMs: 100,
      status: "ok",
      costCents: 0.1,
      learnerId: "learner-boundary",
      day: "2026-11-20",
    }));
    const boundaryReport = auditModelCosts(exactBoundaryRecords, { dailyBudgetCents: 50 });
    expect(boundaryReport.learnerDays.costCentsPerLearnerDay?.max).toBe(50);
    expect(boundaryReport.learnerDays.exceedingBudgetCount).toBe(0);
    expect(boundaryReport.learnerDays.exceedingBudgetRate).toBe(0);

    const overBoundaryReport = auditModelCosts(
      [...exactBoundaryRecords, { ...exactBoundaryRecords[0] }],
      { dailyBudgetCents: 50 },
    );
    expect(overBoundaryReport.learnerDays.exceedingBudgetCount).toBe(1);
    expect(overBoundaryReport.learnerDays.exceedingBudgetRate).toBe(1);

    // 2. Fast-tier projection excludes calls already running on the target model
    const alreadyOnTarget = auditModelCosts(
      [
        {
          task: "tutor.hint",
          model: "gpt-6-luna",
          inputTokens: 1_000,
          outputTokens: 100,
          latencyMs: 120,
          status: "ok",
          costCents: 0.1,
        },
        {
          task: "tutor.hint",
          model: "gpt-6.2-sol",
          inputTokens: 1_000,
          outputTokens: 1_000,
          latencyMs: 400,
          status: "ok",
        },
      ],
      {
        fastTierTasks: ["tutor.hint"],
        fastTierModel: "gpt-6-luna",
      },
    );
    expect(alreadyOnTarget.fastTierProjection?.affectedCalls).toBe(1);
    expect(alreadyOnTarget.fastTierProjection?.currentCostCents).toBe(0.625);

    const onlyTargetModel = auditModelCosts(
      [
        {
          task: "tutor.hint",
          model: "gpt-6-luna",
          inputTokens: 1_000,
          outputTokens: 100,
          latencyMs: 120,
          status: "ok",
          costCents: 0.1,
        },
      ],
      {
        fastTierTasks: ["tutor.hint"],
        fastTierModel: "gpt-6-luna",
      },
    );
    expect(onlyTargetModel.fastTierProjection?.affectedCalls).toBe(0);
    expect(onlyTargetModel.fastTierProjection?.currentCostCents).toBe(0);
    expect(onlyTargetModel.fastTierProjection?.projectedCostCents).toBe(0);
    expect(onlyTargetModel.fastTierProjection?.estimatedSavingsCents).toBe(0);
    expect(onlyTargetModel.fastTierProjection?.estimatedSavingsRate).toBeNull();

    // 3. Large task breakdown (135,000 rows) renders without call stack overflow
    const manyTaskRows = Array.from({ length: 135_000 }, (_, i) => ({
      task: `custom.task.${i}`,
      knownTask: false,
      calls: 1,
      okCalls: 1,
      failedCalls: 0,
      errorRate: 0,
      retryCallCount: 0,
      totalRetries: 0,
      inputTokens: 10,
      cachedInputTokens: 0,
      promptCacheHitRate: 0,
      outputTokens: 5,
      totalCostCents: 0.001,
      costShare: 1 / 135_000,
      cacheSavingsCents: 0,
      latencyMs: { p50: 10, p95: 10 },
    }));
    const largeMd = formatModelCostMarkdown({
      ...onlyTargetModel,
      byTask: manyTaskRows,
      byModel: [
        {
          model: "gpt-6-luna",
          calls: 135_000,
          okCalls: 135_000,
          failedCalls: 0,
          errorRate: 0,
          retryCallCount: 0,
          totalRetries: 0,
          inputTokens: 1_350_000,
          cachedInputTokens: 0,
          promptCacheHitRate: 0,
          outputTokens: 675_000,
          totalCostCents: 135,
          costShare: 1,
          cacheSavingsCents: 0,
          latencyMs: { p50: 10, p95: 10 },
        },
      ],
    });
    expect(largeMd).toContain("custom.task.0 [unknown]");
    expect(largeMd).toContain("custom.task.134999 [unknown]");
  });
});
