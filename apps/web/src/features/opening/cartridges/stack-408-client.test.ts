import { describe, expect, it, vi } from "vitest";
import {
  Stack408RequestError,
  createStack408Client,
  parseTraceOutputsDraft,
  type Stack408EvaluateResponse,
  type Stack408WorkbenchPayload,
} from "./stack-408-client";

const samplePayload: Stack408WorkbenchPayload = {
  manifest: {
    id: "408.stack.v1",
    version: "1.0.0",
    domain: "cs408.data-structures",
    title: "408 数据结构：栈的状态追踪",
  },
  requirements: [
    { key: "408.ds.stack.lifo-trace", label: "LIFO 状态追踪", description: "追踪入栈与出栈。" },
  ],
  probes: [
    {
      probeId: "408.stack.trace.interleaved-underflow.v1",
      requirementKey: "408.ds.stack.lifo-trace",
      requirementLabel: "LIFO 状态追踪",
      kind: "trace",
      prompt: "追踪顺序栈输出。",
      input: { capacity: 4, ops: [{ op: "push", value: 1 }, { op: "pop" }] },
    },
  ],
  summary: {
    cartridgeId: "408.stack.v1",
    cartridgeVersion: "1.0.0",
    headline: "栈：已完成 0/3 个检查点，继续「LIFO 状态追踪」",
    completedSteps: 0,
    totalSteps: 3,
    nextRequirementKey: "408.ds.stack.lifo-trace",
    nextRequirementLabel: "LIFO 状态追踪",
  },
  masteryNotice: "仅用于练习诊断。",
};

const sampleEval: Stack408EvaluateResponse = {
  evaluation: {
    probeId: "408.stack.trace.interleaved-underflow.v1",
    requirementKey: "408.ds.stack.lifo-trace",
    requirementLabel: "LIFO 状态追踪",
    outcome: "correct",
    diagnosis: "correct_model",
    matchedHypothesisId: null,
    matchedHypothesisLabel: null,
    misconceptionLabel: null,
    misconceptionDescription: null,
    feedback: "判定通过。",
  },
  summary: {
    ...samplePayload.summary,
    completedSteps: 1,
  },
  continuityState: "s408.v1.eyJzY2hlbWFWZXJzaW9uIjoxfQ.mock-sig",
  evaluatedAt: "2026-11-28T10:00:00.000Z",
  masteryNotice: "仅用于练习诊断。",
};

describe("stack-408-client", () => {
  it("parses comma, Chinese comma, and whitespace separated trace output drafts", () => {
    expect(parseTraceOutputsDraft("")).toEqual([]);
    expect(parseTraceOutputsDraft("  ")).toEqual([]);
    expect(parseTraceOutputsDraft("2, 3，1   UNDERFLOW")).toEqual(["2", "3", "1", "UNDERFLOW"]);
  });

  it("loads sanitized workbench payload and posts evaluation with no-store", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(samplePayload))
      .mockResolvedValueOnce(Response.json(sampleEval));
    const client = createStack408Client(fetcher);

    const loaded = await client.load();
    expect(loaded.manifest.id).toBe("408.stack.v1");
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      "/api/opening/cartridges/stack-408",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );

    const evaluated = await client.evaluate({
      probeId: "408.stack.trace.interleaved-underflow.v1",
      response: { outputs: ["1"], finalTop: -1 },
    });
    expect(evaluated.evaluation.outcome).toBe("correct");
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      "/api/opening/cartridges/stack-408/evaluate",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
      }),
    );
  });

  it("surfaces 401 session expiration and 400 validation errors clearly with error codes", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { message: "Auth required" } }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ error: { code: "VALIDATION", message: "未知探针" } }, { status: 400 }));
    const client = createStack408Client(fetcher);

    await expect(client.load()).rejects.toMatchObject({
      name: "Stack408RequestError",
      status: 401,
      code: "UNAUTHORIZED",
      message: expect.stringContaining("登录状态已过期"),
    } satisfies Partial<Stack408RequestError>);

    await expect(
      client.evaluate({
        probeId: "bad",
        response: { outputs: [], finalTop: -1 },
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "VALIDATION",
      message: "未知探针",
    });
  });
});
