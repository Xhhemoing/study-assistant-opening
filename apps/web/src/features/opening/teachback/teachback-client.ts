import {
  normalizeRequirementKey,
  type TeachbackDiagnosisResponse,
  type TeachbackLaunchResponse,
  type TeachbackSubmitRequest,
} from "./teachback-types";

export class TeachbackConflictError extends Error {
  readonly code = "ACTIVE_RETEST_WINDOW_CONFLICT" as const;
  readonly status = 409 as const;

  constructor(
    message: string,
    readonly retryAfter: number | null,
  ) {
    super(message);
    this.name = "TeachbackConflictError";
  }
}

export class TeachbackHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = "TeachbackHttpError";
  }
}

type ErrorPayload = {
  error?: {
    code?: unknown;
    message?: unknown;
    retryAfter?: unknown;
  };
};

function parseRetryAfter(bodyValue: unknown, headerValue: string | null): number | null {
  if (typeof bodyValue === "number" && Number.isFinite(bodyValue) && bodyValue >= 0) {
    return Math.ceil(bodyValue);
  }
  if (headerValue !== null && headerValue.trim() !== "") {
    const numeric = Number(headerValue);
    if (Number.isFinite(numeric) && numeric >= 0) {
      return Math.ceil(numeric);
    }
  }
  return null;
}

async function parseTeachbackResponse<T>(response: Response, fallbackMessage: string): Promise<T> {
  const body = (await response.json().catch(() => null)) as ErrorPayload | T | null;
  if (response.ok && body !== null) {
    return body as T;
  }
  const errorObj =
    body && typeof body === "object" && "error" in body && body.error && typeof body.error === "object"
      ? (body as ErrorPayload).error
      : undefined;
  const code = typeof errorObj?.code === "string" ? errorObj.code : null;
  const message = typeof errorObj?.message === "string" && errorObj.message.trim()
    ? errorObj.message
    : fallbackMessage;

  if (response.status === 409 && code === "ACTIVE_RETEST_WINDOW_CONFLICT") {
    const retryAfter = parseRetryAfter(errorObj?.retryAfter, response.headers.get("retry-after"));
    throw new TeachbackConflictError(message, retryAfter);
  }

  throw new TeachbackHttpError(response.status, code, message);
}

export function teachbackEndpointUrl(courseId: string, requirementKey?: string | null): string {
  const base = `/api/opening/courses/${encodeURIComponent(courseId)}/teachback`;
  const normalized = normalizeRequirementKey(requirementKey);
  if (!normalized) return base;
  const params = new URLSearchParams({ requirementKey: normalized });
  return `${base}?${params.toString()}`;
}

export function createTeachbackClient(fetcher: typeof fetch = fetch) {
  return {
    async launch(
      courseId: string,
      options: { requirementKey?: string | null; signal?: AbortSignal } = {},
    ): Promise<TeachbackLaunchResponse> {
      const response = await fetcher(teachbackEndpointUrl(courseId, options.requirementKey), {
        method: "GET",
        cache: "no-store",
        signal: options.signal,
      });
      return parseTeachbackResponse<TeachbackLaunchResponse>(
        response,
        "「讲给我听」练习加载失败，请稍后重试。",
      );
    },

    async submitDiagnosis(
      courseId: string,
      input: TeachbackSubmitRequest,
      options: { signal?: AbortSignal } = {},
    ): Promise<TeachbackDiagnosisResponse> {
      const normalizedKey = normalizeRequirementKey(input.requirementKey);
      const response = await fetcher(teachbackEndpointUrl(courseId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: options.signal,
        body: JSON.stringify({
          challengeId: input.challengeId,
          ...(input.stepId !== undefined ? { stepId: input.stepId } : {}),
          ...(input.stepIndex !== undefined ? { stepIndex: input.stepIndex } : {}),
          selectedRepairId: input.selectedRepairId,
          invariantRuleId: input.invariantRuleId,
          ...(normalizedKey !== null ? { requirementKey: normalizedKey } : {}),
          ...(input.clientKey !== undefined ? { clientKey: input.clientKey } : {}),
          ...(input.nodeId !== undefined ? { nodeId: input.nodeId } : {}),
        }),
      });
      return parseTeachbackResponse<TeachbackDiagnosisResponse>(
        response,
        "诊断提交失败，请稍后重试。",
      );
    },
  };
}

export type TeachbackClient = ReturnType<typeof createTeachbackClient>;
