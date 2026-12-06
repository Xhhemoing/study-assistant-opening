#!/usr/bin/env -S node --import tsx
import { lstat, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateGradingRun } from "../packages/ai/src/opening/grading-evaluation";
import {
  createD7GoldCalibrationTemplate,
  formatGradingEvaluationMarkdown,
} from "../packages/ai/src/opening/grading-evaluation-report";
import { readPlannedAudit } from "./d7-io";

const USAGE = [
  "Usage:",
  "  node --import tsx scripts/study-grading-eval.ts --dataset FILE --results FILE [--d7-plan FILE --d7-labels FILE] [--format json|markdown] [--output NEW_FILE]",
  "  node --import tsx scripts/study-grading-eval.ts --init-template NEW_FILE (alias: --write-template)",
  "  --markdown-out NEW_FILE is shorthand for --format markdown --output NEW_FILE.",
].join("\n");

const ALLOWED_FLAGS = new Set([
  "--dataset",
  "--results",
  "--output",
  "--format",
  "--init-template",
  "--markdown-out",
  "--d7-plan",
  "--d7-labels",
]);

export type StudyGradingEvalCliResult =
  | { kind: "help"; text: string }
  | { kind: "template"; outputPath: string; caseCount: number }
  | { kind: "report"; format: "json" | "markdown"; text: string; outputPath: string | null };

function isEnoent(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT");
}

function sameResolvedPath(left: string, right: string): boolean {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

async function assertSafeNewOutputPath(outputPath: string, protectedInputs: string[] = []): Promise<string> {
  const resolvedOutput = resolve(outputPath);
  const overwriteMessage = "Output must not overwrite the dataset or results, or any D7 audit files";
  for (const input of protectedInputs) {
    if (sameResolvedPath(resolve(input), resolvedOutput)) {
      throw new Error(overwriteMessage);
    }
  }

  let existingLstat;
  try {
    existingLstat = await lstat(resolvedOutput);
  } catch (error) {
    if (isEnoent(error)) return resolvedOutput;
    throw error;
  }

  if (existingLstat.isSymbolicLink()) {
    throw new Error("Output path must not be a symlink");
  }

  if (protectedInputs.length > 0) {
    const outputStat = await stat(resolvedOutput, { bigint: true });
    for (const input of protectedInputs) {
      try {
        const inputStat = await stat(resolve(input), { bigint: true });
        if (outputStat.ino !== 0n && outputStat.dev === inputStat.dev && outputStat.ino === inputStat.ino) {
          throw new Error(overwriteMessage);
        }
      } catch (error) {
        if (!isEnoent(error)) throw error;
      }
    }
  }

  throw new Error("Output file already exists");
}

export function parseGradingEvalArgs(args: string[]) {
  if (args.includes("--help")) {
    return { kind: "help", text: USAGE } as const;
  }

  if (args.length === 0 || args.length % 2 !== 0) {
    throw new Error("Invalid options; use --help");
  }

  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i] === "--write-template" ? "--init-template" : args[i]!;
    const value = args[i + 1];
    if (!ALLOWED_FLAGS.has(key) || !value || value.startsWith("--") || options.has(key)) {
      throw new Error("Invalid options; use --help");
    }
    options.set(key, value);
  }

  const initTemplatePath = options.get("--init-template");
  if (initTemplatePath !== undefined) {
    if (options.size > 1) {
      throw new Error("--init-template cannot be combined with evaluation options");
    }
    return { kind: "template", outputPath: initTemplatePath } as const;
  }

  const datasetPath = options.get("--dataset");
  const resultsPath = options.get("--results");
  if (!datasetPath || !resultsPath) {
    throw new Error("Both dataset and results files are required");
  }

  const markdownOut = options.get("--markdown-out");
  const format = options.get("--format") ?? (markdownOut ? "markdown" : "json");
  if (format !== "json" && format !== "markdown") {
    throw new Error("Invalid --format; expected json or markdown");
  }
  if (markdownOut && (options.has("--output") || format === "json")) {
    throw new Error("--markdown-out cannot be combined with --output or --format json");
  }

  const planPath = options.get("--d7-plan");
  const labelsPath = options.get("--d7-labels");
  if (Boolean(planPath) !== Boolean(labelsPath)) {
    throw new Error("D7 requires both --d7-plan and --d7-labels");
  }
  const audit = planPath && labelsPath ? { planPath, labelsPath } : null;
  return { kind: "report", format, datasetPath, resultsPath, outputPath: markdownOut ?? options.get("--output"), audit } as const;
}

export function renderCalibrationMarkdown(
  report: ReturnType<typeof evaluateGradingRun>,
  audit?: Awaited<ReturnType<typeof readPlannedAudit>>,
): string {
  const markdown = formatGradingEvaluationMarkdown(report);
  if (!audit) return markdown;

  const fixedLook = audit.fixedLookUpperCount === null ? "N/A" : `${audit.fixedLookUpperCount}/${audit.N}`;
  return [
    markdown,
    "## D7 frozen-batch audit",
    "",
    `- Audited cases: ${audit.observed.low.n + audit.observed.high.n}/${audit.N}`,
    `- Anytime upper bound: ${audit.anytimeUpperCount}/${audit.N}`,
    `- Fixed-look upper bound: ${fixedLook}`,
    `- 2% anytime audit threshold: ${audit.pass ? "PASS" : "NOT MET"}`,
    "",
  ].join("\n");
}

/** Reads explicit local evaluation files only; makes no provider call or database write. */
export async function runStudyGradingEvalCli(args: string[]): Promise<StudyGradingEvalCliResult> {
  const options = parseGradingEvalArgs(args);
  if (options.kind === "help") return options;
  if (options.kind === "template") {
    const outputPath = await assertSafeNewOutputPath(options.outputPath);
    const template = createD7GoldCalibrationTemplate();
    await writeFile(outputPath, JSON.stringify(template, null, 2) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    return { kind: "template", outputPath, caseCount: template.cases.length };
  }

  const { datasetPath, resultsPath, audit, format } = options;
  const protectedInputs = [datasetPath, resultsPath];
  if (audit) protectedInputs.push(audit.planPath, audit.labelsPath);
  const outputPath = options.outputPath
    ? await assertSafeNewOutputPath(options.outputPath, protectedInputs)
    : null;

  const [dataset, results] = await Promise.all([readFile(datasetPath), readFile(resultsPath)]);
  const report = evaluateGradingRun(JSON.parse(dataset.toString("utf8")), JSON.parse(results.toString("utf8")));
  const d7Audit = audit ? await readPlannedAudit(audit.planPath, audit.labelsPath, {
    dataset,
    results,
    reviewedCaseIds: new Set(report.cases.filter(row => row.reviewed).map(row => row.id)),
  }) : undefined;
  const text = format === "markdown"
    ? renderCalibrationMarkdown(report, d7Audit)
    : JSON.stringify(d7Audit ? { ...report, d7Audit } : report, null, 2) + "\n";

  // Evaluation answers and photos may be private; create reports for the owner only.
  if (outputPath) {
    await writeFile(outputPath, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
  }

  return { kind: "report", format, text, outputPath };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const entryPath = resolve(entry);
  const currentPath = resolve(fileURLToPath(import.meta.url));
  return process.platform === "win32"
    ? entryPath.toLowerCase() === currentPath.toLowerCase()
    : entryPath === currentPath;
}

if (isMainModule()) {
  runStudyGradingEvalCli(process.argv.slice(2))
    .then(result => {
      if (result.kind === "help") {
        console.log(result.text);
      } else if (result.kind === "report" && !result.outputPath) {
        console.log(result.text);
      }
    })
    .catch(error => {
      console.error(error instanceof Error ? error.message : "Grading evaluation failed");
      process.exitCode = 1;
    });
}
