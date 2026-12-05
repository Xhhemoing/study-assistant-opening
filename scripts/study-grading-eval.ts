#!/usr/bin/env -S node --import tsx
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { evaluateGradingRun } from "../packages/ai/src/opening/grading-evaluation";
import { readPlannedAudit } from "./d7-io";

/** Reads explicit local evaluation files only; makes no provider call or database write. */
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log("Usage: node --import tsx scripts/study-grading-eval.ts --dataset FILE --results FILE [--d7-plan FILE --d7-labels FILE] [--output FILE]");
    return;
  }
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]!, value = args[i + 1];
    if (!["--dataset", "--results", "--output", "--d7-plan", "--d7-labels"].includes(key) || !value || value.startsWith("--") || options.has(key)) throw new Error("Invalid options; use --help");
    options.set(key, value);
  }
  if (!options.has("--dataset") || !options.has("--results")) throw new Error("Both dataset and results files are required");
  const planPath = options.get("--d7-plan");
  const labelPath = options.get("--d7-labels");
  if (Boolean(planPath) !== Boolean(labelPath)) throw new Error("D7 requires both --d7-plan and --d7-labels");
  const auditInputs = planPath && labelPath ? [planPath, labelPath] : [];
  const output = options.get("--output");
  if (output && [options.get("--dataset")!, options.get("--results")!, ...auditInputs].some(input => resolve(input) === resolve(output))) {
    throw new Error("Output must not overwrite the dataset, results, or D7 audit files");
  }
  const [dataset, results] = await Promise.all([readFile(options.get("--dataset")!), readFile(options.get("--results")!)]);
  const report = evaluateGradingRun(JSON.parse(dataset.toString("utf8")), JSON.parse(results.toString("utf8")));
  const d7Audit = planPath && labelPath ? await readPlannedAudit(planPath, labelPath, { dataset, results }) : null;
  const text = JSON.stringify(d7Audit ? { ...report, d7Audit } : report, null, 2) + "\n";
  // Evaluation answers and photos may be private; create reports for the owner only.
  if (output) await writeFile(output, text, { encoding: "utf8", mode: 0o600, flag: "wx" }); else console.log(text);
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Grading evaluation failed"); process.exitCode = 1; });
