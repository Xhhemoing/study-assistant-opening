import { resolveOpeningStudyContext } from "./opening-study-context";
import { isDeepStrictEqual } from "node:util";
import { helpInputSnapshotSchema } from "@aistudy/contracts";
import { assertOpeningHelpInputSnapshot } from "./opening-study-exposure";

export interface OpeningDualMasteryHelpRelease {
  readonly id: string;
  readonly learnerId: string;
  readonly releasedAt: string | null;
  readonly delivered: true;
  readonly serverSequence: number | null;
  readonly kind: "instruction" | "hint" | "solution";
  readonly level: "hinted" | "revealed";
  readonly supportDomain: "language" | "math" | "unknown";
  readonly origin?: "assistant" | "history_solution" | string | null;
  readonly postSubmissionOnAttempt?: boolean;
  readonly sessionId?: string | null;
  readonly attemptId: string | null;
  readonly problemId: string | null;
  readonly conceptKey: string | null;
  readonly windowId?: string | null;
}

export interface ListReleasedHelpForDualMasteryInput {
  readonly courseId: string;
  readonly conceptKey: string;
  readonly problemId?: string | null;
  readonly attemptId?: string | null;
  readonly activityId?: string | null;
  readonly sessionId?: string | null;
  readonly skillLabel?: string | null;
  readonly windowId?: string | null;
  readonly windowStart?: string | Date | null;
}
import { invalidateOpeningLearningEligibility } from "./opening-learning-eligibility";
import type { Sql, TransactionSql } from "postgres";
import type { HelpExposure, Scope, StudyContextAnchor } from "@aistudy/contracts";
import { admitLearningSources, learningError, learningIso, lockLearningHistory, lockLearningSession, nextLearningHistoryRevision, nextWorkspaceLearningHistoryRevision } from "./opening-learning-facts";

function mapDeliveredHelp(row: Record<string, unknown>): HelpExposure {
  const kindRaw = row.kind;
  const kind =
    kindRaw === "instruction" || kindRaw === "hint" || kindRaw === "solution"
      ? kindRaw
      : "hint";
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    attemptId: (row.attempt_id ?? null) as string | null,
    problemId: row.problem_id as string | null,
    itemVersionId: (row.item_version_id ?? null) as string | null | undefined,
    activityId: (row.activity_id ?? null) as string | null | undefined,
    turnId: String(row.turn_id),
    kind,
    level: row.level as HelpExposure["level"],
    hintStage: (row.hint_stage ?? null) as HelpExposure["hintStage"],
    initiatedBy: (row.initiated_by ?? null) as HelpExposure["initiatedBy"],
    delivered: true,
    helpInputSnapshot: row.help_input_snapshot == null ? null : helpInputSnapshotSchema.parse(row.help_input_snapshot),
    createdAt: learningIso(row.created_at)!,
    deliveredAt: learningIso(row.delivered_at),
    historyRevision: Number(row.history_revision),
  };
}

/** Called after the completed assistant turn is persisted, in that same transaction. */
type TutorHelpInput = Omit<HelpExposure, "createdAt"> & { createdAt?: string; contextAnchor?: StudyContextAnchor; supportDomain?: "language" | "math" | "unknown" };
export function insertOpeningDeliveredHelp(tx: TransactionSql, scope: Scope, input: TutorHelpInput, options: { generatedOnly: true }): Promise<void>;
export function insertOpeningDeliveredHelp(tx: TransactionSql, scope: Scope, input: TutorHelpInput): Promise<HelpExposure>;
export async function insertOpeningDeliveredHelp(tx: TransactionSql, scope: Scope, input: TutorHelpInput, options: { generatedOnly?: boolean } = {}): Promise<HelpExposure | void> {
  if (input.delivered !== true) throw learningError("VALIDATION", "help must be persisted and retrievable");
  if (!input.kind) throw learningError("VALIDATION", "help exposure requires kind");
  const session = await lockLearningSession(tx, scope, input.sessionId);
  await lockLearningHistory(tx, scope, String(session.course_id));
  await admitLearningSources(tx, scope, session.source_ids as string[]);
  const turns = await tx`SELECT t.id FROM opening_turns t JOIN opening_conversations c ON c.id=t.conversation_id AND c.workspace_id=t.workspace_id
    WHERE t.id=${input.turnId} AND t.workspace_id=${scope.workspaceId} AND c.owner_user_id=${scope.ownerUserId}
      AND t.role='assistant' AND t.status='complete' AND t.learning_session_id=${input.sessionId}
      AND t.attempt_id IS NOT DISTINCT FROM ${input.attemptId ?? null}::uuid FOR SHARE OF t`;
  if (!turns.length) throw learningError("VALIDATION", "delivered help requires a retrievable completed assistant turn with the same attempt");
  const attempts = input.attemptId ? await tx`SELECT * FROM opening_learning_attempts WHERE id=${input.attemptId}
    AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} AND session_id=${input.sessionId} FOR UPDATE` : [];
  if (input.attemptId && !attempts[0]) throw learningError("VALIDATION", "help attempt does not belong to session");
  const problemId = attempts[0] ? attempts[0].problem_id as string | null : input.problemId;
  if (attempts[0] && input.problemId && input.problemId !== problemId) throw learningError("VALIDATION", "help problem does not match attempt");
  const activityId = (session.activity_id as string | null | undefined) ?? null;
  const itemVersionId = (attempts[0]?.item_version_id as string | null | undefined) ?? input.itemVersionId ?? null;
  if (input.activityId && input.activityId !== activityId) throw learningError("VALIDATION", "help activity does not match session");
  if (input.itemVersionId && attempts[0] && input.itemVersionId !== itemVersionId) throw learningError("VALIDATION", "help item version does not match attempt");
  const selectedAnchor = input.contextAnchor;
  const contextAnchor = selectedAnchor ? await resolveOpeningStudyContext(tx, scope, selectedAnchor, {
    sessionId: input.sessionId, attemptId: input.attemptId,
  }) : { purpose: "learning_help" as const, courseId: session.course_id as string | null, activityId,
    attemptId: input.attemptId ?? null, itemVersionId };
  const existing = await tx`SELECT * FROM opening_help_exposures WHERE id=${input.id} AND workspace_id=${scope.workspaceId}`;
  if (existing[0]) {
    const saved = mapDeliveredHelp(existing[0]);
    if (saved.sessionId !== input.sessionId || saved.turnId !== input.turnId || saved.level !== input.level
      || saved.kind !== input.kind
      || (saved.hintStage != null && saved.hintStage !== (input.hintStage ?? null))
      || (saved.initiatedBy != null && (saved.initiatedBy !== (input.initiatedBy ?? null) || saved.hintStage !== (input.hintStage ?? null)))
      || (saved.helpInputSnapshot != null && !isDeepStrictEqual(saved.helpInputSnapshot, input.helpInputSnapshot ?? null))
      || saved.attemptId !== (input.attemptId ?? null) || saved.problemId !== problemId) {
      throw learningError("CONFLICT", "help exposure ID payload conflict");
    }
    if (options.generatedOnly) return;
    return saved;
  }
  await assertOpeningHelpInputSnapshot(tx, scope, input.helpInputSnapshot, input.turnId);
  const revision = options.generatedOnly ? 0 : await nextLearningHistoryRevision(tx, scope, String(session.course_id));
  const workspaceRevision = options.generatedOnly ? null : await nextWorkspaceLearningHistoryRevision(tx, scope);
  const rows = await tx`INSERT INTO opening_help_exposures(id,workspace_id,session_id,problem_id,turn_id,level,delivered,attempt_id,delivered_at,history_revision,kind,activity_id,item_version_id,owner_user_id,course_id,context_anchor,release_key,exposure_origin,support_domain,generated_at,released_at,workspace_history_revision,hint_stage,initiated_by,help_input_snapshot)
    VALUES (${input.id},${scope.workspaceId},${input.sessionId},${problemId},${input.turnId},${input.level},${!options.generatedOnly},${input.attemptId ?? null},${options.generatedOnly ? null : tx`clock_timestamp()`},${revision},${input.kind},${activityId},${itemVersionId},${scope.ownerUserId},${session.course_id},${tx.json(contextAnchor)},
      ${`assistant:${input.turnId}`},'assistant',${input.supportDomain ?? "unknown"},clock_timestamp(),${options.generatedOnly ? null : tx`clock_timestamp()`},${workspaceRevision},${input.hintStage ?? null},${input.initiatedBy ?? null},${input.helpInputSnapshot ? tx.json(input.helpInputSnapshot) : null}) RETURNING *`;
  if (options.generatedOnly) return;
  const affected = await tx`SELECT DISTINCT COALESCE(o.root_observation_id,o.id) AS root_id FROM opening_learning_observations o
    JOIN opening_learning_sessions origin ON origin.id=o.session_id AND origin.workspace_id=o.workspace_id AND origin.owner_user_id=o.owner_user_id
    WHERE o.workspace_id=${scope.workspaceId} AND o.owner_user_id=${scope.ownerUserId} AND origin.course_id=${session.course_id}
      AND (o.attempt_id=${input.attemptId ?? null} OR o.problem_id=${problemId}
        OR (${input.attemptId == null && problemId == null} AND o.session_id=${input.sessionId}))`;
  await invalidateOpeningLearningEligibility(tx, scope, { rootIds: affected.map(row => String(row.root_id)) });
  return mapDeliveredHelp(rows[0]!);
}

/** Activity-scoped delivered help for LearningResume (V2-14). Max 100 newest. */
export async function listDeliveredHelpByActivity(
  sql: Sql,
  scope: Scope,
  activityId: string,
  limit = 100,
): Promise<HelpExposure[]> {
  const capped = Math.min(Math.max(1, limit), 100);
  const rows = await sql`
    SELECT h.* FROM opening_help_exposures h
    JOIN workspaces w ON w.id = h.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
    WHERE h.workspace_id = ${scope.workspaceId}
      AND h.activity_id = ${activityId}
      AND h.delivered = TRUE
      AND h.turn_id IS NOT NULL
      AND h.session_id IS NOT NULL
      AND (h.released_at IS NOT NULL OR h.release_key IS NULL)
    ORDER BY h.delivered_at DESC NULLS LAST, h.created_at DESC, h.id
    LIMIT ${capped}`;
  return rows.map((row) => mapDeliveredHelp(row as Record<string, unknown>));
}

function normalizeNonEmptyText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeConceptRequirementKey(value: unknown): string | null {
  const trimmed = normalizeNonEmptyText(value);
  if (!trimmed || trimmed.startsWith("teaching:")) return null;
  return trimmed;
}

function normalizeSkillKey(value: unknown): string | null {
  const trimmed = normalizeNonEmptyText(value);
  return trimmed ? trimmed.replace(/\s+/g, " ").toLowerCase() : null;
}

/**
 * Server-ordered help releases for dual-mastery ledger evaluation.
 * Strictly ignores unreleased background pre-generations (`delivered = FALSE` or `released_at IS NULL` with `release_key`).
 */
export async function listReleasedHelpForDualMastery(
  sql: Sql,
  scope: Scope,
  input: ListReleasedHelpForDualMasteryInput,
): Promise<OpeningDualMasteryHelpRelease[]> {
  const windowStartIso =
    input.windowStart == null
      ? null
      : input.windowStart instanceof Date
        ? input.windowStart.toISOString()
        : String(input.windowStart).trim() || null;
  const normalizedInputConceptReqKey = normalizeConceptRequirementKey(input.conceptKey);
  const normalizedInputConceptSkill = normalizeSkillKey(input.conceptKey);
  const normalizedInputSkill = normalizeSkillKey(input.skillLabel);

  const rows = await sql`
    SELECT h.id, h.attempt_id, h.problem_id, h.session_id, h.kind, h.level, h.support_domain,
           h.exposure_origin,
           COALESCE(h.released_at, h.delivered_at, h.created_at) AS effective_released_at,
           h.workspace_history_revision,
           a.submitted_at AS bound_attempt_submitted_at,
           COALESCE(
             CASE WHEN a.requirement_key LIKE 'teaching:%' THEN NULL ELSE a.requirement_key END,
             act.goal_json->'courseRoute'->>'requirementKey',
             h.release_intent->'originReference'->>'requirementKey'
           ) AS resolved_requirement_key,
           COALESCE(
             a.skill_label,
             s.skill_label,
             h.release_intent->'originReference'->>'skillLabel'
           ) AS resolved_skill_label,
           COALESCE(h.activity_id, a.activity_id, s.activity_id) AS resolved_activity_id,
           target_att.activity_id AS target_activity_id,
           target_att.session_id AS target_session_id,
           target_att.skill_label AS target_skill_label,
           target_att.requirement_key AS target_requirement_key
    FROM opening_help_exposures h
    JOIN workspaces w ON w.id = h.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
    LEFT JOIN opening_learning_attempts a
      ON a.id = h.attempt_id AND a.workspace_id = h.workspace_id AND a.owner_user_id = ${scope.ownerUserId}
    LEFT JOIN opening_learning_sessions s
      ON s.id = h.session_id AND s.workspace_id = h.workspace_id AND s.owner_user_id = ${scope.ownerUserId}
    LEFT JOIN opening_teaching_activities act
      ON act.id = COALESCE(h.activity_id, a.activity_id, s.activity_id)
     AND act.workspace_id = h.workspace_id
     AND act.owner_user_id = ${scope.ownerUserId}
    LEFT JOIN opening_learning_attempts target_att
      ON ${input.attemptId != null}
     AND target_att.id = ${input.attemptId ?? null}::uuid
     AND target_att.workspace_id = h.workspace_id
     AND target_att.owner_user_id = ${scope.ownerUserId}
    WHERE h.workspace_id = ${scope.workspaceId}
      AND COALESCE(h.owner_user_id, w.owner_user_id) = ${scope.ownerUserId}
      AND h.course_id = ${input.courseId}
      AND h.delivered = TRUE
      AND (h.released_at IS NOT NULL OR h.release_key IS NULL)
      AND (
        ${windowStartIso == null}
        OR (${input.attemptId != null} AND h.attempt_id = ${input.attemptId ?? null}::uuid)
        OR (${input.problemId != null} AND h.problem_id = ${input.problemId ?? null}::uuid)
        OR COALESCE(h.released_at, h.delivered_at, h.created_at) >= ${windowStartIso}::timestamptz
      )
    ORDER BY effective_released_at ASC, h.workspace_history_revision ASC NULLS LAST, h.id ASC`;

  return rows.flatMap((row) => {
    const attemptId = (row.attempt_id ?? null) as string | null;
    const problemId = (row.problem_id ?? null) as string | null;
    const sessionId = (row.session_id ?? null) as string | null;
    const rowActivityId = (row.resolved_activity_id ?? null) as string | null;
    const rowReqKey = normalizeConceptRequirementKey(row.resolved_requirement_key);
    const rowSkill = normalizeSkillKey(row.resolved_skill_label);
    const targetActivityId = input.activityId ?? ((row.target_activity_id ?? null) as string | null);
    const targetSessionId = input.sessionId ?? ((row.target_session_id ?? null) as string | null);
    const targetSkill = normalizedInputSkill ?? normalizeSkillKey(row.target_skill_label);
    const targetReqKey = normalizeConceptRequirementKey(row.target_requirement_key);

    const exactTargetMatch =
      (input.attemptId != null && attemptId === input.attemptId) ||
      (input.problemId != null && problemId === input.problemId);
    const hasExplicitSkillConflict =
      rowSkill != null && targetSkill != null && rowSkill !== targetSkill;

    let matchesTargetConcept = false;
    if (exactTargetMatch) {
      matchesTargetConcept = true;
    } else if (hasExplicitSkillConflict) {
      matchesTargetConcept = false;
    } else if (rowReqKey != null && targetReqKey != null) {
      matchesTargetConcept = rowReqKey === targetReqKey;
    } else if (rowReqKey != null) {
      matchesTargetConcept =
        normalizedInputConceptReqKey != null && rowReqKey === normalizedInputConceptReqKey;
    } else if (targetReqKey != null) {
      matchesTargetConcept =
        (rowSkill != null && targetSkill != null && rowSkill === targetSkill) ||
        (targetActivityId != null && rowActivityId === targetActivityId) ||
        (targetSessionId != null && sessionId === targetSessionId);
    } else if (rowSkill != null && targetSkill != null) {
      matchesTargetConcept = rowSkill === targetSkill;
    } else if (
      (targetActivityId != null && rowActivityId === targetActivityId) ||
      (targetSessionId != null && sessionId === targetSessionId) ||
      (rowSkill != null &&
        normalizedInputConceptSkill != null &&
        rowSkill === normalizedInputConceptSkill) ||
      (attemptId == null && problemId == null && rowActivityId == null && rowSkill == null)
    ) {
      matchesTargetConcept = true;
    }

    if (!matchesTargetConcept) {
      return [];
    }

    const releasedAt = learningIso(row.effective_released_at);
    const boundSubmittedAt = learningIso(row.bound_attempt_submitted_at);
    const origin = typeof row.exposure_origin === "string" ? row.exposure_origin : null;
    const postSubmissionOnAttempt =
      origin === "history_solution" ||
      (attemptId != null &&
        boundSubmittedAt != null &&
        releasedAt != null &&
        Date.parse(releasedAt) > Date.parse(boundSubmittedAt));

    return [
      {
        id: String(row.id),
        learnerId: scope.ownerUserId,
        releasedAt,
        delivered: true,
        serverSequence:
          row.workspace_history_revision == null ? null : Number(row.workspace_history_revision),
        kind: (row.kind as OpeningDualMasteryHelpRelease["kind"]) ?? "hint",
        level: (row.level as OpeningDualMasteryHelpRelease["level"]) ?? "hinted",
        supportDomain:
          (row.support_domain as OpeningDualMasteryHelpRelease["supportDomain"]) ?? "unknown",
        origin,
        postSubmissionOnAttempt,
        sessionId,
        attemptId,
        problemId,
        conceptKey: input.conceptKey,
        windowId: input.windowId ?? rowActivityId ?? null,
      },
    ];
  });
}
