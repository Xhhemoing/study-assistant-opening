import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STACK_408_CARTRIDGE_ID,
  STACK_408_CARTRIDGE_VERSION,
  STACK_408_MASTERY_NOTICE,
  Stack408ConfigError,
  Stack408ValidationError,
  deriveStack408SigningKey,
  evaluateStack408Submission,
  getStack408WorkbenchPayload,
} from "./stack-408-service";

const TRACE_PROBE = "stack-408-probe-1";
const POINTER_PROBE = "stack-408-probe-2";
const FEASIBILITY_PROBE = "stack-408-probe-3";
const TEST_SCOPE = { userId: "user-1", workspaceId: "ws-1" } as const;
const TEST_SECRET = "unit-test-strong-secret-key-0123456789abcdef";
const OTHER_STRONG_SECRET = "another-strong-secret-key-fedcba9876543210";

function decodeSignedTokenPayload(token: string): Record<string, unknown> {
  expect(token.startsWith("s408.v2.")).toBe(true);
  const parts = token.slice("s408.v2.".length).split(".");
  expect(parts).toHaveLength(2);
  return JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8")) as Record<string, unknown>;
}

function mintRawV2TokenForTest(
  payload: Record<string, unknown>,
  scope: { userId: string; workspaceId: string },
  secret: string,
): string {
  const key = deriveStack408SigningKey(secret);
  const payloadBase64Url = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = `s408.v2.${encodeURIComponent(scope.userId)}:${encodeURIComponent(scope.workspaceId)}.${payloadBase64Url}`;
  const sigBase64Url = createHmac("sha256", key).update(signingInput, "utf8").digest("base64url");
  return `s408.v2.${payloadBase64Url}.${sigBase64Url}`;
}

describe("stack-408-service", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("enforces high-entropy non-placeholder AUTH_SECRET and accepts CI test secret", () => {
    vi.stubEnv("AUTH_SECRET", "");
    expect(() => deriveStack408SigningKey()).toThrow(Stack408ConfigError);
    expect(() =>
      evaluateStack408Submission(
        { probeId: TRACE_PROBE, response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 } },
        { scope: TEST_SCOPE },
      ),
    ).toThrow(Stack408ConfigError);

    const invalidSecrets = [
      "dev-only-change-me-to-a-long-random-secret", // .env.example placeholder
      "replace-me-with-a-very-long-random-secret-value",
      "your_secret_value_that_is_at_least_32_characters",
      "short-secret-under-32-chars",
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", // low entropy (< 8 unique chars)
      "   1234567890123456789012345678   ", // trimmed length < 32
    ];
    for (const badSecret of invalidSecrets) {
      expect(() => deriveStack408SigningKey(badSecret)).toThrow(Stack408ConfigError);
      expect(() =>
        evaluateStack408Submission(
          { probeId: TRACE_PROBE, response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 } },
          { scope: TEST_SCOPE, secret: badSecret },
        ),
      ).toThrow(Stack408ConfigError);
    }

    // CI secret must pass key derivation and evaluation cleanly.
    const ciSecret = "ci-test-auth-secret-at-least-32-chars";
    expect(deriveStack408SigningKey(ciSecret).byteLength).toBe(32);
    vi.stubEnv("AUTH_SECRET", ciSecret);
    const res = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 } },
      { scope: TEST_SCOPE },
    );
    expect(res.continuityState.startsWith("s408.v2.")).toBe(true);
  });
  it("returns manifest without internal level enum, requirements, initial summary, and strictly sanitized probes", () => {
    const payload = getStack408WorkbenchPayload();
    expect(payload.manifest).toEqual({
      id: STACK_408_CARTRIDGE_ID,
      version: STACK_408_CARTRIDGE_VERSION,
      domain: "cs408.data-structures",
      title: "408 数据结构：栈的状态追踪",
    });
    expect("level" in payload.manifest).toBe(false);
    expect(payload.requirements).toHaveLength(3);
    expect(payload.probes).toHaveLength(3);
    expect(payload.probes.map(probe => probe.kind)).toEqual(["trace", "trace", "feasibility"]);
    expect(payload.summary).toMatchObject({
      completedSteps: 0,
      totalSteps: 3,
      nextRequirementKey: "408.ds.stack.lifo-trace",
      nextRequirementLabel: "LIFO 状态追踪",
    });
    expect(payload.masteryNotice).toBe(STACK_408_MASTERY_NOTICE);

    const serialized = JSON.stringify(payload);
    for (const forbidden of [
      "L4_EVIDENCE",
      "correctModel",
      "hypotheses",
      "expectedResponse",
      "observableKey",
      "parseResponse",
      "M_CORRECT_LIFO",
      "H_FIFO_QUEUE_CONFUSION",
      "H_TOP_POINTER_OFF_BY_ONE",
      "H_BYPASS_LIFO_ORDER",
      "catalan-invalid",
      "invalid",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(payload.probes.map(probe => probe.probeId)).toEqual([
      TRACE_PROBE,
      POINTER_PROBE,
      FEASIBILITY_PROBE,
    ]);
  });

  it("evaluates correct trace, misconception trace, and unclassified trace responses deterministically", () => {
    const t0 = new Date("2026-11-28T10:00:00.000Z");

    const correct = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(correct.evaluation).toMatchObject({
      probeId: TRACE_PROBE,
      requirementKey: "408.ds.stack.lifo-trace",
      outcome: "correct",
      diagnosis: "correct_model",
      matchedHypothesisId: null,
      matchedHypothesisLabel: null,
      misconceptionLabel: null,
    });
    expect(correct.evaluation.feedback).toContain("判定通过");
    expect(correct.evaluatedAt).toBe(t0.toISOString());
    expect(correct.summary).toMatchObject({
      completedSteps: 1,
      totalSteps: 3,
      nextRequirementKey: "408.ds.stack.pointer-convention",
    });

    const fifo = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["1", "2", "3", "UNDERFLOW"], finalTop: -1 } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(fifo.evaluation).toMatchObject({
      outcome: "incorrect",
      diagnosis: "misconception",
      matchedHypothesisId: "H_FIFO_QUEUE_CONFUSION",
      matchedHypothesisLabel: "队列混淆",
      misconceptionLabel: "队列混淆",
    });
    expect(fifo.evaluation.feedback).toContain("队列混淆");
    expect(fifo.summary.completedSteps).toBe(0);

    const offByOne = evaluateStack408Submission(
      { probeId: POINTER_PROBE, response: { outputs: ["OVERFLOW", "UNINITIALIZED"], finalTop: 1 } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(offByOne.evaluation).toMatchObject({
      outcome: "incorrect",
      diagnosis: "misconception",
      matchedHypothesisId: "H_TOP_POINTER_OFF_BY_ONE",
      matchedHypothesisLabel: "top++ / ++top 混淆",
      misconceptionLabel: "top++ / ++top 混淆",
    });
    expect(offByOne.evaluation.feedback).toContain("data[top++] = x");

    const unclassified = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["99"], finalTop: 0 } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(unclassified.evaluation).toMatchObject({
      outcome: "incorrect",
      diagnosis: "unclassified",
      matchedHypothesisId: null,
      misconceptionLabel: null,
    });
  });

  it("evaluates feasibility probes including correct and all competing misconceptions without leaking domain IDs", () => {
    const t0 = new Date("2026-11-28T10:00:00.000Z");

    const correct = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: 2 } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(correct.evaluation).toMatchObject({
      outcome: "correct",
      diagnosis: "correct_model",
      matchedHypothesisId: null,
    });

    const bypass = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "feasible", firstViolationIndex: null } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(bypass.evaluation).toMatchObject({
      outcome: "incorrect",
      diagnosis: "misconception",
      matchedHypothesisId: "H_BYPASS_LIFO_ORDER",
      misconceptionLabel: "绕过 LIFO",
    });
    expect(bypass.continuityState.startsWith("s408.v2.")).toBe(true);
    const decodedPayload = decodeSignedTokenPayload(bypass.continuityState);
    const decodedJson = JSON.stringify(decodedPayload);
    expect(JSON.stringify(bypass)).not.toContain("catalan-invalid");
    expect(decodedJson).not.toContain("catalan-invalid");
    expect(decodedJson).not.toContain("invalid");
    expect(decodedJson).not.toContain("correct_model");
    expect(decodedJson).not.toContain("misconception");
    expect(decodedJson).not.toContain("probeHistory");
    expect(decodedJson).toContain(FEASIBILITY_PROBE);
    expect(decodedPayload).toMatchObject({
      schemaVersion: 2,
      cartridgeId: STACK_408_CARTRIDGE_ID,
      cartridgeVersion: STACK_408_CARTRIDGE_VERSION,
      scope: TEST_SCOPE,
      issuedAt: t0.toISOString(),
      attempts: [
        {
          probeId: FEASIBILITY_PROBE,
          response: { verdict: "feasible", firstViolationIndex: null },
          at: t0.toISOString(),
        },
      ],
    });

    const fifo = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: 0 } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(fifo.evaluation.matchedHypothesisId).toBe("H_FIFO_QUEUE_CONFUSION");

    const offByOne = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: 1 } },
      { now: t0, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(offByOne.evaluation.matchedHypothesisId).toBe("H_TOP_POINTER_OFF_BY_ONE");
  });

  it("accumulates 3/3 checkpoints strictly via server-signed continuityState and uses server-only evaluatedAt", () => {
    const t1 = new Date("2026-11-28T10:00:00.000Z");
    const t2 = new Date("2026-11-28T10:01:00.000Z");
    const t3 = new Date("2026-11-28T10:02:00.000Z");

    const step1 = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 } },
      { now: t1, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(step1.summary.completedSteps).toBe(1);
    expect(step1.evaluatedAt).toBe(t1.toISOString());

    const step2 = evaluateStack408Submission(
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        continuityState: step1.continuityState,
      },
      { now: t2, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(step2.evaluatedAt).toBe(t2.toISOString());
    expect(step2.summary).toMatchObject({
      completedSteps: 2,
      totalSteps: 3,
      nextRequirementKey: "408.ds.stack.pop-sequence-feasibility",
    });

    const step3 = evaluateStack408Submission(
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: step2.continuityState,
      },
      { now: t3, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(step3.evaluatedAt).toBe(t3.toISOString());
    expect(step3.summary).toMatchObject({
      completedSteps: 3,
      totalSteps: 3,
      nextRequirementKey: null,
      nextRequirementLabel: null,
    });
    expect(step3.summary.headline).toContain("3/3");

    // Repeated round-trips using signed continuityState stay compact with 1 entry per probe.
    let stateToken = step3.continuityState;
    for (let i = 0; i < 15; i += 1) {
      const nextNow = new Date(Date.parse("2026-11-28T10:03:00.000Z") + i * 1000);
      const next = evaluateStack408Submission(
        {
          probeId: TRACE_PROBE,
          response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
          continuityState: stateToken,
        },
        { now: nextNow, scope: TEST_SCOPE, secret: TEST_SECRET },
      );
      stateToken = next.continuityState;
      expect(next.evaluatedAt).toBe(nextNow.toISOString());
      expect(stateToken.length).toBeLessThan(2000);
      const decoded = decodeSignedTokenPayload(stateToken);
      expect(decoded.attempts).toHaveLength(3);
      expect(next.summary.completedSteps).toBe(3);
    }

    // evaluatedAt is strictly controlled by server clock and never pushed forward by prior token timestamps.
    const earlierNow = new Date("2026-11-28T09:59:00.000Z");
    const serverClockOnly = evaluateStack408Submission(
      {
        probeId: TRACE_PROBE,
        response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
        continuityState: stateToken,
      },
      { now: earlierNow, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(serverClockOnly.evaluatedAt).toBe(earlierNow.toISOString());
  });

  it("re-evaluates raw historical responses on the server and never trusts static result enums", () => {
    const t0 = new Date("2026-11-28T10:00:00.000Z");
    const t1 = new Date("2026-11-28T10:01:00.000Z");

    // Even a token signed with the real server secret that carries an incorrect raw response
    // is re-evaluated through stack408Cartridge and does NOT grant credit for probe 1.
    const signedIncorrectRawToken = mintRawV2TokenForTest(
      {
        schemaVersion: 2,
        cartridgeId: STACK_408_CARTRIDGE_ID,
        cartridgeVersion: STACK_408_CARTRIDGE_VERSION,
        scope: TEST_SCOPE,
        issuedAt: t0.toISOString(),
        attempts: [
          {
            probeId: TRACE_PROBE,
            response: { outputs: ["1", "2", "3", "UNDERFLOW"], finalTop: -1 },
            at: t0.toISOString(),
          },
        ],
      },
      TEST_SCOPE,
      TEST_SECRET,
    );
    const nextAfterWrongRaw = evaluateStack408Submission(
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        continuityState: signedIncorrectRawToken,
      },
      { now: t1, scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    expect(nextAfterWrongRaw.evaluation.outcome).toBe("correct");
    expect(nextAfterWrongRaw.summary.completedSteps).toBe(1);
    expect(nextAfterWrongRaw.summary.nextRequirementKey).toBe("408.ds.stack.lifo-trace");

    // A token signed with the real server secret that injects static outcome/diagnosis enums is rejected.
    const signedStaticEnumToken = mintRawV2TokenForTest(
      {
        schemaVersion: 2,
        cartridgeId: STACK_408_CARTRIDGE_ID,
        cartridgeVersion: STACK_408_CARTRIDGE_VERSION,
        scope: TEST_SCOPE,
        issuedAt: t0.toISOString(),
        attempts: [
          {
            probeId: TRACE_PROBE,
            response: { outputs: ["1", "2", "3", "UNDERFLOW"], finalTop: -1 },
            outcome: "correct",
            diagnosis: "correct_model",
            at: t0.toISOString(),
          },
        ],
      },
      TEST_SCOPE,
      TEST_SECRET,
    );
    expect(() =>
      evaluateStack408Submission(
        {
          probeId: POINTER_PROBE,
          response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
          continuityState: signedStaticEnumToken,
        },
        { now: t1, scope: TEST_SCOPE, secret: TEST_SECRET },
      ),
    ).toThrow(Stack408ValidationError);

    // Duplicate probeId entries in a signed token are rejected.
    const signedDuplicateProbeToken = mintRawV2TokenForTest(
      {
        schemaVersion: 2,
        cartridgeId: STACK_408_CARTRIDGE_ID,
        cartridgeVersion: STACK_408_CARTRIDGE_VERSION,
        scope: TEST_SCOPE,
        issuedAt: t0.toISOString(),
        attempts: [
          {
            probeId: TRACE_PROBE,
            response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
            at: t0.toISOString(),
          },
          {
            probeId: TRACE_PROBE,
            response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
            at: t1.toISOString(),
          },
        ],
      },
      TEST_SCOPE,
      TEST_SECRET,
    );
    expect(() =>
      evaluateStack408Submission(
        {
          probeId: POINTER_PROBE,
          response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
          continuityState: signedDuplicateProbeToken,
        },
        { now: t1, scope: TEST_SCOPE, secret: TEST_SECRET },
      ),
    ).toThrow(Stack408ValidationError);
  });

  it("rejects client priorAttempts, legacy v1 tokens, unsigned JSON, tampered signatures, cross-user tokens, and oversized tokens", () => {
    const validStep = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 } },
      { now: new Date("2026-11-28T10:00:00.000Z"), scope: TEST_SCOPE, secret: TEST_SECRET },
    );
    const decodedValidPayload = decodeSignedTokenPayload(validStep.continuityState);

    // Tamper signature by flipping its last character.
    const lastChar = validStep.continuityState.slice(-1);
    const tamperedSig = `${validStep.continuityState.slice(0, -1)}${lastChar === "A" ? "B" : "A"}`;

    // Tamper payload while reusing original signature.
    const [, rawSig] = validStep.continuityState.slice("s408.v2.".length).split(".");
    const forgedPayload = {
      ...decodedValidPayload,
      attempts: [
        ...(decodedValidPayload.attempts as unknown[]),
        {
          probeId: POINTER_PROBE,
          response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
          at: "2026-11-28T10:01:00.000Z",
        },
      ],
    };
    const tamperedPayloadToken = `s408.v2.${Buffer.from(JSON.stringify(forgedPayload), "utf8").toString("base64url")}.${rawSig}`;
    const legacyV1Token = `s408.v1.${Buffer.from(JSON.stringify(forgedPayload), "utf8").toString("base64url")}.${rawSig}`;

    const badInputs: unknown[] = [
      null,
      {},
      { probeId: "unknown.probe.v1", response: { outputs: [], finalTop: -1 } },
      { probeId: TRACE_PROBE, response: { verdict: "feasible", firstViolationIndex: null } },
      { probeId: TRACE_PROBE, response: { outputs: ["2", "NOT_VALID"], finalTop: -1 } },
      { probeId: TRACE_PROBE, response: { outputs: ["2"], finalTop: -2 } },
      { probeId: TRACE_PROBE, response: { outputs: ["2"], finalTop: 0.5 } },
      { probeId: FEASIBILITY_PROBE, response: { outputs: ["2"], finalTop: -1 } },
      { probeId: FEASIBILITY_PROBE, response: { verdict: "feasible", firstViolationIndex: 0 } },
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: null } },
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: 4 } },
      // Self-reported priorAttempts is strictly rejected.
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        priorAttempts: [
          { probeId: TRACE_PROBE, outcome: "correct", occurredAt: "2026-11-28T10:00:00.000Z" },
          { probeId: POINTER_PROBE, outcome: "correct", occurredAt: "2026-11-28T10:01:00.000Z" },
        ],
      },
      // Legacy s408.v1 tokens are rejected.
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: legacyV1Token,
      },
      // Structurally valid but unsigned JSON string continuityState is rejected.
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: JSON.stringify(forgedPayload),
      },
      // Non-string object continuityState is rejected.
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: forgedPayload,
      },
      // Oversized continuityState (> 8192) is rejected.
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: `s408.v2.${"a".repeat(8200)}.sig`,
      },
      // Tampered signature is rejected.
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        continuityState: tamperedSig,
      },
      // Tampered payload with original signature is rejected.
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: tamperedPayloadToken,
      },
    ];

    for (const input of badInputs) {
      expect(() =>
        evaluateStack408Submission(input, { scope: TEST_SCOPE, secret: TEST_SECRET }),
      ).toThrow(Stack408ValidationError);
    }

    // Cross-user token is rejected.
    expect(() =>
      evaluateStack408Submission(
        {
          probeId: POINTER_PROBE,
          response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
          continuityState: validStep.continuityState,
        },
        { scope: { userId: "user-2", workspaceId: "ws-1" }, secret: TEST_SECRET },
      ),
    ).toThrow(Stack408ValidationError);

    // Cross-workspace token is rejected.
    expect(() =>
      evaluateStack408Submission(
        {
          probeId: POINTER_PROBE,
          response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
          continuityState: validStep.continuityState,
        },
        { scope: { userId: "user-1", workspaceId: "ws-2" }, secret: TEST_SECRET },
      ),
    ).toThrow(Stack408ValidationError);

    // Token signed with another strong secret is rejected.
    expect(() =>
      evaluateStack408Submission(
        {
          probeId: POINTER_PROBE,
          response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
          continuityState: validStep.continuityState,
        },
        { scope: TEST_SCOPE, secret: OTHER_STRONG_SECRET },
      ),
    ).toThrow(Stack408ValidationError);
  });
});
