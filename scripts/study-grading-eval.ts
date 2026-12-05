#!/usr/bin/env -S node --import tsx
import { lstat, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateGradingRun } from "../packages/ai/src/opening/grading-evaluation";
import {
  createD7GoldCalibrationTemplate,
  formatGradingEvaluationMarkdown,
} from "../packages/ai/src/opening/grading-evaluation-report";

const USAGE = [
  "Usage:",
  "  node --import tsx scripts/study-grading-eval.ts --dataset FILE --results FILE [--format json|markdown] [--output NEW_FILE]",
  "  node --import tsx scripts/study-grading-eval.ts --init-template NEW_FILE",
].join("\n");

const ALLOWED_FLAGS = new Set([
  "--dataset",
  "--results",
  "--output",
  "--format",
  "--init-template",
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
  for (const input of protectedInputs) {
    if (sameResolvedPath(resolve(input), resolvedOutput)) {
      throw new Error("Output must not overwrite the dataset or results");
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
          throw new Error("Output must not overwrite the dataset or results");
        }
      } catch (error) {
        if (error instanceof Error && error.message === "Output must not overwrite the dataset or results") {
          throw error;
        }
        if (!isEnoent(error)) throw error;
      }
    }
  }

  throw new Error("Output file already exists");
}

/** Reads explicit local evaluation files only; makes no provider call or database write. */
export async function runStudyGradingEvalCli(args: string[]): Promise<StudyGradingEvalCliResult> {
  if (args.includes("--help")) {
    return { kind: "help", text: USAGE };
  }

  if (args.length === 0 || args.length % 2 !== 0) {
    throw new Error("Invalid options; use --help");
  }

  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]!;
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
    const resolvedTarget = await assertSafeNewOutputPath(initTemplatePath);
    const template = createD7GoldCalibrationTemplate();
    const text = JSON.stringify(template, null, 2) + "\n";
    await writeFile(resolvedTarget, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
    return { kind: "template", outputPath: resolvedTarget, caseCount: template.cases.length };
  }

  const datasetPath = options.get("--dataset");
  const resultsPath = options.get("--results");
  if (!datasetPath || !resultsPath) {
    throw new Error("Both dataset and results files are required");
  }

  const formatOption = options.get("--format") ?? "json";
  if (formatOption !== "json" && formatOption !== "markdown") {
    throw new Error("Invalid --format; expected json or markdown");
  }

  const output = options.get("--output");
  const resolvedOutput = output
    ? await assertSafeNewOutputPath(output, [datasetPath, resultsPath])
    : null;

  const report = evaluateGradingRun(
    JSON.parse(await readFile(datasetPath, "utf8")),
    JSON.parse(await readFile(resultsPath, "utf8")),
  );
  const text = formatOption === "markdown"
    ? formatGradingEvaluationMarkdown(report)
    : JSON.stringify(report, null, 2) + "\n";

  // Evaluation answers and photos may be private; create reports for the owner only.
  if (resolvedOutput) {
    await writeFile(resolvedOutput, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
  }

  return { kind: "report", format: formatOption, text, outputPath: resolvedOutput };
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
