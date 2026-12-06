import { firstBroken, type Verdict } from "./anti-sycophancy-gate";
import { scalar, type Domain, type Result } from "./w3-expression";
import { limits } from "./w3-arithmetic";

/** 1-based edge indices, immutable index tied to these expressions and pinned domain. */
export function verifyChain(
  expressions: readonly string[],
  domain: Domain = {},
) {
  if (
    !Array.isArray(expressions) ||
    expressions.length < 1 ||
    expressions.length > limits.chain + 1
  )
    return {
      status: "unknown" as const,
      first: null,
      queries: 0,
      steps: [] as Result[],
      reason: "chain-size",
    };
  const steps: Result[] = [],
    prefix: Verdict[] = ["valid"];
  let firstIssue: Verdict = "valid";
  for (let i = 1; i < expressions.length; i++) {
    const result = scalar(expressions[i - 1]!, expressions[i]!, domain);
    steps.push(result);
    if (firstIssue === "valid") firstIssue = result.status;
    prefix.push(firstIssue);
  }
  return {
    ...firstBroken(
      steps.length,
      (k) => prefix[k]!,
      (k) => steps[k - 1]!.status,
    ),
    steps,
  };
}
