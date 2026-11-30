import { execFile } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  aggregateTelemetry,
  generateWeeklyDigest,
  parseTelemetryInput,
  renderMarkdownDigest,
} from "../../../../scripts/qa/weekly-telemetry-digest.mjs";

const apiKey = "fixture-weekly-digest-secret-key";
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

function completion(content: string) {
  return {
    choices: [{ finish_reason: "stop", message: { content } }],
    usage: { total_tokens: 120 },
  };
}

function runDigestCli(args: string[], baseUrl?: string, cwd?: string) {
  const entry = fileURLToPath(
    new URL("../../../../scripts/qa/weekly-telemetry-digest.mjs", import.meta.url),
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("DEEPSEEK_")),
  );
  if (baseUrl) {
    Object.assign(env, { DEEPSEEK_BASE_URL: baseUrl, DEEPSEEK_API_KEY: apiKey });
  }
  return new Promise<{ code: number | string | undefined; stdout: string; stderr: string }>(
    (resolve) => {
      execFile(
        process.execPath,
        [entry, ...args],
        { cwd, env, encoding: "utf8", timeout: 8_000 },
        (error, stdout, stderr) => {
          resolve({ code: error ? error.code : 0, stdout, stderr });
        },
      );
    },
  );
}

async function serve(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock server lacked a TCP port.");
  return "http://127.0.0.1:" + address.port + "/v1";
}

describe("weekly telemetry digest aggregation", () => {
  it("handles empty telemetry datasets safely without divide-by-zero or NaN", async () => {
    const digest = await generateWeeklyDigest(JSON.stringify({ week: "2026-W48", events: [] }), {
      offline: true,
    });
    expect(digest.synthesisMode).toBe("offline");
    expect(digest.metrics.window.label).toBe("2026-W48");
    expect(digest.metrics.totals).toMatchObject({
      totalRows: 0,
      validRows: 0,
      malformedRows: 0,
      sessionAttempts: 0,
      evalCases: 0,
      latencySamples: 0,
    });
    expect(digest.metrics.rates).toEqual({
      completionRate: null,
      evalPassRate: null,
      escalationRate: null,
    });
    expect(digest.metrics.latencyMs).toEqual({
      count: 0,
      min: null,
      p50: null,
      p95: null,
      max: null,
      mean: null,
    });
    expect(digest.metrics.hintLadderDistribution.shares).toEqual({
      "0": null,
      "1": null,
      "2": null,
      "3": null,
      "4": null,
    });
    expect(digest.recommendations[0]?.id).toBe("empty-telemetry-window");
  });

  it("computes completion rate, eval pass rate, hint ladder shares, escalation counts, and P50/P95 latency accurately", () => {
    const jsonl = [
      JSON.stringify({
        eventType: "teaching_session",
        completed: true,
        hintLevel: 1,
        latencyMs: 100,
        timestamp: "2026-11-23T08:00:00Z",
      }),
      JSON.stringify({
        eventType: "teaching_session",
        completed: false,
        hintLevel: 3,
        latencyMs: 200,
        escalated: true,
        anomalyCategory: "timeout_fallback",
        timestamp: "2026-11-24T08:00:00Z",
      }),
      JSON.stringify({
        eventType: "teaching_session",
        completed: true,
        hintLevel: "L4",
        latencyMs: 300,
        timestamp: "2026-11-25T08:00:00Z",
      }),
      JSON.stringify({
        eventType: "qa_eval",
        dimension: "non_spoiler",
        passed: false,
        latencyMs: 400,
        timestamp: "2026-11-26T08:00:00Z",
      }),
      JSON.stringify({
        eventType: "qa_eval",
        dimension: "non_spoiler",
        passed: true,
        latencyMs: 5200,
        timestamp: "2026-11-27T08:00:00Z",
      }),
      "not-valid-json-line",
      JSON.stringify({ unknownOnly: "ignored" }),
    ].join("\n");

    const parsed = parseTelemetryInput(jsonl);
    expect(parsed.validRows).toBe(5);
    expect(parsed.malformedRows).toBe(2);

    const metrics = aggregateTelemetry(parsed);
    expect(metrics.window).toEqual({
      label: null,
      startDate: "2026-11-23",
      endDate: "2026-11-27",
    });
    expect(metrics.rates).toEqual({
      completionRate: 0.6667,
      evalPassRate: 0.5,
      escalationRate: 0.2,
    });
    expect(metrics.hintLadderDistribution.counts).toEqual({
      "0": 0,
      "1": 1,
      "2": 0,
      "3": 1,
      "4": 1,
    });
    expect(metrics.latencyMs).toEqual({
      count: 5,
      min: 100,
      p50: 300,
      p95: 5200,
      max: 5200,
      mean: 1240,
    });
    expect(metrics.anomalyBreakdown).toEqual([
      { category: "timeout_fallback", count: 1, share: 1 },
    ]);
    expect(metrics.dimensionPassRates).toEqual([
      { dimension: "non_spoiler", total: 2, passed: 1, passRate: 0.5 },
    ]);
  });

  it("handles single-sample boundary quantiles cleanly", () => {
    const parsed = parseTelemetryInput(
      JSON.stringify([{ eventType: "teaching_session", completed: true, latencyMs: 420.5 }]),
    );
    const metrics = aggregateTelemetry(parsed);
    expect(metrics.latencyMs).toEqual({
      count: 1,
      min: 420.5,
      p50: 420.5,
      p95: 420.5,
      max: 420.5,
      mean: 420.5,
    });
  });

  it("rejects impossible or smuggled timestamps and handles non-string enum objects safely", () => {
    const payload = JSON.stringify({
      week: "1999-W99",
      events: [
        {
          eventType: "teaching_session",
          completed: true,
          timestamp: "1234-56-78-secret",
        },
        {
          eventType: "teaching_session",
          completed: false,
          timestamp: "2026-02-31T10:00:00Z",
        },
        {
          eventType: "qa_eval",
          passed: false,
          errorCode: { toString: null },
          anomalyCategory: ["bad"],
          dimension: 123,
          timestamp: "2026-11-29T10:00:00Z",
        },
      ],
    });
    const parsed = parseTelemetryInput(payload);
    expect(parsed.metadataWindow).toBeNull();
    expect(parsed.validRows).toBe(3);
    expect(parsed.records[0]?.day).toBeNull();
    expect(parsed.records[1]?.day).toBeNull();
    expect(parsed.records[2]?.day).toBe("2026-11-29");

    const metrics = aggregateTelemetry(parsed);
    expect(metrics.window).toEqual({
      label: null,
      startDate: "2026-11-29",
      endDate: "2026-11-29",
    });
    expect(metrics.errorCodeBreakdown).toEqual([
      { errorCode: "other_error", count: 1, share: 1 },
    ]);
    expect(metrics.anomalyBreakdown).toEqual([
      { category: "other_anomaly", count: 1, share: 1 },
    ]);
    expect(metrics.dimensionPassRates).toEqual([
      { dimension: "other_dimension", total: 1, passed: 0, passRate: 0 },
    ]);

    const invalidWeek53 = aggregateTelemetry(
      parseTelemetryInput(JSON.stringify({ week: "2025-W53", events: [] })),
    );
    expect(invalidWeek53.window.label).toBeNull();
    const validWeek53 = aggregateTelemetry(
      parseTelemetryInput(JSON.stringify({ week: "2026-W53", events: [] })),
    );
    expect(validWeek53.window.label).toBe("2026-W53");
  });
});

describe("weekly telemetry digest privacy, online synthesis, fallback, and path safety", () => {
  const sensitiveRecord = {
    userId: "11111111-2222-4333-8444-555555555555",
    workspaceId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    email: "student-private@university.invalid",
    cookie: "aistudy_session=sec_live_super_secret; theme=dark",
    authorization: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123",
    apiKey: "sk-live-secret-telemetry-token",
    question: "My private homework question about Zhang San at Room 404",
    answer: "Confidential learner response text that must never leave the device",
    eventType: "teaching_session",
    completed: false,
    hintLevel: 4,
    latencyMs: 5600,
    escalated: true,
    anomalyCategory: "citation_mismatch",
    timestamp: "2026-11-28T10:00:00Z",
  };
  const forbiddenTokens = [
    sensitiveRecord.userId,
    sensitiveRecord.workspaceId,
    sensitiveRecord.email,
    "sec_live_super_secret",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
    "sk-live-secret-telemetry-token",
    "Zhang San",
    "Confidential learner response text",
    apiKey,
  ];

  it("strips UUIDs, emails, cookies, API keys, and learner free text from outbound prompts and outputs", async () => {
    const directory = await mkdtemp(join(tmpdir(), "weekly-digest-privacy-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const inputPath = join(directory, "telemetry.jsonl");
    const jsonOut = join(directory, "digest.json");
    const mdOut = join(directory, "digest.md");
    await writeFile(inputPath, JSON.stringify(sensitiveRecord) + "\n", "utf8");

    const outboundPrompts: string[] = [];
    const baseUrl = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      outboundPrompts.push(String(body.messages[1].content));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          completion(
            JSON.stringify({
              executiveSummary:
                "Weekly digest synthesized for 11111111-2222-4333-8444-555555555555 and student-private@university.invalid with "
                + apiKey,
              recommendations: [
                {
                  id: "fix-citation-mismatch",
                  priority: "P1",
                  moduleOwner: "packages/ai",
                  title: "Reduce citation mismatch escalations",
                  rationale:
                    "Escalation rate is 100% (1/1) with Cookie: aistudy_session=sec_live_super_secret.",
                  nextActions: ["Tighten citation verifier coverage in packages/ai."],
                },
              ],
            }),
          ),
        ),
      );
    });

    const result = await runDigestCli(
      ["--input", inputPath, "--json-out", jsonOut, "--markdown-out", mdOut],
      baseUrl,
    );
    expect(result.code, result.stderr).toBe(0);
    expect(outboundPrompts).toHaveLength(1);

    const jsonText = await readFile(jsonOut, "utf8");
    const mdText = await readFile(mdOut, "utf8");
    const parsedJson = JSON.parse(jsonText);

    expect(parsedJson.synthesisMode).toBe("deepseek");
    expect(parsedJson.recommendations[0]).toMatchObject({
      id: "fix-citation-mismatch",
      priority: "P1",
      moduleOwner: "packages/ai",
    });

    for (const surface of [outboundPrompts[0]!, jsonText, mdText]) {
      for (const secret of forbiddenTokens) {
        expect(surface).not.toContain(secret);
      }
    }
    expect(mdText).toContain("# AIstudy Weekly Telemetry Digest");
    expect(mdText).toContain("citation\\_mismatch");
  });

  it("buckets unknown errorCode, anomalyCategory, and dimension into closed-set fallback constants before aggregation", async () => {
    const directory = await mkdtemp(join(tmpdir(), "weekly-digest-closed-set-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const inputPath = join(directory, "telemetry.jsonl");
    const jsonOut = join(directory, "digest.json");
    const mdOut = join(directory, "digest.md");

    const smuggledRecords = [
      {
        eventType: "teaching_session",
        completed: false,
        escalated: true,
        errorCode: "sk_live_synthetic_example_123",
        anomalyCategory: "acct_alice_private_bucket_99",
        latencyMs: 900,
        timestamp: "2026-11-28T12:00:00Z",
      },
      {
        eventType: "qa_eval",
        passed: false,
        dimension: "custom_secret_identifier_xyz",
        errorCode: "timeout",
        latencyMs: 320,
        timestamp: "2026-11-28T12:05:00Z",
      },
    ];
    await writeFile(
      inputPath,
      smuggledRecords.map((row) => JSON.stringify(row)).join("\n") + "\n",
      "utf8",
    );

    const rawRequestBodies: string[] = [];
    const baseUrl = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      rawRequestBodies.push(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          completion(
            JSON.stringify({
              executiveSummary: "Closed-set telemetry aggregation verified.",
              recommendations: [
                {
                  id: "audit-other-error-bucket",
                  priority: "P1",
                  moduleOwner: "scripts/qa",
                  title: "Review unclassified error and anomaly buckets",
                  rationale: "Observed 1 other_error, 1 other_anomaly, and 1 other_dimension case.",
                  nextActions: ["Inspect telemetry producer enum definitions."],
                },
              ],
            }),
          ),
        ),
      );
    });

    const result = await runDigestCli(
      ["--input", inputPath, "--json-out", jsonOut, "--markdown-out", mdOut],
      baseUrl,
    );
    expect(result.code, result.stderr).toBe(0);
    expect(rawRequestBodies).toHaveLength(1);

    const jsonText = await readFile(jsonOut, "utf8");
    const mdText = await readFile(mdOut, "utf8");
    const parsedJson = JSON.parse(jsonText);

    const smuggledTokens = [
      "sk_live_synthetic_example_123",
      "acct_alice_private_bucket_99",
      "custom_secret_identifier_xyz",
    ];
    for (const surface of [rawRequestBodies[0]!, jsonText, mdText]) {
      for (const smuggled of smuggledTokens) {
        expect(surface).not.toContain(smuggled);
      }
    }

    expect(parsedJson.metrics.errorCodeBreakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ errorCode: "other_error", count: 1 }),
        expect.objectContaining({ errorCode: "timeout", count: 1 }),
      ]),
    );
    expect(parsedJson.metrics.anomalyBreakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: "other_anomaly", count: 1 }),
      ]),
    );
    expect(parsedJson.metrics.dimensionPassRates).toEqual([
      { dimension: "other_dimension", total: 1, passed: 0, passRate: 0 },
    ]);
    expect(rawRequestBodies[0]).toContain("other_error");
    expect(rawRequestBodies[0]).toContain("other_anomaly");
    expect(rawRequestBodies[0]).toContain("other_dimension");
    expect(mdText).toContain("other\\_error");
    expect(mdText).toContain("other\\_anomaly");
    expect(mdText).toContain("other\\_dimension");
  });

  it("falls back safely to deterministic offline recommendations on invalid model output", async () => {
    const directory = await mkdtemp(join(tmpdir(), "weekly-digest-fallback-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const inputPath = join(directory, "telemetry.json");
    const jsonOut = join(directory, "digest.json");
    const mdOut = join(directory, "digest.md");
    await writeFile(inputPath, JSON.stringify([sensitiveRecord]), "utf8");

    const baseUrl = await serve(async (req, res) => {
      for await (const _chunk of req) {
        // drain request body
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          completion(
            JSON.stringify({
              executiveSummary: "Malformed payload leaking " + apiKey,
              recommendations: [{ priority: "P9", unexpected: true }],
            }),
          ),
        ),
      );
    });

    const result = await runDigestCli(
      ["--input", inputPath, "--json-out", jsonOut, "--markdown-out", mdOut],
      baseUrl,
    );
    expect(result.code, result.stderr).toBe(0);
    const jsonText = await readFile(jsonOut, "utf8");
    const mdText = await readFile(mdOut, "utf8");
    const digest = JSON.parse(jsonText);

    expect(digest.synthesisMode).toBe("fallback_offline");
    expect(digest.fallbackReason).toBe("INVALID_MODEL_OUTPUT");
    expect(digest.recommendations.length).toBeGreaterThanOrEqual(1);
    expect(jsonText).not.toContain(apiKey);
    expect(mdText).not.toContain(apiKey);
    expect(mdText).toContain("fallback: INVALID\\_MODEL\\_OUTPUT");
  });

  it("runs offline mode deterministically without any API key and renders safe Markdown", async () => {
    const directory = await mkdtemp(join(tmpdir(), "weekly-digest-offline-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const inputPath = join(directory, "telemetry.json");
    await writeFile(inputPath, JSON.stringify([sensitiveRecord]), "utf8");

    const [first, second, missingKey] = await Promise.all([
      runDigestCli(["--offline", "--input", inputPath]),
      runDigestCli(["--offline", "--input", inputPath]),
      runDigestCli(["--input", inputPath]),
    ]);
    expect(first.code, first.stderr).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    const digest = JSON.parse(first.stdout);
    expect(digest.synthesisMode).toBe("offline");
    expect(renderMarkdownDigest(digest)).toContain("## Prioritized Self-Evolution Recommendations");
    expect(missingKey).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("MISSING_API_KEY"),
    });
  });

  it("blocks overlapping input/output paths including hard links, case aliases, and symlink traversals", async () => {
    const directory = await mkdtemp(join(tmpdir(), "weekly-digest-paths-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const realDir = join(directory, "real");
    const aliasDir = join(directory, "alias-dir");
    await mkdir(realDir);

    const inputContent = JSON.stringify([sensitiveRecord]) + "\n";
    const inputPath = join(realDir, "telemetry.json");
    await writeFile(inputPath, inputContent, "utf8");

    // 1. Direct identical path
    const sameInputOut = await runDigestCli([
      "--offline",
      "--input",
      inputPath,
      "--json-out",
      inputPath,
    ]);
    expect(sameInputOut).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("OVERLAPPING_PATHS"),
    });
    expect(await readFile(inputPath, "utf8")).toBe(inputContent);

    // 2. Hard link alias to input
    const hardlinkInput = join(realDir, "telemetry-hardlink.json");
    await link(inputPath, hardlinkInput);
    const hardlinkOverlap = await runDigestCli([
      "--offline",
      "--input",
      inputPath,
      "--markdown-out",
      hardlinkInput,
    ]);
    expect(hardlinkOverlap).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("OVERLAPPING_PATHS"),
    });
    expect(await readFile(inputPath, "utf8")).toBe(inputContent);

    // 3. Directory symlink/junction alias
    await symlink(realDir, aliasDir, process.platform === "win32" ? "junction" : "dir");
    const freshOutOverlap = await runDigestCli([
      "--offline",
      "--input",
      inputPath,
      "--json-out",
      join(realDir, "out.json"),
      "--markdown-out",
      join(aliasDir, "out.json"),
    ]);
    expect(freshOutOverlap).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("OVERLAPPING_PATHS"),
    });

    // 4. Dual-semantics parent traversal (alias/../out vs nested/out AND vs ./out)
    const nestedDir = join(directory, "nested");
    const nestedChildDir = join(nestedDir, "child");
    const nestedAlias = join(directory, "alias");
    await mkdir(nestedChildDir, { recursive: true });
    await symlink(nestedChildDir, nestedAlias, process.platform === "win32" ? "junction" : "dir");

    const posixParentOverlap = await runDigestCli([
      "--offline",
      "--input",
      inputPath,
      "--json-out",
      join(nestedDir, "out"),
      "--markdown-out",
      nestedAlias + "/../out",
    ]);
    expect(posixParentOverlap).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("OVERLAPPING_PATHS"),
    });

    const lexicalParentOverlap = await runDigestCli(
      [
        "--offline",
        "--input",
        "./real/telemetry.json",
        "--markdown-out",
        "alias/../out",
        "--json-out",
        "./out",
      ],
      undefined,
      directory,
    );
    expect(lexicalParentOverlap).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("OVERLAPPING_PATHS"),
    });
    await expect(stat(join(directory, "out"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(join(nestedDir, "out"))).rejects.toMatchObject({ code: "ENOENT" });

    const caseOnlySiblingOverlap = await runDigestCli([
      "--offline",
      "--input",
      inputPath,
      "--markdown-out",
      join(directory, "Report.md"),
      "--json-out",
      join(directory, "report.md"),
    ]);
    expect(caseOnlySiblingOverlap).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("OVERLAPPING_PATHS"),
    });
    await expect(stat(join(directory, "Report.md"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(join(directory, "report.md"))).rejects.toMatchObject({ code: "ENOENT" });

    if (process.platform === "win32") {
      const winCaseOverlap = await runDigestCli(
        [
          "--offline",
          "--input",
          "./real/telemetry.json",
          "--markdown-out",
          "alias/../out",
          "--json-out",
          "./OUT",
        ],
        undefined,
        directory,
      );
      expect(winCaseOverlap).toMatchObject({
        code: 1,
        stderr: expect.stringContaining("OVERLAPPING_PATHS"),
      });
    }
  });
});
