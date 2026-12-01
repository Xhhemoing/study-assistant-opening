import { safeRandomUUID } from "../../../lib/client-crypto";
import { aiGradingWorkSourceSchema, type LearningAttempt, type LearningObservation } from "@aistudy/contracts";
import { z } from "zod";
import type { createOpeningLearningClient } from "../client/learning-client";
import { assertInlinePreparedAttempt, inlineAttemptKeySchema, inlineAttemptPreparationInputSchema, type InlineAttemptPreparationCheckpoint } from "./inline-attempt-prepare";

// Checkpoints saved before photo answers omit workSource and replay as text-only requests.
const identitySchema = inlineAttemptPreparationInputSchema.extend({ answer: z.string().max(20_000), workSource: aiGradingWorkSourceSchema.optional() }).strict();

/** Only request identity is persisted. Browser data never proves that an answer was saved. */
export const inlineAttemptSubmissionCheckpointSchema = z.object({
  input: identitySchema,
  attemptKey: inlineAttemptKeySchema,
  submitKey: z.string().regex(/^teaching-answer:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  sessionId: z.string().uuid().nullable(), attemptId: z.string().uuid().nullable(),
  status: z.enum(["pending", "saved"]),
}).strict().refine(value => (!value.attemptId || Boolean(value.sessionId)) && (value.status !== "saved" || Boolean(value.attemptId)));

export type InlineAttemptIdentity = z.infer<typeof identitySchema>;
export type InlineAttemptSubmissionCheckpoint = z.infer<typeof inlineAttemptSubmissionCheckpointSchema>;
type LearningClient = ReturnType<typeof createOpeningLearningClient>;
type SubmissionResult = { attemptId: string; attempt: LearningAttempt; observation: LearningObservation };
type SubmissionState = { checkpoint: InlineAttemptSubmissionCheckpoint; attempt: LearningAttempt | null; result: SubmissionResult | null; pending: Promise<SubmissionResult> | null };
// A route change can unmount the form while its HTTP request is still running.
// Returning in the same document shares that request instead of starting a second session.
const submissions = new Map<string, SubmissionState>();

export function inlineAttemptWorkSourceKey(workSource: InlineAttemptIdentity["workSource"]): string {
  return workSource ? `${workSource.id}:${workSource.version}:${workSource.physicalPage}` : "";
}

/** Idempotent submit replays return the original row; resume from the server's effective head. */
export async function readInlineAttemptObservationHead(observationId: string, client: Pick<LearningClient, "getObservationHistory">): Promise<LearningObservation | null> {
  const history = await client.getObservationHistory(observationId);
  const head = history.revisions.find(row => row.id === history.headObservationId);
  return head && head.revisionKind !== "retract" ? head : null;
}

/** Capture one answer and identity; retries, including after a remount, reuse its write keys. */
export function createInlineAttemptSubmission(
  input: InlineAttemptIdentity,
  client: Pick<LearningClient, "createSession" | "createAttempt" | "submitAttempt">,
  options: { checkpoint?: InlineAttemptSubmissionCheckpoint; preparation?: InlineAttemptPreparationCheckpoint; onCheckpoint?: (checkpoint: InlineAttemptSubmissionCheckpoint) => void } = {},
) {
  const checkpoint = options.checkpoint ?? {
    input: { ...input, sourceIds: [...input.sourceIds] },
    attemptKey: options.preparation?.attemptKey ?? `teaching-attempt:${safeRandomUUID()}`, submitKey: `teaching-answer:${safeRandomUUID()}`,
    sessionId: options.preparation?.sessionId ?? null, attemptId: options.preparation?.attemptId ?? null, status: "pending" as const,
  };
  const cached = submissions.get(checkpoint.attemptKey);
  const sameInput = (value: InlineAttemptIdentity) => JSON.stringify([value.activityId, value.courseId, value.blockId, value.contentVersion, value.sourceIds, value.prompt, value.skillLabel, value.answer, inlineAttemptWorkSourceKey(value.workSource)]);
  const state = cached && cached.checkpoint.submitKey === checkpoint.submitKey && sameInput(cached.checkpoint.input) === sameInput(checkpoint.input)
    ? cached : { checkpoint, attempt: null, result: null, pending: null };
  if (!cached) submissions.set(checkpoint.attemptKey, state);
  const publish = () => options.onCheckpoint?.({ ...state.checkpoint, input: { ...state.checkpoint.input, sourceIds: [...state.checkpoint.input.sourceIds] } });
  async function run() {
    if (state.result) return state.result;
    const captured = state.checkpoint;
    const answer = captured.input;
    if (!captured.sessionId) {
      captured.sessionId = (await client.createSession({ courseId: answer.courseId, activityId: answer.activityId, skillLabel: answer.skillLabel, sourceIds: answer.sourceIds })).id;
      publish();
    }
    if (!state.attempt) {
      const sourceId = answer.sourceIds[0];
      // A persisted id is a lookup hint. Replaying the original create request
      // obtains the canonical attempt without opening another question.
      const canonical = await client.createAttempt({ sessionId: captured.sessionId, clientKey: captured.attemptKey, teachingBlock: { blockId: answer.blockId, contentVersion: answer.contentVersion },
        ...(sourceId ? { problem: { sourceId, stemSnapshot: answer.prompt.slice(0, 2000), artifactKind: "reference_item" as const } } : {}),
      });
      assertInlinePreparedAttempt(captured, canonical);
      state.attempt = canonical;
      captured.attemptId = canonical.id;
      publish();
    }
    const attempt = state.attempt;
    const observation = await client.submitAttempt(attempt.id, { clientKey: captured.submitKey, answer: answer.answer, outcome: "unverified", assistance: "unknown", verdictSource: "self_report",
      ...(answer.workSource ? { workSource: answer.workSource } : {}) });
    if (observation.attemptId !== attempt.id || observation.courseId !== attempt.courseId || observation.sessionId !== attempt.sessionId) {
      throw new Error("保存结果和你的作答对不上，答案还在，请到课程学习记录看一下。");
    }
    captured.status = "saved";
    state.result = { attemptId: attempt.id, attempt, observation };
    publish();
    return state.result;
  }
  let consumerPending: Promise<SubmissionResult> | null = null;
  return {
    release() {
      if (state.pending || state.result) throw new Error("Cannot release an active or saved submission");
      const { answer: _answer, workSource: _workSource, ...input } = state.checkpoint.input;
      const preparation: InlineAttemptPreparationCheckpoint = { input, attemptKey: state.checkpoint.attemptKey,
        sessionId: state.checkpoint.sessionId, attemptId: state.checkpoint.attemptId };
      if (submissions.get(state.checkpoint.attemptKey) === state) submissions.delete(state.checkpoint.attemptKey);
      return { preparation, attempt: state.attempt };
    },
    submit() {
      // Save the immutable answer and both keys before the first outgoing write.
      publish();
      state.pending ??= run().finally(() => { state.pending = null; });
      // Each returning form receives identity advances, including a failed write.
      consumerPending ??= state.pending.finally(() => { publish(); consumerPending = null; });
      return consumerPending;
    },
  };
}
