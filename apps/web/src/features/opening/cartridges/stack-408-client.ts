import { z } from "zod";
import { createSessionFetch } from "../../auth/session-expiry";

export const stack408RequirementKeySchema = z.enum([
  "408.ds.stack.lifo-trace",
  "408.ds.stack.pointer-convention",
  "408.ds.stack.pop-sequence-feasibility",
]);
export type Stack408RequirementKey = z.infer<typeof stack408RequirementKeySchema>;

export const stack408ManifestSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  domain: z.string().min(1),
  title: z.string().min(1),
  level: z.enum(["L1_CONTINUITY", "L2_SCHEDULABLE", "L3_MATERIAL_REACTIVE", "L4_EVIDENCE"]),
});
export type Stack408Manifest = z.infer<typeof stack408ManifestSchema>;

export const stack408RequirementSchema = z.object({
  key: stack408RequirementKeySchema,
  label: z.string().min(1),
  description: z.string().min(1),
});
export type Stack408Requirement = z.infer<typeof stack408RequirementSchema>;

export const stack408TraceOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("push"), value: z.union([z.number().int(), z.string().min(1)]) }),
  z.object({ op: z.literal("pop") }),
]);
export type Stack408TraceOp = z.infer<typeof stack408TraceOpSchema>;

export const stack408TraceProbeSchema = z.object({
  probeId: z.string().min(1),
  requirementKey: stack408RequirementKeySchema,
  requirementLabel: z.string().min(1),
  kind: z.literal("trace"),
  prompt: z.string().min(1),
  input: z.object({
    capacity: z.number().int().min(1),
    ops: z.array(stack408TraceOpSchema),
  }),
});
export type Stack408TraceProbe = z.infer<typeof stack408TraceProbeSchema>;

export const stack408FeasibilityProbeSchema = z.object({
  probeId: z.string().min(1),
  requirementKey: stack408RequirementKeySchema,
  requirementLabel: z.string().min(1),
  kind: z.literal("feasibility"),
  prompt: z.string().min(1),
  input: z.object({
    pushOrder: z.array(z.number().int()),
    candidatePops: z.array(z.number().int()),
  }),
});
export type Stack408FeasibilityProbe = z.infer<typeof stack408FeasibilityProbeSchema>;

export const stack408SanitizedProbeSchema = z.discriminatedUnion("kind", [
  stack408TraceProbeSchema,
  stack408FeasibilityProbeSchema,
]);
export type Stack408SanitizedProbe = z.infer<typeof stack408SanitizedProbeSchema>;

export const stack408SummarySchema = z.object({
  cartridgeId: z.string().min(1),
  cartridgeVersion: z.string().min(1),
  headline: z.string().min(1),
  completedSteps: z.number().int().min(0),
  totalSteps: z.number().int().min(1),
  nextRequirementKey: stack408RequirementKeySchema.nullable(),
  nextRequirementLabel: z.string().min(1).nullable(),
});
export type Stack408Summary = z.infer<typeof stack408SummarySchema>;

export const stack408WorkbenchPayloadSchema = z.object({
  manifest: stack408ManifestSchema,
  requirements: z.array(stack408RequirementSchema).min(1),
  probes: z.array(stack408SanitizedProbeSchema).min(1),
  summary: stack408SummarySchema,
  masteryNotice: z.string().min(1),
});
export type Stack408WorkbenchPayload = z.infer<typeof stack408WorkbenchPayloadSchema>;

export const stack408EvaluationResultSchema = z.object({
  probeId: z.string().min(1),
  requirementKey: stack408RequirementKeySchema,
  requirementLabel: z.string().min(1),
  outcome: z.enum(["correct", "incorrect", "unverified"]),
  diagnosis: z.enum(["correct_model", "misconception", "unclassified", "invalid_response"]),
  matchedHypothesisId: z.string().nullable(),
  matchedHypothesisLabel: z.string().nullable(),
  misconceptionLabel: z.string().nullable(),
  misconceptionDescription: z.string().nullable(),
  feedback: z.string().min(1),
});
export type Stack408EvaluationResult = z.infer<typeof stack408EvaluationResultSchema>;

export const stack408EvaluateResponseSchema = z.object({
  evaluation: stack408EvaluationResultSchema,
  summary: stack408SummarySchema,
  continuityState: z.string().min(1),
  evaluatedAt: z.string().min(1),
  masteryNotice: z.string().min(1),
});
export type Stack408EvaluateResponse = z.infer<typeof stack408EvaluateResponseSchema>;

export type Stack408TraceResponseInput = {
  outputs: string[];
  finalTop: number;
};

export type Stack408FeasibilityResponseInput = {
  verdict: "feasible" | "infeasible";
  firstViolationIndex: number | null;
};

export type Stack408PriorAttempt = {
  probeId: string;
  outcome: "correct" | "incorrect" | "unverified";
  occurredAt: string;
  matchedHypothesisId?: string | null;
};

export type Stack408EvaluateRequest = {
  probeId: string;
  response: Stack408TraceResponseInput | Stack408FeasibilityResponseInput;
  priorAttempts?: Stack408PriorAttempt[];
  continuityState?: string;
};

export class Stack408RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "Stack408RequestError";
  }
}

export function parseTraceOutputsDraft(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed.split(/[,，\s]+/).map(token => token.trim()).filter(Boolean);
}

const errorMessageSchema = z.object({ message: z.string().min(1).max(1000) });
const errorEnvelopeSchema = z.union([
  errorMessageSchema,
  z.object({ error: errorMessageSchema }).transform(value => value.error),
]);

const BASE_URL = "/api/opening/cartridges/stack-408";

export function createStack408Client(transport: typeof fetch = (input, init) => fetch(input, init)) {
  const fetcher = createSessionFetch(transport);

  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal; fallbackError: string },
  ): Promise<T> {
    const response = await fetcher(path, {
      method: options.method ?? "GET",
      cache: "no-store",
      signal: options.signal,
      ...(options.body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(options.body) }),
    });
    if (!response.ok) {
      const parsedError = errorEnvelopeSchema.safeParse(await response.json().catch(() => null));
      if (response.status === 401) {
        throw new Stack408RequestError("登录状态已过期，请重新登录后继续练习。", 401);
      }
      throw new Stack408RequestError(
        parsedError.success ? parsedError.data.message : options.fallbackError,
        response.status,
      );
    }
    return schema.parse(await response.json());
  }

  return {
    load: (signal?: AbortSignal) =>
      request(BASE_URL, stack408WorkbenchPayloadSchema, {
        signal,
        fallbackError: "暂时无法加载 408 栈工作台，请稍后重试。",
      }),
    evaluate: (input: Stack408EvaluateRequest, signal?: AbortSignal) =>
      request(`${BASE_URL}/evaluate`, stack408EvaluateResponseSchema, {
        method: "POST",
        body: input,
        signal,
        fallbackError: "提交判定失败，请检查输入并重试。",
      }),
  };
}

export type Stack408Client = ReturnType<typeof createStack408Client>;
