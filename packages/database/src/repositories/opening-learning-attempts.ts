import { readTeachingQuestionForAttempt } from "./opening-teaching-question";
import { readOpeningSpanCourseBinding, readOpeningSpanCourseAttempt } from "./opening-span-course-binding";
import { assertOpeningSpanRepairAttempt, readOpeningSpanStagePlan, isOpeningSpanRepairAttemptKey, inheritOpeningSpanRepairRetryHelp } from "./opening-span-repair";
import { evaluateReservedRetestQualification, readOpeningReservedIssuedItem, unconfirmedReservedRetestQualification } from "./opening-course-reserved-selection";
import { getSpanTeachingProblem, listSpanWorkedProblems, getSpanReservedProblem, getSpanItemIdentity, spanProblemContentKey } from "@aistudy/domain/span-heldout-catalog";
import { parseOpeningSpanExercise, parseOpeningSpanIntent, readOpeningSpanExposureHistory } from "./opening-span-attempt";
import { resolveOpeningStudyContext } from "./opening-study-context";
import { captureOpeningLearnerShadowPredictions } from "./opening-learner-shadow-predictions";
import { assertOpeningSpanTutorOriginCurrent } from "./opening-span-tutor-origin";
import { assertOpeningCourseRouteCurrent } from "./opening-course-route-origin";
import { courseRouteActivityContextSchema, reservedRetestQualificationSchema } from "@aistudy/contracts";
import { assertMatrixPractice } from "./opening-matrix-evaluation";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Sql, TransactionSql } from "postgres";
import type { LearningAttempt, LearningAttemptCreateInput, Scope, StudyContextAnchor } from "@aistudy/contracts";
import { SPAN_SKILL_LABEL, SPAN_REQUIREMENT_KEY, assertRetestSubmitEarliestAllowed, spanProblemStem, createMatrixExerciseSpec, matrixExerciseRequirement, matrixExerciseSkillLabel, matrixExerciseStem, parseCanonicalMatrixExercise } from "@aistudy/domain";
import { admitLearningSources, learningError, learningIso, lockLearningHistory, lockWorkspaceLearningHistory, lockLearningOwner, lockLearningSession, nextLearningHistoryRevision } from "./opening-learning-facts";

export { readOpeningSpanExposureHistory } from "./opening-span-attempt";

export function mapLearningAttempt(row: Record<string, unknown>): LearningAttempt {
  const routeBinding=(row.evaluation_spec as {courseRequirement?:LearningAttempt["courseRequirement"]}|undefined)?.courseRequirement;
  const matrixExercise = parseCanonicalMatrixExercise(row.evaluation_spec);
  const canonicalSpan = parseOpeningSpanExercise(row.evaluation_spec);
  const restored = canonicalSpan ? null : parseOpeningSpanIntent(row.create_intent);
  const spanExercise = canonicalSpan ?? (restored && (getSpanTeachingProblem(restored.problem.id, restored.problem.version) || getSpanReservedProblem(restored.problem.id, restored.problem.version)) && row.item_stem_snapshot === spanProblemStem(restored.problem)
    && row.item_source_id === restored.sourceId && (row.source_ids as string[]).includes(restored.sourceId) ? restored.problem : null);
  const spanValidation = !canonicalSpan && (restored || row.requirement_key === SPAN_REQUIREMENT_KEY)
    ? { eligible: false, firstFamilyExposure: false, reasonCode: spanExercise ? "restored_identity_unverified" : "restored_identity_unavailable" }
    : (row.create_intent as { spanValidation?: LearningAttempt["spanValidation"] } | undefined)?.spanValidation;
  const reservedIntent = row.create_intent as { reservedRetestQualification?: unknown } | undefined;
  // A stored diagnostic is not authority. Mapping cannot recheck current pins;
  // remain unavailable even if historical JSON purports to say eligible=true.
  const reservedQualification = reservedIntent?.reservedRetestQualification !== undefined
    || (typeof row.client_key === "string" && row.client_key.startsWith("reserved-issued:"))
    ? unconfirmedReservedRetestQualification() : undefined;
  return { id: String(row.id), workspaceId: String(row.workspace_id), sessionId: String(row.session_id), courseId: String(row.course_id),
    skillLabel: String(row.skill_label), requirementKey: row.requirement_key as string | null, problemId: row.problem_id as string | null,
    itemVersionId: row.item_version_id as string | null, sourceIds: row.source_ids as string[], sourceVersions: row.source_versions as Record<string, number>,
    startedAt: learningIso(row.started_at)!, submittedAt: learningIso(row.submitted_at), observationId: row.observation_id as string | null,
    preAnswerConfidence: (row.pre_answer_confidence ?? null) as LearningAttempt["preAnswerConfidence"],
    historyRevision: Number(row.history_revision), ...(matrixExercise ? { matrixExercise } : {}), ...(spanExercise ? { spanExercise } : {}),
    ...(typeof row.item_stem_snapshot === "string" ? { stemSnapshot: row.item_stem_snapshot } : {}),
    ...(row.context_anchor ? { contextAnchor: row.context_anchor as StudyContextAnchor } : {}),
    ...(spanValidation ? { spanValidation } : {}),
    ...(typeof row.client_key === "string" && /^span-variant:[0-9a-f-]{36}$/.test(row.client_key)
      ? { spanPracticeOriginAttemptId: row.client_key.slice("span-variant:".length) } : {}),
    ...(reservedQualification ? { reservedRetestQualification: reservedQualification } : {}),
    ...(routeBinding?{courseRequirement:routeBinding}:{}) };
}

/** Project the original server adjudication only for the canonical private item and effective answer. */
async function readMappedAttempt(db: Sql | TransactionSql, scope: Scope, row: Record<string, unknown>) {
  const mapped = mapLearningAttempt(row);
  if (!mapped.reservedRetestQualification) return mapped;
  const [facts] = await db`SELECT q.pre_issue_history_revision, o.server_evaluation, o.id,
      COALESCE(o.effective_head_id,o.id)=o.id AS original_current
    FROM opening_course_reserved_questions q LEFT JOIN opening_learning_observations o
      ON o.id=${mapped.observationId ?? null} AND o.attempt_id=${mapped.id} AND o.item_version_id=q.issued_item_version_id
      AND o.workspace_id=q.workspace_id AND o.owner_user_id=q.owner_user_id
    WHERE q.workspace_id=${scope.workspaceId} AND q.owner_user_id=${scope.ownerUserId} AND q.state='issued'
      AND q.issued_item_version_id=${mapped.itemVersionId} AND q.reserved_activity_id=${row.activity_id as string}
      AND 'reserved-issued:'||q.id::text=${String(row.client_key)}`;
  if (!facts || facts.pre_issue_history_revision == null) return mapped;
  const recorded = reservedRetestQualificationSchema.safeParse((row.create_intent as { reservedRetestQualification?: unknown })?.reservedRetestQualification);
  if (facts.original_current && recorded.success && (!recorded.data.eligible ||
    (facts.server_evaluation as { reasonCodes?: string[] } | null)?.reasonCodes?.includes("reserved_blind_solve")))
    return { ...mapped, reservedRetestQualification: recorded.data };
  return { ...mapped, reservedRetestQualification: evaluateReservedRetestQualification({
    preIssueHistoryComplete: true, previouslyUnseen: true, stableIdentity: true,
  }) };
}

/** Canonical attempt creation, also used by the atomic held-out issuer. Caller owns the transaction. */
export async function createOpeningLearningAttemptInTx(tx: TransactionSql, scope: Scope, input: LearningAttemptCreateInput,
  issued?: { spanRepairRetryParentId: string }): Promise<LearningAttempt> {
  await lockWorkspaceLearningHistory(tx, scope);
  const session = await lockLearningSession(tx, scope, input.sessionId);
  const courseId = String(session.course_id);
  await lockLearningHistory(tx, scope, courseId);
  let sources;
  try { sources = await admitLearningSources(tx, scope, session.source_ids as string[]); }
  catch (error) {
    if ((error as {code?:string}).code !== "VALIDATION") throw error;
    await readOpeningSpanCourseBinding(tx, scope, String(session.activity_id));
    throw error;
  }
  const courseSpan = await readOpeningSpanCourseBinding(tx, scope, String(session.activity_id), { lockSources: true });
  const sourceVersions = Object.fromEntries(sources.map((s) => [String(s.id), Number(s.version)]));
  let requirementKey = input.requirementKey ?? null;
  const spanExercise = input.spanExercise ? (getSpanTeachingProblem(input.spanExercise.problemId, input.spanExercise.version) ?? getSpanReservedProblem(input.spanExercise.problemId, input.spanExercise.version)) : null;
  const spanSpec = spanExercise ? { kind: "span", specVersion: "span-v1", problemId: spanExercise.id, version: Number(spanExercise.version), familyId: spanExercise.familyId, requirementKey: SPAN_REQUIREMENT_KEY, knowledgeComponents: spanExercise.knowledgeComponents, transfer: spanExercise.transfer ?? null } : null;
  if (input.spanExercise) {
    if (!spanExercise) throw learningError("VALIDATION", "span question version unavailable");
    if (!(session.source_ids as string[]).includes(input.spanExercise.sourceId)) throw learningError("VALIDATION", "span exercise source is outside session");
    if (session.skill_label !== SPAN_SKILL_LABEL) throw learningError("VALIDATION", "span exercise does not match session skill");
    requirementKey = SPAN_REQUIREMENT_KEY;
  }
  if (courseSpan && (!spanExercise || !courseSpan.allowedExerciseKeys.includes(spanExercise.id)
    || courseSpan.sessionId !== input.sessionId || input.problemId || input.problem || input.teachingBlock || input.matrixExercise)) {
    throw Object.assign(learningError("CONFLICT", "题目不属于本次已确认课程 span 范围。"), { reasonCode: "SPAN_COURSE_BINDING_CHANGED" });
  }
  let matrixExercise = input.matrixExercise ? createMatrixExerciseSpec(input.matrixExercise.exerciseKey, input.matrixExercise.variant) : null;
  if (input.matrixExercise) {
    if (!(session.source_ids as string[]).includes(input.matrixExercise.sourceId)) throw learningError("VALIDATION", "matrix exercise source is outside session");
    if (session.skill_label !== matrixExerciseSkillLabel(input.matrixExercise.exerciseKey)) throw learningError("VALIDATION", "matrix exercise does not match session skill");
    requirementKey = matrixExerciseRequirement(matrixExercise!);
  }
  if (input.teachingBlock) {
    if (input.requirementKey || input.problemId) throw learningError("VALIDATION", "teaching block sets its own question and requirement key");
    requirementKey = `teaching:${input.teachingBlock.blockId}:v${input.teachingBlock.contentVersion}`;
    const [activity] = await tx`SELECT goal_json FROM opening_teaching_activities WHERE id=${String(session.activity_id)}
      AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}`;
    const route = (activity?.goal_json as { courseRoute?: unknown } | undefined)?.courseRoute;
    if (route !== undefined) requirementKey = courseRouteActivityContextSchema.parse(route).requirementKey;
  }
  const intent = { sessionId: input.sessionId, problemId: input.problemId ?? null, problem: input.problem ?? null, requirementKey,
    ...(input.teachingBlock ? { teachingBlock: input.teachingBlock } : {}), ...(input.matrixExercise ? { matrixExercise: input.matrixExercise } : {}),
    ...(input.spanExercise ? { spanExercise: input.spanExercise } : {}), ...(input.contextAnchor ? { contextAnchor: input.contextAnchor } : {}) };
  const repair = session.activity_id ? await readOpeningSpanStagePlan(tx, scope, String(session.activity_id)) : null;
  if (repair && !isOpeningSpanRepairAttemptKey(String(session.activity_id), input.clientKey)) {
    throw learningError("CONFLICT", "本活动只接受服务端绑定的本题步骤题目请求。");
  }
  const replay = await tx`SELECT a.*,v.evaluation_spec,v.stem_snapshot AS item_stem_snapshot,v.source_id AS item_source_id FROM opening_learning_attempts a
    LEFT JOIN opening_learning_item_versions v ON v.id=a.item_version_id AND v.workspace_id=a.workspace_id AND v.owner_user_id=a.owner_user_id
    WHERE a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId} AND a.client_key=${input.clientKey}`;
  if (replay[0]) {
    const replayIntent = { ...replay[0].create_intent as Record<string, unknown> };
    delete replayIntent.spanValidation;
    delete replayIntent.reservedRetestQualification;
    delete replayIntent.spanCourseBinding;
    if (!isDeepStrictEqual(replayIntent, intent)) throw learningError("CONFLICT", "attempt clientKey payload conflict");
    const trusted = await readOpeningSpanCourseAttempt(tx, scope, replay[0], courseSpan);
    return { ...await readMappedAttempt(tx, scope, replay[0]), ...(trusted ? { courseRequirement: trusted.binding.requirement } : {}) };
  }
  if (input.matrixExercise) {
    const current = sourceVersions[input.matrixExercise.sourceId];
    if (input.matrixExercise.sourceVersion !== undefined && input.matrixExercise.sourceVersion !== current)
      throw learningError("CONFLICT", "对话关联的材料已更新，请核对原文后再开始。");
    await assertMatrixPractice(tx, scope, courseId, input.matrixExercise, current);
  }
  if (repair) {
    const prefix = `${"courseBinding" in repair ? "span-prerequisite" : "span-repair"}:${String(session.activity_id)}:v1:variant:retry:`;
    if (input.clientKey.startsWith(prefix) && input.clientKey !== `${prefix}${issued?.spanRepairRetryParentId}`) {
      throw learningError("CONFLICT", "同题重答只能由当前版本的阶段发题入口授权，不能通过普通作答入口创建。");
    }
    await assertOpeningSpanRepairAttempt(tx, scope, String(session.activity_id), input);
  }
  await assertOpeningSpanTutorOriginCurrent(tx, scope, String(session.activity_id));
  await assertOpeningCourseRouteCurrent(tx, scope, String(session.activity_id));
  const teachingQuestion = input.teachingBlock ? await readTeachingQuestionForAttempt(tx, scope,
    String(session.activity_id), input.teachingBlock, sourceVersions) : null;
  // An acknowledged attempt remains replayable after pause/completion, but a
  // dedicated span lesson must be resumed before it can issue another question.
  const spanActivities = await tx`SELECT status,checkpoint_json FROM opening_teaching_activities
    WHERE id=${String(session.activity_id)} AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
      AND create_intent->>'protocol'='span-lesson-v1' FOR SHARE`;
  if (spanActivities[0] && spanActivities[0].status !== "active") {
    throw learningError("CONFLICT", "paused or completed span lesson cannot accept new attempts");
  }
  const spanRetestId = (spanActivities[0]?.checkpoint_json as { spanLesson?: { retestId?: string | null } } | undefined)?.spanLesson?.retestId;
  const spanItemIdentity = spanExercise ? getSpanItemIdentity(spanExercise.id, spanExercise.version) : null;
  if (spanItemIdentity && spanItemIdentity.purpose !== (spanRetestId ? "retest" : "validation") && (spanRetestId || spanItemIdentity.purpose !== "teaching")) {
    throw learningError("VALIDATION", "span question purpose does not match persisted lesson binding");
  }
  if (spanRetestId) {
    // Binding and timing come from the persisted lesson, so callers cannot skip
    // preparation or omit a retestId to issue the reserved question early.
    const retests = await tx`SELECT not_before_at,recommended_at,scheduled_start_at FROM opening_retest_activities
      WHERE (id=${spanRetestId} OR candidate_id=${spanRetestId} OR candidate_reference_id=${spanRetestId}) AND workspace_id=${scope.workspaceId}
        AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId} AND requirement_key=${SPAN_REQUIREMENT_KEY}
        AND skill_label=${SPAN_SKILL_LABEL} AND status IN ('accepted','in_progress') FOR SHARE`;
    if (retests.length !== 1) throw learningError("VALIDATION", "延迟复测不属于本课程、尚未接受或已结束。");
    const retest = retests[0]!, [clock] = await tx`SELECT clock_timestamp() AS at`;
    assertRetestSubmitEarliestAllowed({ notBeforeAt: learningIso(retest.not_before_at), recommendedAt: learningIso(retest.recommended_at),
      scheduledStartAt: learningIso(retest.scheduled_start_at) }, learningIso(clock!.at)!);
  }
  let spanValidation: LearningAttempt["spanValidation"];
  if (spanExercise) {
    const history = await readOpeningSpanExposureHistory(tx, scope);
    const previous = history.familyIds.has(spanExercise.familyId) || history.unknownHistory;
    const repeatedContent = history.contentKeys.has(spanProblemContentKey(spanExercise));
    spanValidation = { eligible: spanItemIdentity?.purpose !== "teaching" && !previous && !repeatedContent, firstFamilyExposure: spanItemIdentity?.purpose !== "teaching" && !previous,
      reasonCode: history.unknownHistory ? "prior_span_identity_unknown" : repeatedContent ? "content_previously_issued" : previous ? "family_previously_issued" : null };
  }
  const savedIntent = { ...intent, ...(spanValidation ? { spanValidation } : {}),
    ...(courseSpan ? { spanCourseBinding: courseSpan.binding } : {}) };
  let problemId = input.problemId ?? null, itemVersionId: string | null = null, itemStem: string | null = null;
  // Older browser checkpoints still contain a material problem payload. Retain it
  // only as request identity; classroom content always comes from the saved revision.
  let problem = teachingQuestion ? undefined : input.problem;
  if (teachingQuestion) {
    const spec = teachingQuestion.spec;
    itemStem = Array.from(teachingQuestion.stem).slice(0, 2000).join("");
    const issued = await readOpeningReservedIssuedItem(tx, scope, String(session.activity_id), spec.blockId);
    const [saved] = await tx`SELECT problem_id,id FROM opening_learning_item_versions
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}
        AND activity_id=${String(session.activity_id)} AND teaching_revision_id=${spec.revisionId} AND teaching_block_id=${spec.blockId}
        AND evaluation_spec=${tx.json(spec)} ORDER BY created_at,id LIMIT 1`;
    if (issued) {
      // The issuer already created the sole canonical attempt. The actual web
      // caller prepares a session before discovering it; resume the original,
      // never create an unbound second attempt against an issued private key.
      const [original] = await tx`SELECT a.*,v.evaluation_spec,v.stem_snapshot AS item_stem_snapshot
        FROM opening_learning_attempts a JOIN opening_learning_item_versions v ON v.id=a.item_version_id
          AND v.workspace_id=a.workspace_id AND v.owner_user_id=a.owner_user_id
        WHERE a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId}
          AND a.activity_id=${String(session.activity_id)} AND a.item_version_id=${String(issued.id)}
          AND a.course_id=${courseId} AND a.problem_id=v.problem_id
          AND a.client_key=${`reserved-issued:${String(issued.reserved_question_id)}`} FOR SHARE OF a,v`;
      if (!original) throw learningError("CONFLICT", "保留题原始作答记录不可用，请返回原任务。");
      return readMappedAttempt(tx, scope, original);
    }
    const existing = saved;
    problemId = existing ? String(existing.problem_id) : randomUUID();
    itemVersionId = existing ? String(existing.id) : randomUUID();
    if (!existing) {
      const stem = Array.from(teachingQuestion.stem).slice(0, 2000).join("");
      await tx`INSERT INTO opening_problem_refs(problem_id,workspace_id,session_id,source_id,source_version,stem_snapshot,artifact_kind,teaching_revision_id,teaching_block_id)
        VALUES(${problemId},${scope.workspaceId},${input.sessionId},NULL,NULL,${stem},'unknown',${spec.revisionId},${spec.blockId})`;
      await tx`INSERT INTO opening_learning_item_versions(id,workspace_id,owner_user_id,course_id,activity_id,problem_id,
        source_id,source_version,stem_snapshot,artifact_kind,evaluation_spec,teaching_revision_id,teaching_block_id)
        VALUES(${itemVersionId},${scope.workspaceId},${scope.ownerUserId},${courseId},${String(session.activity_id)},${problemId},
          NULL,NULL,${stem},'unknown',${tx.json(spec)},${spec.revisionId},${spec.blockId})`;
    }
  }
  if (input.spanExercise && spanExercise && spanSpec) {
    const existing = await tx`SELECT problem_id FROM opening_learning_item_versions
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}
        AND source_id=${input.spanExercise.sourceId} AND source_version=${sourceVersions[input.spanExercise.sourceId]!}
        AND evaluation_spec=${tx.json(spanSpec)} ORDER BY created_at,id LIMIT 1`;
    problemId = existing[0] ? String(existing[0].problem_id) : null;
    if (!problemId) problem = { sourceId: input.spanExercise.sourceId, stemSnapshot: spanProblemStem(spanExercise), artifactKind: "unknown" };
  }
  if (input.matrixExercise && matrixExercise) {
    // Reopening the same catalogue question reuses its identity across sessions.
    // The course history lock serializes concurrent starts, including first creation.
    const existing = await tx`SELECT problem_id FROM opening_learning_item_versions
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}
        AND source_id=${input.matrixExercise.sourceId} AND source_version=${sourceVersions[input.matrixExercise.sourceId]!}
        AND evaluation_spec=${tx.json(matrixExercise)} ORDER BY created_at,id LIMIT 1`;
    problemId = existing[0] ? String(existing[0].problem_id) : null;
    if (!problemId) problem = { sourceId: input.matrixExercise.sourceId, stemSnapshot: matrixExerciseStem(matrixExercise), artifactKind: "unknown" };
  }
  if (problem) {
    if (problem.sourceId && !(session.source_ids as string[]).includes(problem.sourceId)) throw learningError("VALIDATION", "problem source is outside session");
    if (!problem.sourceId && (problem.chunkId != null || problem.physicalPage != null)) throw learningError("VALIDATION", "problem page and chunk require a material source");
    if (problem.chunkId && problem.sourceId) {
      const chunks = await tx`SELECT id FROM opening_source_chunks WHERE id=${problem.chunkId} AND source_id=${problem.sourceId}
        AND source_version=${sourceVersions[problem.sourceId]!} AND (${problem.physicalPage ?? null}::int IS NULL OR page=${problem.physicalPage ?? null})`;
      if (!chunks.length) throw learningError("VALIDATION", "problem chunk does not match captured source");
    }
    // Pasting the same saved question again must retain its prior answer/help
    // exposure across sessions. The course history lock serializes first creation.
    const existing = !problem.sourceId ? await tx`SELECT problem_id FROM opening_learning_item_versions
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND course_id=${courseId}
        AND source_id IS NULL AND teaching_revision_id IS NULL AND teaching_block_id IS NULL
        AND stem_snapshot=${problem.stemSnapshot}
      ORDER BY created_at,id LIMIT 1` : [];
    problemId = existing[0] ? String(existing[0].problem_id) : randomUUID();
    if (!existing.length) await tx`INSERT INTO opening_problem_refs(problem_id,workspace_id,session_id,source_id,source_version,physical_page,chunk_id,stem_snapshot,artifact_kind)
      VALUES (${problemId},${scope.workspaceId},${input.sessionId},${problem.sourceId ?? null},${problem.sourceId ? sourceVersions[problem.sourceId]! : null},${problem.physicalPage ?? null},${problem.chunkId ?? null},${problem.stemSnapshot},${problem.artifactKind})`;
  }
  if (problemId && !teachingQuestion) {
    const examItems = await tx`SELECT id FROM opening_learning_item_versions
      WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
        AND problem_id=${problemId} AND (evaluation_spec->>'kind'='exam_choice' OR teaching_revision_id IS NOT NULL) LIMIT 1`;
    if (examItems.length) throw learningError("CONFLICT", "这道题须在原课程或冲刺入口创建作答，不能复制为普通练习");
    const refs = await tx`SELECT p.* FROM opening_problem_refs p JOIN opening_learning_sessions l ON l.id=p.session_id
      WHERE p.problem_id=${problemId} AND p.workspace_id=${scope.workspaceId} AND l.owner_user_id=${scope.ownerUserId} AND l.course_id=${courseId} FOR SHARE OF p`;
    const ref = refs[0];
    if (!ref || (ref.source_id != null && !(session.source_ids as string[]).includes(String(ref.source_id)))) throw learningError("VALIDATION", "problem is outside the session course or sources");
    if (ref.source_id != null) sourceVersions[String(ref.source_id)] = Number(ref.source_version);
    itemStem = String(ref.stem_snapshot);
    const versions = await tx`SELECT id,evaluation_spec FROM opening_learning_item_versions WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
      AND problem_id=${problemId} AND source_id IS NOT DISTINCT FROM ${ref.source_id} AND source_version IS NOT DISTINCT FROM ${ref.source_version}
      AND stem_snapshot=${ref.stem_snapshot} AND artifact_kind=${ref.artifact_kind}
      AND chunk_id IS NOT DISTINCT FROM ${ref.chunk_id} AND physical_page IS NOT DISTINCT FROM ${ref.physical_page} ORDER BY created_at LIMIT 1`;
    itemVersionId = versions[0] ? String(versions[0].id) : randomUUID();
    if (versions[0]) matrixExercise = parseCanonicalMatrixExercise(versions[0].evaluation_spec);
    if (matrixExercise) {
      if (session.skill_label !== matrixExerciseSkillLabel(matrixExercise.exerciseKey)) throw learningError("VALIDATION", "matrix exercise does not match session skill");
      requirementKey = matrixExerciseRequirement(matrixExercise);
    }
    if (!versions.length) await tx`INSERT INTO opening_learning_item_versions(id,workspace_id,owner_user_id,course_id,activity_id,problem_id,source_id,source_version,physical_page,chunk_id,stem_snapshot,artifact_kind,evaluation_spec)
      VALUES (${itemVersionId},${scope.workspaceId},${scope.ownerUserId},${courseId},${String(session.activity_id)},${problemId},${ref.source_id},${ref.source_version},${ref.physical_page},${ref.chunk_id},${ref.stem_snapshot},${ref.artifact_kind},${spanSpec ? tx.json(spanSpec) : matrixExercise ? tx.json(matrixExercise) : null})`;
  }
  const contextAnchor = input.contextAnchor ? await resolveOpeningStudyContext(tx, scope, input.contextAnchor, {
    courseId, sessionId: input.sessionId, sourceIds: session.source_ids as string[],
  }) : undefined;
  if (contextAnchor?.itemVersionId && contextAnchor.itemVersionId !== itemVersionId) throw learningError("CONFLICT", "attempt item does not match context");
  if (contextAnchor?.attemptId) throw learningError("VALIDATION", "a new attempt cannot inherit another attempt anchor");
  const revision = await nextLearningHistoryRevision(tx, scope, courseId);
  const rows = await tx`INSERT INTO opening_learning_attempts(id,workspace_id,owner_user_id,session_id,course_id,activity_id,skill_label,requirement_key,problem_id,item_version_id,source_ids,source_versions,client_key,create_intent,history_revision,context_anchor)
    VALUES (${randomUUID()},${scope.workspaceId},${scope.ownerUserId},${input.sessionId},${courseId},${String(session.activity_id)},${session.skill_label},${requirementKey},${problemId},${itemVersionId},${session.source_ids},${tx.json(sourceVersions)},${input.clientKey},${tx.json(savedIntent as never)},${revision},${contextAnchor ? tx.json(contextAnchor) : null})
    ON CONFLICT (workspace_id,owner_user_id,client_key) DO NOTHING RETURNING *`;
  if (!rows[0]) throw learningError("CONFLICT", "attempt clientKey already used");
  const savedAnchor = await resolveOpeningStudyContext(tx, scope, { ...(input.contextAnchor ?? { purpose: "learning_help" as const }), attemptId: String(rows[0].id) }, {
    courseId, sessionId: input.sessionId, sourceIds: session.source_ids as string[],
  });
  await tx`UPDATE opening_learning_attempts SET context_anchor=${tx.json(savedAnchor)} WHERE id=${String(rows[0].id)}`;
  if (repair) await inheritOpeningSpanRepairRetryHelp(tx, scope, String(session.activity_id), input.clientKey, String(rows[0].id));
  await captureOpeningLearnerShadowPredictions(tx, scope, String(rows[0].id));
  await readOpeningSpanCourseAttempt(tx, scope, rows[0], courseSpan);
  return { ...mapLearningAttempt({ ...rows[0], context_anchor: savedAnchor, evaluation_spec: teachingQuestion?.spec ?? spanSpec ?? matrixExercise, item_stem_snapshot: itemStem }),
    ...(courseSpan ? { courseRequirement: courseSpan.binding.requirement } : {}) };

}

export function createOpeningLearningAttemptRepository(sql: Sql) {
  return {
    /** Select and record under the existing workspace history lock, including unsubmitted items. */
    async createSpanWorked(scope: Scope, input: { sessionId: string; sourceId: string; clientKey: string }): Promise<LearningAttempt> {
      return sql.begin(async tx => {
        await lockWorkspaceLearningHistory(tx, scope);
        const [existing] = await tx`SELECT create_intent FROM opening_learning_attempts WHERE workspace_id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} AND client_key=${input.clientKey}`;
        const original = (existing?.create_intent as LearningAttemptCreateInput | undefined)?.spanExercise;
        const session = await lockLearningSession(tx, scope, input.sessionId);
        const courseSpan = await readOpeningSpanCourseBinding(tx, scope, String(session.activity_id));
        const history = original ? null : await readOpeningSpanExposureHistory(tx, scope);
        const problem = original ? getSpanTeachingProblem(original.problemId, original.version)
          : (courseSpan ? courseSpan.allowedExerciseKeys.map(id => getSpanTeachingProblem(id)).filter((problem): problem is NonNullable<typeof problem> => problem !== null)
            : listSpanWorkedProblems()).find(candidate => !history!.unknownHistory && !history!.contentKeys.has(spanProblemContentKey(candidate)));
        if (!problem) throw learningError("CONFLICT", "未展示的教学示范不足，请保留已有学习记录。");
        return createOpeningLearningAttemptInTx(tx, scope, { sessionId: input.sessionId, clientKey: input.clientKey,
          spanExercise: { sourceId: input.sourceId, problemId: problem.id, version: Number(problem.version) } });
      }) as Promise<LearningAttempt>;
    },
    async get(scope: Scope, id: string): Promise<LearningAttempt | null> {
      const rows = await sql`SELECT a.*,v.evaluation_spec,v.stem_snapshot AS item_stem_snapshot,v.source_id AS item_source_id FROM opening_learning_attempts a JOIN workspaces w ON w.id=a.workspace_id
        LEFT JOIN opening_learning_item_versions v ON v.id=a.item_version_id AND v.workspace_id=a.workspace_id AND v.owner_user_id=a.owner_user_id
        WHERE a.id=${id} AND a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId} AND w.owner_user_id=${scope.ownerUserId}`;
      if (!rows[0]) return null;
      const trusted = await readOpeningSpanCourseAttempt(sql, scope, rows[0]);
      return { ...await readMappedAttempt(sql, scope, rows[0]), ...(trusted ? { courseRequirement: trusted.binding.requirement } : {}) };
    },
    async create(scope: Scope, input: LearningAttemptCreateInput): Promise<LearningAttempt> {
      return sql.begin(tx => createOpeningLearningAttemptInTx(tx, scope, input)) as Promise<LearningAttempt>;
    },

    /** Activity-scoped attempts with optional observation outcome for resume (V2-14). */
    async listByActivity(
      scope: Scope,
      activityId: string,
      limit = 100,
    ): Promise<
      Array<
        LearningAttempt & {
          outcome: string | null;
          assistance: string | null;
        }
      >
    > {
      const capped = Math.min(Math.max(1, limit), 100);
      const rows = await sql`
        SELECT a.*, v.evaluation_spec,v.stem_snapshot AS item_stem_snapshot,v.source_id AS item_source_id,
          o.outcome AS obs_outcome,
          o.assistance AS obs_assistance
        FROM opening_learning_attempts a
        JOIN workspaces w ON w.id = a.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
        LEFT JOIN opening_learning_item_versions v ON v.id=a.item_version_id AND v.workspace_id=a.workspace_id AND v.owner_user_id=a.owner_user_id
        LEFT JOIN opening_learning_observations o
          ON o.id = a.observation_id
          AND o.workspace_id = a.workspace_id
          AND o.owner_user_id = a.owner_user_id
        WHERE a.workspace_id = ${scope.workspaceId}
          AND a.owner_user_id = ${scope.ownerUserId}
          AND a.activity_id = ${activityId}
        ORDER BY a.started_at DESC, a.id
        LIMIT ${capped}`;
      return Promise.all(rows.map(async (row) => {
        const r = row as Record<string, unknown>;
        let trusted: Awaited<ReturnType<typeof readOpeningSpanCourseAttempt>> = null;
        try { trusted = await readOpeningSpanCourseAttempt(sql, scope, r); }
        catch (error) {
          if (!/^SPAN_(?:COURSE_BINDING_CHANGED|PREREQUISITE_(?:RELATION_CHANGED|EVIDENCE_CHANGED|SOURCE_UNAVAILABLE|CONTENT_UNSUPPORTED|PLAN_UNSUPPORTED|RECEIPT_MISMATCH))$/.test((error as {reasonCode?:string}).reasonCode ?? "")) throw error;
          // List is historical: preserve original questions without projecting current authority.
        }
        return {
          ...await readMappedAttempt(sql, scope, r),
          ...(trusted ? { courseRequirement: trusted.binding.requirement } : {}),
          outcome: (r.obs_outcome ?? null) as string | null,
          assistance: (r.obs_assistance ?? null) as string | null,
        };
      }));
    },

    async assertAccess(scope: Scope, id: string) {
      return sql.begin(async (tx) => {
        await lockLearningOwner(tx, scope);
        const rows = await tx`SELECT a.*,v.evaluation_spec,v.stem_snapshot AS item_stem_snapshot,v.source_id AS item_source_id FROM opening_learning_attempts a
          LEFT JOIN opening_learning_item_versions v ON v.id=a.item_version_id AND v.workspace_id=a.workspace_id AND v.owner_user_id=a.owner_user_id
          WHERE a.id=${id} AND a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId}`;
        if (!rows[0]) throw learningError("NOT_FOUND", "attempt not found");
        try { await admitLearningSources(tx, scope, rows[0].source_ids as string[]); }
        catch (error) {
          if ((error as {code?:string}).code !== "VALIDATION") throw error;
          await readOpeningSpanCourseBinding(tx, scope, String(rows[0].activity_id));
          throw error;
        }
        const trusted = await readOpeningSpanCourseAttempt(tx, scope, rows[0]);
        return { ...await readMappedAttempt(tx, scope, rows[0]), ...(trusted ? { courseRequirement: trusted.binding.requirement } : {}) };
      });
    },
  };
}

/**
 * Read effective-head observation IDs whose submitted attempt recorded `pre_answer_confidence = 'confident'`.
 * Scoped strictly to workspace + owner and filtered to caller-provided qualified head IDs.
 */
export async function readOpeningConfidentObservationIds(
  sql: Sql | TransactionSql,
  scope: Scope,
  observationIds: readonly string[],
): Promise<Set<string>> {
  const uniqueIds = [...new Set(observationIds)];
  if (!uniqueIds.length) return new Set();
  const rows = await sql`
    SELECT DISTINCT COALESCE(root.effective_head_id, root.id) AS head_id
    FROM opening_learning_attempts a
    JOIN opening_learning_observations obs
      ON obs.id = a.observation_id
      AND obs.workspace_id = a.workspace_id
      AND obs.owner_user_id = a.owner_user_id
    JOIN opening_learning_observations root
      ON root.id = COALESCE(obs.root_observation_id, obs.id)
      AND root.workspace_id = obs.workspace_id
      AND root.owner_user_id = obs.owner_user_id
    WHERE a.workspace_id = ${scope.workspaceId}
      AND a.owner_user_id = ${scope.ownerUserId}
      AND a.pre_answer_confidence = 'confident'
      AND COALESCE(root.effective_head_id, root.id) = ANY(${uniqueIds}::uuid[])
  `;
  return new Set(rows.map(row => String(row.head_id)));
}
