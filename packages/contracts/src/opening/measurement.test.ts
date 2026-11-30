import { describe, expect, it } from "vitest";
import {
  measurementActionInputSchema, measurementExportSchema, measurementNextInputSchema,
  measurementOverviewSchema, measurementPredictionSchema,
  measurementReportSchema, measurementStartInputSchema, pilotDelayedTransferEvidenceSchema,
} from "./measurement";

const trialId = "10000000-0000-4000-8000-000000000001";
describe("measurement trust boundaries", () => {
  it("accepts answers and observed external help without allowing client grading", () => {
    expect(measurementActionInputSchema.parse({ action: "answer", clientKey: "answer-01", answer: " b " }).action).toBe("answer");
    expect(measurementActionInputSchema.parse({ action: "help", clientKey: "external-01", kind: "external" }).action).toBe("help");
    for (const injected of [{ correct: true }, { firstAttempt: true }, { answeredAt: "2026-10-16T00:00:00Z" }, { probability: 1 }]) {
      expect(measurementActionInputSchema.safeParse({ action: "answer", clientKey: "answer-01", answer: "b", ...injected }).success).toBe(false);
    }
  });
  it("does not let the client choose a held-out item or bypass its due time", () => {
    expect(measurementNextInputSchema.parse({ trialId, clientKey: "next-0001" }).trialId).toBe(trialId);
    expect(measurementNextInputSchema.safeParse({ trialId, clientKey: "next-0001", itemId: "held-out", now: "2030-01-01" }).success).toBe(false);
    expect(measurementStartInputSchema.safeParse({ courseId: trialId, unitId: "custom-unreviewed", clientKey: "start-001" }).success).toBe(false);
  });
  it("requires a reason to withdraw a fact and preserves explicit null outcomes", () => {
    expect(measurementActionInputSchema.safeParse({ action: "retract", clientKey: "retract-1", reason: " " }).success).toBe(false);
    expect(measurementActionInputSchema.parse({ action: "retract", clientKey: "retract-1", reason: "误点，无法代表实际答案" }).action).toBe("retract");
  });
  it("rejects unusable predictor output at the persistence/HTTP boundary", () => {
    const prediction = { modelId: "bkt", modelVersion: "1", probability: 0.5, predictedAt: "2026-10-16T00:00:00.000Z", evidenceAttemptIds: [] };
    expect(measurementPredictionSchema.parse(prediction).probability).toBe(0.5);
    for (const probability of [Number.NaN, Number.POSITIVE_INFINITY, -0.1, 1.1]) {
      expect(measurementPredictionSchema.safeParse({ ...prediction, probability }).success).toBe(false);
    }
    expect(measurementPredictionSchema.safeParse({ ...prediction, evidenceAttemptIds: ["unknown"] }).success).toBe(false);
  });
});

describe("pilot measurement contracts", () => {
  const report = {
    conclusion: "insufficient_evidence", presented: 0, answered: 0, pending: 0, skipped: 0,
    eligible: 0, excluded: {}, models: [], byPhase: [], bySkill: [],
    pairedBrierDifference: null, pairedLogLossDifference: null,
  };
  const pilot = {
    conclusion: "insufficient_delayed_evidence",
    clustering: {
      status: "insufficient_clusters", students: 1, observations: 2,
      icc: null, designEffect: null, effectiveSampleSize: null,
    },
    crossover: { status: "insufficient_evidence", estimate: null, carryoverPValue: null },
    delayedTransfer: { status: "insufficient_delayed_evidence", margin: null, interval: null },
    monitoring: {
      status: "display_only", reason: "insufficient_information", informationFraction: null,
      obrienFleming: null, mixture: null, primaryMethod: null,
    },
  };

  it("reads legacy reports and preserves structured refusal states in new reports", () => {
    expect(measurementReportSchema.parse(report)).toEqual(report);
    expect(measurementReportSchema.parse({ ...report, pilot }).pilot).toEqual(pilot);
    const overview = { trial: null, attempts: [], nextDueAt: null, report };
    expect(measurementOverviewSchema.parse({ ...overview, report: { ...report, pilot } }).report.pilot).toEqual(pilot);
    const exported = { ...overview, format: "aistudy-measurement-v1", exportedAt: "2026-10-16T00:00:00.000Z", limitations: [] };
    expect(measurementExportSchema.parse(exported).report).toEqual(report);
    const withPilot = measurementExportSchema.safeParse({ ...exported, report: { ...report, pilot } });
    expect(withPilot.success).toBe(false);
    if (!withPilot.success) {
      expect(withPilot.error.issues).toContainEqual(expect.objectContaining({
        code: "unrecognized_keys", keys: ["pilot"], path: ["report"],
      }));
    }
  });

  it("rejects a fake ICC or adjudication under refusal, and nonfinite output", () => {
    for (const invalidPilot of [
      { ...pilot, clustering: { ...pilot.clustering, icc: 0.5 } },
      { ...pilot, monitoring: { ...pilot.monitoring, reason: "below_minimum_information",
        informationFraction: 0.2, mixture: { logEValue: 4, confidenceSequence: { lower: 1, upper: 2 }, direction: "positive" } } },
      { ...pilot, crossover: { status: "crossover_estimated", carryoverPValue: 0.8, estimate: Infinity } },
    ]) {
      expect(measurementReportSchema.safeParse({ ...report, pilot: invalidPilot }).success).toBe(false);
    }
  });

  it("requires the same preregistered, unaided, unseen, hard delayed endpoint and an ordered finite interval", () => {
    const preregistration = { endpointId: "delayed-hard", noAi: true, delayed: true, unseen: true, hard: true, margin: 0.1 };
    const interval = { endpointId: "delayed-hard", lower: -0.1, upper: 0.3 };
    expect(pilotDelayedTransferEvidenceSchema.safeParse({ preregistration, interval }).success).toBe(true);
    for (const invalid of [{ noAi: false }, { delayed: false }, { unseen: false }, { hard: false }, { margin: 0 }]) {
      expect(pilotDelayedTransferEvidenceSchema.safeParse({ preregistration: { ...preregistration, ...invalid }, interval }).success).toBe(false);
    }
    for (const invalid of [{ endpointId: "alternate" }, { lower: 0.4 }, { upper: Infinity }]) {
      expect(pilotDelayedTransferEvidenceSchema.safeParse({ preregistration, interval: { ...interval, ...invalid } }).success).toBe(false);
    }
  });
});
