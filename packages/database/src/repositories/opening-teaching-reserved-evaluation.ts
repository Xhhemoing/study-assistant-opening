import { isDeepStrictEqual } from "node:util";
import type { LearningObservation, Scope, TeachingBlockRef } from "@aistudy/contracts";
import { courseRouteActivityContextSchema, teachingQuestionInteractionSchema } from "@aistudy/contracts";
import { evaluateTeachingAnswer } from "@aistudy/domain";
import type { Sql, TransactionSql } from "postgres";
import { evaluateReservedRetestQualification, readOpeningReservedKey } from "./opening-course-reserved-selection";
import { assertCourseReservedReplay } from "./opening-course-route-reserved-start";
import { reservedArithmeticGradingPrompt, reservedArithmeticIdentity } from "./opening-reserved-arithmetic-identity";
import { learningError } from "./opening-learning-facts";
import type { TeachingQuestionSpec } from "./opening-teaching-question";

type Block = { id: string; type: string; content: Record<string, unknown> };

/** The canonical issued attempt and its original pin own both grading and the pre-issue receipt. */
export async function evaluateOpeningTeachingReservedAttempt(tx: TransactionSql, scope: Scope,
  attempt: Record<string, unknown>, spec: TeachingQuestionSpec, answer: string, declared: LearningObservation["assistance"] = "unknown",
  referenceUsed = false, hasWorkSource = false) {
  if (spec.answerBlockId !== null || Object.keys(spec).some(field => !["kind", "specVersion", "activityId", "teachingUnitId",
    "contentVersion", "documentId", "revisionId", "revisionNumber", "blockId", "answerBlockId", "sourceRefs", "courseRequirement"].includes(field))) return null;
  const [row] = await tx`SELECT v.evaluation_spec,v.stem_snapshot,r.blocks,s.block_order,s.source_refs,a.*,
      q.id AS reserved_id,q.identity_ref_id,q.pre_issue_history_revision,q.issued_at,q.reservation_demand,
      q.requirement_id AS reserved_requirement_id,q.requirement_revision AS reserved_requirement_revision
    FROM opening_course_reserved_questions q
    JOIN opening_learning_item_versions v ON v.id=q.issued_item_version_id AND v.workspace_id=q.workspace_id AND v.owner_user_id=q.owner_user_id
      AND v.activity_id=q.reserved_activity_id
    JOIN opening_teaching_activities a ON a.id=v.activity_id AND a.workspace_id=v.workspace_id AND a.owner_user_id=v.owner_user_id
    JOIN opening_teaching_activity_specs s ON s.activity_id=a.id AND s.workspace_id=a.workspace_id AND s.owner_user_id=a.owner_user_id
    JOIN opening_teaching_units u ON u.id=s.teaching_unit_id AND u.workspace_id=s.workspace_id AND u.owner_user_id=s.owner_user_id AND u.document_id=s.document_id
    JOIN library_revisions r ON r.id=v.teaching_revision_id AND r.workspace_id=v.workspace_id
      AND r.document_id=s.document_id AND r.revision_number=s.revision_number
    JOIN library_documents d ON d.id=r.document_id AND d.workspace_id=r.workspace_id
    WHERE q.workspace_id=${scope.workspaceId} AND q.owner_user_id=${scope.ownerUserId} AND q.state='issued'
      AND v.id=${String(attempt.item_version_id)} AND v.problem_id=${String(attempt.problem_id)}
      AND a.id=${spec.activityId} AND a.course_id=${String(attempt.course_id)} AND q.course_id=a.course_id
      AND a.status='active' AND a.content_version=${spec.contentVersion} AND s.version=a.content_version
      AND s.teaching_unit_id=${spec.teachingUnitId} AND s.document_id=${spec.documentId}
      AND r.id=${spec.revisionId} AND r.revision_number=${spec.revisionNumber}
      AND v.teaching_block_id=${spec.blockId} AND r.lifecycle='published' AND d.lifecycle='published'
      AND d.current_revision_number=r.revision_number FOR SHARE OF q,v,a,s,u,r,d`;
  if (!row || !isDeepStrictEqual(row.evaluation_spec, spec) || !Array.isArray(row.blocks) || !Array.isArray(row.block_order)) return null;
  // Issuance publishes exactly one prompt. Reject shadow bodies, extra conditions,
  // interactions or keys rather than silently dropping data from the public stem.
  const blocks = row.blocks as Block[], order = row.block_order as TeachingBlockRef[];
  if (blocks.length !== 1 || order.length !== 1 || order[0]?.blockId !== spec.blockId
    || order[0].role !== "prompt" || order[0].blockType !== "prompt" || order[0].position !== 0) return null;
  const prompt = blocks[0];
  if (!prompt || prompt.id !== spec.blockId || prompt.type !== "prompt" || !prompt.content
    || Object.keys(prompt.content).some(field => !["text", "interaction"].includes(field))) return null;
  const body = prompt.content.text, interaction = teachingQuestionInteractionSchema.safeParse(prompt.content.interaction);
  if (typeof body !== "string" || !interaction.success || interaction.data.kind !== "numeric" || interaction.data.unit !== undefined
    || row.stem_snapshot !== body) return null;
  const exact = reservedArithmeticIdentity(body);
  if (!exact) return null;
  const gradingPrompt = reservedArithmeticGradingPrompt(body, exact.expression);
  if (gradingPrompt === null) return null;
  const privateKey = await readOpeningReservedKey(tx, scope, String(attempt.item_version_id));
  if (!privateKey || privateKey.text !== body || !isDeepStrictEqual(privateKey.interaction, interaction.data)
    || !isDeepStrictEqual(privateKey.sourceRefs, row.source_refs) || !isDeepStrictEqual(spec.sourceRefs, row.source_refs)) return null;
  const binding = spec.courseRequirement;
  if (!binding || binding.id !== row.reserved_requirement_id || binding.revision !== Number(row.reserved_requirement_revision)
    || binding.requirementKey !== "arithmetic") return null;
  const goal = row.goal_json as { courseRoute?: unknown; reservedStart?: { taskId?: string; taskVersion?: number };
    learningBudget?: { minutes?: number } } | null;
  const route = courseRouteActivityContextSchema.safeParse(goal?.courseRoute).data, receipt = goal?.reservedStart;
  const minutes = goal?.learningBudget?.minutes;
  if (!route || !receipt || typeof receipt.taskId !== "string" || typeof receipt.taskVersion !== "number" || !Number.isSafeInteger(receipt.taskVersion)
    || typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < 5 || minutes > 180
    || route.requirementId !== binding.id || route.requirementRevision !== binding.revision
    || route.stableSkillId !== binding.stableSkillId || route.requirementKey !== binding.requirementKey) return null;
  const [bindingRow] = await tx`SELECT requirement.id FROM course_requirements requirement
    JOIN opening_retest_activities retest ON retest.id=${route.retestId ?? null} AND retest.course_id=requirement.course_id
      AND retest.workspace_id=requirement.workspace_id AND retest.owner_user_id=requirement.owner_user_id
    WHERE requirement.id=${binding.id} AND requirement.workspace_id=${scope.workspaceId} AND requirement.owner_user_id=${scope.ownerUserId}
      AND requirement.verification->>'kind'='exact' AND retest.task_id=${receipt.taskId}
      AND retest.task_id::text=${(row.create_intent as { taskId?: string })?.taskId ?? null}
      AND retest.learning_protocol->>'protocolId'='course-route-delayed-v1'
      AND retest.learning_protocol->>'goalId'=${route.goalId}
      AND retest.learning_protocol->>'requirementId'=${binding.id}
      AND retest.learning_protocol->>'stableSkillId'=${binding.stableSkillId} FOR SHARE OF requirement,retest`;
  if (!bindingRow) throw learningError("CONFLICT", "保留复测的原始任务或要求绑定已变化。");
  // Reuse the ORIGINAL receipt: full current protocol, task version and purpose
  // CAS checks run under the submit transaction. Never capture a replacement pin.
  await assertCourseReservedReplay(tx as unknown as Sql, tx, scope, String(attempt.course_id), row, {
    goalId: route.goalId, expectedGoalRevision: route.goalRevision, requirementId: binding.id,
    expectedRequirementRevision: binding.revision, taskId: receipt.taskId, expectedTaskVersion: receipt.taskVersion,
    minutes, clientKey: "reserved-evaluation",
  });
  const outcome = evaluateTeachingAnswer(gradingPrompt, interaction.data, privateKey.answer, answer);
  if (!outcome || outcome === "unparseable") return null;
  // History delivery can bind an item instead of an attempt. Keep unscoped help eligible for matching.
  const [facts] = await tx`WITH delivered AS (
      SELECT h.level,h.kind FROM opening_help_exposures h
      LEFT JOIN opening_learning_sessions l ON l.id=h.session_id AND l.workspace_id=h.workspace_id AND l.owner_user_id=${scope.ownerUserId}
      LEFT JOIN opening_learning_attempts bound ON bound.id=h.attempt_id
      LEFT JOIN opening_learning_item_versions item ON item.id=h.item_version_id AND item.workspace_id=h.workspace_id AND item.owner_user_id=${scope.ownerUserId}
      LEFT JOIN opening_teaching_activities act ON act.id=COALESCE(h.activity_id,item.activity_id,l.activity_id)
        AND act.workspace_id=h.workspace_id AND act.owner_user_id=${scope.ownerUserId}
      WHERE h.workspace_id=${scope.workspaceId} AND h.delivered
        AND (h.owner_user_id IS NULL OR h.owner_user_id=${scope.ownerUserId})
        AND (h.course_id IS NULL OR h.course_id=${String(attempt.course_id)})
        AND (l.course_id IS NULL OR l.course_id=${String(attempt.course_id)})
        AND h.support_domain IS DISTINCT FROM 'language' AND h.kind IS DISTINCT FROM 'instruction'
        AND (bound.course_id IS NULL OR bound.course_id=${String(attempt.course_id)})
        AND (bound.requirement_key IS NULL OR bound.requirement_key=${binding.requirementKey})
        AND (h.release_intent->'originReference'->>'requirementKey' IS NULL OR h.release_intent->'originReference'->>'requirementKey'=${binding.requirementKey})
        AND (item.course_id IS NULL OR item.course_id=${String(attempt.course_id)})
        AND (COALESCE(item.evaluation_spec->'courseRequirement'->>'requirementKey',item.evaluation_spec->>'requirementKey') IS NULL
          OR COALESCE(item.evaluation_spec->'courseRequirement'->>'requirementKey',item.evaluation_spec->>'requirementKey')=${binding.requirementKey})
        AND (item.evaluation_spec->'courseRequirement'->>'id' IS NULL OR item.evaluation_spec->'courseRequirement'->>'id'=${binding.id})
        AND (act.course_id IS NULL OR act.course_id=${String(attempt.course_id)})
        AND (act.goal_json->'courseRoute'->>'requirementKey' IS NULL OR act.goal_json->'courseRoute'->>'requirementKey'=${binding.requirementKey})
        AND (act.goal_json->'courseRoute'->>'requirementId' IS NULL OR act.goal_json->'courseRoute'->>'requirementId'=${binding.id})
        AND (h.attempt_id=${String(attempt.id)} OR h.problem_id=${String(attempt.problem_id)}
          OR h.context_anchor->>'activityId'=${spec.activityId}
          OR COALESCE(h.released_at,h.delivered_at,h.created_at)>=${row.issued_at ?? null}
          OR h.workspace_history_revision > ${row.pre_issue_history_revision ?? null}))
    SELECT
      EXISTS(SELECT 1 FROM opening_course_question_exposures e WHERE e.workspace_id=q.workspace_id AND e.owner_user_id=q.owner_user_id
        AND e.surface_key='issued:'||q.id::text AND e.identity_ref_id=q.identity_ref_id AND e.item_version_id=q.issued_item_version_id
        AND e.kind='presented' AND e.history_revision>=q.pre_issue_history_revision
        AND e.exact_content->'expressions'=jsonb_build_array(${exact.expression}::text)
        AND e.source_versions=q.source_versions) AS issued_match,
      EXISTS(SELECT 1 FROM opening_course_question_exposure_coverage c WHERE c.workspace_id=q.workspace_id
        AND c.owner_user_id=q.owner_user_id AND NOT c.invalidated FOR SHARE) AS intact,
      NOT EXISTS(SELECT 1 FROM opening_learning_observations o WHERE o.workspace_id=q.workspace_id
        AND o.owner_user_id=q.owner_user_id AND (o.attempt_id=a.id OR o.item_version_id=a.item_version_id OR o.problem_id=a.problem_id)) AS first_answer,
      NOT EXISTS(SELECT 1 FROM opening_study_intent_events e WHERE e.workspace_id=q.workspace_id AND e.owner_user_id=q.owner_user_id
        AND e.attempt_id=a.id AND e.payload->'signals' ?| ARRAY['copied_answer','guessed']) AS unaided_response,
      NOT EXISTS(SELECT 1 FROM delivered) AS no_help,
      NOT EXISTS(SELECT 1 FROM delivered WHERE level='revealed' OR kind='solution') AS no_reveal
    FROM opening_course_reserved_questions q
    JOIN opening_learning_attempts a ON a.id=${String(attempt.id)} AND a.item_version_id=q.issued_item_version_id
      AND a.workspace_id=q.workspace_id AND a.owner_user_id=q.owner_user_id AND a.activity_id=q.reserved_activity_id
      AND a.client_key='reserved-issued:'||q.id::text AND a.submitted_at IS NULL
    WHERE q.id=${String(row.reserved_id)} AND q.workspace_id=${scope.workspaceId} AND q.owner_user_id=${scope.ownerUserId}`;
  const historyComplete = row.pre_issue_history_revision != null && facts?.intact === true;
  const noHelp = facts?.no_help === true && declared !== "hinted" && declared !== "revealed";
  const noReveal = facts?.no_reveal === true && declared !== "revealed" && !referenceUsed;
  const qualification = evaluateReservedRetestQualification({
    contentCurrent: true, purposeCurrent: true, sourcesCurrent: true, stableIdentity: facts?.issued_match === true,
    preIssueHistoryComplete: historyComplete,
    previouslyUnseen: historyComplete && (row.reservation_demand as { kind?: unknown } | null)?.kind === "new_family",
    noHelp, noAnswerReveal: noReveal,
    independentBlindSolve: facts?.first_answer === true && facts.unaided_response === true && noHelp && noReveal && !hasWorkSource,
  });
  return { evaluatorVersion: "teaching-key-exact-v1" as const, specVersion: "teaching-key-v1" as const,
    decision: outcome, outcome, reasonCodes: [outcome === "correct" ? "teaching_key_match" : "teaching_key_mismatch"],
    priorFeedback: false, reservedQualification: qualification,
    reservedAssistance: facts?.no_reveal === false || declared === "revealed" || referenceUsed ? "revealed" as const
      : facts?.no_help === false || declared === "hinted" ? "hinted" as const
      : qualification.eligible ? "independent" as const : declared };
}
