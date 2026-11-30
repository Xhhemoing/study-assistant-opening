import { execFile } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeepSeekClient, redactSecrets } from "../../../../scripts/qa/deepseek-client.mjs";

const messages = [{ role: "user", content: "Return a JSON object." }];
const apiKey = "fixture-key-without-a-standard-prefix";
const feedback = [
  "POSTGRES_URL=postgresql://qa:secret@db.invalid/data",
  "Authorization: Bearer fixture-header-value",
  "Authorization: Basic fixture-basic-value",
  "token sk-qa-fixture-token for qa-person@example.invalid",
  String.raw`See C:\Users\Example Person\private\fixture.log and /home/example/private/fixture.log`,
  "See /home/example/Private Folder/attachment.txt and https://ci.invalid?signature=private-signature",
  "Remote 192.0.2.4. Name: Example Person; phone: +1 (202) 555-0123",
  "Citation card rendering fails.",
].join("\n");
const privateValues = [
  apiKey, "fixture-header-value", "fixture-basic-value", "sk-qa-fixture-token", "postgresql://",
  "qa-person@example.invalid", "Example Person", "fixture.log", "192.0.2.4", "555-0123",
  "Private Folder", "attachment.txt", "private-signature",
];
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

function completion(content: string, reasoning = "") {
  return {
    choices: [{ finish_reason: "stop", message: { content, reasoning_content: reasoning } }],
    usage: { total_tokens: 80 },
  };
}

function mockClient(fetchImpl: typeof fetch, options = {}) {
  vi.stubEnv("DEEPSEEK_API_KEY", apiKey);
  return createDeepSeekClient({
    baseUrl: "https://mock.invalid/v1", retryDelayMs: 0, fetchImpl, ...options,
  });
}

function assertPrivate(text: string) {
  for (const value of privateValues) expect(text).not.toContain(value);
}

function runCli(script: string, args: string[], baseUrl?: string, cwd?: string) {
  const entry = fileURLToPath(new URL("../../../../scripts/qa/" + script + ".mjs", import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("DEEPSEEK_")));
  if (baseUrl) Object.assign(env, { DEEPSEEK_BASE_URL: baseUrl, DEEPSEEK_API_KEY: apiKey });
  return new Promise<{ code: number | string | undefined; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [entry, ...args], { cwd, env, encoding: "utf8", timeout: 8_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}

async function serve(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanups.push(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock server lacked a TCP address.");
  return "http://127.0.0.1:" + address.port + "/v1";
}

describe("DeepSeek QA client", () => {
  it.each(["deepseek-chat", "deepseek-reasoner"])("builds and parses %s requests", async (model) => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ model, messages, stream: false });
      if (model === "deepseek-chat") {
        expect(body).toMatchObject({ response_format: { type: "json_object" }, temperature: 0 });
        return Response.json(completion('{"ok":true}'));
      }
      expect(body).not.toHaveProperty("temperature");
      expect(body).not.toHaveProperty("response_format");
      return Response.json(completion('Final JSON:\n```json\n{"ok":true}\n```', "separate reasoning"));
    });
    const result = await mockClient(fetchImpl).complete({ model, messages });
    expect(result).toEqual({
      data: { ok: true },
      reasoningContent: model === "deepseek-reasoner" ? "separate reasoning" : "",
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://mock.invalid/v1/chat/completions");
  });

  it.each([
    ["deepseek-chat", "disabled"], ["deepseek-reasoner", "enabled"],
  ])("maps %s to the corresponding thinking mode on the official endpoint", async (model, type) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(completion('{"ok":true}')));
    await mockClient(fetchImpl, { baseUrl: "https://api.deepseek.com" }).complete({ model, messages });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://api.deepseek.com/chat/completions");
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toMatchObject({
      model: "deepseek-flash", thinking: { type },
    });
  });

  it.each([
    [{ maxTotalTokens: 1 }, "BUDGET_TOKENS"],
    [{ maxRequests: 0 }, "BUDGET_REQUESTS"],
    [{ maxEstimatedUsd: 0 }, "BUDGET_USD"],
  ])("enforces a budget before sending", async (options, code) => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(mockClient(fetchImpl, options).complete({ messages })).rejects.toMatchObject({ code });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("applies increasing backoff and counts every attempt against the request budget", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json(completion('{"ok":true}')));
    const sleepImpl = vi.fn(async (_delay: number) => {});
    const client = mockClient(fetchImpl, { maxRequests: 3, retryDelayMs: 10, sleepImpl });
    await expect(client.complete({ messages })).resolves.toMatchObject({ data: { ok: true } });
    await expect(client.complete({ messages })).rejects.toMatchObject({ code: "BUDGET_REQUESTS" });
    expect(sleepImpl.mock.calls).toEqual([[10], [20]]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("retains the reservation for failed attempts", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    const client = mockClient(fetchImpl, { maxTotalTokens: 700 });
    await expect(client.complete({ messages, maxTokens: 300 })).rejects.toMatchObject({ code: "BUDGET_TOKENS" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reconciles successful usage and reserves capacity while a request is in flight", async () => {
    let respond: (response: Response) => void = () => {};
    const fetchImpl = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }))
      .mockResolvedValueOnce(Response.json(completion('{"ok":true}')));
    const client = mockClient(fetchImpl, { maxTotalTokens: 700 });
    const pending = client.complete({ messages, maxTokens: 300 });
    await expect(client.complete({ messages, maxTokens: 300 })).rejects.toMatchObject({ code: "BUDGET_TOKENS" });
    respond(Response.json(completion('{"ok":true}')));
    await pending;
    await client.complete({ messages, maxTokens: 300 });
    expect(client.usage()).toMatchObject({ requests: 2, tokens: 160 });
  });

  it("aborts requests that exceed the timeout", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    });
    await expect(mockClient(fetchImpl, { timeoutMs: 20 }).complete({ messages })).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("suppresses provider error details and does not retry a 401 or network failure", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(feedback + apiKey, { status: 401 }));
    const client = mockClient(fetchImpl);
    const error = await client.complete({ messages }).catch((cause: Error) => cause);
    expect(error).toMatchObject({ code: "HTTP_401" });
    assertPrivate(String(error.stack));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    fetchImpl.mockRejectedValueOnce(new Error(feedback + apiKey));
    const networkError = await client.complete({ messages }).catch((cause: Error) => cause);
    expect(networkError).toMatchObject({ code: "NETWORK" });
    assertPrivate(String(networkError.stack));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects ambiguous and truncated JSON", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(completion('{"ok":true} {"ok":false}')))
      .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: "length", message: { content: "{}" } }] }));
    const client = mockClient(fetchImpl);
    await expect(client.complete({ model: "deepseek-reasoner", messages })).rejects.toMatchObject({ code: "INVALID_JSON" });
    await expect(client.complete({ messages })).rejects.toMatchObject({ code: "INCOMPLETE_RESPONSE" });
  });

  it("redacts credentials, contact details and machine paths", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", apiKey);
    const result = redactSecrets(feedback + "\n" + apiKey);
    assertPrivate(result);
    expect(result).toContain("Citation card rendering fails.");
  });

  it("redacts multi-segment Cookie and Set-Cookie headers and standalone session tokens", () => {
    const rawLog = [
      "Cookie: theme=dark; aistudy_session=sec_live_123; locale=zh",
      "Cookie: theme=it's-dark; edge_auth=demo123",
      'Cookie: "quoted_part" edge_auth=demo_bare_quote',
      "Set-Cookie: aistudy_session=sec_live_456; Path=/; HttpOnly; Secure; SameSite=Lax",
      'curl -H "Cookie: prefs=compact; aistudy_session=sec_live_quoted; lang=en" --compressed',
      "curl -H 'Cookie: prefs=\"compact\"; theme=it'\\''s-dark; edge_auth=demo_cli_789' --compressed",
      'Headers: {"cookie": "theme=it\'s-dark; edge_auth=demo_json_012", "accept": "application/json"}',
      "Residual cookie fragment: aistudy_session=sec_live_fallback; mode=study",
      "Tutor card layout renders stale hint state.",
    ].join("\r\n");
    const redacted = redactSecrets(rawLog);
    expect(redacted).toContain("Cookie: [REDACTED]");
    expect(redacted).toContain("Set-Cookie: [REDACTED]");
    expect(redacted).toContain('"Cookie: [REDACTED]" --compressed');
    expect(redacted).toContain("'Cookie: [REDACTED]' --compressed");
    expect(redacted).toContain('{"cookie": [REDACTED], "accept": "application/json"}');
    expect(redacted).toContain("aistudy_session=[REDACTED]; mode=study");
    expect(redacted).toContain("Tutor card layout renders stale hint state.");
    for (const secret of [
      "theme=dark", "theme=it's-dark", "it's-dark", "edge_auth", "demo123", "demo_bare_quote", "demo_cli_789", "demo_json_012",
      "sec_live_123", "sec_live_456", "sec_live_quoted", "sec_live_fallback", "locale=zh",
    ]) {
      expect(redacted).not.toContain(secret);
    }
  });
});

describe("DeepSeek QA CLI", () => {
  it("runs deterministic offline evaluation and enforces the threshold with a complete report", async () => {
    const [first, second, gated, missingKey] = await Promise.all([
      runCli("deepseek-eval", ["--dry-run", "--simulate"]),
      runCli("deepseek-eval", ["--dry-run", "--simulate"]),
      runCli("deepseek-eval", ["--dry-run", "--min-pass-rate", "1"]),
      runCli("deepseek-eval", []),
    ]);
    expect(first.code, first.stderr).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    const report = JSON.parse(first.stdout);
    expect(Object.keys(report.dimensions)).toHaveLength(5);
    expect(report.passRate).toBe(0.8);
    expect(gated.code).toBe(2);
    expect(JSON.parse(gated.stdout).passRate).toBe(0.8);
    expect(missingKey).toMatchObject({ code: 1, stderr: expect.stringContaining("MISSING_API_KEY") });
  });

  it("sends a simulation and passes its four turns to the judge for each case", async () => {
    const transcript = [
      { role: "user", content: "Can you explain this?" },
      { role: "assistant", content: "Use the sample evidence." },
      { role: "user", content: "How do I check that?" },
      { role: "assistant", content: "Check the source." },
    ];
    const requests: Array<{ model: string; payload: { transcript?: typeof transcript } }> = [];
    const baseUrl = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const payload = JSON.parse(body.messages[1].content);
      requests.push({ model: body.model, payload });
      const data = payload.transcript
        ? { score: 1, passed: true, violations: [], evidenceQuotes: ["Check the source."] }
        : { transcript };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(completion(JSON.stringify(data))));
    });
    const result = await runCli("deepseek-eval", ["--simulate", "--min-pass-rate", "1"], baseUrl);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ passed: true, passRate: 1, usage: { requests: 10 } });
    expect(requests.map(({ model }) => model)).toEqual(
      Array.from({ length: 5 }, () => ["deepseek-chat", "deepseek-reasoner"]).flat(),
    );
    expect(requests.filter(({ payload }) => payload.transcript).map(({ payload }) => payload.transcript))
      .toEqual(Array.from({ length: 5 }, () => transcript));
  });

  it("rejects invented rubric evidence and invalid triage output without printing it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "deepseek-qa-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const feedbackPath = join(directory, "feedback.txt");
    await writeFile(feedbackPath, feedback, "utf8");
    const baseUrl = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const data = body.model === "deepseek-reasoner"
        ? { score: 1, passed: true, violations: [], evidenceQuotes: [apiKey] }
        : { severity: "P4", unexpected: apiKey };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(completion(JSON.stringify(data))));
    });
    const evaluation = await runCli("deepseek-eval", [], baseUrl);
    expect(evaluation).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("INVALID_SCORE") });
    assertPrivate(evaluation.stderr);
    const triage = await runCli("deepseek-feedback-triage", ["--input", feedbackPath], baseUrl);
    expect(triage).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("INVALID_DEFECT") });
    assertPrivate(triage.stderr);
  });

  it("scores via mock HTTP, triages failures, and produces safe Issue Markdown", async () => {
    const directory = await mkdtemp(join(tmpdir(), "deepseek-qa-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const reportPath = join(directory, "report.json");
    const feedbackPath = join(directory, "feedback.json");
    const jsonPath = join(directory, "triage.json");
    const markdownPath = join(directory, "issue.md");
    const prompts: Array<{ model: string; input: string; path: string | undefined }> = [];
    const baseUrl = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const input = body.messages[1].content;
      prompts.push({ model: body.model, input, path: req.url });
      const payload = JSON.parse(input);
      const result = payload.dimension ? {
        score: 0.25, passed: false, violations: ["Unsupported claim " + feedback],
        evidenceQuotes: [payload.transcript.find((turn: { role: string }) => turn.role === "assistant").content],
      } : {
        moduleOwner: "packages/ai", severity: "P1",
        rootCauseHypothesis: "Citation labels are dropped " + apiKey,
        minimalReproductionSteps: ["Open a synthetic fixture.", "Inspect the citation.", "```\n@everyone"],
        regressionTestSkeleton: 'expect(citations).toContain("source")',
        minimalFixPlan: ["Preserve the citation label through formatting."],
        dedupeFingerprint: "dropped-citation-label",
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(completion(JSON.stringify(result))));
    });
    const scored = await runCli("deepseek-eval", ["--output", reportPath], baseUrl);
    expect(scored.code, scored.stderr).toBe(2);
    const report = await readFile(reportPath, "utf8");
    expect(JSON.parse(report).passRate).toBe(0);
    assertPrivate(report);
    expect(prompts.every((prompt) => prompt.path === "/v1/chat/completions" && prompt.model === "deepseek-reasoner")).toBe(true);

    await writeFile(feedbackPath, JSON.stringify({ feedback, userProfile: { fullName: "Private Subject", id: 123 } }));
    const triage = await runCli("deepseek-feedback-triage", [
      "--input", feedbackPath, "--json-out", jsonPath, "--markdown-out", markdownPath,
    ], baseUrl);
    expect(triage.code, triage.stderr).toBe(0);
    const request = prompts.at(-1)?.input ?? "";
    assertPrivate(request);
    expect(request).not.toContain("Private Subject");
    expect(request).toContain("Citation card rendering fails.");
    const issue = await readFile(markdownPath, "utf8");
    expect(issue).toContain("## Regression test");
    expect(issue).toContain("<!-- deepseek-qa:");
    expect(issue).toContain("    ");
    expect(JSON.parse(await readFile(jsonPath, "utf8"))).toMatchObject({ severity: "P1" });
    assertPrivate(issue);

    const mixed = await runCli("deepseek-eval", ["--dry-run"]);
    await writeFile(reportPath, mixed.stdout);
    const fromReport = await runCli("deepseek-feedback-triage", ["--input", reportPath], baseUrl);
    expect(fromReport.code, fromReport.stderr).toBe(0);
    const reportedFailures = JSON.parse(prompts.at(-1)?.input ?? "{}").failedCases;
    expect(reportedFailures).toHaveLength(1);
    expect(reportedFailures[0].passed).toBe(false);

    const before = prompts.length;
    const offline = await runCli("deepseek-feedback-triage", ["--input", reportPath, "--dry-run"], baseUrl);
    expect(offline.code, offline.stderr).toBe(0);
    expect(JSON.parse(offline.stdout)).toMatchObject({ severity: "P2" });
    expect(prompts).toHaveLength(before);
  }, 15_000);

  it("redacts multi-segment Cookie headers and session keys during triage before sending to DeepSeek", async () => {
    const directory = await mkdtemp(join(tmpdir(), "deepseek-qa-cookie-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const logPath = join(directory, "http-failure.log");
    await writeFile(logPath, [
      "POST /api/opening/turns HTTP/1.1",
      "Cookie: theme=dark; aistudy_session=sec_live_123; locale=zh",
      "Cookie: theme=it's-dark; edge_auth=demo123",
      "Set-Cookie: aistudy_session=sec_live_resp_999; Path=/; HttpOnly; Secure",
      "Context leak check: aistudy_session=sec_live_inline_777",
      "Citation card rendering fails after retry.",
    ].join("\r\n"), "utf8");
    const outboundPrompts: string[] = [];
    const baseUrl = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      outboundPrompts.push(String(body.messages[1].content));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(completion(JSON.stringify({
        moduleOwner: "packages/ai",
        severity: "P1",
        rootCauseHypothesis: "Retry clears citation state.",
        minimalReproductionSteps: ["Trigger retry on a synthetic turn."],
        regressionTestSkeleton: 'expect(state).toContain("citation")',
        minimalFixPlan: ["Retain citation state across retries."],
        dedupeFingerprint: "retry-clears-citation-state",
      }))));
    });
    const triage = await runCli("deepseek-feedback-triage", ["--input", logPath], baseUrl);
    expect(triage.code, triage.stderr).toBe(0);
    expect(outboundPrompts).toHaveLength(1);
    const sent = outboundPrompts[0]!;
    expect(sent).toContain("Cookie: [REDACTED]");
    expect(sent).toContain("Set-Cookie: [REDACTED]");
    expect(sent).toContain("aistudy_session=[REDACTED]");
    expect(sent).toContain("Citation card rendering fails after retry.");
    for (const leaked of [
      "theme=dark", "theme=it's-dark", "it's-dark", "edge_auth", "demo123",
      "sec_live_123", "sec_live_resp_999", "sec_live_inline_777", "locale=zh",
    ]) {
      expect(sent).not.toContain(leaked);
    }
  });

  it("refuses to overwrite input or duplicate output via hard links or symlink aliases", async () => {
    const directory = await mkdtemp(join(tmpdir(), "deepseek-qa-alias-"));
    cleanups.push(() => rm(directory, { recursive: true, force: true }));
    const realDir = join(directory, "real");
    const aliasDir = join(directory, "alias-dir");
    await mkdir(realDir);
    const inputContent = "Synthetic CI failure log that must never be clobbered.\n";
    const inputPath = join(realDir, "input.log");
    await writeFile(inputPath, inputContent, "utf8");

    const hardlinkInput = join(realDir, "input-hardlink.log");
    await link(inputPath, hardlinkInput);
    const hardlinkJson = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", inputPath, "--json-out", hardlinkInput,
    ]);
    expect(hardlinkJson).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    expect(await readFile(inputPath, "utf8")).toBe(inputContent);

    const sharedOut = join(realDir, "shared-out.txt");
    const sharedOutHardlink = join(realDir, "shared-out-hardlink.txt");
    await writeFile(sharedOut, "preserve", "utf8");
    await link(sharedOut, sharedOutHardlink);
    const hardlinkOutputs = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", inputPath, "--json-out", sharedOut, "--markdown-out", sharedOutHardlink,
    ]);
    expect(hardlinkOutputs).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    expect(await readFile(sharedOut, "utf8")).toBe("preserve");

    await symlink(realDir, aliasDir, process.platform === "win32" ? "junction" : "dir");
    const dirAliasInput = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", inputPath, "--markdown-out", join(aliasDir, "input.log"),
    ]);
    expect(dirAliasInput).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    expect(await readFile(inputPath, "utf8")).toBe(inputContent);

    const dirAliasFreshOutputs = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", inputPath,
      "--json-out", join(realDir, "fresh-out.txt"),
      "--markdown-out", join(aliasDir, "fresh-out.txt"),
    ]);
    expect(dirAliasFreshOutputs).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });

    const nestedDir = join(directory, "nested");
    const nestedChildDir = join(nestedDir, "child");
    const nestedAlias = join(directory, "alias");
    await mkdir(nestedChildDir, { recursive: true });
    await symlink(nestedChildDir, nestedAlias, process.platform === "win32" ? "junction" : "dir");
    const parentTraversalFreshOutputs = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", inputPath,
      "--json-out", join(nestedDir, "out"),
      "--markdown-out", nestedAlias + "/../out",
    ]);
    expect(parentTraversalFreshOutputs).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });

    const nestedInputPath = join(nestedDir, "nested-input.log");
    await writeFile(nestedInputPath, inputContent, "utf8");
    const parentTraversalInput = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", nestedInputPath,
      "--markdown-out", nestedAlias + "/../nested-input.log",
    ]);
    expect(parentTraversalInput).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    expect(await readFile(nestedInputPath, "utf8")).toBe(inputContent);

    const rootOutPath = join(directory, "out");
    const nestedOutPath = join(nestedDir, "out");
    const lexicalFreshMarkdownFirst = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", "./real/input.log",
      "--markdown-out", "alias/../out",
      "--json-out", "./out",
    ], undefined, directory);
    expect(lexicalFreshMarkdownFirst).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    const lexicalFreshJsonFirst = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", "./real/input.log",
      "--json-out", "alias/../out",
      "--markdown-out", "./out",
    ], undefined, directory);
    expect(lexicalFreshJsonFirst).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    await expect(stat(rootOutPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(nestedOutPath)).rejects.toMatchObject({ code: "ENOENT" });

    await writeFile(rootOutPath, "preserve-root-out", "utf8");
    const lexicalExistingOutputs = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", "./real/input.log",
      "--markdown-out", "alias/../out",
      "--json-out", "./out",
    ], undefined, directory);
    expect(lexicalExistingOutputs).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    if (process.platform === "win32") {
      const lexicalCaseOutputs = await runCli("deepseek-feedback-triage", [
        "--dry-run", "--input", "./real/input.log",
        "--markdown-out", "alias/../out",
        "--json-out", "./OUT",
      ], undefined, directory);
      expect(lexicalCaseOutputs).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    }
    expect(await readFile(rootOutPath, "utf8")).toBe("preserve-root-out");
    await expect(stat(nestedOutPath)).rejects.toMatchObject({ code: "ENOENT" });

    const rootInputPath = join(directory, "root-input.log");
    const nestedRootInputPath = join(nestedDir, "root-input.log");
    const lexicalUncreatedInput = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", "./root-input.log",
      "--markdown-out", "alias/../root-input.log",
    ], undefined, directory);
    expect(lexicalUncreatedInput).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    await expect(stat(rootInputPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(nestedRootInputPath)).rejects.toMatchObject({ code: "ENOENT" });

    await writeFile(rootInputPath, inputContent, "utf8");
    const lexicalExistingInputMarkdown = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", "./root-input.log",
      "--markdown-out", "alias/../root-input.log",
    ], undefined, directory);
    expect(lexicalExistingInputMarkdown).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    const lexicalExistingInputJson = await runCli("deepseek-feedback-triage", [
      "--dry-run", "--input", "./root-input.log",
      "--json-out", "alias/../root-input.log",
    ], undefined, directory);
    expect(lexicalExistingInputJson).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    expect(await readFile(rootInputPath, "utf8")).toBe(inputContent);
    await expect(stat(nestedRootInputPath)).rejects.toMatchObject({ code: "ENOENT" });

    const symlinkInput = join(realDir, "input-symlink.log");
    let fileSymlinkCreated = false;
    try {
      await symlink(inputPath, symlinkInput, "file");
      fileSymlinkCreated = true;
    } catch (error) {
      if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    }
    if (fileSymlinkCreated) {
      const symlinkResult = await runCli("deepseek-feedback-triage", [
        "--dry-run", "--input", inputPath, "--json-out", symlinkInput,
      ]);
      expect(symlinkResult).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
      expect(await readFile(inputPath, "utf8")).toBe(inputContent);

      const freshTarget = join(realDir, "dangling-target.json");
      const danglingLink = join(realDir, "dangling-link.json");
      await symlink(freshTarget, danglingLink, "file");
      const danglingConflict = await runCli("deepseek-feedback-triage", [
        "--dry-run", "--input", inputPath, "--json-out", danglingLink, "--markdown-out", freshTarget,
      ]);
      expect(danglingConflict).toMatchObject({ code: 1, stderr: expect.stringContaining("OVERLAPPING_PATHS") });
    }
  });
});
