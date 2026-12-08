#!/usr/bin/env tsx
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeSuperAgentProviderInput } from "../packages/ai/src/opening/super-agent-executor";
import {
  verifySystemPromptPrefixStability,
  type SystemPromptPrefixVerificationReport,
} from "../apps/worker/src/runtime/telemetry-probes";

export function runCiPromptPrefixCheck(
  customBuilder: typeof makeSuperAgentProviderInput = makeSuperAgentProviderInput,
): SystemPromptPrefixVerificationReport {
  return verifySystemPromptPrefixStability(customBuilder);
}

const isDirectExecution = (() => {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectExecution) {
  const report = runCiPromptPrefixCheck();
  if (!report.ok) {
    console.error(JSON.stringify({ event: "ci_prompt_prefix_check_failed", ...report }, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify({ event: "ci_prompt_prefix_check_passed", ...report }, null, 2));
}
