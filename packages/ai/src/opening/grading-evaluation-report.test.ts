import { link, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  gradingEvaluationDatasetSchema,
  type GradingEvaluationDataset,
  type GradingEvaluationRun,
} from "@aistudy/contracts";
import { evaluateGradingRun } from "./grading-evaluation";
import {
  assessR1CandidateReadiness,
  createD7GoldCalibrationTemplate,
  formatGradingEvaluationMarkdown,
} from "./grading-evaluation-report";
import { runStudyGradingEvalCli } from "../../../../scripts/study-grading-eval";
import { makePlan } from "../../../../scripts/d7-io";

const baseInput = {
  question: "求 f(x)=x² 的导数。",
  answer: "x",
  referenceText: "f'(x)=2x",
  imageEvidenceRef: null,
};

function makeHumanReview(outcome: "correct" | "incorrect" | "unverified") {
  return {
    status: "human_reviewed" as const,
    reviewerId: "unit-test-reviewer",
    reviewedAt: "2026-12-05T12:00:00.000Z",
    outcome,
    rationale: "Synthetic unit test review label.",
  };
}

function makeCase(
  id: string,
  expected: "correct" | "incorrect" | "unverified",
  overrides?: Partial<GradingEvaluationDataset["cases"][number]>,
): GradingEvaluationDataset["cases"][number] {
  return {
    id,
    version: "1",
    group: "step_error",
    modality: "text",
    input: baseInput,
    candidateOutcome: expected,
    candidateRationale: "Synthetic candidate rationale.",
    review: makeHumanReview(expected),
    ...overrides,
  };
}

function makePrediction(
  caseId: string,
  outcome: "correct" | "incorrect" | "unverified",
  input = baseInput,
): GradingEvaluationRun["results"][number] {
  return {
    caseId,
    caseVersion: "1",
    input,
    rawOutput: JSON.stringify({
      outcome,
      confidence: 0.95,
      questionMatch: true,
      feedback: "Synthetic feedback",
      criteria: [{ label: "Criterion", verdict: outcome, feedback: "Synthetic detail" }],
    }),
  };
}

function makeRun(
  results: GradingEvaluationRun["results"],
  overrides?: Partial<GradingEvaluationRun>,
): GradingEvaluationRun {
  return {
    datasetId: "d7-test-dataset",
    datasetVersion: "1",
    modelLabel: "test-model-v1",
    completedAt: "2026-12-05T13:00:00.000Z",
    provenance: "test_fixture",
    sourceCommit: "abc1234",
    instructionVersion: "instr-v1",
    rubricVersion: "rubric-v1",
    protocolVersion: "grading-evaluation-v1",
    promptDigest: "sha256:0123456789abcdef",
    results,
    ...overrides,
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "aistudy-d7-eval-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("createD7GoldCalibrationTemplate", () => {
  it("builds a schema-valid starter dataset with 10 text + 4 photo pending cases", () => {
    const template = createD7GoldCalibrationTemplate();
    const parsed = gradingEvaluationDatasetSchema.parse(template);
    expect(parsed).toEqual(template);

    const textCases = template.cases.filter(item => item.modality === "text");
    const photoCases = template.cases.filter(item => item.modality === "photo");
    expect(textCases).toHaveLength(10);
    expect(photoCases).toHaveLength(4);
    expect(template.cases).toHaveLength(14);

    // Every case must be pending — zero fabricated truth labels.
    for (const item of template.cases) {
      expect(item.review).toEqual({ status: "pending" });
    }
    for (const item of textCases) {
      expect(item.input.imageEvidenceRef).toBeNull();
    }
    for (const item of photoCases) {
      expect(item.input.imageEvidenceRef).toBeTruthy();
      expect(item.input.imageEvidenceRef).toContain("REPLACE_WITH_");
    }

    // Domain coverage check: Calculus, CS 408, IELTS writing criteria.
    const textIds = textCases.map(item => item.id).join(" ");
    expect(textIds).toContain("calculus");
    expect(textIds).toContain("cs408");
    expect(textIds).toContain("ielts");

    // Evaluating pending template produces zero denominators and uncalibrated flags.
    const report = evaluateGradingRun(
      template,
      makeRun([], { datasetId: template.datasetId, datasetVersion: template.datasetVersion }),
    );
    expect(report.summary.verified).toBe(0);
    expect(report.summary.humanReviewed).toBe(0);
    expect(report.summary.programVerified).toBe(0);
    expect(report.calibrated).toBe(false);
    expect(report.learningEffectMeasured).toBe(false);
  });

  it("honors custom dataset metadata options and rejects invalid protocolVersion", () => {
    const custom = createD7GoldCalibrationTemplate({
      datasetId: "owner-d7-batch-01",
      datasetVersion: "2",
      protocolVersion: "grading-evaluation-v1",
    });
    expect(custom.datasetId).toBe("owner-d7-batch-01");
    expect(custom.datasetVersion).toBe("2");
    expect(() =>
      createD7GoldCalibrationTemplate({ protocolVersion: "unsupported-protocol-v99" }),
    ).toThrow();
  });
});

describe("formatGradingEvaluationMarkdown", () => {
  it("renders metadata with safe escaping, non-calibration banner, raw vs accepted bounds, zero-denominator N/A, and separate review sources", () => {
    const arithmeticInput = {
      question: "计算 1/2+1/2",
      answer: "2/2",
      referenceText: "1",
      imageEvidenceRef: null,
    };
    const dataset: GradingEvaluationDataset = {
      protocolVersion: "grading-evaluation-v1",
      datasetId: "d7-test|pipe\n<script>alert(1)</script>",
      datasetVersion: "1",
      cases: [
        makeCase("h-inc-1", "incorrect"),
        makeCase("h-cor-1", "correct", { group: "equivalent_solution" }),
        makeCase("h-unv-1", "unverified", { group: "question_mismatch" }),
        {
          id: "p-arith-1",
          version: "1",
          group: "equivalent_solution",
          modality: "text",
          input: arithmeticInput,
          candidateOutcome: "correct",
          candidateRationale: "Exact rational arithmetic.",
          review: {
            status: "program_verified",
            checker: "exact-arithmetic-v1",
            verifiedAt: "2026-12-05T12:00:00.000Z",
            outcome: "correct",
            rationale: "Exact BigInt rational arithmetic.",
          },
        },
      ],
    };

    const run = makeRun(
      [
        makePrediction("h-inc-1", "correct"), // false positive
        makePrediction("h-cor-1", "correct"),
        makePrediction("h-unv-1", "incorrect"), // unsafe binary on unverifiable
        // Deliberate raw FN caught by arithmetic corroboration -> accepted abstention
        makePrediction("p-arith-1", "incorrect", arithmeticInput),
      ],
      {
        datasetId: dataset.datasetId,
        modelLabel: "model`backtick` | [evil](https://example.com)",
      },
    );

    const report = evaluateGradingRun(dataset, run);
    const md1 = formatGradingEvaluationMarkdown(report);
    const md2 = formatGradingEvaluationMarkdown(report);
    expect(md1).toBe(md2); // deterministic

    // Non-calibration banner
    expect(md1).toContain("calibrated: false");
    expect(md1).toContain("learningEffectMeasured: false");
    expect(md1).toContain("provenance: test_fixture");

    // Safe escaping in metadata
    expect(md1).not.toContain("<script>");
    expect(md1).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(md1).toContain("d7-test\\|pipe");
    expect(md1).toContain("model\\`backtick\\` \\| \\[evil\\](https://example.com)");
    expect(md1).toContain("sha256:0123456789abcdef");

    // Summary Accepted vs Raw Model: p-arith-1 makes Raw FN = 1/2 (50.00%) while Accepted FN = 0/2 (0.00%)
    expect(md1).toContain("| falseIncorrectOnCorrect (FN on gradeable correct) | 0/2 (0.00%, upper95: 77.64%) | 1/2 (50.00%, upper95: 97.47%) |");
    expect(md1).toContain("| falseCorrectOnIncorrect (FP on gradeable incorrect) | 1/1 (100.00%, upper95: 100.00%) | 1/1 (100.00%, upper95: 100.00%) |");
    expect(md1).toContain("| unsafeBinaryOnUnverifiable | 1/1 (100.00%, upper95: 100.00%) | 1/1 (100.00%, upper95: 100.00%) |");

    // Zero denominators render as N/A (0/0), never NaN
    expect(md1).toContain("| photo | accepted | 0/0 | N/A (0/0) |");
    expect(md1).not.toContain("NaN");

    // Review sources strictly separate
    expect(md1).toContain("| humanReviewed | accepted | 3/3 | 1/1 (100.00%, upper95: 100.00%) |");
    expect(md1).toContain("| programVerified | accepted | 1/1 | N/A (0/0) | 0/1 (0.00%, upper95: 95.00%) |");
    expect(md1).toContain("| programVerified | raw_model | 1/1 | N/A (0/0) | 1/1 (100.00%, upper95: 100.00%) |");

    // Stratified by group present and includes unverifiable abstention/missing columns
    expect(md1).toContain("## Stratified by Group");
    expect(md1).toContain("| correctAbstentionOnUnverifiable | unsafeBinaryOnUnverifiable | missingOrInvalidOnUnverifiable |");
    expect(md1).toContain("| equivalent_solution | accepted |");
    expect(md1).toContain("| question_mismatch | accepted |");
    expect(md1).toContain("| question_mismatch | accepted | 1/1 | N/A (0/0) | N/A (0/0) | N/A (0/0) | N/A (0/0) | N/A (0/0) | 0/1 (0.00%, upper95: 95.00%) | 1/1 (100.00%, upper95: 100.00%) | 0/1 (0.00%, upper95: 95.00%) |");

    // Limitations preserved verbatim
    for (const limitation of report.limitations) {
      expect(md1).toContain(`- ${limitation}`);
    }
  });

  it("reports R1 candidate readiness honestly at 148 vs 149 zero-FP cases and blocks when missing/invalid results exist", () => {
    const buildIncorrectBatch = (count: number, omitLastResult = false) => {
      const cases = Array.from({ length: count }, (_, idx) => makeCase(`inc-${idx}`, "incorrect"));
      const results = cases
        .slice(0, omitLastResult ? count - 1 : count)
        .map(item => makePrediction(item.id, "incorrect"));
      return evaluateGradingRun(
        { protocolVersion: "grading-evaluation-v1", datasetId: "d7-test-dataset", datasetVersion: "1", cases },
        makeRun(results, { provenance: "real_provider" }),
      );
    };

    // 148 incorrect cases with 0 FP -> upper95 = 2.0037% > 2.00% -> NOT_READY
    const report148 = buildIncorrectBatch(148);
    expect(assessR1CandidateReadiness(report148.byReviewSource.humanReviewed).status).toBe("NOT_READY");
    const md148 = formatGradingEvaluationMarkdown(report148);
    expect(md148).toContain("| reviewSource:humanReviewed | NOT_READY |");

    // 149 incorrect cases with 0 FP and 0 missing -> upper95 = 1.9904% <= 2.00% -> BELOW_2PCT_UPPER_BOUND
    const report149 = buildIncorrectBatch(149);
    expect(assessR1CandidateReadiness(report149.byReviewSource.humanReviewed).status).toBe("BELOW_2PCT_UPPER_BOUND");
    const md149 = formatGradingEvaluationMarkdown(report149);
    expect(md149).toContain("| modality:text | BELOW_2PCT_UPPER_BOUND |");
    expect(md149).toContain("| modality:photo | NOT_READY |");
    expect(md149).toContain("| reviewSource:humanReviewed | BELOW_2PCT_UPPER_BOUND |");
    expect(md149).toContain("| reviewSource:programVerified | NOT_READY |");
    expect(md149).toContain("NEVER flips `calibrated` to `true` without explicit owner approval");
    expect(report149.calibrated).toBe(false);

    // 149 incorrect cases + 1 extra missing gradeable case -> NOT_READY due to missingOrInvalidOnGradeable > 0
    const report149WithMissing = buildIncorrectBatch(150, true);
    const missingAssessment = assessR1CandidateReadiness(report149WithMissing.byReviewSource.humanReviewed);
    expect(missingAssessment.status).toBe("NOT_READY");
    expect(missingAssessment.reason).toContain("Missing or invalid gradeable results");
  });
});

describe("runStudyGradingEvalCli", () => {
  it("writes the D7 starter template through --write-template", async () => {
    const outputPath = join(await makeTempDir(), "template.json");
    await expect(runStudyGradingEvalCli(["--write-template", outputPath])).resolves.toMatchObject({
      kind: "template",
      caseCount: 14,
    });
    expect(JSON.parse(await readFile(outputPath, "utf8"))).toEqual(createD7GoldCalibrationTemplate());
  });

  it("includes the source-bound anytime audit in JSON and Markdown reports", async () => {
    const dir = await makeTempDir();
    const datasetPath = join(dir, "dataset.json");
    const resultsPath = join(dir, "results.json");
    const planPath = join(dir, "plan.json");
    const labelsPath = join(dir, "labels.json");
    const dataset = Buffer.from(JSON.stringify({
      protocolVersion: "grading-evaluation-v1",
      datasetId: "d7-test-dataset",
      datasetVersion: "1",
      cases: [makeCase("c-1", "incorrect"), makeCase("c-2", "correct")],
    }));
    const results = Buffer.from(JSON.stringify(makeRun([
      makePrediction("c-1", "incorrect"),
      makePrediction("c-2", "correct"),
    ])));
    const plan = makePlan({
      batch: "synthetic-d7",
      fixed: [1, 1],
      cases: [{ id: "c-1", stratum: "low" }, { id: "c-2", stratum: "high" }],
    }, { dataset, results });
    await Promise.all([
      writeFile(datasetPath, dataset),
      writeFile(resultsPath, results),
      writeFile(planPath, JSON.stringify(plan)),
      writeFile(labelsPath, JSON.stringify({
        planDigest: plan.digest,
        observations: [{ id: "c-1", stratum: "low", error: false }],
      })),
    ]);

    const inputs = ["--dataset", datasetPath, "--results", resultsPath];
    await expect(runStudyGradingEvalCli([...inputs, "--d7-plan", planPath])).rejects.toThrow(
      "D7 requires both --d7-plan and --d7-labels",
    );
    const auditArgs = [...inputs, "--d7-plan", planPath, "--d7-labels", labelsPath];
    const json = await runStudyGradingEvalCli(auditArgs);
    expect(json.kind).toBe("report");
    if (json.kind !== "report") throw new Error("Expected a JSON report");
    expect(JSON.parse(json.text)).toMatchObject({
      calibrated: false,
      d7Audit: { N: 2, anytimeUpperCount: 1, fixedLookUpperCount: null, pass: false },
    });

    const outputPath = join(dir, "audit.md");
    await expect(runStudyGradingEvalCli([...auditArgs, "--markdown-out", outputPath])).resolves.toMatchObject({
      kind: "report",
      format: "markdown",
    });
    const markdown = await readFile(outputPath, "utf8");
    expect(markdown).toContain("Grading Evaluation Audit Report (D7 / R1)");
    expect(markdown).toContain("Anytime upper bound: 1/2");
    expect(markdown).toContain("Fixed-look upper bound: N/A");

    await expect(runStudyGradingEvalCli([...auditArgs, "--output", labelsPath])).rejects.toThrow(/overwrite/i);
    await writeFile(resultsPath, Buffer.concat([results, Buffer.from("\n")]));
    await expect(runStudyGradingEvalCli(auditArgs)).rejects.toThrow("different evaluation inputs");
  });

  it.each([
    { scenario: "with a smaller batch", replacement: [] },
    { scenario: "with an unknown replacement", replacement: [{ id: "unknown", stratum: "high" }] },
  ])(
    "rejects a bound D7 plan that omits an erroneous reviewed case $scenario",
    async ({ replacement }) => {
      const dir = await makeTempDir();
      const datasetPath = join(dir, "dataset.json");
      const resultsPath = join(dir, "results.json");
      const planPath = join(dir, "plan.json");
      const labelsPath = join(dir, "labels.json");
      const dataset = Buffer.from(JSON.stringify({
        protocolVersion: "grading-evaluation-v1",
        datasetId: "d7-test-dataset",
        datasetVersion: "1",
        cases: [makeCase("included", "correct"), makeCase("omitted", "incorrect")],
      }));
      const results = Buffer.from(JSON.stringify(makeRun([
        makePrediction("included", "correct"),
        makePrediction("omitted", "correct"),
      ])));
      const plan = makePlan({
        batch: "incomplete-d7",
        fixed: [1, 0],
        cases: [{ id: "included", stratum: "low" }, ...replacement],
      }, { dataset, results });
      await Promise.all([
        writeFile(datasetPath, dataset),
        writeFile(resultsPath, results),
        writeFile(planPath, JSON.stringify(plan)),
        writeFile(labelsPath, JSON.stringify({
          planDigest: plan.digest,
          observations: [{ id: "included", stratum: "low", error: false }],
        })),
      ]);
      await expect(runStudyGradingEvalCli([
        "--dataset", datasetPath, "--results", resultsPath, "--d7-plan", planPath, "--d7-labels", labelsPath,
      ])).rejects.toThrow("audit plan must include exactly the reviewed evaluation cases");
    },
  );

  it("supports --help, --init-template, --format json (default), and --format markdown", async () => {
    const dir = await makeTempDir();

    const helpResult = await runStudyGradingEvalCli(["--help"]);
    expect(helpResult.kind).toBe("help");
    if (helpResult.kind === "help") {
      expect(helpResult.text).toContain("--init-template");
      expect(helpResult.text).toContain("--format");
    }

    const templatePath = join(dir, "d7-template.json");
    const initResult = await runStudyGradingEvalCli(["--init-template", templatePath]);
    expect(initResult).toMatchObject({ kind: "template", caseCount: 14 });
    const writtenTemplate = gradingEvaluationDatasetSchema.parse(
      JSON.parse(await readFile(templatePath, "utf8")),
    );
    expect(writtenTemplate.cases).toHaveLength(14);
    expect(writtenTemplate.cases.every(item => item.review.status === "pending")).toBe(true);

    // Rejects overwriting existing file on --init-template
    await expect(runStudyGradingEvalCli(["--init-template", templatePath])).rejects.toThrow(
      /already exists/i,
    );

    // Create minimal dataset & run fixtures
    const datasetPath = join(dir, "dataset.json");
    const resultsPath = join(dir, "results.json");
    const dataset: GradingEvaluationDataset = {
      protocolVersion: "grading-evaluation-v1",
      datasetId: "d7-test-dataset",
      datasetVersion: "1",
      cases: [makeCase("c-1", "incorrect"), makeCase("c-2", "correct")],
    };
    const run = makeRun([makePrediction("c-1", "incorrect"), makePrediction("c-2", "correct")]);
    await writeFile(datasetPath, JSON.stringify(dataset, null, 2), "utf8");
    await writeFile(resultsPath, JSON.stringify(run, null, 2), "utf8");

    // Default JSON format (backward compatible)
    const jsonOut = join(dir, "report.json");
    const jsonRes = await runStudyGradingEvalCli([
      "--dataset", datasetPath,
      "--results", resultsPath,
      "--output", jsonOut,
    ]);
    expect(jsonRes).toMatchObject({ kind: "report", format: "json" });
    const parsedReport = JSON.parse(await readFile(jsonOut, "utf8"));
    expect(parsedReport.calibrated).toBe(false);
    expect(parsedReport.summary.verified).toBe(2);

    // Markdown format
    const mdOut = join(dir, "report.md");
    const mdRes = await runStudyGradingEvalCli([
      "--dataset", datasetPath,
      "--results", resultsPath,
      "--format", "markdown",
      "--output", mdOut,
    ]);
    expect(mdRes).toMatchObject({ kind: "report", format: "markdown" });
    const mdText = await readFile(mdOut, "utf8");
    expect(mdText).toContain("# Grading Evaluation Audit Report (D7 / R1)");
    expect(mdText).toContain("calibrated: false");
    expect(mdText).toContain("N/A (0/0)");
  });

  it("rejects overwrite via same path, hard link, symlink, and invalid CLI flags", async () => {
    const dir = await makeTempDir();
    const datasetPath = join(dir, "dataset.json");
    const resultsPath = join(dir, "results.json");
    const dataset: GradingEvaluationDataset = {
      protocolVersion: "grading-evaluation-v1",
      datasetId: "d7-test-dataset",
      datasetVersion: "1",
      cases: [makeCase("c-1", "correct")],
    };
    const run = makeRun([makePrediction("c-1", "correct")]);
    await writeFile(datasetPath, JSON.stringify(dataset), "utf8");
    await writeFile(resultsPath, JSON.stringify(run), "utf8");

    // Direct overwrite of dataset or results
    await expect(
      runStudyGradingEvalCli(["--dataset", datasetPath, "--results", resultsPath, "--output", datasetPath]),
    ).rejects.toThrow("Output must not overwrite the dataset or results");
    await expect(
      runStudyGradingEvalCli(["--dataset", datasetPath, "--results", resultsPath, "--output", resultsPath]),
    ).rejects.toThrow("Output must not overwrite the dataset or results");

    // Hard link to dataset
    const hardLinkPath = join(dir, "dataset-hardlink.json");
    await link(datasetPath, hardLinkPath);
    await expect(
      runStudyGradingEvalCli(["--dataset", datasetPath, "--results", resultsPath, "--output", hardLinkPath]),
    ).rejects.toThrow("Output must not overwrite the dataset or results");

    // Symlink target rejection (both --output and --init-template)
    const symlinkPath = join(dir, "output-symlink.json");
    let symlinkCreated = false;
    try {
      await symlink(datasetPath, symlinkPath);
      symlinkCreated = true;
    } catch (error) {
      // On Windows without Developer Mode / SeCreateSymbolicLinkPrivilege, creating file symlinks returns EPERM.
      const code = (error as { code?: string }).code;
      if (code !== "EPERM" && code !== "EACCES") throw error;
    }
    if (symlinkCreated) {
      await expect(
        runStudyGradingEvalCli(["--dataset", datasetPath, "--results", resultsPath, "--output", symlinkPath]),
      ).rejects.toThrow("Output path must not be a symlink");
      await expect(
        runStudyGradingEvalCli(["--init-template", symlinkPath]),
      ).rejects.toThrow("Output path must not be a symlink");
    }

    // Invalid flags & combinations
    await expect(runStudyGradingEvalCli([])).rejects.toThrow("Invalid options; use --help");
    await expect(runStudyGradingEvalCli(["--unknown", "foo"])).rejects.toThrow("Invalid options; use --help");
    await expect(runStudyGradingEvalCli(["--dataset", datasetPath])).rejects.toThrow(
      "Both dataset and results files are required",
    );
    await expect(
      runStudyGradingEvalCli(["--dataset", datasetPath, "--results", resultsPath, "--format", "html"]),
    ).rejects.toThrow("Invalid --format; expected json or markdown");
    await expect(
      runStudyGradingEvalCli(["--init-template", join(dir, "x.json"), "--format", "markdown"]),
    ).rejects.toThrow("--init-template cannot be combined with evaluation options");
    await expect(
      runStudyGradingEvalCli(["--dataset", datasetPath, "--dataset", datasetPath]),
    ).rejects.toThrow("Invalid options; use --help");
  });
});
