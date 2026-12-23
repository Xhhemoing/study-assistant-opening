import type { OpeningJobRecord } from "@aistudy/database";
import { isBudgetReplayError, isPostProviderFailure, ledgerActionForProviderError, OpeningProviderError, readGradingDiagnostic, recordGradingDiagnostic } from "@aistudy/ai";
import { withJobHeartbeat } from "./lifecycle";

export type JobHandler = (job: OpeningJobRecord, payload: unknown) => Promise<unknown>;
export type JobRepository = {
  claim(id: string): Promise<OpeningJobRecord | null>;
  /** M02 workspace epoch; implemented by createOpeningJobRepository. Optional only for unit doubles. */
  workspacePrivacyEpoch?(workspaceId: string): Promise<number>;
  heartbeat?(id: string, claimToken: string, scope: { workspaceId: string; ownerUserId: string }): Promise<boolean>;
  finish(id: string, state: "succeeded" | "failed" | "outcome_unknown", value: unknown, claimToken?: string): Promise<boolean>;
  finishAgentStepUnknown?(job: OpeningJobRecord, value: unknown): Promise<boolean>;
};

const UNKNOWN_OUTCOME_CODES = new Set(["PROVIDER_TIMEOUT", "PROVIDER_NETWORK"]);
export const agentStepUnknownOutcomeNotice = "AI 请求结果或费用尚未确认，系统不会重复发送。";

export function canClaimJob(status: string): boolean {
  return status === "queued";
}

export function isUnknownOutcome(error: unknown, kind?: string): boolean {
  const seen = new Set<object>();
  const pending = [error];
  while (pending.length) {
    const current = pending.pop();
    if (current === null || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const { code, cause } = current as { code?: string; cause?: unknown };
    if (kind === "grade-observation" && code === "GRADING_UNKNOWN_COST") return true;
    if (kind === "agent-step" && (isPostProviderFailure(current) || code === "PARENT_BUDGET_OUTCOME_UNKNOWN"
      || code === "BUDGET_INVALID_ACTUAL" || UNKNOWN_OUTCOME_CODES.has(code ?? ""))) return true;
    if (kind === "recognize-photo-question" || kind === "grade-observation" || kind === "agent-step") {
      if (isBudgetReplayError(current) && (current.disposition.kind === "unknown" || current.disposition.kind === "in_flight")) return true;
      if (current instanceof OpeningProviderError && ledgerActionForProviderError(current.code, { requestSent: current.requestSent }) === "markUnknown") return true;
    } else if (current instanceof OpeningProviderError && UNKNOWN_OUTCOME_CODES.has(current.code)) return true;
    if (cause !== undefined) pending.push(cause);
    if (current instanceof AggregateError) for (const member of current.errors) pending.push(member);
  }
  return false;
}

/** A manual parse retry may reuse saved chunks, but must not invite unknown model calls. */
function canRetryParse(error: unknown): boolean {
  if (isBudgetReplayError(error)) return error.disposition.kind === "released";
  if (error instanceof OpeningProviderError) {
    return error.retryable && ledgerActionForProviderError(error.code) === "release";
  }
  if (error instanceof TypeError || error instanceof RangeError) return false;
  const details = error as { code?: unknown; retryable?: unknown } | null;
  if (typeof details?.code === "string" && [
    "MEDIA_VALIDATION", "CONFIGURATION", "UNSUPPORTED_SOURCE", "UNSUPPORTED_MIME",
    "BOUNDS_EXCEEDED", "USAGE", "PRIVACY_EPOCH_MISMATCH", "BUDGET_CONFLICT",
    "CONFLICT", "NOT_FOUND", "VALIDATION",
  ].includes(details.code)) return false;
  if (typeof details?.retryable === "boolean") return details.retryable;
  // Ordinary download, filesystem or interrupted conversion errors can be retried
  // explicitly. The adapter/ledger still owns the right to send each model call.
  return true;
}

/**
 * Dispatch + writeback: workspace privacy epoch must still match the job snapshot.
 * Only a real mismatch is reported as a privacy change. Lookup failures propagate:
 * before dispatch the interruption is recovered without automatic re-execution; after the handler it is recorded
 * as failed with the actual error instead of masquerading as an epoch change.
 */
async function workspaceEpochIsCurrent(repository: JobRepository, job: OpeningJobRecord): Promise<boolean> {
  if (!repository.workspacePrivacyEpoch) return true;
  const current = await repository.workspacePrivacyEpoch(job.workspaceId);
  return current === job.privacyEpoch;
}

export async function runJob(
  repository: JobRepository,
  jobId: string,
  handler: JobHandler,
  hooks?: { onParseFailed?: (job: OpeningJobRecord) => Promise<void> },
): Promise<boolean> {
  const job = await repository.claim(jobId);
  if (!job || job.state !== "running") return false;
  function finishAgentStepUnknown(job: OpeningJobRecord, value: unknown): Promise<boolean> {
    if (!repository.finishAgentStepUnknown) throw new Error("Agent-step unknown outcomes require an atomic budget fence");
    return repository.finishAgentStepUnknown(job, value);
  }
  const finishWithHook = async (state: "succeeded" | "failed" | "outcome_unknown", value: unknown): Promise<boolean> => {
    const finished = await repository.finish(job.id, state, value, job.claimToken);
    if (finished && state !== "succeeded" && (job.kind === "parse" || job.kind === "parse-media") && hooks?.onParseFailed) {
      try { await hooks.onParseFailed(job); } catch { /* best-effort */ }
    }
    return finished;
  };
  return withJobHeartbeat(
    () => repository.heartbeat && job.claimToken ? repository.heartbeat(job.id, job.claimToken, job) : Promise.resolve(),
    async () => {
      if (!(await workspaceEpochIsCurrent(repository, job))) {
        await finishWithHook("failed", { error: "workspace privacy epoch changed; job discarded" });
        return false;
      }
      let result: unknown;
      let epochIsCurrent: boolean;
      try {
        result = await handler(job, job.payload);
        epochIsCurrent = job.kind === "agent-step" || await workspaceEpochIsCurrent(repository, job);
      } catch (error) {
        const state = isUnknownOutcome(error, job.kind) ? "outcome_unknown" : "failed";
        if (job.kind === "grade-observation") recordGradingDiagnostic(error, "admission");
        const value = {
          error: job.kind === "grade-observation"
            ? state === "outcome_unknown" ? "批改费用或发送结果尚未确认，原答案已保存，不会重复发送。" : "AI 批改暂时未完成，原答案已保存，请手动改评。"
            : job.kind === "agent-step" ? "Step execution was interrupted." : error instanceof Error ? error.message : "job failed",
          ...(job.kind === "agent-step" && state === "outcome_unknown" ? {
            summaryText: agentStepUnknownOutcomeNotice,
            outcomeUnknownNotice: agentStepUnknownOutcomeNotice,
          } : {}),
          // Job id/key already correlate the operation. Never copy arbitrary error fields.
          ...(job.kind === "grade-observation" && readGradingDiagnostic(error) ? { diagnostic: readGradingDiagnostic(error) } : {}),
          ...(job.kind === "parse" || job.kind === "parse-media" ? { retryable: state !== "outcome_unknown" && canRetryParse(error) } : {}),
        };
        return job.kind === "agent-step" && state === "outcome_unknown"
          ? finishAgentStepUnknown(job, value) : finishWithHook(state, value);
      }
      // Finish failures must propagate, not be reclassified as handler errors.
      if (job.kind === "agent-step") {
        const step = result as { committed?: boolean; reason?: string; unknownOutcome?: boolean } | null;
        if (step?.reason === "privacy_fenced") {
          if (step.unknownOutcome) {
            await finishAgentStepUnknown(job, {
              summaryText: agentStepUnknownOutcomeNotice, outcomeUnknownNotice: agentStepUnknownOutcomeNotice,
            });
          } else {
            await repository.finish(job.id, "failed", { summaryText: "Selected material or workspace privacy changed." }, job.claimToken);
          }
        }
        return Boolean(step?.committed);
      }
      if (!epochIsCurrent) {
        await finishWithHook("failed", { error: "workspace privacy epoch changed before writeback" });
        return false;
      }
      return repository.finish(job.id, "succeeded", result, job.claimToken);
    },
    job.kind === "grade-observation" ? 60_000 : 30_000,
  );
}
