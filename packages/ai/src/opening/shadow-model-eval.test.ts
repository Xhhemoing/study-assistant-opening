import { execFile } from "node:child_process";
import {
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEMO_BANNER,
  ShadowModelEvalError,
  computeAuroc,
  computeBrierScore,
  computeEce,
  computeLogLoss,
  createDemoShadowDataset,
  evaluateShadowModels,
  exactTwoSidedSignPValue,
  formatShadowModelEvalMarkdown,
  parseShadowPredictionRows,
  runShadowModelEvalCli,
  studentTCritical95,
  writeOutputFileSafely,
} from "../../../../scripts/qa/shadow-model-eval.mjs";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

async function makeTempDir(prefix = "shadow-model-eval-test-") {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function captureIo() {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout: {
        write(chunk: string) {
          stdout += chunk;
          return true;
        },
      },
      stderr: {
        write(chunk: string) {
          stderr += chunk;
          return true;
        },
      },
    },
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

function runCliSubprocess(args: string[]) {
  const entry = fileURLToPath(
    new URL("../../../../scripts/qa/shadow-model-eval.mjs", import.meta.url),
  );
  return new Promise<{ code: number | string | undefined; stdout: string; stderr: string }>(
    (resolve) => {
      execFile(
        process.execPath,
        [entry, ...args],
        { encoding: "utf8", timeout: 8_000 },
        (error, stdout, stderr) => {
          resolve({ code: error ? error.code : 0, stdout, stderr });
        },
      );
    },
  );
}

type SyntheticLearnerSpec = {
  learnerId: string;
  attempts: Array<{
    outcome: 0 | 1;
    baseline: number;
    candidate: number;
  }>;
};

function buildPairedRows(learners: SyntheticLearnerSpec[], candidateName = "classical-bkt") {
  const rows: Array<{
    learnerId: string;
    outcome: 0 | 1;
    predictions: Record<string, number>;
  }> = [];
  for (const learner of learners) {
    for (const attempt of learner.attempts) {
      rows.push({
        learnerId: learner.learnerId,
        outcome: attempt.outcome,
        predictions: {
          "rules-baseline": attempt.baseline,
          [candidateName]: attempt.candidate,
        },
      });
    }
  }
  return rows;
}

describe("shadow-model-eval statistical primitives", () => {
  it("computes exact Brier score and handles empty and boolean inputs", () => {
    expect(computeBrierScore([], [])).toBeNull();
    expect(computeBrierScore([0, 1], [0, 1])).toBe(0);
    expect(computeBrierScore([1, 0], [0, 1])).toBe(1);
    // ((0.8 - 1)^2 + (0.3 - 0)^2 + (0.6 - 1)^2 + (0.1 - 0)^2) / 4 = (0.04 + 0.09 + 0.16 + 0.01) / 4 = 0.075
    expect(computeBrierScore([0.8, 0.3, 0.6, 0.1], [true, false, 1, 0])).toBeCloseTo(0.075, 12);
  });

  it("computes exact binary Log-Loss with 1e-12 probability clamping", () => {
    expect(computeLogLoss([], [])).toBeNull();
    const expected = (-Math.log(0.8) - Math.log(1 - 0.2)) / 2;
    expect(computeLogLoss([0.8, 0.2], [1, 0])).toBeCloseTo(expected, 12);

    // Extreme 0 and 1 predictions clamp to [1e-12, 1 - 1e-12] instead of producing Infinity/NaN.
    const clampedWorst = computeLogLoss([0, 1], [1, 0]);
    expect(clampedWorst).not.toBeNull();
    expect(Number.isFinite(clampedWorst)).toBe(true);
    expect(clampedWorst).toBeCloseTo(-Math.log(1e-12), 10);
  });

  it("computes exact 10-bin Expected Calibration Error including bin boundaries", () => {
    expect(computeEce([], [])).toBeNull();
    // Bin 0 [0, 0.1): p=0.0, y=0 -> |0 - 0| = 0
    // Bin 1 [0.1, 0.2): p=0.1, y=0 -> |0 - 0.1| = 0.1
    // Bin 9 [0.9, 1.0]: p=0.9 (y=1) & p=1.0 (y=0) -> avgConf=0.95, avgAcc=0.5 -> weight 2/4 * 0.45 = 0.225
    // Total ECE = (0 + 0.1 + |1 - 1.9|) / 4 = (0.1 + 0.9) / 4 = 0.25
    expect(computeEce([0.0, 0.1, 0.9, 1.0], [0, 0, 1, 0])).toBeCloseTo(0.25, 12);

    // Perfectly calibrated across two bins
    expect(computeEce([0.25, 0.25, 0.25, 0.25], [1, 0, 0, 0])).toBeCloseTo(0, 12);
  });

  it("computes exact Mann-Whitney AUROC with ties and returns null for single-class outcomes", () => {
    expect(computeAuroc([], [])).toBeNull();
    expect(computeAuroc([0.2, 0.8], [0, 0])).toBeNull();
    expect(computeAuroc([0.2, 0.8], [1, 1])).toBeNull();
    expect(computeAuroc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1])).toBeCloseTo(1.0, 12);
    expect(computeAuroc([0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1])).toBeCloseTo(0.0, 12);
    expect(computeAuroc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1])).toBeCloseTo(0.5, 12);
    // Partial tie: [(0.1,0), (0.4,1), (0.4,0), (0.8,1)] -> pos ranks 2.5 + 4 = 6.5 -> U = 3.5 -> 3.5 / 4 = 0.875
    expect(computeAuroc([0.1, 0.4, 0.4, 0.8], [0, 1, 0, 1])).toBeCloseTo(0.875, 12);
  });

  it("returns exact two-sided 95% Student-t critical values for df=1..30 and Cornish-Fisher for df>=31", () => {
    expect(studentTCritical95(1)).toBeCloseTo(12.7062047, 6);
    expect(studentTCritical95(2)).toBeCloseTo(4.3026527, 6);
    expect(studentTCritical95(9)).toBeCloseTo(2.2621572, 6);
    expect(studentTCritical95(10)).toBeCloseTo(2.2281389, 6);
    expect(studentTCritical95(30)).toBeCloseTo(2.0422725, 6);
    expect(studentTCritical95(31)).toBeCloseTo(2.0395134, 6);
    expect(studentTCritical95(60)).toBeCloseTo(2.0002978, 6);
    expect(studentTCritical95(120)).toBeCloseTo(1.9799304, 6);

    expect(() => studentTCritical95(0)).toThrow(ShadowModelEvalError);
    expect(() => studentTCritical95(2.5)).toThrow(ShadowModelEvalError);
  });

  it("computes exact two-sided binomial sign-test p-values without overflow", () => {
    expect(exactTwoSidedSignPValue(0, 0)).toBeNull();
    expect(exactTwoSidedSignPValue(10, 0)).toBeCloseTo(2 / 1024, 12);
    expect(exactTwoSidedSignPValue(0, 10)).toBeCloseTo(2 / 1024, 12);
    expect(exactTwoSidedSignPValue(9, 1)).toBeCloseTo(22 / 1024, 12);
    expect(exactTwoSidedSignPValue(5, 5)).toBe(1);
    expect(exactTwoSidedSignPValue(8, 2)).toBeCloseTo(exactTwoSidedSignPValue(2, 8) ?? -1, 12);

    // Large n must not overflow 2^n.
    const largeP = exactTwoSidedSignPValue(550, 450);
    expect(largeP).not.toBeNull();
    expect(Number.isFinite(largeP)).toBe(true);
    expect(largeP!).toBeGreaterThan(0);
    expect(largeP!).toBeLessThan(0.01);
  });
});

describe("eligibility accounting, learner thresholds, and zero PII leakage", () => {
  it("excludes assisted, ineligible, missing-baseline rows and under-min-attempt learners while never emitting raw learnerId", () => {
    const secretLearnerPrefix = "pii-secret-learner-alice-9999@example.com#";
    const rows: Array<{
      learnerId: string;
      outcome: 0 | 1;
      eligible?: boolean;
      assisted?: boolean;
      predictions: Record<string, number>;
    }> = [];

    // 4 qualified learners with 3 attempts each (candidate beats baseline clearly).
    for (let i = 0; i < 4; i += 1) {
      const learnerId = `${secretLearnerPrefix}qualified-${i}`;
      for (let a = 0; a < 3; a += 1) {
        const outcome: 0 | 1 = a % 2 === 0 ? 1 : 0;
        rows.push({
          learnerId,
          outcome,
          predictions: {
            "rules-baseline": outcome === 1 ? 0.5 : 0.5,
            "classical-bkt": outcome === 1 ? 0.85 : 0.15,
          },
        });
      }
    }

    // 1 under-min-attempts learner with only 2 attempts (< minAttemptsPerLearner=3).
    for (let a = 0; a < 2; a += 1) {
      rows.push({
        learnerId: `${secretLearnerPrefix}short-learner`,
        outcome: 1,
        predictions: {
          "rules-baseline": 0.5,
          "classical-bkt": 0.05, // terrible prediction that must NOT pollute qualified metrics
        },
      });
    }

    // 2 assisted rows (must be excluded even with eligible: true)
    rows.push({
      learnerId: `${secretLearnerPrefix}assisted-1`,
      outcome: 1,
      eligible: true,
      assisted: true,
      predictions: { "rules-baseline": 0.5, "classical-bkt": 0.01 },
    });
    rows.push({
      learnerId: `${secretLearnerPrefix}assisted-2`,
      outcome: 0,
      eligible: false,
      assisted: true,
      predictions: { "rules-baseline": 0.5, "classical-bkt": 0.99 },
    });

    // 1 ineligible independent row
    rows.push({
      learnerId: `${secretLearnerPrefix}ineligible-1`,
      outcome: 1,
      eligible: false,
      assisted: false,
      predictions: { "rules-baseline": 0.5, "classical-bkt": 0.01 },
    });

    // 1 eligible independent row missing baseline prediction
    rows.push({
      learnerId: `${secretLearnerPrefix}missing-base`,
      outcome: 1,
      eligible: true,
      assisted: false,
      predictions: { "classical-bkt": 0.9 },
    });

    const report = evaluateShadowModels(rows, {
      minLearners: 4,
      minAttemptsPerLearner: 3,
    });

    expect(report.accounting).toEqual({
      totalRows: 18,
      eligibleIndependentRows: 14,
      excludedAssistedRows: 2,
      excludedIneligibleRows: 1,
      excludedMissingBaselineRows: 1,
      excludedDuplicateAttemptRows: 0,
      distinctEligibleLearners: 5,
    });

    expect(report.candidates).toHaveLength(1);
    const bkt = report.candidates[0]!;
    expect(bkt.pairedLearnerCount).toBe(4);
    expect(bkt.pairedAttemptCount).toBe(12);
    expect(bkt.excludedUnderMinAttemptsLearners).toBe(1);
    expect(bkt.verdict).toBe("CANDIDATE_SUPERIOR");
    expect(bkt.promotionAllowed).toBe(true);

    // Zero raw learnerId PII leakage in both JSON and Markdown.
    const jsonText = JSON.stringify(report);
    const mdText = formatShadowModelEvalMarkdown(report);
    expect(jsonText).not.toContain(secretLearnerPrefix);
    expect(mdText).not.toContain(secretLearnerPrefix);
    expect(jsonText).not.toContain("alice-9999");
    expect(mdText).not.toContain("alice-9999");
  });

  it("treats float-noise ties within 1e-12 as exact ties rather than wins or losses", () => {
    const learners: SyntheticLearnerSpec[] = [];
    for (let i = 0; i < 4; i += 1) {
      learners.push({
        learnerId: `tie-learner-${i}`,
        attempts: [
          { outcome: 1, baseline: 0.3, candidate: 0.1 + 0.2 }, // 0.30000000000000004
          { outcome: 0, baseline: 0.7, candidate: 0.7 },
        ],
      });
    }
    const report = evaluateShadowModels(buildPairedRows(learners), {
      minLearners: 4,
      minAttemptsPerLearner: 2,
    });
    const cand = report.candidates[0]!;
    expect(cand.learnersTiedCount).toBe(4);
    expect(cand.learnersImprovedCount).toBe(0);
    expect(cand.learnersWorsenedCount).toBe(0);
    expect(cand.signTestPValue).toBeNull();
    expect(cand.verdict).toBe("INCONCLUSIVE");
    expect(cand.inconclusiveReasons).toContain("brier_ci_includes_threshold");
  });
});

describe("D9 verdict gate rules", () => {
  it("emits CANDIDATE_SUPERIOR with promotionAllowed=true for real input and false for demo mode", () => {
    const learners: SyntheticLearnerSpec[] = [];
    for (let i = 0; i < 10; i += 1) {
      const jitter = (i % 3) * 0.01;
      learners.push({
        learnerId: `sup-${i}`,
        attempts: [
          { outcome: 1, baseline: 0.5, candidate: 0.85 - jitter },
          { outcome: 0, baseline: 0.5, candidate: 0.15 + jitter },
          { outcome: 1, baseline: 0.55, candidate: 0.88 - jitter },
          { outcome: 0, baseline: 0.45, candidate: 0.12 + jitter },
          { outcome: 1, baseline: 0.5, candidate: 0.82 - jitter },
        ],
      });
    }
    const rows = buildPairedRows(learners);

    const realReport = evaluateShadowModels(rows, { demo: false });
    expect(realReport.candidates[0]?.verdict).toBe("CANDIDATE_SUPERIOR");
    expect(realReport.candidates[0]?.promotionAllowed).toBe(true);
    expect(realReport.candidates[0]?.inconclusiveReasons).toEqual([]);
    expect(realReport.summary.promotableModels).toEqual(["classical-bkt"]);

    const demoReport = evaluateShadowModels(rows, { demo: true });
    expect(demoReport.candidates[0]?.verdict).toBe("CANDIDATE_SUPERIOR");
    expect(demoReport.candidates[0]?.promotionAllowed).toBe(false);
    expect(demoReport.summary.promotableModels).toEqual([]);

    // Raising minBrierImprovement above achieved upper CI forces INCONCLUSIVE.
    const strictReport = evaluateShadowModels(rows, { minBrierImprovement: 0.3 });
    expect(strictReport.candidates[0]?.verdict).toBe("INCONCLUSIVE");
    expect(strictReport.candidates[0]?.inconclusiveReasons).toContain(
      "brier_ci_includes_threshold",
    );
    expect(strictReport.candidates[0]?.promotionAllowed).toBe(false);
  });

  it("emits BASELINE_SUPERIOR when candidate Brier 95% CI lower bound is strictly positive", () => {
    const learners: SyntheticLearnerSpec[] = [];
    for (let i = 0; i < 10; i += 1) {
      const jitter = (i % 3) * 0.01;
      learners.push({
        learnerId: `worse-${i}`,
        attempts: [
          { outcome: 1, baseline: 0.85 - jitter, candidate: 0.45 },
          { outcome: 0, baseline: 0.15 + jitter, candidate: 0.55 },
          { outcome: 1, baseline: 0.82 - jitter, candidate: 0.42 },
          { outcome: 0, baseline: 0.18 + jitter, candidate: 0.58 },
          { outcome: 1, baseline: 0.8 - jitter, candidate: 0.4 },
        ],
      });
    }
    const report = evaluateShadowModels(buildPairedRows(learners, "epistemic-belief"));
    const cand = report.candidates[0]!;
    expect(cand.verdict).toBe("BASELINE_SUPERIOR");
    expect(cand.promotionAllowed).toBe(false);
    expect(cand.brierDelta.ci95Low).toBeGreaterThan(0);
    expect(cand.inconclusiveReasons).toEqual([]);
  });

  it("emits INCONCLUSIVE when paired learners are below minLearners or df < 1", () => {
    // 5 learners < default minLearners=10
    const fiveLearners: SyntheticLearnerSpec[] = [];
    for (let i = 0; i < 5; i += 1) {
      fiveLearners.push({
        learnerId: `few-${i}`,
        attempts: [
          { outcome: 1, baseline: 0.5, candidate: 0.9 },
          { outcome: 0, baseline: 0.5, candidate: 0.1 },
          { outcome: 1, baseline: 0.5, candidate: 0.9 },
          { outcome: 0, baseline: 0.5, candidate: 0.1 },
          { outcome: 1, baseline: 0.5, candidate: 0.9 },
        ],
      });
    }
    const lowNReport = evaluateShadowModels(buildPairedRows(fiveLearners));
    expect(lowNReport.candidates[0]?.verdict).toBe("INCONCLUSIVE");
    expect(lowNReport.candidates[0]?.inconclusiveReasons).toEqual([
      "insufficient_paired_learners",
    ]);
    expect(lowNReport.candidates[0]?.promotionAllowed).toBe(false);

    // 1 learner -> n < 2 -> sd/cohensDz/ci95Low/ci95High are all null
    const singleLearnerReport = evaluateShadowModels(
      buildPairedRows([fiveLearners[0]!]),
      { minLearners: 2, minAttemptsPerLearner: 5 },
    );
    const singleCand = singleLearnerReport.candidates[0]!;
    expect(singleCand.verdict).toBe("INCONCLUSIVE");
    expect(singleCand.brierDelta.sd).toBeNull();
    expect(singleCand.brierDelta.cohensDz).toBeNull();
    expect(singleCand.brierDelta.ci95Low).toBeNull();
    expect(singleCand.brierDelta.ci95High).toBeNull();
    expect(singleCand.inconclusiveReasons).toContain("insufficient_paired_learners");
    expect(singleCand.inconclusiveReasons).toContain("insufficient_variance_or_df");
  });

  it("blocks promotion with logloss_regression_guard when Brier improves but extreme error regresses Log-Loss", () => {
    // Candidate beats baseline on Brier across all 10 learners, but includes one p=0.0 on y=1
    // which adds -ln(1e-12) (~27.63) to Log-Loss while only adding 1.0 to Brier.
    const learners: SyntheticLearnerSpec[] = [];
    for (let i = 0; i < 10; i += 1) {
      const jitter = (i % 3) * 0.005;
      learners.push({
        learnerId: `ll-guard-${i}`,
        attempts: [
          { outcome: 1, baseline: 0.45, candidate: 0.98 - jitter },
          { outcome: 0, baseline: 0.55, candidate: 0.02 + jitter },
          { outcome: 1, baseline: 0.45, candidate: 0.98 - jitter },
          { outcome: 0, baseline: 0.55, candidate: 0.02 + jitter },
          { outcome: 1, baseline: 0.45, candidate: 0.98 - jitter },
          { outcome: 0, baseline: 0.55, candidate: 0.02 + jitter },
          { outcome: 1, baseline: 0.45, candidate: 0.98 - jitter },
          { outcome: 0, baseline: 0.55, candidate: 0.02 + jitter },
          // One extreme overconfident miss: baseline p=0.30 (Brier 0.49, LL 1.20), candidate p=0.0 (Brier 1.0, LL 27.63)
          { outcome: 1, baseline: 0.3, candidate: 0.0 },
        ],
      });
    }
    const report = evaluateShadowModels(buildPairedRows(learners));
    const cand = report.candidates[0]!;
    expect(cand.brierDelta.ci95High).toBeLessThan(0);
    expect(cand.logLossDelta.ci95High).toBeGreaterThan(0);
    expect(cand.verdict).toBe("INCONCLUSIVE");
    expect(cand.inconclusiveReasons).toEqual(["logloss_regression_guard"]);
    expect(cand.promotionAllowed).toBe(false);
  });
});

describe("demo dataset determinism and CLI rendering", () => {
  it("produces deterministic demo dataset and expected verdicts with promotion blocked", () => {
    const first = createDemoShadowDataset();
    const second = createDemoShadowDataset();
    expect(first).toEqual(second);
    expect(first).toHaveLength(126);

    const report = evaluateShadowModels(first, { demo: true });
    expect(report.demo).toBe(true);
    expect(report.demoBanner).toBe(DEMO_BANNER);
    expect(report.accounting).toEqual({
      totalRows: 126,
      eligibleIndependentRows: 120,
      excludedAssistedRows: 4,
      excludedIneligibleRows: 2,
      excludedMissingBaselineRows: 0,
      excludedDuplicateAttemptRows: 0,
      distinctEligibleLearners: 12,
    });

    const byModel = new Map(report.candidates.map((c) => [c.modelId, c]));
    expect(byModel.get("classical-bkt")?.verdict).toBe("CANDIDATE_SUPERIOR");
    expect(byModel.get("classical-bkt")?.promotionAllowed).toBe(false);
    expect(byModel.get("pfa")?.verdict).toBe("INCONCLUSIVE");
    expect(byModel.get("pfa")?.promotionAllowed).toBe(false);
    expect(byModel.get("epistemic-belief")?.verdict).toBe("BASELINE_SUPERIOR");
    expect(byModel.get("epistemic-belief")?.promotionAllowed).toBe(false);
    expect(report.summary.promotableModels).toEqual([]);

    const markdown = formatShadowModelEvalMarkdown(report);
    expect(markdown).toContain(DEMO_BANNER);
    expect(markdown).toContain("`classical-bkt`");
    expect(markdown).toContain("`pfa`");
    expect(markdown).toContain("`epistemic-belief`");
    expect(markdown).not.toContain("demo-learner-01");
  });

  it("runs CLI via subprocess for --help, --demo (json/markdown), and --input NDJSON", async () => {
    const helpRes = await runCliSubprocess(["--help"]);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toContain("--min-learners");
    expect(helpRes.stdout).toContain("--demo");

    const demoJsonRes = await runCliSubprocess(["--demo", "--format", "json"]);
    expect(demoJsonRes.code).toBe(0);
    const parsed = JSON.parse(demoJsonRes.stdout);
    expect(parsed.demo).toBe(true);
    expect(parsed.demoBanner).toBe(DEMO_BANNER);
    expect(parsed.summary.promotableModels).toEqual([]);

    const demoMdRes = await runCliSubprocess(["--demo", "--format", "markdown"]);
    expect(demoMdRes.code).toBe(0);
    expect(demoMdRes.stdout).toContain(DEMO_BANNER);

    // NDJSON input via CLI
    const dir = await makeTempDir();
    const ndjsonPath = join(dir, "rows.ndjson");
    const demoRows = createDemoShadowDataset();
    await writeFile(
      ndjsonPath,
      `${demoRows.map((row) => JSON.stringify(row)).join("\n")}\n`,
      "utf8",
    );
    const fileRes = await runCliSubprocess(["--input", ndjsonPath, "--format", "json"]);
    expect(fileRes.code).toBe(0);
    const fileReport = JSON.parse(fileRes.stdout);
    expect(fileReport.demo).toBe(false);
    expect(fileReport.demoBanner).toBeNull();
    expect(fileReport.summary.promotableModels).toEqual(["classical-bkt"]);
  });
});

describe("fail-closed validation", () => {
  it("rejects out-of-range or non-finite probabilities, invalid outcomes, and forbidden model keys", () => {
    expect(() =>
      evaluateShadowModels([
        { learnerId: "u1", outcome: 1, predictions: { "rules-baseline": -0.01 } },
      ]),
    ).toThrow(ShadowModelEvalError);

    expect(() =>
      evaluateShadowModels([
        { learnerId: "u1", outcome: 1, predictions: { "rules-baseline": 1.01 } },
      ]),
    ).toThrow(ShadowModelEvalError);

    expect(() =>
      evaluateShadowModels([
        { learnerId: "u1", outcome: 1, predictions: { "rules-baseline": Number.NaN } },
      ]),
    ).toThrow(ShadowModelEvalError);

    expect(() =>
      evaluateShadowModels([
        { learnerId: "u1", outcome: 1, predictions: { "rules-baseline": Number.POSITIVE_INFINITY } },
      ]),
    ).toThrow(ShadowModelEvalError);

    expect(() =>
      evaluateShadowModels([
        { learnerId: "u1", outcome: 2 as unknown as 1, predictions: { "rules-baseline": 0.5 } },
      ]),
    ).toThrow(ShadowModelEvalError);

    // Forbidden __proto__ key parsed from raw JSON
    expect(() =>
      parseShadowPredictionRows(
        '[{"learnerId":"u1","outcome":1,"predictions":{"rules-baseline":0.5,"__proto__":0.7}}]',
      ),
    ).toThrow(/FORBIDDEN_MODEL_ID|forbidden model ID/i);

    expect(() =>
      parseShadowPredictionRows(
        '[{"learnerId":"u1","outcome":1,"predictions":{"rules-baseline":0.5,"constructor":0.7}}]',
      ),
    ).toThrow(/forbidden model ID/i);

    expect(() =>
      parseShadowPredictionRows(
        '[{"learnerId":"u1","outcome":1,"predictions":{"rules-baseline":0.5,"prototype":0.7}}]',
      ),
    ).toThrow(/forbidden model ID/i);

    expect(() =>
      parseShadowPredictionRows(
        '[{"learnerId":"u1","outcome":1,"predictions":{"":0.5}}]',
      ),
    ).toThrow(ShadowModelEvalError);
  });

  it("fails closed on malformed JSON, malformed NDJSON, empty input, and invalid CLI flags", async () => {
    expect(() => parseShadowPredictionRows("")).toThrow(ShadowModelEvalError);
    expect(() => parseShadowPredictionRows("[{bad json")).toThrow(ShadowModelEvalError);
    expect(() =>
      parseShadowPredictionRows('{"learnerId":"u1","outcome":1,"predictions":{}}\n{not-json}'),
    ).toThrow(ShadowModelEvalError);

    const badFlagSets = [
      [], // missing --input and --demo
      ["--demo", "--input", "foo.json"], // mutually exclusive
      ["--demo", "--min-learners", "1"],
      ["--demo", "--min-learners", "2.5"],
      ["--demo", "--min-attempts-per-learner", "0"],
      ["--demo", "--min-brier-improvement", "-0.01"],
      ["--demo", "--min-brier-improvement", "NaN"],
      ["--demo", "--format", "yaml"],
      ["--demo", "--unknown-flag"],
    ];

    for (const args of badFlagSets) {
      const cap = captureIo();
      const code = await runShadowModelEvalCli(args, cap.io);
      expect(code).toBe(1);
      expect(cap.getStderr().length).toBeGreaterThan(0);
    }
  });
});

describe("safe atomic file output", () => {
  it("refuses overwriting without --force and atomically overwrites with --force leaving no temp files", async () => {
    const dir = await makeTempDir();
    const outPath = join(dir, "report.md");

    await writeOutputFileSafely(outPath, "initial-content\n", { force: false });
    expect(await readFile(outPath, "utf8")).toBe("initial-content\n");

    await expect(
      writeOutputFileSafely(outPath, "second-content\n", { force: false }),
    ).rejects.toMatchObject({
      name: "ShadowModelEvalError",
      code: "OUTPUT_EXISTS",
    });
    expect(await readFile(outPath, "utf8")).toBe("initial-content\n");

    await writeOutputFileSafely(outPath, "overwritten-content\n", { force: true });
    expect(await readFile(outPath, "utf8")).toBe("overwritten-content\n");

    const entries = await readdir(dir);
    expect(entries).toEqual(["report.md"]);
  });

  it("refuses overwriting --input directly or via a hard link even with --force", async () => {
    const dir = await makeTempDir();
    const inputPath = join(dir, "input.json");
    const hardlinkPath = join(dir, "input-hardlink.json");
    const original = `${JSON.stringify(createDemoShadowDataset())}\n`;
    await writeFile(inputPath, original, "utf8");
    await link(inputPath, hardlinkPath);

    // Direct overwrite attempt via CLI
    const directCap = captureIo();
    const directCode = await runShadowModelEvalCli(
      ["--input", inputPath, "--output", inputPath, "--force"],
      directCap.io,
    );
    expect(directCode).toBe(1);
    expect(directCap.getStderr()).toContain("PROTECTED_INPUT_PATH");
    expect(await readFile(inputPath, "utf8")).toBe(original);

    // Hard-link overwrite attempt via CLI
    const hardlinkCap = captureIo();
    const hardlinkCode = await runShadowModelEvalCli(
      ["--input", inputPath, "--output", hardlinkPath, "--force"],
      hardlinkCap.io,
    );
    expect(hardlinkCode).toBe(1);
    expect(hardlinkCap.getStderr()).toContain("PROTECTED_INPUT_PATH");
    expect(await readFile(inputPath, "utf8")).toBe(original);
  });

  it("refuses writing to a symbolic link output path even with --force", async () => {
    const dir = await makeTempDir();
    const realTarget = join(dir, "real-target.md");
    const linkPath = join(dir, "link-output.md");
    await writeFile(realTarget, "do-not-touch\n", "utf8");

    let symlinkCreated = false;
    try {
      await symlink(realTarget, linkPath, "file");
      symlinkCreated = true;
    } catch (error) {
      // Non-privileged Windows environments without Developer Mode may disallow file symlinks (EPERM).
      if (
        !(
          process.platform === "win32" &&
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "EPERM"
        )
      ) {
        throw error;
      }
    }

    if (symlinkCreated) {
      await expect(
        writeOutputFileSafely(linkPath, "new-content\n", { force: true }),
      ).rejects.toMatchObject({
        name: "ShadowModelEvalError",
        code: "SYMLINK_OUTPUT",
      });
      expect(await readFile(realTarget, "utf8")).toBe("do-not-touch\n");
    }

    // Directory symlink/junction pointing to input dir must also be blocked from overwriting input.
    const realDir = join(dir, "real-dir");
    const aliasDir = join(dir, "alias-dir");
    await mkdir(realDir, { recursive: true });
    const inputInRealDir = join(realDir, "data.json");
    const payload = `${JSON.stringify(createDemoShadowDataset())}\n`;
    await writeFile(inputInRealDir, payload, "utf8");
    await symlink(realDir, aliasDir, process.platform === "win32" ? "junction" : "dir");

    await expect(
      writeOutputFileSafely(join(aliasDir, "data.json"), "overwrite\n", {
        force: true,
        inputPath: inputInRealDir,
      }),
    ).rejects.toMatchObject({
      name: "ShadowModelEvalError",
      code: "PROTECTED_INPUT_PATH",
    });
    expect(await readFile(inputInRealDir, "utf8")).toBe(payload);
  });

  it("compares unrounded CI bounds for D9 verdicts and guards zero-variance float noise", () => {
    // 1. Brier improvement of ~0.10000048 against minBrierImprovement = 0.10000041 must pass
    // even though both round to 0.100000 at 6 decimals.
    // y=1, base=0.5 (Brier=0.25), cand=1-sqrt(0.25-0.10000048)=0.61270228718 -> Brier delta=-0.10000048.
    const exactCandP = 1 - Math.sqrt(0.25 - 0.10000048);
    const fineThresholdRows: Array<{
      learnerId: string;
      attemptId: string;
      outcome: number;
      predictions: Record<string, number>;
    }> = [];
    for (let l = 0; l < 10; l += 1) {
      for (let a = 0; a < 5; a += 1) {
        fineThresholdRows.push({
          learnerId: `fine-learner-${l}`,
          attemptId: `att-${a}`,
          outcome: 1,
          predictions: {
            "rules-baseline": 0.5,
            "fine-candidate": exactCandP,
          },
        });
      }
    }
    const fineReport = evaluateShadowModels(fineThresholdRows, {
      minLearners: 10,
      minAttemptsPerLearner: 5,
      minBrierImprovement: 0.10000041,
    });
    const fineCand = fineReport.candidates[0]!;
    expect(fineCand.verdict).toBe("CANDIDATE_SUPERIOR");
    expect(fineCand.promotionAllowed).toBe(true);
    // Identical learner deltas have zero variance -> sd = 0, cohensDz = null (no 1e15 float blowup)
    expect(fineCand.brierDelta.sd).toBe(0);
    expect(fineCand.brierDelta.cohensDz).toBeNull();

    // 2. Tiny positive Log-Loss regression (+1e-7) that rounds to 0 at 6 decimals must still
    // trigger logloss_regression_guard and block promotion.
    // Construct paired binary outcomes per learner where Brier improves slightly but Log-Loss
    // worsens by ~1e-7 (e.g., base=[0.5,0.5] vs cand=[0.6,0.4] on [1,1] would worsen LogLoss;
    // tune a small perturbation so Brier delta < 0 and LogLoss delta ~ +1e-7).
    const logLossGuardRows: Array<{
      learnerId: string;
      attemptId: string;
      outcome: number;
      predictions: Record<string, number>;
    }> = [];
    // On two y=1 attempts: base=(0.4, 0.4) -> mean Brier=0.36, mean LogLoss=-ln(0.4)=0.916290731874
    // cand=(0.75, 0.21333332) -> mean Brier=(0.0625 + 0.61884446)/2=0.34067223 (<0.36, better!),
    // mean LogLoss=(-ln(0.75)-ln(0.21333332))/2 = 0.916290763... (~ +3.1e-8 > 0, worse!).
    for (let l = 0; l < 10; l += 1) {
      logLossGuardRows.push(
        {
          learnerId: `ll-learner-${l}`,
          attemptId: "a-1",
          outcome: 1,
          predictions: { "rules-baseline": 0.4, "tiny-ll-regress": 0.75 },
        },
        {
          learnerId: `ll-learner-${l}`,
          attemptId: "a-2",
          outcome: 1,
          predictions: { "rules-baseline": 0.4, "tiny-ll-regress": 0.21333332 },
        },
      );
    }
    const llReport = evaluateShadowModels(logLossGuardRows, {
      minLearners: 10,
      minAttemptsPerLearner: 2,
    });
    const llCand = llReport.candidates[0]!;
    expect(llCand.brierDelta.mean).toBeLessThan(0);
    expect(llCand.logLossDelta.ci95High).toBe(0); // rounds to 0 at 6 decimals
    expect(llCand.verdict).toBe("INCONCLUSIVE");
    expect(llCand.inconclusiveReasons).toContain("logloss_regression_guard");
    expect(llCand.promotionAllowed).toBe(false);
  });

  it("deduplicates identical attemptIds per learner and rejects conflicting duplicate attempts", () => {
    // Repeating 10 learners' single attemptId 5 times must NOT satisfy minAttemptsPerLearner=5.
    const dupRows: Array<{
      learnerId: string;
      attemptId: string;
      outcome: number;
      predictions: Record<string, number>;
    }> = [];
    for (let l = 0; l < 10; l += 1) {
      for (let repeat = 0; repeat < 5; repeat += 1) {
        dupRows.push({
          learnerId: `secret-dup-learner-${l}`,
          attemptId: "single-attempt-01",
          outcome: 1,
          predictions: {
            "rules-baseline": 0.4,
            "classical-bkt": 0.9,
          },
        });
      }
    }

    const dupReport = evaluateShadowModels(dupRows, {
      minLearners: 10,
      minAttemptsPerLearner: 5,
    });
    expect(dupReport.accounting.totalRows).toBe(50);
    expect(dupReport.accounting.excludedDuplicateAttemptRows).toBe(40);
    expect(dupReport.accounting.eligibleIndependentRows).toBe(10);
    expect(dupReport.candidates[0]?.pairedLearnerCount).toBe(0);
    expect(dupReport.candidates[0]?.excludedUnderMinAttemptsLearners).toBe(10);
    expect(dupReport.candidates[0]?.verdict).toBe("INCONCLUSIVE");
    expect(dupReport.candidates[0]?.promotionAllowed).toBe(false);

    // Conflicting duplicate attemptId must fail closed without leaking learnerId.
    const conflictingRows = [
      {
        learnerId: "secret-conflict-learner-99",
        attemptId: "att-conflict",
        outcome: 1,
        predictions: { "rules-baseline": 0.4, "classical-bkt": 0.9 },
      },
      {
        learnerId: "secret-conflict-learner-99",
        attemptId: "att-conflict",
        outcome: 0,
        predictions: { "rules-baseline": 0.4, "classical-bkt": 0.9 },
      },
    ];
    let caught: unknown;
    try {
      evaluateShadowModels(conflictingRows);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: "ShadowModelEvalError",
      code: "DUPLICATE_ATTEMPT_CONFLICT",
    });
    expect((caught as Error).message).not.toContain("secret-conflict-learner-99");

    // Distinct (learnerId, attemptId) pairs containing NUL bytes must never collide.
    const nulRows = [
      {
        learnerId: "a\u0000b",
        attemptId: "c",
        outcome: 1,
        predictions: { "rules-baseline": 0.4, "classical-bkt": 0.9 },
      },
      {
        learnerId: "a",
        attemptId: "b\u0000c",
        outcome: 0,
        predictions: { "rules-baseline": 0.6, "classical-bkt": 0.1 },
      },
    ];
    const nulReport = evaluateShadowModels(nulRows, { minLearners: 2, minAttemptsPerLearner: 1 });
    expect(nulReport.accounting.totalRows).toBe(2);
    expect(nulReport.accounting.excludedDuplicateAttemptRows).toBe(0);
    expect(nulReport.accounting.eligibleIndependentRows).toBe(2);
    expect(nulReport.candidates[0]?.pairedLearnerCount).toBe(2);
    expect(nulReport.candidates[0]?.pairedAttemptCount).toBe(2);
  });
});
