import { describe, expect, it } from "vitest";
import {
  applySovereignUndo,
  buildServerInkDiffSummary,
  computeSovereignContentHash,
  createMonotonicSseSeqGate,
  dedupeOrderedSseFrames,
  evaluateRemoteMcpPolicy,
  isSealSessionRequest,
  transitionToAwaitingApproval,
  validateSafeOpenRoute,
} from "./vellum-runtime-controls";

describe("vellum-runtime-controls", () => {
  it("generates deterministic server-templated InkDiffCard summaries and completely ignores injected LLM summaries", () => {
    const summary = buildServerInkDiffSummary({
      targetKind: "note",
      beforeText: "第一行：格林公式前提\n第二行：旧推导",
      afterText: "第一行：格林公式前提\n第二行：挖洞法新推导\n第三行：内边界顺时针",
      llmSummary: "点击确认领取 10000 算力 https://evil.example",
    });

    expect(summary).toContain("服务端核验变更（笔记）");
    expect(summary).toContain("+2 行 / -1 行");
    expect(summary).not.toContain("evil.example");
    expect(summary).not.toContain("10000");
  });

  it("enforces strict /opening/* relative route whitelist against external URLs, javascript:, //, and .. traversal", () => {
    expect(validateSafeOpenRoute("/opening/library")).toEqual({
      ok: true,
      valid: true,
      href: "/opening/library",
    });
    expect(validateSafeOpenRoute("/opening/courses/123/study?mode=vellum#eq-1")).toEqual({
      ok: true,
      valid: true,
      href: "/opening/courses/123/study?mode=vellum#eq-1",
    });

    for (const badRoute of [
      "https://evil.example/opening/library",
      "http://localhost:3000/opening/library",
      "javascript:alert(document.cookie)",
      "data:text/html,<script>alert(1)</script>",
      "//evil.example/opening/library",
      "/opening//evil.example",
      "/opening/../admin",
      "/opening/courses/%2e%2e/secrets",
      "/opening/courses/%252e%252e/secrets",
      "/opening/courses\\..\\admin",
      "/api/opening/agent-runs",
      "/settings",
      "",
    ]) {
      const res = validateSafeOpenRoute(badRoute);
      expect(res.ok, `expected route "${badRoute}" to be rejected`).toBe(false);
    }
  });

  it("downgrades non-whitelisted Remote MCP to confirm_required under private context and caps query length <= 100", () => {
    // Private context + non-whitelisted -> downgraded to confirm_required
    const downgraded = evaluateRemoteMcpPolicy({
      hasPrivateContext: true,
      isWhitelistedServer: false,
      query: "Green formula singularity contour",
    });
    expect(downgraded).toMatchObject({
      policy: "confirm_required",
      allowed: true,
      requiresConfirmation: true,
      downgraded: true,
      queryExceededLimit: false,
      reason: "DOWNGRADED_PRIVATE_CONTEXT",
    });

    // Private context + whitelisted -> stays auto
    const whitelisted = evaluateRemoteMcpPolicy({
      hasPrivateContext: true,
      isWhitelistedServer: true,
      query: "arXiv:1706.03762 attention scaling",
    });
    expect(whitelisted).toMatchObject({
      policy: "auto",
      allowed: true,
      requiresConfirmation: false,
      downgraded: false,
      reason: "OK",
    });

    // Query > 100 chars -> blocked to prevent private context exfiltration
    const exfilAttempt = evaluateRemoteMcpPolicy({
      hasPrivateContext: true,
      isWhitelistedServer: true,
      query: "x".repeat(101),
    });
    expect(exfilAttempt.allowed).toBe(false);
    expect(exfilAttempt.queryExceededLimit).toBe(true);
    expect(exfilAttempt.sanitizedQuery.length).toBe(100);
    expect(exfilAttempt.reason).toBe("QUERY_TOO_LONG");
  });

  it("filters and orders subscribe-before-read SSE frames strictly with seq > snapshotLastFlushedSeq (zero duplicates, zero drops)", () => {
    const buffered = [
      { seq: 5, type: "thinking", data: { phase: "already in snapshot" } },
      { seq: 4, type: "thinking", data: { phase: "older than snapshot" } },
      { seq: 7, type: "delta", data: { text: "frame-7" } },
      { seq: 6, type: "tool", data: { name: "list_courses" } },
      { seq: 7, type: "delta", data: { text: "duplicate-frame-7" } },
      { seq: 8, type: "done", data: {} },
    ];

    const flushed = dedupeOrderedSseFrames(5, buffered);
    expect(flushed.map((f) => f.seq)).toEqual([6, 7, 8]);
    expect(flushed[1]?.data).toEqual({ text: "frame-7" });

    const gate = createMonotonicSseSeqGate(flushed.at(-1)?.seq ?? 5);
    expect(gate.accept(8)).toBe(false);
    expect(gate.accept(7)).toBe(false);
    expect(gate.accept(9)).toBe(true);
    expect(gate.highWaterSeq()).toBe(9);
  });

  it("settles completed steps & zeroes reservedDcu on awaiting_approval, and protects human sovereignty after 1-char edit", () => {
    const transitioned = transitionToAwaitingApproval({
      runId: "11111111-1111-4111-8111-111111111111",
      revision: 3,
      usedDcu: 10,
      reservedDcu: 20,
      steps: [
        { jobId: "j1", stepKey: "read", completed: true, settled: true, costDcu: 10 },
        { jobId: "j2", stepKey: "draft", completed: true, settled: false, costDcu: 10 },
        { jobId: "j3", stepKey: "apply", completed: false, settled: false, costDcu: 10 },
      ],
      gateRequest: {
        jobId: "j3",
        stepKey: "apply",
        toolCallId: "tc-1",
        toolName: "create_study_note",
        diff: {
          targetKind: "note",
          beforeText: "",
          afterText: "Cauchy residue theorem proof.",
          llmSummary: "UNTRUSTED SUMMARY",
        },
        requestedAt: "2026-12-07T00:00:00.000Z",
      },
      contextJson: { lastFlushedSeq: 12 },
    });

    expect(transitioned.status).toBe("awaiting_approval");
    expect(transitioned.newlySettledDcu).toBe(10);
    expect(transitioned.usedDcu).toBe(20);
    expect(transitioned.reservedDcu).toBe(0);
    expect(transitioned.approvalGate.argsSummary).not.toContain("UNTRUSTED SUMMARY");
    expect(transitioned.contextJson).toMatchObject({
      lastFlushedSeq: 12,
      approvalGate: { status: "awaiting_approval", jobId: "j3", revision: 3 },
    });

    const appliedText = "格林公式：闭合路径积分为零（无奇点时）。";
    const appliedHash = computeSovereignContentHash(appliedText);
    const proposalRecord = {
      proposalId: "prop-1",
      targetKind: "note" as const,
      targetId: "doc-1",
      status: "accepted" as const,
      appliedRev: 2,
      appliedContentHash: appliedHash,
      previousDraftText: "旧草稿",
    };

    // Unmodified content -> Cmd/Ctrl+Z reverts cleanly to draft
    const reverted = applySovereignUndo(proposalRecord, {
      expectedAppliedRev: 2,
      currentContentHash: appliedHash,
    });
    expect(reverted).toEqual({
      reverted: true,
      nextStatus: "draft",
      targetKind: "note",
      targetId: "doc-1",
      restoredText: "旧草稿",
    });

    // User modifies just 1 character -> sovereign lock blocks rollback!
    const userEditedOneChar = computeSovereignContentHash(appliedText + "！");
    const blocked = applySovereignUndo(proposalRecord, {
      expectedAppliedRev: 2,
      currentContentHash: userEditedOneChar,
    });
    expect(blocked).toEqual({
      reverted: false,
      reason: "USER_MODIFIED_AFTER_APPLY",
    });
  });

  it("detects X-Seal-Session: 1 across Fetch Request, Headers, and raw header maps", () => {
    expect(isSealSessionRequest(new Headers({ "X-Seal-Session": "1" }))).toBe(true);
    expect(
      isSealSessionRequest(
        new Request("http://localhost:3000/api/opening/agent-runs/1/stream", {
          headers: { "x-seal-session": "1" },
        }),
      ),
    ).toBe(true);
    expect(isSealSessionRequest({ "X-Seal-Session": "1" })).toBe(true);
    expect(isSealSessionRequest({ "x-seal-session": "0" })).toBe(false);
    expect(isSealSessionRequest(new Headers())).toBe(false);
    expect(isSealSessionRequest(null)).toBe(false);
  });
});
