import { orderBackupMisconceptionRevisions, uuidList } from "../../../domain/src/opening/backup-validation";
import { projectBackupFormalGoalReferences, projectBackupCourseMilestoneReferences, unavailableBackupMemoryLineage } from "@aistudy/domain";
import { retainBackupEventChains } from "@aistudy/domain/native";
import { isPrivateExamActivity, privateExamDocumentIds, projectOpeningBackupCardSources, projectOpeningBackupProvenance, readBackupLibrary, readBackupNoteProvenance } from "./opening-backup-library";
import { readBackupCourseAssets } from "./opening-backup-course-assets";
import { readOpeningBackupCourseRecords } from "./opening-backup-course-records";
import { readOpeningBackupLearningLinks } from "./opening-backup-learning-links";
import { retainCompleteObservationChains } from "./opening-backup-observation-chains";
import type { TransactionSql } from "postgres";
import { includedProblem as currentProblem, includedTurn as currentTurn } from "./opening-backup-record-predicates";
import { cleanUuidSources, memoryNotExcluded, includedLearningSession } from "./opening-backup-record-privacy";
import type { OpeningBackupTable } from "./opening-backup-records";

import { readOpeningBackupVersionRows } from "./opening-backup-versions";
// Historical backup admission only; live candidate admission retains current-version checks.
const includedTurn = (tx: TransactionSql, id: string, userId: string, turn: Parameters<typeof currentTurn>[3]) => currentTurn(tx, id, userId, turn, true);
const includedProblem = (tx: TransactionSql, id: string, userId: string, problem: Parameters<typeof currentProblem>[3], session?: Parameters<typeof currentProblem>[4]) => currentProblem(tx, id, userId, problem, session, true);
type Rows = Record<string, unknown>[];
const asRows = (value: unknown): Rows => [...(value as Rows)];

/** Fixed inventory queries. Table names stay static; callers own the transaction and owner gate. */
export async function readOpeningBackupTableRows(
  tx: TransactionSql,
  id: string,
  userId: string,
  options?: { asOf?: Date },
): Promise<Record<OpeningBackupTable, Rows>> {
  const tables = {} as Record<OpeningBackupTable, Rows>;
  tables.opening_sources = asRows(await tx`
    SELECT id, workspace_id, name, mime, bytes, sha256, version, upload_state, parse_state, error, created_at, updated_at,
      processing_policy, processing_region, policy_revision
    FROM opening_sources s
    WHERE s.workspace_id = ${id} AND s.upload_state = 'uploaded'
      AND NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id = ${id} AND e.source_id = s.id
        AND (NOT e.source_policy_managed OR e.memory_id IS NOT NULL OR e.asset_deleted_at IS NOT NULL OR s.processing_policy = 'regional_cloud'))
    ORDER BY s.id`);
  Object.assign(tables, await readOpeningBackupCourseRecords(tx, id, tables.opening_sources.map(row => row.id as string)));
  tables.opening_source_chunks = asRows(await tx`
    SELECT c.id, c.source_id, c.source_version, c.page, c.slide_label, c.start_ms, c.end_ms, c.text, c.created_at, c.native_extraction
    FROM opening_source_chunks c
    JOIN opening_sources s ON s.id = c.source_id AND s.workspace_id = ${id}
      AND s.upload_state = 'uploaded'
    WHERE NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id = ${id} AND e.source_id = c.source_id
      AND (NOT e.source_policy_managed OR e.memory_id IS NOT NULL OR e.asset_deleted_at IS NOT NULL OR s.processing_policy = 'regional_cloud'))
      AND (s.processing_policy<>'read_only' OR c.native_extraction OR s.mime IN ('text/plain','text/markdown','text/html'))
    ORDER BY c.id`);
  tables.opening_conversations = asRows(await tx`
    SELECT id, workspace_id, owner_user_id, title, course_id, created_at, updated_at
    FROM opening_conversations WHERE workspace_id = ${id} AND owner_user_id = ${userId} ORDER BY id`);
  tables.opening_turns = asRows(await tx`
    SELECT t.id, t.workspace_id, t.conversation_id, t.role, t.text, t.mode, t.status, t.client_key,
      t.learning_session_id, t.current_page, t.chunk_id, t.source_ids, t.citations, t.created_at,
      t.intent_hash, t.source_versions, t.context_source_refs, t.attempt_id,t.query_system,t.system_query,t.context_anchor,t.composer_purpose,t.help_input_snapshot
    FROM opening_turns t
    WHERE ${includedTurn(tx, id, userId, "t")}
    ORDER BY t.id`);
  const privateExams = await privateExamDocumentIds(tx, id);
  tables.opening_teaching_activities = asRows(await tx`
    SELECT a.id, a.workspace_id, a.owner_user_id, a.course_id, a.status, a.generate_status,
      a.intent_kind, a.intent_summary, a.source_ids, a.goal_json, a.path_version, a.content_version,
      a.checkpoint_json, a.client_key, a.create_intent, a.created_at, a.updated_at
    FROM opening_teaching_activities a
    WHERE a.workspace_id = ${id} AND a.owner_user_id = ${userId}
      AND ${cleanUuidSources(tx, id, tx`a.source_ids`)}
      AND NOT ${isPrivateExamActivity(tx, privateExams)}
      AND NOT (
        jsonb_typeof(a.create_intent) = 'object'
        AND (a.create_intent->>'sourceTurnId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND EXISTS (
          SELECT 1 FROM opening_turns t
          JOIN opening_conversations c ON c.id = t.conversation_id
            AND c.workspace_id = ${id} AND c.owner_user_id = ${userId}
          WHERE t.id = (a.create_intent->>'sourceTurnId')::uuid
            AND t.workspace_id = ${id}
            AND t.role = 'user'
            AND c.course_id IS NOT DISTINCT FROM a.course_id
        )
        AND NOT ${includedTurn(tx, id, userId, tx`(a.create_intent->>'sourceTurnId')::uuid`)}
      )
    ORDER BY a.id`);
  tables.opening_teaching_units = asRows(await tx`
    SELECT u.id, u.workspace_id, u.owner_user_id, u.title, u.document_id, u.current_revision_number,
      u.goals_json, u.verification_status, u.generation_config, u.version, u.created_at, u.updated_at
    FROM opening_teaching_units u
    WHERE u.workspace_id = ${id} AND u.owner_user_id = ${userId}
    ORDER BY u.id`);
  tables.opening_teaching_activity_specs = asRows(await tx`
    SELECT s.id, s.workspace_id, s.owner_user_id, s.activity_id, s.teaching_unit_id, s.document_id,
      s.revision_number, s.block_order, s.source_refs, s.goals_json, s.verification_status,
      s.generation_config, s.version, s.created_at, s.updated_at
    FROM opening_teaching_activity_specs s
    WHERE s.workspace_id = ${id} AND s.owner_user_id = ${userId}
    ORDER BY s.id`);
  tables.opening_learning_sessions = asRows(await tx`
    SELECT l.id, l.workspace_id, l.owner_user_id, l.course_id, l.activity_id, l.skill_label, l.source_ids, l.created_at
    FROM opening_learning_sessions l
    WHERE l.workspace_id = ${id} AND l.owner_user_id = ${userId} AND ${includedLearningSession(tx, id, userId, tx`l.id`)}
    ORDER BY l.id`);
  tables.opening_problem_refs = asRows(await tx`
    SELECT p.problem_id, p.workspace_id, p.session_id, p.source_id, p.source_version, p.physical_page,
      p.chunk_id, p.stem_snapshot, p.artifact_kind, p.teaching_revision_id, p.teaching_block_id, p.updated_at
    FROM opening_problem_refs p
    WHERE ${includedProblem(tx, id, userId, "p")}
      AND NOT EXISTS (SELECT 1 FROM library_revisions r WHERE r.id=p.teaching_revision_id AND r.document_id=ANY(${privateExams}::uuid[]))
    ORDER BY p.problem_id`);
  tables.opening_help_exposures = asRows(await tx`
    SELECT h.id, h.workspace_id, h.session_id, h.problem_id, h.turn_id, h.level, h.delivered, h.created_at, h.attempt_id, h.delivered_at, h.history_revision,
      h.kind, h.activity_id, h.item_version_id, h.owner_user_id, h.course_id, h.release_key, h.release_intent, h.context_anchor,
      h.exposure_origin, h.support_domain, h.hint_stage, h.initiated_by, h.help_input_snapshot, h.generated_at, h.released_at, h.acknowledged_at, h.workspace_history_revision
    FROM opening_help_exposures h
    LEFT JOIN opening_learning_sessions l ON l.id = h.session_id AND l.workspace_id = ${id} AND l.owner_user_id = ${userId}
    WHERE h.workspace_id = ${id}
      AND (h.owner_user_id = ${userId} OR (h.owner_user_id IS NULL AND l.owner_user_id = ${userId}))
      AND (h.session_id IS NULL OR ${includedLearningSession(tx, id, userId, tx`h.session_id`)})
      AND (h.activity_id IS NULL OR EXISTS (SELECT 1 FROM opening_teaching_activities backup_activity
        WHERE backup_activity.id=h.activity_id AND backup_activity.workspace_id=${id} AND backup_activity.owner_user_id=${userId}
          AND ${cleanUuidSources(tx,id,tx`backup_activity.source_ids`)}))
      AND (h.problem_id IS NULL OR ${includedProblem(tx, id, userId, () => tx`h.problem_id`, () => tx`h.session_id`)})
      AND (h.turn_id IS NULL OR ${includedTurn(tx, id, userId, tx`h.turn_id`)})
    ORDER BY h.id`).map(row => ({ ...row, workspace_history_revision: row.workspace_history_revision == null ? null : Number(row.workspace_history_revision) }));
  tables.opening_learning_observations = asRows(await tx`
    SELECT o.id, o.workspace_id, o.owner_user_id, o.session_id, o.course_id, o.activity_id, o.skill_label, o.source_ids,
      o.problem_id, a.id AS retest_id, o.answer, o.outcome, o.assistance, o.client_key, o.occurred_at,
      o.source_turn_ids, o.verdict_source, o.reference_source_id, o.evidence_verdict,
      o.attempt_id, o.item_version_id, o.requirement_key, o.started_at, o.submitted_at, o.recorded_at,
      o.source_versions, o.reference_check, o.submitted_intent, o.history_revision, o.workspace_history_revision,
      o.root_observation_id,o.revises_observation_id,o.revision_kind,o.revision_reason,o.actor_id,o.effective_head_id,o.server_evaluation,o.ai_evaluation,
      o.answer_revision,o.grading_work_source,o.grading_operation_id,o.auto_grade_enqueued_at
    FROM opening_learning_observations o
    JOIN opening_learning_sessions l ON l.id = o.session_id AND l.workspace_id = ${id} AND l.owner_user_id = ${userId}
    LEFT JOIN LATERAL (
      SELECT a.id
      FROM opening_retest_activities a
      WHERE a.workspace_id = ${id} AND a.owner_user_id = ${userId}
        AND a.course_id = o.course_id AND a.skill_label = o.skill_label
        AND (a.id = o.retest_id OR a.candidate_id = o.retest_id OR a.candidate_reference_id = o.retest_id)
      ORDER BY (a.id = o.retest_id) DESC, a.id
      LIMIT 1
    ) a ON true
    WHERE o.workspace_id = ${id} AND o.owner_user_id = ${userId}
      AND ${includedLearningSession(tx, id, userId, tx`o.session_id`)}
      AND ${cleanUuidSources(tx, id, tx`l.source_ids`)}
      AND ${cleanUuidSources(tx, id, tx`o.source_ids`)}
      AND (o.reference_source_id IS NULL OR EXISTS (
        SELECT 1 FROM opening_sources s
        WHERE s.id = o.reference_source_id AND s.workspace_id = ${id} AND s.upload_state = 'uploaded'
          AND NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id = ${id} AND e.source_id = s.id)
      ))
      AND NOT EXISTS (
        SELECT 1 FROM unnest(o.source_turn_ids) ref(turn_id) WHERE NOT ${includedTurn(tx, id, userId, tx`ref.turn_id`)}
      )
      AND (o.problem_id IS NULL OR ${includedProblem(tx, id, userId, () => tx`o.problem_id`, () => tx`o.session_id`)})
    ORDER BY o.id`)
    .map(row => ({ ...row, workspace_history_revision: Number(row.workspace_history_revision) }));
  tables.opening_skill_evidence = asRows(await tx`
    SELECT e.id, e.workspace_id, e.owner_user_id, e.course_id, e.node_id, e.observation_id, e.dimension, e.created_at
    FROM opening_skill_evidence e
    WHERE e.workspace_id = ${id} AND e.owner_user_id = ${userId}
    ORDER BY e.id`);
    tables.opening_assistant_candidates = asRows(await tx`
    SELECT a.id, a.workspace_id, a.conversation_id, a.source_turn_id, a.source_ids, a.payload, a.status, a.created_at, a.updated_at,
      a.task_accept_client_key, a.task_accept_intent, a.task_result_ref
    FROM opening_assistant_candidates a
    JOIN opening_conversations c ON c.id = a.conversation_id AND c.workspace_id = ${id} AND c.owner_user_id = ${userId}
    WHERE a.workspace_id = ${id} AND jsonb_typeof(a.source_ids) = 'array'
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(a.source_ids) = 'array' THEN a.source_ids ELSE '[]'::jsonb END) source_ref(id)
        WHERE NOT EXISTS (
          SELECT 1 FROM opening_sources s WHERE s.id::text = lower(source_ref.id) AND s.workspace_id = ${id} AND s.upload_state = 'uploaded'
        ) OR EXISTS (
          SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id = ${id} AND e.source_id::text = lower(source_ref.id)
        )
      )
      AND ${includedTurn(tx, id, userId, tx`a.source_turn_id`)}
    ORDER BY a.id`);
  tables.opening_memories = asRows(await tx`
    SELECT m.id, m.workspace_id, m.course_id, m.kind, m.text, m.source_turn_ids, m.version, m.expires_at,
      m.status, m.last_decision_client_key, m.created_at, m.updated_at
    FROM opening_memories m
    WHERE m.workspace_id = ${id} AND m.status <> 'deleted' AND jsonb_typeof(m.source_turn_ids) = 'array'
      AND CASE WHEN jsonb_typeof(m.source_turn_ids) = 'array' THEN jsonb_array_length(m.source_turn_ids) > 0 ELSE false END
      AND ${memoryNotExcluded(tx, id)}
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(m.source_turn_ids) = 'array' THEN m.source_turn_ids ELSE '[]'::jsonb END) ref(turn_id)
        WHERE NOT ${includedTurn(tx, id, userId, tx`CASE WHEN ref.turn_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN ref.turn_id::uuid ELSE NULL END`)}
      )
    ORDER BY m.id`);
  tables.opening_privacy_exclusions = asRows(await tx`
    SELECT e.id, e.workspace_id, e.source_id, e.memory_id, e.deleted_at, e.asset_deleted_at, e.source_policy_managed
    FROM opening_privacy_exclusions e
    WHERE e.workspace_id = ${id}
      AND (NOT e.source_policy_managed OR e.memory_id IS NOT NULL OR e.asset_deleted_at IS NOT NULL)
      AND NOT (
        e.source_id IS NOT NULL
        AND e.memory_id IS NULL
        AND e.id::text = overlay(e.source_id::text placing '8' from 15 for 1)
      )
    ORDER BY e.source_id`);
  tables.opening_tasks = asRows(await tx`
    SELECT id, workspace_id, owner_user_id, title, minutes, due_at, due_text, priority, status, version,
      candidate_id, client_key, course_id, skill_label, requirement_key, origin, not_before, close_source, created_at, updated_at
    FROM opening_tasks WHERE workspace_id = ${id} AND owner_user_id = ${userId} ORDER BY id`);
  tables.opening_plan_feedback = asRows(await tx`
    SELECT f.id, f.workspace_id, f.owner_user_id, f.task_id, f.task_version, f.action, f.reason,
      f.origin, f.requirement_key, f.suggestion_kind, f.not_before, f.recorded_at
    FROM opening_plan_feedback f
    JOIN opening_tasks t ON t.id=f.task_id AND t.workspace_id=f.workspace_id AND t.owner_user_id=f.owner_user_id
    WHERE f.workspace_id=${id} AND f.owner_user_id=${userId} ORDER BY f.id`);
  tables.opening_retest_activities = asRows(await tx`
    SELECT id, workspace_id, owner_user_id, course_id, skill_label, requirement_key, purpose, evidence_cycle_id,
      NULL::uuid AS candidate_id, COALESCE(candidate_reference_id,candidate_id) AS candidate_reference_id,
      learning_protocol,accept_client_key,task_id, status, result, version, snoozed_until, proposed_at, accepted_at, started_at,
      completed_at, declined_at, cancelled_at, invalidated_at, superseded_at, not_before_at, recommended_at,
      scheduled_start_at, deadline_at,
      CASE WHEN candidate_id IS NULL OR learning_protocol IS NOT NULL THEN reason
        ELSE left(concat_ws(';', reason, 'candidate_reference_unresolved'), 200)
      END AS reason,
      reopened_from_activity_id, created_at, updated_at
    FROM opening_retest_activities WHERE workspace_id = ${id} AND owner_user_id = ${userId} ORDER BY id`);
  tables.opening_timetable_sessions = asRows(await tx`
    SELECT id, workspace_id, owner_user_id, course_name, course_id, weekday, weeks, start_period, end_period, created_at
    FROM opening_timetable_sessions WHERE workspace_id = ${id} AND owner_user_id = ${userId} ORDER BY id`);
  tables.opening_hard_blocks = asRows(await tx`
    SELECT id, workspace_id, owner_user_id, day, start_at, end_at, kind, source, created_at
    FROM opening_hard_blocks WHERE workspace_id = ${id} AND owner_user_id = ${userId} ORDER BY id`);
  tables.opening_plan_state = asRows(await tx`
    SELECT workspace_id, day, accepted_version, accepted_blocks, hard_blocks_fingerprint, updated_at
    FROM opening_plan_state WHERE workspace_id = ${id} ORDER BY day`);
  tables.opening_plan_drafts = asRows(await tx`
    SELECT id, workspace_id, owner_user_id, day, version, base_version, status, blocks, unscheduled_task_ids,
      input_snapshot, hard_blocks_fingerprint, propose_client_key, origin, suggested_tasks, reasons, strategy_version,
      created_at, updated_at
    FROM opening_plan_drafts WHERE workspace_id = ${id} AND owner_user_id = ${userId} ORDER BY id`);
  tables.opening_plan_acceptances = asRows(await tx`
    SELECT a.workspace_id, a.client_key, a.draft_id, a.day, a.accepted_version, a.payload_hash, a.created_at, a.source, a.before_blocks, a.created_task_versions,
      a.undone_at, a.undo_client_key, a.undo_result_version, a.undo_intent, a.undo_result
    FROM opening_plan_acceptances a
    JOIN opening_plan_drafts d ON d.id = a.draft_id AND d.workspace_id = ${id} AND d.owner_user_id = ${userId}
    WHERE a.workspace_id = ${id} ORDER BY a.client_key`);
  tables.opening_suggestion_feedback = asRows(await tx`
    SELECT f.id, f.workspace_id, f.owner_user_id, f.draft_id, f.day, f.suggestion_key, f.identity, f.suggestion_kind,
      f.course_id, f.requirement_key, f.reason, f.recorded_at, f.client_key, f.intent
    FROM opening_suggestion_feedback f JOIN opening_plan_drafts d ON d.id=f.draft_id
      AND d.workspace_id=f.workspace_id AND d.owner_user_id=f.owner_user_id
    WHERE f.workspace_id=${id} AND f.owner_user_id=${userId} ORDER BY f.id`);
  tables.opening_source_versions = asRows(await readOpeningBackupVersionRows(tx, { workspaceId: id, ownerUserId: userId }))
    .map(row => ({ ...row, bytes: row.bytes === null ? null : Number(row.bytes) }));
  tables.opening_workspace_history_revisions = asRows(await tx`
    SELECT workspace_id, owner_user_id, revision FROM opening_workspace_history_revisions
    WHERE workspace_id=${id} AND owner_user_id=${userId}`)
    .map(row => ({ ...row, revision: Number(row.revision) }));
  tables.opening_learning_history_revisions = asRows(await tx`
    SELECT workspace_id, owner_user_id, course_id, revision FROM opening_learning_history_revisions
    WHERE workspace_id=${id} AND owner_user_id=${userId} ORDER BY course_id`);
  tables.opening_learning_activity_history_revisions = asRows(await tx`
    SELECT workspace_id, owner_user_id, activity_id, revision FROM opening_learning_activity_history_revisions
    WHERE workspace_id=${id} AND owner_user_id=${userId} ORDER BY activity_id`)
    .map(row => ({ ...row, revision: Number(row.revision) }));
  tables.opening_learning_item_versions = asRows(await tx`
    SELECT v.id,v.workspace_id,v.owner_user_id,v.course_id,v.activity_id,v.problem_id,v.source_id,v.source_version,
      v.physical_page,v.chunk_id,v.stem_snapshot,v.artifact_kind,NULL::jsonb AS evaluation_spec,v.teaching_revision_id,v.teaching_block_id,v.created_at
    FROM opening_learning_item_versions v WHERE v.workspace_id=${id} AND v.owner_user_id=${userId}
      AND NOT EXISTS (SELECT 1 FROM library_revisions r WHERE r.id=v.teaching_revision_id AND r.document_id=ANY(${privateExams}::uuid[]))
      AND (v.source_id IS NULL OR ${cleanUuidSources(tx,id,tx`ARRAY[v.source_id]`)})
      AND ${includedProblem(tx,id,userId,() => tx`v.problem_id`,() => tx`(SELECT original.session_id FROM opening_problem_refs original
        WHERE original.problem_id=v.problem_id AND original.workspace_id=v.workspace_id)`)}
      AND EXISTS (SELECT 1 FROM opening_teaching_activities backup_activity WHERE backup_activity.id=v.activity_id
        AND backup_activity.workspace_id=${id} AND backup_activity.owner_user_id=${userId}
        AND ${cleanUuidSources(tx,id,tx`backup_activity.source_ids`)}) ORDER BY v.id`);
  tables.opening_learning_attempts = asRows(await tx`
    SELECT a.id,a.workspace_id,a.owner_user_id,a.session_id,a.course_id,a.activity_id,a.skill_label,a.requirement_key,
      a.problem_id,a.item_version_id,a.source_ids,a.source_versions,a.started_at,a.submitted_at,a.observation_id,
      a.client_key,CASE WHEN jsonb_typeof(a.create_intent->'examSprint')='object' THEN a.create_intent #- '{examSprint,partSnapshot}'
        ELSE a.create_intent END AS create_intent,a.history_revision,a.context_anchor,a.pre_answer_confidence
    FROM opening_learning_attempts a WHERE a.workspace_id=${id} AND a.owner_user_id=${userId}
      AND ${includedLearningSession(tx,id,userId,tx`a.session_id`)}
      AND ${cleanUuidSources(tx,id,tx`a.source_ids`)} ORDER BY a.id`);
  const lineage = asRows(await tx`SELECT id,root_observation_id,revises_observation_id,effective_head_id FROM opening_learning_observations WHERE workspace_id=${id} AND owner_user_id=${userId}`);
  // Preserve complete references when a privacy exclusion removes any part of a learning fact.
  const sourceIds = new Set(tables.opening_sources.map(row => typeof row.id === "string" ? row.id.toLowerCase() : row.id));
  const conversationsById = new Map(tables.opening_conversations.map(row => [row.id, row]));
  const initialUserTurnCourse = new Map<string, unknown>();
  const memoryEvaluationTime = (options?.asOf ?? new Date()).getTime();
  const canonicalId = (value: unknown) => typeof value === "string" ? value.toLowerCase() : value;
  for (const turn of tables.opening_turns) {
    const conv = conversationsById.get(turn.conversation_id);
    if (turn.role === "user" && typeof turn.id === "string" && conv && conv.workspace_id === id && conv.owner_user_id === userId) {
      initialUserTurnCourse.set(turn.id.toLowerCase(), conv.course_id ?? null);
    }
  }
  const initialActivityIds = new Set(tables.opening_teaching_activities.map(row => row.id));
  const initialAssociatedUnits = new Set(tables.opening_teaching_activity_specs.map(row => row.teaching_unit_id));
  tables.opening_teaching_activity_specs = tables.opening_teaching_activity_specs.filter(row => initialActivityIds.has(row.activity_id));
  const initialKeptUnits = new Set(tables.opening_teaching_activity_specs.map(row => row.teaching_unit_id));
  tables.opening_teaching_units = tables.opening_teaching_units.filter(row => !initialAssociatedUnits.has(row.id) || initialKeptUnits.has(row.id));
  const expectedSpecCounts = new Map<unknown, number>();
  for (const spec of tables.opening_teaching_activity_specs) {
    expectedSpecCounts.set(spec.activity_id, (expectedSpecCounts.get(spec.activity_id) ?? 0) + 1);
  }
  const versionsIncluded = (value: unknown) => value === null || (value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(source => sourceIds.has(source.toLowerCase())));
  let libraryTables!: Awaited<ReturnType<typeof readBackupLibrary>>;
  let activityIds!: Set<unknown>;
  let sessionIds!: Set<unknown>;
  let problemIds!: Set<unknown>;
  let itemIds!: Set<unknown>;
  let attemptIds!: Set<unknown>;
  let turnIds!: Set<unknown>;
  let admittedAnchor!: (row: Record<string, unknown>) => boolean;
  const noteProvenance = await readBackupNoteProvenance(tx, id);
  // Each pass rereads library content. Keep the original answer labels after block-order projection.
  const originalSpecs = tables.opening_teaching_activity_specs;
  for (;;) {
    const currentActivityIds = new Set(tables.opening_teaching_activities.map(row => row.id));
    if (tables.opening_teaching_activity_specs.some(row => !currentActivityIds.has(row.activity_id))) {
      const unitsFromSpecs = new Set(tables.opening_teaching_activity_specs.map(row => row.teaching_unit_id));
      tables.opening_teaching_activity_specs = tables.opening_teaching_activity_specs.filter(row => currentActivityIds.has(row.activity_id));
      const keptUnitsAfterDrop = new Set(tables.opening_teaching_activity_specs.map(row => row.teaching_unit_id));
      tables.opening_teaching_units = tables.opening_teaching_units.filter(row => !unitsFromSpecs.has(row.id) || keptUnitsAfterDrop.has(row.id));
    }
    libraryTables = await readBackupLibrary(tx, id, tables, privateExams, noteProvenance, originalSpecs);
    const specsAfterLibrary = new Map<unknown, number>();
    for (const spec of tables.opening_teaching_activity_specs) {
      specsAfterLibrary.set(spec.activity_id, (specsAfterLibrary.get(spec.activity_id) ?? 0) + 1);
    }
    const droppedSpecActivities = new Set(
      tables.opening_teaching_activities
        .filter(act => (specsAfterLibrary.get(act.id) ?? 0) < (expectedSpecCounts.get(act.id) ?? 0))
        .map(act => act.id),
    );
    if (droppedSpecActivities.size > 0) {
      tables.opening_teaching_activities = tables.opening_teaching_activities.filter(row => !droppedSpecActivities.has(row.id));
      continue;
    }
    const admittedRevisionIds = new Set(libraryTables.library_revisions.map(row => row.id));
    activityIds = new Set(tables.opening_teaching_activities.map(row => row.id));
    tables.opening_learning_sessions = tables.opening_learning_sessions.filter(row => activityIds.has(row.activity_id));
    sessionIds = new Set(tables.opening_learning_sessions.map(row => row.id));
    tables.opening_problem_refs = tables.opening_problem_refs.filter(row =>
      sessionIds.has(row.session_id) && (row.teaching_revision_id == null || admittedRevisionIds.has(row.teaching_revision_id)));
    problemIds = new Set(tables.opening_problem_refs.map(row => row.problem_id));
    tables.opening_learning_item_versions = tables.opening_learning_item_versions.filter(row =>
      activityIds.has(row.activity_id) && problemIds.has(row.problem_id)
      && (row.teaching_revision_id == null || admittedRevisionIds.has(row.teaching_revision_id)));
    admittedAnchor = (row: Record<string, unknown>) => {
      const anchor = row.context_anchor as { activityId?: string; contentVersion?: number; blockId?: string } | null;
      if (anchor?.activityId && !activityIds.has(anchor.activityId)) return false;
      if (anchor?.blockId != null) {
        return tables.opening_teaching_activity_specs.some(spec =>
          spec.activity_id === anchor.activityId
          && spec.version === anchor.contentVersion
          && Array.isArray(spec.block_order)
          && (spec.block_order as Record<string, unknown>[]).some(block => block.blockId === anchor.blockId));
      }
      return true;
    };
    tables.opening_learning_observations = tables.opening_learning_observations.filter(row =>
      sessionIds.has(row.session_id) && activityIds.has(row.activity_id) && (row.problem_id == null || problemIds.has(row.problem_id))
      && versionsIncluded(row.source_versions)
      && (row.reference_check == null || (typeof row.reference_check === "object"
        && typeof (row.reference_check as { referenceId?: unknown }).referenceId === "string"
        && sourceIds.has((row.reference_check as { referenceId: string }).referenceId.toLowerCase()))));
    itemIds = new Set(tables.opening_learning_item_versions.map(row => row.id));
    const observationIds = new Set(tables.opening_learning_observations.map(row => row.id));
    tables.opening_learning_attempts = tables.opening_learning_attempts.filter(row => versionsIncluded(row.source_versions)
      && sessionIds.has(row.session_id) && activityIds.has(row.activity_id) && admittedAnchor(row)
      && (row.item_version_id == null || itemIds.has(row.item_version_id))
      && (row.problem_id == null || problemIds.has(row.problem_id))
      && (row.observation_id == null || observationIds.has(row.observation_id)));
    attemptIds = new Set(tables.opening_learning_attempts.map(row => row.id));
    tables.opening_turns = tables.opening_turns.filter(row => (row.attempt_id == null || attemptIds.has(row.attempt_id))
      && (row.learning_session_id == null || sessionIds.has(row.learning_session_id)) && admittedAnchor(row));
    turnIds = new Set(tables.opening_turns.map(row => canonicalId(row.id)));
    tables.opening_help_exposures = tables.opening_help_exposures.filter(row => (row.turn_id == null || turnIds.has(canonicalId(row.turn_id)))
      && (row.session_id == null || sessionIds.has(row.session_id)) && (row.activity_id == null || activityIds.has(row.activity_id))
      && (row.problem_id == null || problemIds.has(row.problem_id)) && admittedAnchor(row)
      && (row.help_input_snapshot == null || turnIds.has(canonicalId((row.help_input_snapshot as { userTurnId: string }).userTurnId)))
      && (row.attempt_id == null || attemptIds.has(row.attempt_id))
      && (row.item_version_id == null || itemIds.has(row.item_version_id)));
    tables.opening_learning_observations = tables.opening_learning_observations.filter(row =>
      (row.attempt_id == null || attemptIds.has(row.attempt_id))
      && (row.item_version_id == null || itemIds.has(row.item_version_id))
      && Array.isArray(row.source_turn_ids)
      && (row.source_turn_ids as string[]).every(turn => turnIds.has(canonicalId(turn))));
    retainCompleteObservationChains(tables, lineage);
    attemptIds = new Set(tables.opening_learning_attempts.map(row => row.id));
    turnIds = new Set(tables.opening_turns.map(row => canonicalId(row.id)));
    tables.opening_help_exposures = tables.opening_help_exposures.filter(row =>
      (row.turn_id == null || turnIds.has(canonicalId(row.turn_id)))
      && (row.help_input_snapshot == null || turnIds.has(canonicalId((row.help_input_snapshot as { userTurnId: string }).userTurnId)))
      && (row.attempt_id == null || attemptIds.has(row.attempt_id)));
    const turnCountBeforeMemoryDeps = tables.opening_turns.length;
    const unavailableLineage = unavailableBackupMemoryLineage(
      tables.opening_turns, tables.opening_memories, memoryEvaluationTime,
    );
    tables.opening_memories = tables.opening_memories.filter(row => !unavailableLineage.has(row));
    tables.opening_turns = tables.opening_turns.filter(row => !unavailableLineage.has(row));
    const droppedMemoryDependentTurns = tables.opening_turns.length < turnCountBeforeMemoryDeps;
    const retainedTurnIds = droppedMemoryDependentTurns
      ? new Set(tables.opening_turns.map(row => canonicalId(row.id)))
      : turnIds;
    const droppedOriginTurnActivities = new Set(
      tables.opening_teaching_activities
        .filter(row => {
          const intent = row.create_intent;
          const rawSourceTurnId = intent !== null && typeof intent === "object" && !Array.isArray(intent)
            ? (intent as { sourceTurnId?: unknown }).sourceTurnId
            : undefined;
          if (typeof rawSourceTurnId !== "string") return false;
          const sourceTurnId = rawSourceTurnId.toLowerCase();
          if (retainedTurnIds.has(sourceTurnId)) return false;
          return initialUserTurnCourse.has(sourceTurnId)
            && initialUserTurnCourse.get(sourceTurnId) === (row.course_id ?? null);
        })
        .map(row => row.id),
    );
    if (droppedOriginTurnActivities.size > 0) {
      tables.opening_teaching_activities = tables.opening_teaching_activities.filter(row => !droppedOriginTurnActivities.has(row.id));
      continue;
    }
    if (droppedMemoryDependentTurns) {
      continue;
    }
    break;
  }
  const completeTurnIds = new Set(tables.opening_turns.map(row => canonicalId(row.id)));
  tables.opening_assistant_candidates = tables.opening_assistant_candidates.filter(row => completeTurnIds.has(canonicalId(row.source_turn_id)));
  const includedCandidateIds = new Set(tables.opening_assistant_candidates
    .map(row => typeof row.id === "string" ? row.id.toLowerCase() : null)
    .filter((value): value is string => value !== null));
  tables.opening_plan_drafts = tables.opening_plan_drafts.filter(row => {
    if (row.origin !== "agent") return true;
    const metadata = (row.input_snapshot as { conversationPlan?: { candidateId?: unknown } } | null)?.conversationPlan;
    return typeof metadata?.candidateId === "string" && includedCandidateIds.has(metadata.candidateId.toLowerCase());
  });
  const includedDraftIds = new Set(tables.opening_plan_drafts.map(row => row.id));
  tables.opening_plan_acceptances = tables.opening_plan_acceptances.filter(row => includedDraftIds.has(row.draft_id));
  tables.opening_suggestion_feedback = tables.opening_suggestion_feedback.filter(row => includedDraftIds.has(row.draft_id));
  tables.opening_tasks = tables.opening_tasks.map(row => ({
    ...row,
    candidate_id: typeof row.candidate_id === "string" && includedCandidateIds.has(row.candidate_id.toLowerCase())
      ? row.candidate_id
      : null,
  }));
  const completeObservationIds = new Set(tables.opening_learning_observations.map(row => canonicalId(row.id)));
  const excludedObservations = new Set(lineage.filter(row => !completeObservationIds.has(canonicalId(row.id))).map(row => canonicalId(row.id)));
  tables.cards = tables.cards.filter(row => !excludedObservations.has(canonicalId(row.origin_observation_root_id)));
  tables.cards = projectOpeningBackupCardSources({ ...tables, ...libraryTables }, noteProvenance);
  const cardIds = new Set(tables.cards.map(row => row.id));
  tables.card_review_states = tables.card_review_states.filter(row => cardIds.has(row.card_id));
  tables.learning_events = retainBackupEventChains(
    tables.learning_events.filter(row => cardIds.has(row.content_id)),
    "corrects_event_id",
  );
  // Privacy/source filtering may omit a protocol's baseline. Keep the task and
  // stable identity, but never export a dangling baseline or replay receipt.
  const canonicalActivityIds = new Set([...activityIds].map(canonicalId));
  tables.opening_retest_activities = tables.opening_retest_activities.map(row => {
    const protocol = row.learning_protocol as { protocolId?: unknown; originActivityId?: unknown; baselineObservationId?: unknown; baselineRootId?: unknown } | null;
    if (!protocol || completeObservationIds.has(canonicalId(protocol.baselineObservationId)) && completeObservationIds.has(canonicalId(protocol.baselineRootId))
      && (protocol.protocolId !== "course-route-delayed-v1" || canonicalActivityIds.has(canonicalId(protocol.originActivityId)))) return row;
    return { ...row, learning_protocol: null, accept_client_key: null,
      reason: [row.reason, "learning_protocol_baseline_unavailable"].filter(Boolean).join(";").slice(0, 200) };
  });
  const associatedUnits = new Set(tables.opening_teaching_activity_specs.map(row => row.teaching_unit_id));
  tables.opening_teaching_activity_specs = tables.opening_teaching_activity_specs.filter(row => activityIds.has(row.activity_id));
  const keptUnits = new Set(tables.opening_teaching_activity_specs.map(row => row.teaching_unit_id));
  tables.opening_teaching_units = tables.opening_teaching_units.filter(row => !associatedUnits.has(row.id) || keptUnits.has(row.id));
  tables.opening_skill_evidence = tables.opening_skill_evidence.filter(row =>
    completeObservationIds.has(row.observation_id));
  tables.opening_learning_activity_history_revisions = tables.opening_learning_activity_history_revisions.filter(row =>
    activityIds.has(row.activity_id));
  tables.workspace_preferences = projectBackupCourseMilestoneReferences(tables);
  tables.course_goals = projectBackupFormalGoalReferences(tables);
  tables.opening_learning_decisions = asRows(await tx`SELECT id, workspace_id, owner_user_id, layer, target_id, parent_decision_id, client_key, receipt, created_at
    FROM opening_learning_decisions WHERE workspace_id=${id} AND owner_user_id=${userId}
    ORDER BY CASE layer WHEN 'plan' THEN 0 WHEN 'session' THEN 1 ELSE 2 END, created_at, id`);
  const retainedDecisions = new Set<unknown>();
  tables.opening_learning_decisions = tables.opening_learning_decisions.filter(row => {
    const targetIncluded = row.layer === 'plan' ? includedDraftIds.has(row.target_id) : row.layer === 'session' ? sessionIds.has(row.target_id) : activityIds.has(row.target_id);
    const sourceVersions = (row.receipt as { sourceVersions?: Record<string, unknown> } | null)?.sourceVersions;
    const sourcesIncluded = !sourceVersions || Object.keys(sourceVersions).every(source => sourceIds.has(source.toLowerCase()));
    if (!sourcesIncluded || !targetIncluded || (row.parent_decision_id != null && !retainedDecisions.has(row.parent_decision_id))) return false;
    retainedDecisions.add(row.id); return true;
  });
  const completeAttemptIds = new Set(tables.opening_learning_attempts.map(row => row.id));
  tables.opening_learning_shadow_predictions = asRows(await tx`SELECT attempt_id, workspace_id, owner_user_id, course_id, requirement_key, family_key,
    input_cutoff, captured_at, state_version, receipt FROM opening_learning_shadow_predictions
    WHERE workspace_id=${id} AND owner_user_id=${userId} ORDER BY input_cutoff, attempt_id`)
    .filter(row => completeAttemptIds.has(row.attempt_id));
  // Inspect identities before reading any event text. Entire privacy-excluded
  // sessions stay excluded; a retained chain may never lose an answer condition.
  const eventIdentities = asRows(await tx`SELECT id, session_id, activity_id, attempt_id, version FROM opening_study_intent_events
    WHERE workspace_id=${id} AND owner_user_id=${userId} ORDER BY session_id, version, id`);
  const includedEvents = eventIdentities.filter(row => sessionIds.has(row.session_id) && activityIds.has(row.activity_id));
  if (includedEvents.some(row => row.attempt_id != null && !completeAttemptIds.has(row.attempt_id))) {
    throw new Error("Study intent history is incomplete after privacy filtering; cannot create a safe backup that preserves answer conditions");
  }
  const includedEventIds = includedEvents.map(row => String(row.id));
  tables.opening_study_intent_events = includedEventIds.length === 0 ? [] : asRows(await tx`SELECT id, workspace_id, owner_user_id, session_id, activity_id, attempt_id,
    client_key, version, event_kind, payload, resulting_intent, action, created_at FROM opening_study_intent_events
    WHERE workspace_id=${id} AND owner_user_id=${userId} AND id = ANY(${includedEventIds}::uuid[])
    ORDER BY session_id, version, id`);
  Object.assign(tables, await readOpeningBackupLearningLinks(tx, id, userId, tables));
  Object.assign(tables, libraryTables);
  tables.opening_note_provenance = projectOpeningBackupProvenance(libraryTables.opening_note_provenance, cardIds);
  await readBackupCourseAssets(tx, id, userId, tables);
  // Export only complete lineages at the workspace's current privacy epoch.
  const revisions = asRows(await tx`
    SELECT e.revision_id, e.workspace_id, e.owner_user_id, e.edge_id, e.course_id, e.concept_key, e.misconception_code,
      e.summary, e.status, e.origin, e.learner_disposition, e.evidence_attempt_ids, e.privacy_epoch,
      e.valid_range::text, e.tx_range::text, e.prior_revision_id
    FROM v3_bitemporal_misconception_edges e
    JOIN workspaces w ON w.id = e.workspace_id AND w.owner_user_id = e.owner_user_id
    WHERE e.workspace_id = ${id} AND e.owner_user_id = ${userId} AND e.privacy_epoch = w.privacy_epoch
      AND NOT EXISTS (
        SELECT 1 FROM v3_bitemporal_misconception_edges other
        WHERE other.workspace_id = e.workspace_id AND other.owner_user_id = e.owner_user_id
          AND other.edge_id = e.edge_id AND other.privacy_epoch <> w.privacy_epoch
      )
    ORDER BY lower(e.tx_range), e.revision_id`);
  const courseIds = new Set(tables.courses.map(row => row.id));
  const excludedEdges = new Set(revisions.filter(row =>
    (row.course_id != null && !courseIds.has(row.course_id))
    || !uuidList(row.evidence_attempt_ids)
    || row.evidence_attempt_ids.some(id => !completeAttemptIds.has(id))).map(row => row.edge_id));
  const misconceptionRevisions = orderBackupMisconceptionRevisions(revisions.filter(row => !excludedEdges.has(row.edge_id)));
  if (!misconceptionRevisions) throw new Error("Invalid stored misconception revision lineage");
  tables.v3_bitemporal_misconception_edges = misconceptionRevisions;
  return tables;
}
