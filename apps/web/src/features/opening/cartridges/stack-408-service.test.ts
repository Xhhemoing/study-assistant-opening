import { describe, expect, it } from "vitest";
import {
  STACK_408_CARTRIDGE_ID,
  STACK_408_CARTRIDGE_VERSION,
  STACK_408_MASTERY_NOTICE,
  Stack408ValidationError,
  evaluateStack408Submission,
  getStack408WorkbenchPayload,
} from "./stack-408-service";

const TRACE_PROBE = "stack-408-probe-1";
const POINTER_PROBE = "stack-408-probe-2";
const FEASIBILITY_PROBE = "stack-408-probe-3";

describe("stack-408-service", () => {
  it("returns manifest, requirements, initial summary, and strictly sanitized probes without leaking answers", () => {
    const payload = getStack408WorkbenchPayload();
    expect(payload.manifest).toMatchObject({
      id: STACK_408_CARTRIDGE_ID,
      version: STACK_408_CARTRIDGE_VERSION,
      level: "L4_EVIDENCE",
    });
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
      t0,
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
    expect(correct.summary).toMatchObject({
      completedSteps: 1,
      totalSteps: 3,
      nextRequirementKey: "408.ds.stack.pointer-convention",
    });

    const fifo = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["1", "2", "3", "UNDERFLOW"], finalTop: -1 } },
      t0,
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
      t0,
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
      t0,
    );
    expect(unclassified.evaluation).toMatchObject({
      outcome: "incorrect",
      diagnosis: "unclassified",
      matchedHypothesisId: null,
      misconceptionLabel: null,
    });
  });

  it("evaluates feasibility probes including correct and all competing misconceptions", () => {
    const t0 = new Date("2026-11-28T10:00:00.000Z");

    const correct = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: 2 } },
      t0,
    );
    expect(correct.evaluation).toMatchObject({
      outcome: "correct",
      diagnosis: "correct_model",
      matchedHypothesisId: null,
    });

    const bypass = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "feasible", firstViolationIndex: null } },
      t0,
    );
    expect(bypass.evaluation).toMatchObject({
      outcome: "incorrect",
      diagnosis: "misconception",
      matchedHypothesisId: "H_BYPASS_LIFO_ORDER",
      misconceptionLabel: "绕过 LIFO",
    });
    // Full POST response (including continuityState) must never leak domain probe IDs or "invalid".
    expect(JSON.stringify(bypass)).not.toContain("catalan-invalid");
    expect(JSON.stringify(bypass)).not.toContain("invalid");
    expect(bypass.continuityState).toContain(FEASIBILITY_PROBE);

    const fifo = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: 0 } },
      t0,
    );
    expect(fifo.evaluation.matchedHypothesisId).toBe("H_FIFO_QUEUE_CONFUSION");

    const offByOne = evaluateStack408Submission(
      { probeId: FEASIBILITY_PROBE, response: { verdict: "infeasible", firstViolationIndex: 1 } },
      t0,
    );
    expect(offByOne.evaluation.matchedHypothesisId).toBe("H_TOP_POINTER_OFF_BY_ONE");
  });

  it("reduces checkpoint summary across priorAttempts and serialized continuityState", () => {
    const step1 = evaluateStack408Submission(
      { probeId: TRACE_PROBE, response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 } },
      new Date("2026-11-28T10:00:00.000Z"),
    );
    expect(step1.summary.completedSteps).toBe(1);

    const step2 = evaluateStack408Submission(
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        priorAttempts: [
          { probeId: TRACE_PROBE, outcome: "correct", occurredAt: step1.evaluatedAt },
        ],
      },
      new Date("2026-11-28T10:01:00.000Z"),
    );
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
      new Date("2026-11-28T10:02:00.000Z"),
    );
    expect(step3.summary).toMatchObject({
      completedSteps: 3,
      totalSteps: 3,
      nextRequirementKey: null,
      nextRequirementLabel: null,
    });
    expect(step3.summary.headline).toContain("3/3");

    // Repeated round-trips using continuityState keep serialized history compacted per probe.
    let stateToken = step3.continuityState;
    for (let i = 0; i < 15; i += 1) {
      const next = evaluateStack408Submission(
        {
          probeId: TRACE_PROBE,
          response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
          continuityState: stateToken,
        },
        new Date(Date.parse("2026-11-28T10:03:00.000Z") + i * 1000),
      );
      stateToken = next.continuityState;
      expect(stateToken.length).toBeLessThan(2000);
      expect(JSON.parse(stateToken).probeHistory).toHaveLength(3);
      expect(next.summary.completedSteps).toBe(3);
    }

    // Out-of-order priorAttempts must keep the greatest timestamp (domain rule), not the last array item.
    const outOfOrder = evaluateStack408Submission(
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        priorAttempts: [
          { probeId: TRACE_PROBE, outcome: "correct", occurredAt: "2026-11-28T10:02:00.000Z" },
          { probeId: TRACE_PROBE, outcome: "incorrect", occurredAt: "2026-11-28T10:01:00.000Z" },
        ],
      },
      new Date("2026-11-28T10:03:00.000Z"),
    );
    expect(outOfOrder.summary.completedSteps).toBe(2);
    const reusedOutOfOrder = evaluateStack408Submission(
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: outOfOrder.continuityState,
      },
      new Date("2026-11-28T10:04:00.000Z"),
    );
    expect(reusedOutOfOrder.summary.completedSteps).toBe(3);

    // Oversized fractional-second timestamps in priorAttempts are canonicalized to 24-char UTC ISO.
    const hugeFraction = `2026-11-28T10:00:00.${"0".repeat(35_000)}Z`;
    const canonicalized = evaluateStack408Submission(
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        priorAttempts: [{ probeId: TRACE_PROBE, outcome: "correct", occurredAt: hugeFraction }],
      },
      new Date("2026-11-28T10:01:00.000Z"),
    );
    expect(canonicalized.continuityState.length).toBeLessThan(2000);
    const replayedCanonical = evaluateStack408Submission(
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: canonicalized.continuityState,
      },
      new Date("2026-11-28T10:02:00.000Z"),
    );
    expect(replayedCanonical.summary.completedSteps).toBe(3);

    // Upper-bound 4-digit ISO timestamp clamps cleanly and reuses .999Z without overflowing to year 10000.
    const nearMax = evaluateStack408Submission(
      {
        probeId: POINTER_PROBE,
        response: { outputs: ["OVERFLOW", "9"], finalTop: 1 },
        priorAttempts: [{ probeId: TRACE_PROBE, outcome: "correct", occurredAt: "9999-12-31T23:59:59.998Z" }],
      },
      new Date("2026-11-28T10:00:00.000Z"),
    );
    expect(nearMax.evaluatedAt).toBe("9999-12-31T23:59:59.999Z");
    const atMax = evaluateStack408Submission(
      {
        probeId: FEASIBILITY_PROBE,
        response: { verdict: "infeasible", firstViolationIndex: 2 },
        continuityState: nearMax.continuityState,
      },
      new Date("2026-11-28T10:01:00.000Z"),
    );
    expect(atMax.evaluatedAt).toBe("9999-12-31T23:59:59.999Z");
    expect(atMax.summary.completedSteps).toBe(3);
  });

  it("rejects unknown probes, malformed payloads, invalid tokens, and forged continuity state", () => {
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
      {
        probeId: TRACE_PROBE,
        response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
        priorAttempts: [{ probeId: "unknown.probe", outcome: "correct", occurredAt: "2026-11-28T10:00:00.000Z" }],
      },
      {
        probeId: TRACE_PROBE,
        response: { outputs: ["2", "3", "1", "UNDERFLOW"], finalTop: -1 },
        continuityState: "{\"schemaVersion\":999}",
      },
    ];

    for (const input of badInputs) {
      expect(() => evaluateStack408Submission(input)).toThrow(Stack408ValidationError);
    }
  });
});
