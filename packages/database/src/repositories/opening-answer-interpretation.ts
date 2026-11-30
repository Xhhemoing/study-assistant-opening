import { isDeepStrictEqual } from "node:util";
import {
  answerInterpretationCorrectionSchema,
  extractAnswerInterpretationLowConfidenceTokens,
  hasUnconfirmedCriticalLowConfidenceTokens,
  sourceVisualRecognitionOutputSchema,
  tokenizeHandwritingTranscriptionSteps,
  type AnswerInterpretationConfirmationSource,
  type AnswerInterpretationCorrection,
  type AnswerInterpretationMetadata,
  type AnswerInterpretationSnapshot,
  type AnswerInterpretationTokenConfirmation,
  type Scope,
} from "@aistudy/contracts";
import type { Sql, TransactionSql } from "postgres";
import { readOpeningAnswerInterpretationState } from "./opening-answer-interpretation-state";
import { learningError, lockWorkspaceLearningHistory } from "./opening-learning-facts";
import { qualifyObservationRevision } from "./opening-observation-revision-history";
import { reviseOpeningLearningObservation } from "./opening-observation-revisions";
import { runWithNestedTutorStreamFences, withOpeningTutorStreamFenceCommit } from "./opening-tutor-stream-fence";

function transactionClient(tx: TransactionSql): Sql {
  return new Proxy(tx, {
    get(target, key, receiver) {
      if (key === "begin") {
        return (...args: unknown[]) =>
          target.savepoint(nested =>
            runWithNestedTutorStreamFences(tx, nested, args.at(-1) as (db: TransactionSql) => Promise<unknown>),
          );
      }
      return Reflect.get(target, key, receiver);
    },
  }) as unknown as Sql;
}

function readOriginalEvalSignals(original: Record<string, unknown> | null | undefined) {
  const raw = (original?.ai_evaluation ??
    (original?.submitted_intent as { aiGrading?: { proposal?: unknown } } | null)?.aiGrading?.proposal) as {
      confidence?: unknown;
      proofFeedback?: { steps?: { stepIndex: number; claim: string; verdict: string; feedback: string }[] };
    } | null;
  const overallConfidence = typeof raw?.confidence === "number" ? raw.confidence : null;
  const unverifiedSteps = raw?.proofFeedback?.steps
    ?.filter(step => step.verdict === "unverified")
    .map(step => ({ stepIndex: step.stepIndex, claim: step.claim, feedback: step.feedback })) ?? [];
  return { overallConfidence, unverifiedSteps };
}

async function snapshot(db: Sql | TransactionSql, scope: Scope, id: string): Promise<AnswerInterpretationSnapshot> {
  const state = await readOpeningAnswerInterpretationState(db, scope, id);
  await qualifyObservationRevision(db, scope, state.head);
  let available = false;
  let visualUncertainties: string[] = [];
  let visualTranscription: string | null = null;
  if (state.workSource) {
    const [photo] = await db`SELECT 1 AS ok,
        (SELECT vr.result FROM opening_source_visual_recognitions vr
          WHERE vr.source_id=s.id AND vr.workspace_id=s.workspace_id
            AND vr.source_version=${state.workSource.version} AND vr.physical_page=${state.workSource.physicalPage}) AS visual_recognition
      FROM opening_sources s WHERE s.id=${state.workSource.id} AND s.workspace_id=${scope.workspaceId}
        AND s.upload_state='uploaded' AND (s.version=${state.workSource.version} OR EXISTS(SELECT 1 FROM opening_source_versions v WHERE v.source_id=s.id AND v.workspace_id=s.workspace_id
          AND v.version=${state.workSource.version} AND v.availability='available')) AND NOT EXISTS(SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id)`;
    available = !!photo;
    const parsedVisual = photo?.visual_recognition ? sourceVisualRecognitionOutputSchema.safeParse(photo.visual_recognition) : null;
    if (parsedVisual?.success) {
      visualUncertainties = parsedVisual.data.uncertainties;
      visualTranscription = parsedVisual.data.transcription || null;
    }
  }
  const { overallConfidence, unverifiedSteps } = readOriginalEvalSignals(state.original);
  const lowConfidenceTokens = extractAnswerInterpretationLowConfidenceTokens({
    transcription: state.originalText ?? visualTranscription,
    uncertainties: visualUncertainties,
    overallConfidence,
    unverifiedSteps,
    activeInterpretation: state.active,
  });
  const requiresTokenConfirmation = hasUnconfirmedCriticalLowConfidenceTokens(lowConfidenceTokens, state.active);
  const confirmationSource: AnswerInterpretationConfirmationSource | null = state.active
    ? (state.active.confirmationSource ??
      (state.active.correctedTranscription.trim() === state.active.originalTranscription.trim()
        ? "learner_confirmed_as_is"
        : "learner_full_text_correction"))
    : null;
  const canCorrect = available && !!state.original && state.head.revision_kind !== "retract" && state.head.server_evaluation == null;
  return {
    rootObservationId: String(state.root.id),
    headObservationId: String(state.head.id),
    originalAnswer: String(state.root.answer),
    workSource: state.workSource,
    originalTranscriptionObservationId: state.original ? String(state.original.id) : null,
    originalTranscription: state.originalText,
    currentInterpretation: state.active,
    versions: state.versions,
    canCorrect,
    reason: canCorrect ? null : "请先读取原照片的批改转写；照片不可用或记录已撤回时不能校正。",
    lowConfidenceTokens,
    requiresTokenConfirmation,
    confirmationSource,
  };
}

function normalizeServerTokenConfirmations(
  originalTranscription: string,
  lowConfidenceTokens: NonNullable<AnswerInterpretationSnapshot["lowConfidenceTokens"]>,
  requested: readonly AnswerInterpretationTokenConfirmation[] | undefined,
): AnswerInterpretationTokenConfirmation[] | undefined {
  if (!requested?.length) return undefined;
  const known = new Map<string, { rawText: string; bbox: [number, number, number, number] }>();
  for (const token of lowConfidenceTokens) {
    if (token.bbox) known.set(`${token.stepId}\u0000${token.tokenId}`, { rawText: token.rawText, bbox: token.bbox });
  }
  for (const step of tokenizeHandwritingTranscriptionSteps(originalTranscription)) {
    for (const token of step.tokens) {
      const key = `${step.stepId}\u0000${token.tokenId}`;
      if (!known.has(key)) known.set(key, { rawText: token.rawText, bbox: token.bbox });
    }
  }
  return requested.map(item => {
    const serverToken = known.get(`${item.stepId}\u0000${item.tokenId}`);
    if (!serverToken) {
      throw learningError("VALIDATION", "待确认符号与当前原图转写不匹配，请重新读取后再确认。");
    }
    return {
      stepId: item.stepId,
      tokenId: item.tokenId,
      confirmedText: item.confirmedText.trim(),
      bbox: serverToken.bbox,
    };
  });
}

export function createOpeningAnswerInterpretationRepository(sql: Sql) {
  return {
    read: (scope: Scope, id: string) => sql.begin("isolation level repeatable read read only", tx => snapshot(tx, scope, id)),
    async correct(scope: Scope, id: string, raw: AnswerInterpretationCorrection) {
      const input = answerInterpretationCorrectionSchema.parse(raw);
      return withOpeningTutorStreamFenceCommit(sql, async tx => {
        await lockWorkspaceLearningHistory(tx, scope);
        const state = await readOpeningAnswerInterpretationState(tx, scope, id);
        const [replay] = await tx`SELECT submitted_intent FROM opening_learning_observations WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND client_key=${input.clientKey}`;
        if (replay) {
          const intent = replay.submitted_intent as {
            rootObservationId?: string;
            expectedHead?: string;
            answerInterpretation?: {
              correctedTranscription?: string;
              correctionReason?: string;
              confirmationSource?: string;
              tokenConfirmations?: AnswerInterpretationTokenConfirmation[];
            };
          };
          const replayTokenMismatch = input.tokenConfirmations
            ? !isDeepStrictEqual(
                intent.answerInterpretation?.tokenConfirmations?.map(({ stepId, tokenId, confirmedText }) => ({ stepId, tokenId, confirmedText })),
                input.tokenConfirmations.map(({ stepId, tokenId, confirmedText }) => ({ stepId, tokenId, confirmedText })),
              )
            : Boolean(intent.answerInterpretation?.tokenConfirmations?.length);
          if (
            intent.rootObservationId !== state.root.id ||
            intent.expectedHead !== input.expectedHead ||
            intent.answerInterpretation?.correctedTranscription !== input.correctedTranscription ||
            intent.answerInterpretation.correctionReason !== input.reason ||
            (input.confirmationSource !== undefined && intent.answerInterpretation.confirmationSource !== input.confirmationSource) ||
            replayTokenMismatch
          ) {
            throw learningError("CONFLICT", "同一次校正请求的内容已变化，请保留原请求后重新读取。");
          }
          return { snapshot: await snapshot(tx, scope, id), observation: await qualifyObservationRevision(tx, scope, state.head), replayed: true };
        }
        const current = await snapshot(tx, scope, id);
        if (!current.canCorrect || !state.original || !state.workSource) throw learningError("CONFLICT", current.reason!);
        if (current.headObservationId !== input.expectedHead) throw learningError("CONFLICT", "原作答已有新的校正或判分，请重新读取后保留输入核对。");

        const normalizedTokenConfirmations = normalizeServerTokenConfirmations(
          current.originalTranscription!,
          current.lowConfidenceTokens ?? [],
          input.tokenConfirmations,
        );
        const baselineText = (state.active?.correctedTranscription ?? current.originalTranscription)?.trim();
        const isExplicitConfirmation =
          input.confirmationSource === "learner_confirmed_as_is" || Boolean(normalizedTokenConfirmations?.length);
        const resolvedConfirmationSource: AnswerInterpretationConfirmationSource =
          input.confirmationSource ??
          (normalizedTokenConfirmations?.length
            ? input.correctedTranscription === baselineText
              ? "learner_confirmed_as_is"
              : "learner_inline_token_edit"
            : "learner_full_text_correction");

        if (input.correctedTranscription === baselineText) {
          if (!isExplicitConfirmation) {
            throw learningError("VALIDATION", "识别文字未变化，无需新增校正版。");
          }
          if (
            !current.requiresTokenConfirmation &&
            state.active &&
            (state.active.confirmationSource ?? null) === resolvedConfirmationSource &&
            isDeepStrictEqual(state.active.tokenConfirmations ?? [], normalizedTokenConfirmations ?? [])
          ) {
            throw learningError("VALIDATION", "识别文字与符号确认状态未变化，无需新增校正版。");
          }
        }

        const previous = state.versions.at(-1);
        const metadata: AnswerInterpretationMetadata = {
          kind: "photo_transcription",
          version: state.versions.length + 1,
          workSource: state.workSource,
          originalTranscriptionObservationId: String(state.original.id),
          originalTranscription: current.originalTranscription!,
          correctedTranscription: input.correctedTranscription,
          previousInterpretationObservationId: previous?.observationId ?? null,
          correctionReason: input.reason,
          confirmationSource: resolvedConfirmationSource,
          ...(normalizedTokenConfirmations ? { tokenConfirmations: normalizedTokenConfirmations } : {}),
        };
        const previousObservation = await qualifyObservationRevision(tx, scope, state.head);
        const result = await reviseOpeningLearningObservation(
          transactionClient(tx),
          scope,
          {
            rootObservationId: current.rootObservationId,
            revisesObservationId: current.headObservationId,
            expectedHead: input.expectedHead,
            revisionKind: "replace",
            reason: `照片转写校正：${input.reason}`,
            clientKey: input.clientKey,
            replacement: {
              answer: input.correctedTranscription,
              outcome: "unverified",
              assistance: previousObservation.assistance,
            },
          },
          { answerInterpretation: metadata },
        );
        return { snapshot: await snapshot(tx, scope, id), observation: result.observation!, replayed: false };
      });
    },
  };
}
