import { execFile } from "node:child_process";
import { link, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  M6ValidationError,
  SMALL_SAMPLE_CAVEAT,
  SYNTHETIC_DEMO_WATERMARK,
  createDemoM6Dataset,
  evaluateM6Crossover,
  formatM6MarkdownReport,
} from "../../../../scripts/qa/m6-crossover-report.mjs";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

function runCli(args: string[]) {
  const entry = fileURLToPath(
    new URL("../../../../scripts/qa/m6-crossover-report.mjs", import.meta.url),
  );
  return new Promise<{ code: number | string | undefined; stdout: string; stderr: string }>(
    (resolve) => {
      execFile(
        process.execPath,
        [entry, ...args],
        { encoding: "utf8", timeout: 10_000 },
        (error, stdout, stderr) => {
          resolve({ code: error ? error.code : 0, stdout, stderr });
        },
      );
    },
  );
}

function makeCond(
  unitId: string,
  effectiveStudyMinutes: number,
  effectiveTestMinutes: number,
  outcomes: Array<
    | "unaided_correct"
    | "unaided_wrong"
    | "assisted"
    | "ungradable"
    | "missing"
    | { outcome: string; confidence?: string | null }
  >,
) {
  return {
    unitId,
    effectiveStudyMinutes,
    effectiveTestMinutes,
    items: outcomes.map((entry) =>
      typeof entry === "string" ? { outcome: entry } : entry,
    ),
  };
}

describe("M6 crossover efficacy evaluation", () => {
  it("computes paired accuracy deltas, both distinct time-normalized metrics, and Cohen's dz accurately", () => {
    const dataset = {
      studyId: "m6-calculus-pilot",
      domain: "calculus",
      participants: [
        {
          participantId: "L01",
          sequence: "aistudy_first",
          droppedOut: false,
          conditions: {
            // 3/4 = 0.75; study=60m (1h) => 3.0 correct/studyHr; test=30m (0.5h) => 1.5 acc/testHr
            aistudy: makeCond("calc-u1", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
            ]),
            // 2/4 = 0.50; study=120m (2h) => 1.0 correct/studyHr; test=60m (1h) => 0.5 acc/testHr
            baseline: makeCond("calc-u2", 120, 60, [
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
              "unaided_wrong",
            ]),
          },
        },
        {
          participantId: "L02",
          sequence: "baseline_first",
          droppedOut: false,
          conditions: {
            // 4/4 = 1.00; study=60m (1h) => 4.0 correct/studyHr; test=30m (0.5h) => 2.0 acc/testHr
            aistudy: makeCond("calc-u2", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
            ]),
            // 2/4 = 0.50; study=60m (1h) => 2.0 correct/studyHr; test=30m (0.5h) => 1.0 acc/testHr
            baseline: makeCond("calc-u1", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
              "unaided_wrong",
            ]),
          },
        },
        {
          participantId: "L03",
          sequence: "aistudy_first",
          droppedOut: false,
          conditions: {
            // 2/4 = 0.50; study=30m (0.5h) => 4.0 correct/studyHr; test=0m => null acc/testHr
            aistudy: makeCond("calc-u1", 30, 0, [
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
              "unaided_wrong",
            ]),
            // 3/4 = 0.75; study=60m (1h) => 3.0 correct/studyHr; test=30m (0.5h) => 1.5 acc/testHr
            baseline: makeCond("calc-u2", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
            ]),
          },
        },
      ],
    };

    const report = evaluateM6Crossover(dataset);
    expect(report.delayedWindowDays).toBe(7);
    expect(report.paired.pairedN).toBe(3);

    // Accuracy deltas: L01 = +0.25, L02 = +0.50, L03 = -0.25
    // Mean = 0.50 / 3 = 1/6, Median = 0.25
    // Sample variance = ((0.25 - 1/6)^2 + (0.5 - 1/6)^2 + (-0.25 - 1/6)^2) / 2
    //                 = (1/144 + 16/144 + 25/144) / 2 = 42/288 = 7/48
    const expectedMeanAcc = 1 / 6;
    const expectedSdAcc = Math.sqrt(7 / 48);
    expect(report.paired.unaidedAccuracyDelta.mean).toBeCloseTo(expectedMeanAcc, 10);
    expect(report.paired.unaidedAccuracyDelta.median).toBeCloseTo(0.25, 10);
    expect(report.paired.unaidedAccuracyDelta.sd).toBeCloseTo(expectedSdAcc, 10);
    expect(report.paired.unaidedAccuracyDelta.cohensDz).toBeCloseTo(
      expectedMeanAcc / expectedSdAcc,
      10,
    );
    const expectedHalfWidth = 4.302653 * (expectedSdAcc / Math.sqrt(3));
    expect(report.paired.unaidedAccuracyDelta.ci95?.lower).toBeCloseTo(expectedMeanAcc - expectedHalfWidth, 6);
    expect(report.paired.unaidedAccuracyDelta.ci95?.upper).toBeCloseTo(expectedMeanAcc + expectedHalfWidth, 6);

    // Distinct time-normalized metrics check for L01:
    const l01 = report.participants[0]!;
    expect(l01.conditions.aistudy?.unaidedCorrectPerStudyHour).toBeCloseTo(3.0, 10);
    expect(l01.conditions.aistudy?.unaidedAccuracyPerTestHour).toBeCloseTo(1.5, 10);
    expect(l01.conditions.baseline?.unaidedCorrectPerStudyHour).toBeCloseTo(1.0, 10);
    expect(l01.conditions.baseline?.unaidedAccuracyPerTestHour).toBeCloseTo(0.5, 10);

    // L03 has effectiveTestMinutes === 0 in aistudy -> unaidedAccuracyPerTestHour must be null,
    // while unaidedCorrectPerStudyHour remains valid (4.0)
    const l03 = report.participants[2]!;
    expect(l03.conditions.aistudy?.unaidedAccuracy).toBe(0.5);
    expect(l03.conditions.aistudy?.unaidedCorrectPerStudyHour).toBe(4);
    expect(l03.conditions.aistudy?.unaidedAccuracyPerTestHour).toBeNull();

    // unaidedCorrectPerStudyHour deltas: L01 = +2, L02 = +2, L03 = +1 => mean = 5/3, median = 2
    expect(report.paired.unaidedCorrectPerStudyHourDelta.pairedN).toBe(3);
    expect(report.paired.unaidedCorrectPerStudyHourDelta.mean).toBeCloseTo(5 / 3, 10);
    expect(report.paired.unaidedCorrectPerStudyHourDelta.median).toBe(2);

    // unaidedAccuracyPerTestHour deltas only paired across L01 (+1.0) and L02 (+1.0) because L03 is null
    // Constant deltas => sd = 0 => cohensDz = null
    expect(report.paired.unaidedAccuracyPerTestHourDelta.pairedN).toBe(2);
    expect(report.paired.unaidedAccuracyPerTestHourDelta.mean).toBeCloseTo(1.0, 10);
    expect(report.paired.unaidedAccuracyPerTestHourDelta.median).toBeCloseTo(1.0, 10);
    expect(report.paired.unaidedAccuracyPerTestHourDelta.sd).toBe(0);
    expect(report.paired.unaidedAccuracyPerTestHourDelta.cohensDz).toBeNull();
  });

  it("returns null Cohen's dz when pairedN < 2 or when floating-point constant deltas have zero variance", () => {
    const singlePair = evaluateM6Crossover({
      studyId: "single-pair",
      domain: "ielts",
      participants: [
        {
          participantId: "P1",
          sequence: "aistudy_first",
          droppedOut: false,
          conditions: {
            aistudy: makeCond("u1", 60, 20, ["unaided_correct", "unaided_wrong"]),
            baseline: makeCond("u2", 60, 20, ["unaided_wrong", "unaided_wrong"]),
          },
        },
      ],
    });
    expect(singlePair.paired.pairedN).toBe(1);
    expect(singlePair.paired.unaidedAccuracyDelta.mean).toBe(0.5);
    expect(singlePair.paired.unaidedAccuracyDelta.sd).toBeNull();
    expect(singlePair.paired.unaidedAccuracyDelta.cohensDz).toBeNull();
    expect(singlePair.paired.unaidedAccuracyDelta.ci95).toBeNull();

    // 0.8 - 0.6 and 0.7 - 0.5 differ by ~1.11e-16 in IEEE-754; sd must collapse to 0 and dz to null
    const constantFloatDelta = evaluateM6Crossover({
      studyId: "const-float-delta",
      domain: "408",
      participants: [
        {
          participantId: "P1",
          sequence: "aistudy_first",
          droppedOut: false,
          conditions: {
            aistudy: makeCond("u1", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
            ]), // 0.8
            baseline: makeCond("u2", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
              "unaided_wrong",
            ]), // 0.6
          },
        },
        {
          participantId: "P2",
          sequence: "baseline_first",
          droppedOut: false,
          conditions: {
            aistudy: makeCond("u2", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
              "unaided_wrong",
              "unaided_wrong",
            ]), // 0.7
            baseline: makeCond("u1", 60, 30, [
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_correct",
              "unaided_wrong",
              "unaided_wrong",
              "unaided_wrong",
              "unaided_wrong",
              "unaided_wrong",
            ]), // 0.5
          },
        },
      ],
    });
    expect(constantFloatDelta.paired.unaidedAccuracyDelta.sd).toBe(0);
    expect(constantFloatDelta.paired.unaidedAccuracyDelta.cohensDz).toBeNull();
  });

  it("never treats ungradable, missing, or assisted as 0 (wrong) and returns null for zero gradable denominator", () => {
    const report = evaluateM6Crossover({
      studyId: "denominator-integrity",
      domain: "408",
      participants: [
        {
          participantId: "P1",
          sequence: "aistudy_first",
          droppedOut: false,
          conditions: {
            // 1 unaided_correct, 1 unaided_wrong, plus assisted + ungradable + missing
            // Denominator MUST be 2 (accuracy = 0.5), NOT 5
            aistudy: makeCond("u1", 60, 30, [
              "unaided_correct",
              "unaided_wrong",
              "assisted",
              "ungradable",
              "missing",
            ]),
            // Zero gradable unaided items -> MUST yield null, NOT 0 or NaN
            baseline: makeCond("u2", 60, 30, ["assisted", "ungradable", "missing"]),
          },
        },
      ],
    });

    const p1 = report.participants[0]!;
    expect(p1.completedBoth).toBe(true);
    expect(p1.pairedEligible).toBe(false);
    expect(report.paired.pairedN).toBe(0);

    expect(p1.conditions.aistudy?.counts).toEqual({
      totalScheduledItems: 5,
      unaidedCorrect: 1,
      unaidedWrong: 1,
      unaidedGradable: 2,
      assisted: 1,
      ungradable: 1,
      missing: 1,
    });
    expect(p1.conditions.aistudy?.unaidedAccuracy).toBe(0.5);

    expect(p1.conditions.baseline?.counts).toEqual({
      totalScheduledItems: 3,
      unaidedCorrect: 0,
      unaidedWrong: 0,
      unaidedGradable: 0,
      assisted: 1,
      ungradable: 1,
      missing: 1,
    });
    expect(p1.conditions.baseline?.unaidedAccuracy).toBeNull();
    expect(p1.conditions.baseline?.unaidedCorrectPerStudyHour).toBeNull();
    expect(p1.conditions.baseline?.unaidedAccuracyPerTestHour).toBeNull();

    expect(report.conditions.baseline.pooledUnaidedAccuracy).toBeNull();
    expect(report.conditions.baseline.meanParticipantUnaidedAccuracy).toBeNull();
    expect(report.conditions.baseline.meanUnaidedCorrectPerStudyHour).toBeNull();
    expect(report.conditions.baseline.meanUnaidedAccuracyPerTestHour).toBeNull();
    expect(report.paired.unaidedAccuracyDelta.mean).toBeNull();
  });

  it("preserves dropped-out participants in funnel denominators and condition item buckets without hiding them", () => {
    const report = evaluateM6Crossover({
      studyId: "dropout-transparency",
      domain: "408",
      participants: [
        {
          participantId: "P1",
          sequence: "aistudy_first",
          droppedOut: false,
          conditions: {
            aistudy: makeCond("u1", 60, 20, ["unaided_correct", "unaided_correct"]),
            baseline: makeCond("u2", 60, 20, ["unaided_correct", "unaided_wrong"]),
          },
        },
        {
          participantId: "P2-DROP-PARTIAL",
          sequence: "baseline_first",
          droppedOut: true,
          conditions: {
            baseline: makeCond("u1", 45, 15, ["unaided_wrong", "missing"]),
          },
        },
        {
          participantId: "P3-DROP-NONE",
          sequence: "aistudy_first",
          droppedOut: true,
          conditions: {},
        },
      ],
    });

    expect(report.funnel.enrolledCount).toBe(3);
    expect(report.funnel.completedBothCount).toBe(1);
    expect(report.funnel.droppedOutCount).toBe(2);
    expect(report.funnel.sequenceBalance).toEqual({
      aistudy_first: 2,
      baseline_first: 1,
      completedBoth: {
        aistudy_first: 1,
        baseline_first: 0,
      },
      isBalanced: false,
    });
    expect(report.paired.pairedN).toBe(1);

    // Partial dropout P2's baseline items MUST remain visible in baseline condition buckets
    expect(report.conditions.baseline.participantCount).toBe(2);
    expect(report.conditions.baseline.counts).toEqual({
      totalScheduledItems: 4,
      unaidedCorrect: 1,
      unaidedWrong: 2,
      unaidedGradable: 3,
      assisted: 0,
      ungradable: 0,
      missing: 1,
    });
    expect(report.participants.map((p) => p.participantId)).toEqual([
      "P1",
      "P2-DROP-PARTIAL",
      "P3-DROP-NONE",
    ]);
  });

  it("computes Overconfidence Trap Metric (R8) strictly over unaidedGradable high-confidence items", () => {
    const report = evaluateM6Crossover({
      studyId: "r8-overconfidence",
      domain: "408",
      participants: [
        {
          participantId: "P1",
          sequence: "aistudy_first",
          droppedOut: false,
          conditions: {
            aistudy: makeCond("u1", 60, 20, [
              { outcome: "unaided_correct", confidence: "high" },
              { outcome: "unaided_correct", confidence: "high" },
              { outcome: "unaided_wrong", confidence: "high" },
              // Non-gradable / assisted high-confidence items MUST be excluded from denominator
              { outcome: "ungradable", confidence: "high" },
              { outcome: "missing", confidence: "high" },
              { outcome: "assisted", confidence: "high" },
              { outcome: "unaided_wrong", confidence: "low" },
            ]),
            // Zero high-confidence gradable items -> rate must be null
            baseline: makeCond("u2", 60, 20, [
              { outcome: "unaided_correct", confidence: "medium" },
              { outcome: "unaided_wrong", confidence: "low" },
              { outcome: "ungradable", confidence: "high" },
            ]),
          },
        },
      ],
    });

    expect(report.conditions.aistudy.overconfidence).toEqual({
      highConfidenceWrong: 1,
      highConfidenceTotal: 3,
      highConfidenceWrongRate: 1 / 3,
    });
    expect(report.conditions.baseline.overconfidence).toEqual({
      highConfidenceWrong: 0,
      highConfidenceTotal: 0,
      highConfidenceWrongRate: null,
    });
  });

  it("includes exact small-sample caveat when pairedN < 20 and omits it when pairedN >= 20", () => {
    const makePair = (idx: number) => ({
      participantId: `P${String(idx).padStart(2, "0")}`,
      sequence: idx % 2 === 0 ? "aistudy_first" : "baseline_first",
      droppedOut: false,
      conditions: {
        aistudy: makeCond("u1", 60, 20, ["unaided_correct", "unaided_correct"]),
        baseline: makeCond("u2", 60, 20, ["unaided_correct", "unaided_wrong"]),
      },
    });

    const smallReport = evaluateM6Crossover({
      studyId: "small-n-19",
      domain: "408",
      participants: Array.from({ length: 19 }, (_, idx) => makePair(idx)),
    });
    expect(smallReport.paired.pairedN).toBe(19);
    expect(smallReport.paired.isSmallSample).toBe(true);
    expect(smallReport.paired.smallSampleCaveat).toBe(SMALL_SAMPLE_CAVEAT);
    expect(formatM6MarkdownReport(smallReport)).toContain(SMALL_SAMPLE_CAVEAT);

    const largeReport = evaluateM6Crossover({
      studyId: "large-n-20",
      domain: "408",
      participants: Array.from({ length: 20 }, (_, idx) => makePair(idx)),
    });
    expect(largeReport.paired.pairedN).toBe(20);
    expect(largeReport.paired.isSmallSample).toBe(false);
    expect(largeReport.paired.smallSampleCaveat).toBeNull();
    expect(formatM6MarkdownReport(largeReport)).not.toContain(SMALL_SAMPLE_CAVEAT);
  });

  it("fails closed on malformed schemas, duplicate IDs, bad enums, and invalid durations", () => {
    const invalidCases: Array<[string, unknown]> = [
      ["non-object root", []],
      ["missing studyId", { domain: "408", participants: [] }],
      ["non-positive delayedWindowDays", { studyId: "s", domain: "408", delayedWindowDays: 0, participants: [] }],
      [
        "duplicate participantId",
        {
          studyId: "s",
          domain: "408",
          participants: [
            { participantId: "P1", sequence: "aistudy_first", droppedOut: false, conditions: {} },
            { participantId: "P1", sequence: "baseline_first", droppedOut: false, conditions: {} },
          ],
        },
      ],
      [
        "invalid sequence",
        {
          studyId: "s",
          domain: "408",
          participants: [
            { participantId: "P1", sequence: "random", droppedOut: false, conditions: {} },
          ],
        },
      ],
      [
        "non-boolean droppedOut",
        {
          studyId: "s",
          domain: "408",
          participants: [
            { participantId: "P1", sequence: "aistudy_first", droppedOut: "no", conditions: {} },
          ],
        },
      ],
      [
        "unknown condition key",
        {
          studyId: "s",
          domain: "408",
          participants: [
            {
              participantId: "P1",
              sequence: "aistudy_first",
              droppedOut: false,
              conditions: { chatgpt: makeCond("u1", 60, 20, ["unaided_correct"]) },
            },
          ],
        },
      ],
      [
        "zero effectiveStudyMinutes on completed condition",
        {
          studyId: "s",
          domain: "408",
          participants: [
            {
              participantId: "P1",
              sequence: "aistudy_first",
              droppedOut: false,
              conditions: { aistudy: makeCond("u1", 0, 20, ["unaided_correct"]) },
            },
          ],
        },
      ],
      [
        "negative effectiveTestMinutes",
        {
          studyId: "s",
          domain: "408",
          participants: [
            {
              participantId: "P1",
              sequence: "aistudy_first",
              droppedOut: false,
              conditions: { aistudy: makeCond("u1", 30, -5, ["unaided_correct"]) },
            },
          ],
        },
      ],
      [
        "invalid item outcome",
        {
          studyId: "s",
          domain: "408",
          participants: [
            {
              participantId: "P1",
              sequence: "aistudy_first",
              droppedOut: false,
              conditions: { aistudy: makeCond("u1", 30, 10, [{ outcome: "correct" }]) },
            },
          ],
        },
      ],
      [
        "invalid confidence value",
        {
          studyId: "s",
          domain: "408",
          participants: [
            {
              participantId: "P1",
              sequence: "aistudy_first",
              droppedOut: false,
              conditions: {
                aistudy: makeCond("u1", 30, 10, [
                  { outcome: "unaided_correct", confidence: "very_high" },
                ]),
              },
            },
          ],
        },
      ],
    ];

    for (const [label, payload] of invalidCases) {
      expect(() => evaluateM6Crossover(payload), `Expected rejection for: ${label}`).toThrow(
        M6ValidationError,
      );
    }
  });

  it("produces watermarked, deterministic Markdown and JSON reports from --demo and --input CLI modes", async () => {
    const demoDataset = createDemoM6Dataset();
    const demoReport = evaluateM6Crossover(demoDataset);

    expect(demoReport.isSynthetic).toBe(true);
    expect(demoReport.watermark).toBe(SYNTHETIC_DEMO_WATERMARK);
    expect(demoReport.domain).toBe("408");
    expect(demoReport.funnel.enrolledCount).toBe(12);
    expect(demoReport.funnel.completedBothCount).toBe(10);
    expect(demoReport.funnel.droppedOutCount).toBe(2);
    expect(demoReport.conditions.aistudy.omittedConditionParticipantCount).toBe(1);
    expect(demoReport.conditions.aistudy.scheduledItemsDenominatorComplete).toBe(false);
    expect(demoReport.conditions.baseline.omittedConditionParticipantCount).toBe(1);
    expect(demoReport.conditions.baseline.scheduledItemsDenominatorComplete).toBe(false);
    expect(demoReport.funnel.sequenceBalance.aistudy_first).toBe(6);
    expect(demoReport.funnel.sequenceBalance.baseline_first).toBe(6);
    expect(demoReport.funnel.sequenceBalance.isBalanced).toBe(true);
    expect(demoReport.paired.pairedN).toBe(10);
    expect(demoReport.paired.smallSampleCaveat).toBe(SMALL_SAMPLE_CAVEAT);

    const markdown = formatM6MarkdownReport(demoReport);
    expect(markdown).toContain(SYNTHETIC_DEMO_WATERMARK);
    expect(markdown).toContain(SMALL_SAMPLE_CAVEAT);
    expect(markdown).toContain("95% CI (Paired t)");
    expect(markdown).toContain("UNKNOWN UNRECORDED-ARM DENOMINATOR");
    expect(markdown).toContain("unaidedCorrectPerStudyHour");
    expect(markdown).toContain("unaidedAccuracyPerTestHour");
    expect(markdown).toContain("Overconfidence Trap Metric (R8)");

    const [mdCli, jsonCli] = await Promise.all([
      runCli(["--demo", "--format", "markdown"]),
      runCli(["--demo", "--format", "json"]),
    ]);
    expect(mdCli.code).toBe(0);
    expect(mdCli.stdout).toContain(SYNTHETIC_DEMO_WATERMARK);
    expect(mdCli.stdout).toContain(SMALL_SAMPLE_CAVEAT);

    expect(jsonCli.code).toBe(0);
    const parsedJson = JSON.parse(jsonCli.stdout);
    expect(parsedJson.watermark).toBe(SYNTHETIC_DEMO_WATERMARK);
    expect(parsedJson.funnel.enrolledCount).toBe(12);
    expect(parsedJson.paired.pairedN).toBe(10);

    // Verify --input + --output flow and fail-closed on malformed JSON file
    const dir = await mkdtemp(join(tmpdir(), "m6-crossover-test-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const inputPath = join(dir, "study.json");
    const outputPath = join(dir, "report.md");
    await writeFile(inputPath, JSON.stringify(demoDataset), "utf8");

    const fileRun = await runCli(["--input", inputPath, "--format", "markdown", "--output", outputPath]);
    expect(fileRun.code).toBe(0);
    const written = await readFile(outputPath, "utf8");
    expect(written).toBe(markdown);

    const badPath = join(dir, "bad.json");
    await writeFile(badPath, JSON.stringify({ studyId: "bad", domain: "408", participants: "nope" }), "utf8");
    const badRun = await runCli(["--input", badPath]);
    expect(badRun.code).toBe(1);
    expect(badRun.stderr).toContain("INVALID_SCHEMA");

    // Hard-linked output pointing to the same underlying input file must be rejected
    const hardLinkPath = join(dir, "study-hardlink.json");
    await link(inputPath, hardLinkPath);
    const hardLinkRun = await runCli(["--input", inputPath, "--format", "json", "--output", hardLinkPath]);
    expect(hardLinkRun.code).toBe(1);
    expect(hardLinkRun.stderr).toContain("INVALID_OUTPUT");
    expect(JSON.parse(await readFile(inputPath, "utf8"))).toEqual(demoDataset);
  });
});
