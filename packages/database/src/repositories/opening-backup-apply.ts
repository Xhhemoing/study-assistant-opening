import { validateBackupWorkspaceAssets } from "../../../domain/src/opening/backup-workspace-assets";
import { restorePendingSprintAttempts, restoreSprintPack } from "./opening-backup-exam-pack";
import { OpeningStorageError } from "../storage/opening-s3";
import { normalizeOpeningImportedEvaluation } from "./opening-backup-evaluation";
import { restoreOpeningGradingMetadata } from "./opening-grading-restore";
import { openingAdaptivePrefsSchema } from "@aistudy/contracts";
import { cardSourcesIncluded } from "./card-sources";
import { validateRetainedMaterialImportState } from "./opening-material-import-state";
import { projectOpeningBackupCardSources, projectOpeningRestoreLibrary } from "./opening-backup-library";
import { restoreKnowledgeDefinitions } from "./opening-backup-knowledge";
/**
 * Opening-scoped restore apply executor (Q03).
 *
 * Inserts allowlisted durable rows in domain OPENING_RESTORE_APPLY_ORDER inside
 * one transaction, optionally puts object bytes via an injected writer, and
 * cancels pending opening_jobs. Never restores sessions / API keys / credentials
 * / paid queues (OPENING_RESTORE_NEVER_TABLES). Native backup-restore /
 * applyRestorePlan is a different schema — not used here.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Sql, TransactionSql } from "postgres";
import {
  normalizeOpeningRestoreHistory,
  OPENING_RESTORE_APPLY_ORDER,
  planOpeningRestoreApply,
  validateOpeningRestore,
  validateBackupCourseMilestones, validateBackupLearningGoals,
  type OpeningBackup,
  type OpeningDeletionMark,
  type OpeningRestoreApplyPlan,
  type OpeningRestoreLearningState,
  type RestorePreview,
} from "@aistudy/domain";
import {
  evaluateOpeningRestoreEmptyNamespace,
  isOpeningRestoreNeverTable,
  readOpeningRestoreNamespaceCounts,
  type OpeningRestoreNamespaceCounts,
} from "./opening-backup-empty-namespace";
import type { OpeningMemoryDeletions } from "./opening-backup-memory-deletions";
import { readOpeningRestoreCurrentFacts } from "./opening-restore-current-facts";
import { prepareOpeningRestoreObjects } from "./opening-restore-object-integrity";
import { connectorReservationId } from "./opening-source-actions";
import { orderBackupMisconceptionRevisions, validateBackupMisconceptionRevisions } from "../../../domain/src/opening/backup-validation";
import { refreshLearnerMisconceptionContextBlock } from "./v3-bitemporal-misconception-memory";

export type OpeningRestoreObjectSideEffects = {
  status: "clean" | "remaining" | "unknown";
  createdKeys: string[];
  remainingKeys: string[];
  unknownKeys: string[];
};

export type OpeningRestoreObjectPut = {
  /** Optional: only writers that can prove ownership may compensate their writes. */
  rollback?(): Promise<OpeningRestoreObjectSideEffects>;

  put(input: {
    sourceId: string;
    archivePath: string;
    sha256: string;
    bytes: number;
    body: Uint8Array;
  }): Promise<void>;
};

export type OpeningRestoreApplyGuarantees = {
  secretsRestored: false;
  apiKeysRestored: false;
  sessionsRestored: false;
  pendingJobs: "cancelled";
};

export type OpeningRestoreExecuteArgs = {
  confirmLocalRestore: true;
  backup: unknown;
  currentPrivacyEpoch?: number;
  currentDeletionJournal?: readonly OpeningDeletionMark[];
  currentMemoryDeletions?: OpeningMemoryDeletions;
  availableCourseIds?: readonly string[];
  currentLearningState?: OpeningRestoreLearningState;
  /** Optional pre-counts; live counts are always re-read inside the transaction. */
  emptyNamespaceCounts?: OpeningRestoreNamespaceCounts;
  /** Local staging root; archivePath is resolved relative to this when present. */
  stagingDirectory?: string;
  /** In-memory object bodies keyed by archivePath (fixture / unit). */
  objectBodies?: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>;
  /** Optional object writer. Absent + objects.length>0 → rows still apply; objectApplyDeferred. */
  objectPut?: OpeningRestoreObjectPut;
};

export type OpeningRestoreExecuteOk = {
  ok: true;
  code: "APPLY_OK";
  mutated: true;
  errors: string[];
  guarantees: OpeningRestoreApplyGuarantees;
  preview: RestorePreview;
  plan: OpeningRestoreApplyPlan;
  emptyNamespaceVerified: true;
  rowsInserted: number;
  objectsApplied: number;
  objectApplyDeferred: boolean;
  pendingJobsCancelled: number;
};

export type OpeningRestoreExecuteErr = {
  ok: false;
  code:
    | "REQUIRES_EXPLICIT_CONFIRMATION"
    | "PREFLIGHT_REJECTED"
    | "JOURNAL_DRIFT"
    | "TARGET_NOT_EMPTY"
    | "APPLY_FAILED";
  mutated: boolean;
  objectSideEffects?: OpeningRestoreObjectSideEffects;
  errors: string[];
  guarantees: OpeningRestoreApplyGuarantees;
  preview?: RestorePreview;
  plan?: OpeningRestoreApplyPlan;
  emptyNamespaceVerified?: boolean;
};

export type OpeningRestoreExecuteResult = OpeningRestoreExecuteOk | OpeningRestoreExecuteErr;

const RESTORE_GUARANTEES: OpeningRestoreApplyGuarantees = {
  secretsRestored: false,
  apiKeysRestored: false,
  sessionsRestored: false,
  pendingJobs: "cancelled",
};

/** Allowlisted insert columns per APPLY_ORDER table (snake_case as exported). */
export const OPENING_RESTORE_ROW_COLUMNS: Record<(typeof OPENING_RESTORE_APPLY_ORDER)[number], readonly string[]> = {
  library_documents: ["id", "workspace_id", "title", "lifecycle", "schema_version", "current_revision_number", "created_at", "updated_at", "deleted_at"],
  library_blocks: ["id", "workspace_id", "document_id", "type", "position", "content", "created_at", "updated_at"],
  library_revisions: ["id", "workspace_id", "document_id", "revision_number", "parent_revision_number", "title", "lifecycle", "reason", "blocks", "created_at"],
  library_relations: ["id", "workspace_id", "from_type", "from_id", "to_type", "to_id", "relation_type", "created_at", "source"],
  library_properties: ["id", "workspace_id", "subject_type", "subject_id", "key", "value_type", "value", "created_at", "updated_at"],
  opening_note_provenance: ["document_id", "workspace_id", "context_source_refs", "created_at"],
  v3_bitemporal_misconception_edges: ["revision_id", "workspace_id", "owner_user_id", "edge_id", "course_id",
    "concept_key", "misconception_code", "summary", "status", "origin", "learner_disposition",
    "evidence_attempt_ids", "privacy_epoch", "valid_range", "tx_range", "prior_revision_id"],
  opening_course_knowledge: ["workspace_id", "owner_user_id", "course_id", "version", "snapshot", "source_versions", "updated_at"],
  opening_knowledge_confirmations: ["id", "workspace_id", "owner_user_id", "course_id", "node_id", "node_label", "node_kind", "confirmed_at", "graph_version_before", "graph_version_after", "source_versions", "evidence_chunk_ids"],
  opening_exam_sprints: ["id", "workspace_id", "owner_user_id", "course_id", "pack_snapshot", "state", "created_at", "updated_at"],
  opening_exam_papers: ["id", "sprint_id", "workspace_id", "owner_user_id", "course_id", "source_id", "source_version", "teacher", "year", "label", "kind", "skills", "client_key", "intent", "recorded_at"],
  opening_exam_reviews: ["id", "sprint_id", "workspace_id", "owner_user_id", "source_item_id", "work_source_id", "work_source_version", "reference_source_id", "reference_source_version", "answer_text", "client_key", "intent", "status", "proposal", "model_label", "privacy_epoch", "created_at", "updated_at"],
  opening_exam_bindings: ["sprint_id", "course_id", "binding", "updated_at"],
  opening_exam_attempt_links: ["id", "sprint_id", "exam_attempt_id", "learning_attempt_id", "node_id", "requirement_key", "first_family_exposure", "delayed_earliest_at", "submitted_answer", "captured_at", "observation_id", "publication", "prediction"],
  opening_exam_help_receipts: ["id", "attempt_link_id", "kind", "delivered_at", "history_revision", "workspace_history_revision", "content_snapshot"],
  opening_exam_source_mappings: ["sprint_id", "source_item_id", "skill_ids", "updated_at"],
  opening_exam_source_observations: ["sprint_id", "source_record_id", "skill_ids", "observation_id"],
  workspace_preferences: [
    "workspace_id", "default_entry", "ai_settings", "planning_settings", "adaptive_planning", "learning_management", "intervention_settings",
    "auto_grade_on_save",
    "assessment_enabled", "retest_suggestions_enabled", "automatic_reminders_enabled",
    "retest_suggestions_enabled_at", "automatic_reminders_enabled_at", "created_at", "updated_at",
  ],
  courses: [
    "id", "workspace_id", "title", "slug", "description", "schema_version", "archived_at",
    "assessment_enabled", "retest_suggestions_enabled", "automatic_reminders_enabled", "intervention_settings",
    "retest_suggestions_enabled_at", "automatic_reminders_enabled_at", "created_at", "updated_at",
  ],
  course_goals: ["id", "workspace_id", "course_id", "kind", "title", "priority", "intensity", "abilities", "strategy_version",
    "active", "exam_date", "target_date", "revision", "weekly_minutes", "learning_mode", "success_criteria", "lifecycle",
    "maintenance_interval_days", "milestones", "definition_history", "client_key", "create_intent", "user_override", "archived_at", "created_at", "updated_at"],
  course_goal_links: ["workspace_id", "goal_id", "course_id"],
  goal_time_windows: ["id", "workspace_id", "goal_id", "phase", "starts_at", "ends_at", "modifier", "created_at", "updated_at"],
  course_requirements: ["id", "workspace_id", "owner_user_id", "course_id", "stable_skill_id", "knowledge_node_id", "requirement_key",
    "title", "position", "mandatory", "goal_ids", "prerequisite_ids", "source_refs", "verification", "evidence_conditions", "revision", "lifecycle", "origin", "approved_at", "created_at", "updated_at"],
  course_requirement_evidence_links: ["id", "workspace_id", "owner_user_id", "source_requirement_id", "source_requirement_revision",
    "target_requirement_id", "target_requirement_revision", "stable_skill_id", "revision", "active", "created_at", "updated_at"],
  opening_learning_asset_links: ["id", "workspace_id", "owner_user_id", "asset_type", "asset_id", "asset_version", "course_id", "goal_id", "requirement_id",
    "purpose", "origin_json", "source_refs", "status", "revision", "client_key", "create_intent", "created_at", "updated_at"],
  cards: [
    "id", "workspace_id", "owner_user_id", "front", "back", "source_document_id", "syllabus_point_id",
    "tags", "course_id", "skill_label", "source_ids", "archived", "content_version", "paused_until", "maintain_until",
    "exclude_from_assessment", "origin_observation_root_id", "auto_paused", "created_at", "updated_at",
  ],
  card_review_states: [
    "workspace_id", "owner_user_id", "card_id", "ease", "interval_days", "due_at", "reps", "lapses", "last_grade", "updated_at", "srs_version", "fsrs_state",
  ],
  learning_events: [
    "id", "workspace_id", "owner_user_id", "type", "schema_version", "idempotency_key", "occurred_at", "created_at",
    "content_id", "content_version", "syllabus_point_id", "corrects_event_id", "payload",
  ],
  opening_sources: [
    "id", "workspace_id", "name", "mime", "bytes", "sha256", "version",
    "upload_state", "parse_state", "error", "created_at", "updated_at", "processing_policy", "processing_region", "policy_revision",
  ],
  course_asset_memberships: [
    "id", "workspace_id", "course_id", "asset_type", "asset_id", "role",
    "sort_order", "visibility", "purpose", "created_at", "updated_at",
  ],
  opening_source_versions: [
    "source_id", "workspace_id", "version", "bytes", "sha256", "availability",
    "material_manifest", "material_manifest_revision", "material_reviewed_by", "material_reviewed_at",
  ],
  opening_source_chunks: [
    "id", "source_id", "source_version", "page", "slide_label", "start_ms", "end_ms", "text", "created_at", "native_extraction",
  ],
  opening_conversations: [
    "id", "workspace_id", "owner_user_id", "title", "course_id", "created_at", "updated_at",
  ],
  opening_teaching_activities: [
    "id", "workspace_id", "owner_user_id", "course_id", "status", "generate_status",
    "intent_kind", "intent_summary", "source_ids", "goal_json", "path_version", "content_version",
    "checkpoint_json", "client_key", "create_intent", "created_at", "updated_at",
  ],
  opening_teaching_units: [
    "id", "workspace_id", "owner_user_id", "title", "document_id", "current_revision_number",
    "goals_json", "verification_status", "generation_config", "version", "created_at", "updated_at",
  ],
  opening_teaching_activity_specs: [
    "id", "workspace_id", "owner_user_id", "activity_id", "teaching_unit_id", "document_id",
    "revision_number", "block_order", "source_refs", "goals_json", "verification_status",
    "generation_config", "version", "created_at", "updated_at",
  ],
  opening_learning_sessions: [
    "id", "workspace_id", "owner_user_id", "course_id", "activity_id", "skill_label", "source_ids", "created_at",
  ],
  opening_problem_refs: [
    "problem_id", "workspace_id", "session_id", "source_id", "source_version", "physical_page",
    "chunk_id", "stem_snapshot", "artifact_kind", "teaching_revision_id", "teaching_block_id", "updated_at",
  ],
  opening_learning_history_revisions: [
    "workspace_id", "owner_user_id", "course_id", "revision",
  ],
  opening_learning_activity_history_revisions: [
    "workspace_id", "owner_user_id", "activity_id", "revision",
  ],
  opening_workspace_history_revisions: [
    "workspace_id", "owner_user_id", "revision",
  ],
  opening_learning_item_versions: [
    "id", "workspace_id", "owner_user_id", "course_id", "activity_id", "problem_id", "source_id", "source_version",
    "physical_page", "chunk_id", "stem_snapshot", "artifact_kind", "evaluation_spec", "teaching_revision_id", "teaching_block_id", "created_at",
  ],
  opening_learning_attempts: [
    "id", "workspace_id", "owner_user_id", "session_id", "course_id", "activity_id", "skill_label", "requirement_key",
    "problem_id", "item_version_id", "source_ids", "source_versions", "started_at", "submitted_at",
    "observation_id", "client_key", "create_intent", "history_revision", "context_anchor", "pre_answer_confidence",
  ],
  opening_study_intent_events: ["id", "workspace_id", "owner_user_id", "session_id", "activity_id", "attempt_id", "client_key", "version", "event_kind", "payload", "resulting_intent", "action", "created_at"],
  opening_learning_decisions: ["id", "workspace_id", "owner_user_id", "layer", "target_id", "parent_decision_id", "client_key", "receipt", "created_at"],
  opening_learning_shadow_predictions: ["attempt_id", "workspace_id", "owner_user_id", "course_id", "requirement_key", "family_key", "input_cutoff", "captured_at", "state_version", "receipt"],
  opening_turns: [
    "id", "workspace_id", "conversation_id", "role", "text", "mode", "status", "client_key",
    "learning_session_id", "current_page", "chunk_id", "source_ids", "citations", "created_at",
    "intent_hash", "source_versions", "context_source_refs", "attempt_id",
    "query_system", "system_query", "context_anchor", "composer_purpose", "help_input_snapshot",
  ],
  opening_assistant_candidates: [
    "id", "workspace_id", "conversation_id", "source_turn_id", "source_ids", "payload", "status",
    "created_at", "updated_at", "task_accept_client_key", "task_accept_intent", "task_result_ref",
  ],
  opening_help_exposures: [
    "id", "workspace_id", "session_id", "problem_id", "turn_id", "level", "delivered",
    "created_at", "attempt_id", "delivered_at", "history_revision",
    "kind", "activity_id", "item_version_id", "owner_user_id", "course_id", "release_key", "release_intent", "context_anchor",
    "exposure_origin", "support_domain", "hint_stage", "initiated_by", "help_input_snapshot", "generated_at", "released_at", "acknowledged_at", "workspace_history_revision",
  ],
  opening_learning_observations: [
    "id", "workspace_id", "owner_user_id", "session_id", "course_id", "activity_id", "skill_label", "source_ids",
    "problem_id", "retest_id", "answer", "outcome", "assistance", "client_key", "occurred_at",
    "source_turn_ids", "verdict_source", "reference_source_id", "evidence_verdict",
    "attempt_id", "item_version_id", "requirement_key", "started_at", "submitted_at", "recorded_at",
    "source_versions", "reference_check", "submitted_intent", "history_revision", "workspace_history_revision",
    "root_observation_id", "revises_observation_id", "revision_kind", "revision_reason", "actor_id",
    "effective_head_id", "server_evaluation", "ai_evaluation",
    "answer_revision", "grading_work_source", "grading_operation_id", "auto_grade_enqueued_at",
  ],
  opening_skill_evidence: [
    "id", "workspace_id", "owner_user_id", "course_id", "node_id", "observation_id", "dimension", "created_at",
  ],
  opening_memories: [
    "id", "workspace_id", "course_id", "kind", "text", "source_turn_ids", "version", "expires_at",
    "status", "last_decision_client_key", "created_at", "updated_at",
  ],
  opening_privacy_exclusions: [
    "id", "workspace_id", "source_id", "memory_id", "deleted_at", "asset_deleted_at", "source_policy_managed",
  ],
  opening_suggestion_feedback: [
    "id", "workspace_id", "owner_user_id", "draft_id", "day", "suggestion_key", "identity", "suggestion_kind",
    "course_id", "requirement_key", "reason", "recorded_at", "client_key", "intent",
  ],
  opening_plan_feedback: [
    "id", "workspace_id", "owner_user_id", "task_id", "task_version", "action", "reason",
    "origin", "requirement_key", "suggestion_kind", "not_before", "recorded_at",
  ],
  opening_tasks: [
    "id", "workspace_id", "owner_user_id", "title", "minutes", "due_at", "due_text", "priority",
    "status", "version", "candidate_id", "client_key", "course_id", "skill_label", "requirement_key", "origin", "not_before", "close_source",
    "created_at", "updated_at",
  ],
  opening_retest_activities: [
    "id", "workspace_id", "owner_user_id", "course_id", "skill_label", "requirement_key", "purpose",
    "evidence_cycle_id", "candidate_id", "candidate_reference_id", "learning_protocol", "accept_client_key",
    "task_id", "status", "result", "version", "snoozed_until",
    "proposed_at", "accepted_at", "started_at", "completed_at", "declined_at", "cancelled_at",
    "invalidated_at", "superseded_at", "not_before_at", "recommended_at", "scheduled_start_at",
    "deadline_at", "reason", "reopened_from_activity_id", "created_at", "updated_at",
  ],
  opening_timetable_sessions: [
    "id", "workspace_id", "owner_user_id", "course_name", "course_id", "weekday", "weeks",
    "start_period", "end_period", "created_at",
  ],
  opening_hard_blocks: [
    "id", "workspace_id", "owner_user_id", "day", "start_at", "end_at", "kind", "source", "created_at",
  ],
  opening_plan_state: [
    "workspace_id", "day", "accepted_version", "accepted_blocks", "hard_blocks_fingerprint", "updated_at",
  ],
  opening_plan_drafts: [
    "id", "workspace_id", "owner_user_id", "day", "version", "base_version", "status", "blocks",
    "unscheduled_task_ids", "input_snapshot", "hard_blocks_fingerprint", "propose_client_key",
    "origin", "suggested_tasks", "reasons", "strategy_version", "created_at", "updated_at",
  ],
  opening_plan_acceptances: [
    "workspace_id", "client_key", "draft_id", "day", "accepted_version", "payload_hash", "created_at",
    "source", "before_blocks", "created_task_versions", "undone_at", "undo_client_key", "undo_result_version", "undo_intent", "undo_result",
  ],
};

const JSONB_COLUMNS = new Set([
  "opening_source_versions.material_manifest",
  "opening_turns.help_input_snapshot", "opening_help_exposures.help_input_snapshot",
  "opening_retest_activities.learning_protocol",
  "library_blocks.content", "library_revisions.blocks", "library_properties.value", "opening_note_provenance.context_source_refs",
  "opening_course_knowledge.snapshot", "opening_course_knowledge.source_versions",
  "opening_knowledge_confirmations.source_versions", "opening_knowledge_confirmations.evidence_chunk_ids",
  "opening_exam_sprints.pack_snapshot", "opening_exam_sprints.state", "opening_exam_bindings.binding",
  "opening_exam_papers.skills", "opening_exam_papers.intent", "opening_exam_reviews.intent", "opening_exam_reviews.proposal",
  "opening_exam_attempt_links.prediction",
  "learning_events.payload",
  "workspace_preferences.ai_settings",
  "workspace_preferences.planning_settings",
  "workspace_preferences.adaptive_planning", "workspace_preferences.learning_management",
  "course_goals.abilities", "course_goals.milestones", "course_goals.definition_history", "course_goals.create_intent", "course_goals.user_override",
  "goal_time_windows.modifier", "course_requirements.source_refs", "course_requirements.verification",
  "course_requirements.evidence_conditions", "opening_learning_asset_links.origin_json", "opening_learning_asset_links.source_refs", "opening_learning_asset_links.create_intent",
  "workspace_preferences.intervention_settings",
  "courses.intervention_settings",
  "opening_sources.error",
  "opening_turns.context_anchor",
  "opening_learning_attempts.context_anchor",
  "opening_help_exposures.context_anchor",
  "opening_help_exposures.release_intent",
  "opening_study_intent_events.payload",
  "opening_study_intent_events.resulting_intent",
  "opening_learning_decisions.receipt",
  "opening_learning_shadow_predictions.receipt",
  "opening_turns.citations",
  "opening_turns.source_versions",
  "opening_turns.context_source_refs",
  "opening_assistant_candidates.source_ids",
  "opening_assistant_candidates.payload",
  "opening_memories.source_turn_ids",
  "opening_learning_observations.source_versions",
  "opening_learning_observations.reference_check",
  "opening_learning_observations.server_evaluation",
  "opening_learning_observations.ai_evaluation",
  "opening_learning_observations.grading_work_source",
  "opening_learning_item_versions.evaluation_spec",
  "opening_suggestion_feedback.intent",
  "opening_plan_acceptances.before_blocks",
  "opening_plan_acceptances.created_task_versions",
  "opening_plan_acceptances.undo_intent",
  "opening_plan_acceptances.undo_result",
  "opening_learning_observations.submitted_intent",
  "opening_learning_attempts.source_versions",
  "opening_learning_attempts.create_intent",
  "opening_plan_state.accepted_blocks",
  "opening_plan_drafts.blocks",
  "opening_plan_drafts.unscheduled_task_ids",
  "opening_plan_drafts.input_snapshot",
  "opening_plan_drafts.suggested_tasks",
  "opening_plan_drafts.reasons",
]);

function bodyFromMap(
  bodies: OpeningRestoreExecuteArgs["objectBodies"],
  archivePath: string,
): Uint8Array | undefined {
  if (!bodies) return undefined;
  if (bodies instanceof Map) return bodies.get(archivePath);
  return (bodies as Record<string, Uint8Array>)[archivePath];
}

async function resolveObjectBody(
  args: OpeningRestoreExecuteArgs,
  archivePath: string,
): Promise<Uint8Array | undefined> {
  const fromMap = bodyFromMap(args.objectBodies, archivePath);
  if (fromMap) return fromMap;
  if (!args.stagingDirectory?.trim()) return undefined;
  const relative = archivePath.replace(/^[/\\]+/, "");
  if (relative.includes("..") || path.isAbsolute(archivePath)) {
    throw new Error(`unsafe archivePath: ${archivePath}`);
  }
  return new Uint8Array(await readFile(path.join(args.stagingDirectory.trim(), relative)));
}

function filterPayload(
  tx: Sql,
  table: (typeof OPENING_RESTORE_APPLY_ORDER)[number],
  row: Record<string, unknown>,
  workspaceId: string,
): Record<string, unknown> | null {
  if (table === "opening_sources" && row.processing_policy === undefined) {
    row = { ...row, processing_policy: "read_only", processing_region: null, policy_revision: 0 };
  }
  if (table === "opening_exam_attempt_links") row = { ...row, first_family_exposure: false };
  if (table === "opening_exam_reviews" && row.status === "pending") row = { ...row, status: "unknown" };
  row = normalizeOpeningImportedEvaluation(table, row);
  const allowed = OPENING_RESTORE_ROW_COLUMNS[table];
  const payload: Record<string, unknown> = {};
  for (const col of allowed) {
    if (!(col in row)) continue;
    let value = row[col];
    if (value === undefined) continue;
    if (col === "workspace_id" && typeof value === "string" && value.toLowerCase() !== workspaceId.toLowerCase()) {
      throw new Error(`${table} row workspace_id diverges from backup workspace`);
    }
    // postgres.js serializes inferred timestamptz parameters through Date,
    // losing microseconds used by material purpose pins. Send text explicitly.
    if (table === "course_asset_memberships" && col === "updated_at" && typeof value === "string") {
      value = tx`${tx.typed(value, 25)}::timestamptz`;
    }
    // A library property may hold a JSON scalar, including a JSON string or null.
    if (table === "library_properties" && col === "value") value = tx.json(value as never);
    else if (JSONB_COLUMNS.has(`${table}.${col}`) && value !== null && typeof value === "object" && !(value instanceof Date)) {
      value = tx.json(value as never);
    }
    payload[col] = value;
  }
  return Object.keys(payload).length ? payload : null;
}

export function stripLegacyTimetableRevision(row: Record<string, unknown>): Record<string, unknown> {
  const settings = row.intervention_settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return row;
  const { timetableRevision: _legacyRevision, ...withoutRevision } = settings as Record<string, unknown>;
  return { ...row, intervention_settings: withoutRevision };
}

async function assertOpeningRestoreTarget(tx: TransactionSql, backup: OpeningBackup, owner: string, seeded = false) {
  const workspaceId = backup.workspaceId;
  const facts = await readOpeningRestoreCurrentFacts(tx, workspaceId, owner);
  const policyManaged = await tx`SELECT source_id FROM opening_privacy_exclusions
    WHERE workspace_id=${workspaceId} AND source_policy_managed AND memory_id IS NULL AND asset_deleted_at IS NULL`;
  const policyManagedIds = new Set(policyManaged.map(row => String(row.source_id).toLowerCase()));
  const currentDeletionJournal = facts.currentDeletionJournal.filter(mark => !policyManagedIds.has(mark.sourceId.toLowerCase()));
  const livePlan = planOpeningRestoreApply(backup, currentDeletionJournal, {
    confirmLocalRestore: true,
    currentPrivacyEpoch: facts.currentPrivacyEpoch,
    availableCourseIds: facts.availableCourseIds,
    currentMemoryDeletions: facts.currentMemoryDeletions,
    currentLearningState: facts.currentLearningState,
  });
  if (!livePlan.ok) {
    throw Object.assign(new Error(livePlan.errors.join("; ")), { restoreCode: livePlan.code });
  }
  const liveCounts = await readOpeningRestoreNamespaceCounts(tx as unknown as Sql, workspaceId);
  if (seeded) liveCounts.opening_workspace_history_revisions -= 1;
  // The validated deletion marks already live in the target. Reservations still count.
  liveCounts.opening_privacy_exclusions -= currentDeletionJournal.length;
  const empty = evaluateOpeningRestoreEmptyNamespace(liveCounts);
  if (!empty.ok) throw Object.assign(new Error(`TARGET_NOT_EMPTY:${empty.errors.join("|")}`), { code: "TARGET_NOT_EMPTY" });
}

/**
 * Mutating Opening restore apply. Caller must already have passed confirm +
 * structural gates (or this re-checks them). Re-reads empty-namespace counts
 * inside the transaction. Does not restore secrets/sessions/API keys.
 */
export async function executeOpeningRestoreApply(
  sql: Sql,
  args: OpeningRestoreExecuteArgs,
): Promise<OpeningRestoreExecuteResult> {
  if (args.confirmLocalRestore !== true) {
    return {
      ok: false,
      code: "REQUIRES_EXPLICIT_CONFIRMATION",
      mutated: false,
      errors: ["explicit local confirmation is required (--confirm-local-restore)"],
      guarantees: RESTORE_GUARANTEES,
    };
  }

  const journal = args.currentDeletionJournal ?? [];
  const preview = validateOpeningRestore(args.backup, journal, args.currentMemoryDeletions);
  const forbidden = OPENING_RESTORE_APPLY_ORDER.find(isOpeningRestoreNeverTable);
  if (!preview.allowed || forbidden) {
    return { ok: false, code: "PREFLIGHT_REJECTED", mutated: false, guarantees: RESTORE_GUARANTEES, preview,
      errors: forbidden ? [`Forbidden backup table: ${forbidden}`] : preview.errors };
  }
  const normalized = normalizeOpeningRestoreHistory(args.backup as OpeningBackup);
  const rawTables = normalized.tables as Record<string, Record<string, unknown>[]>;
  const misconceptionRevisions = orderBackupMisconceptionRevisions(rawTables.v3_bitemporal_misconception_edges ?? []);
  const misconceptionErrors = validateBackupMisconceptionRevisions(rawTables, normalized.privacyEpoch);
  if (!misconceptionRevisions) misconceptionErrors.push("invalid misconception revision lineage");
  if (!misconceptionRevisions || misconceptionErrors.length) return {
    ok: false, code: "PREFLIGHT_REJECTED", mutated: false, guarantees: RESTORE_GUARANTEES, preview,
    errors: misconceptionErrors,
  };
  const tables = projectOpeningRestoreLibrary(rawTables);
  const backup: OpeningBackup = { ...normalized, tables: {
    ...tables, ...(tables.cards && { cards: projectOpeningBackupCardSources(tables,
      [...(rawTables.opening_note_provenance ?? []), ...(tables.opening_note_provenance ?? [])]) }),
  } };
  const planned = planOpeningRestoreApply(backup, journal, {
    confirmLocalRestore: true,
    currentPrivacyEpoch: args.currentPrivacyEpoch,
    availableCourseIds: args.availableCourseIds,
    currentLearningState: args.currentLearningState,
    currentMemoryDeletions: args.currentMemoryDeletions,
  });
  if (!planned.ok) {
    return {
      ok: false,
      code: planned.code === "REQUIRES_EXPLICIT_CONFIRMATION"
        ? "REQUIRES_EXPLICIT_CONFIRMATION"
        : planned.code,
      mutated: false,
      errors: planned.errors,
      guarantees: RESTORE_GUARANTEES,
      preview,
    };
  }

  const deletionMarks = new Map(backup.deletionJournal.map(mark => [mark.sourceId.toLowerCase(), mark]));
  const exclusionRows = tables.opening_privacy_exclusions ?? [];
  const invalidExclusion = exclusionRows.length !== backup.deletionJournal.length
    || exclusionRows.some(row => {
      if ("pending_object_keys" in row || "cleanup_not_before" in row) return true;
      if (typeof row.source_id !== "string") return true;
      if (typeof row.id === "string" && (row.memory_id === null || row.memory_id === undefined)
        && row.id.toLowerCase() === connectorReservationId(row.source_id)) return true;
      const sourceId = row.source_id.toLowerCase();
      const mark = deletionMarks.get(sourceId);
      const deletedAt = row.deleted_at;
      if (!mark || !(typeof deletedAt === "string" || deletedAt instanceof Date)
        || new Date(deletedAt).getTime() !== Date.parse(mark.deletedAt)
        || Object.keys(row).some(key => !OPENING_RESTORE_ROW_COLUMNS.opening_privacy_exclusions.includes(key))) return true;
      deletionMarks.delete(sourceId);
      return false;
    });
  if (invalidExclusion) {
    return { ok: false, code: "PREFLIGHT_REJECTED", mutated: false, preview, guarantees: RESTORE_GUARANTEES,
      errors: ["Privacy exclusion row does not match the backup deletion journal"] };
  }

  if (args.emptyNamespaceCounts !== undefined) {
    const counts = { ...args.emptyNamespaceCounts };
    if (typeof counts.opening_privacy_exclusions === "number") counts.opening_privacy_exclusions -= journal.length;
    const pre = evaluateOpeningRestoreEmptyNamespace(counts);
    if (!pre.ok) {
      return {
        ok: false,
        code: "TARGET_NOT_EMPTY",
        mutated: false,
        errors: pre.errors,
        guarantees: RESTORE_GUARANTEES,
        preview,
        plan: planned.plan,
        emptyNamespaceVerified: false,
      };
    }
  }

  const workspaceId = backup.workspaceId;

  let objectPutStarted = false;
  try {
    const verifiedObjects = await prepareOpeningRestoreObjects(
      backup,
      parseOpeningRestoreObjectVersion,
      args.objectPut ? archivePath => resolveObjectBody(args, archivePath) : undefined,
    );
    let rowsInserted = 0;
    let objectsApplied = 0;
    let objectApplyDeferred = false;
    let pendingJobsCancelled = 0;

    await sql.begin(async (tx) => {
      const [workspace] = await tx`SELECT owner_user_id FROM workspaces WHERE id=${workspaceId}`;
      if (!workspace) throw new Error("restore workspace owner is missing");
      const owner = String(workspace.owner_user_id);
      if (misconceptionRevisions.some(row => String(row.owner_user_id).toLowerCase() !== owner)) {
        throw Object.assign(new Error("misconception revision owner differs from restore workspace owner"), { restoreCode: "PREFLIGHT_REJECTED" });
      }
      const assetErrors: string[] = [];
      validateBackupWorkspaceAssets(backup.tables as Record<string, Record<string, unknown>[]>, assetErrors, owner);
      if (assetErrors.length) throw new Error(assetErrors.join("; "));
      const linkedMilestones = (backup.tables.workspace_preferences as Record<string, unknown>[] | undefined)?.some(row => {
        const parsed = openingAdaptivePrefsSchema.safeParse(row.adaptive_planning);
        return parsed.success && Object.values(parsed.data.courseGoals).some(goal => goal.milestones?.some(milestone =>
          [...milestone.history, milestone].some(version => version.evidenceRefs.length > 0)));
      });
      if (linkedMilestones || backup.tables.course_goals?.length || backup.tables.course_requirements?.length) {
        const linkErrors: string[] = [];
        validateBackupCourseMilestones(backup.tables as Record<string, Record<string, unknown>[]>, linkErrors, owner);
        validateBackupLearningGoals(backup.tables as Record<string, Record<string, unknown>[]>, linkErrors, owner);
        if (linkErrors.length) throw new Error(linkErrors.join("; "));
      }
      const importedVersions = new Map<Record<string, unknown>, Record<string, unknown>>();
      const historyRows = (backup.tables.opening_workspace_history_revisions as Record<string, unknown>[] | undefined) ?? [];
      const history = historyRows.find(row => String(row.owner_user_id).toLowerCase() === owner
        && String(row.workspace_id).toLowerCase() === workspaceId.toLowerCase());
      for (const row of (backup.tables.opening_source_versions as Record<string, unknown>[] | undefined) ?? []) {
        const manifest = validateRetainedMaterialImportState(row,
          String(row.source_id), Number(row.version), Number(history?.revision ?? 0));
        if (manifest) importedVersions.set(row, { ...row, material_manifest: { ...manifest, restoredFromBackup: true } });
      }
      const observations = (backup.tables.opening_learning_observations as Record<string, unknown>[] | undefined) ?? [];
      const restoredObservations = observations.length ? restoreOpeningGradingMetadata(observations, workspaceId, owner) : observations;
      const restoredSprints = (backup.tables.opening_exam_sprints as Record<string, unknown>[] | undefined)?.map(restoreSprintPack) ?? [];

      // Reject known invalid archives or target drift before trying to seed the history lock.
      await assertOpeningRestoreTarget(tx, backup, owner);
      // Match live history writers, including first initialization, before locking the workspace.
      const seeded = await tx`INSERT INTO opening_workspace_history_revisions(workspace_id,owner_user_id,revision)
        VALUES(${workspaceId},${owner},0) ON CONFLICT DO NOTHING RETURNING workspace_id`;
      await tx`SELECT revision FROM opening_workspace_history_revisions
        WHERE workspace_id=${workspaceId} AND owner_user_id=${owner} FOR UPDATE`;
      const [lockedWorkspace] = await tx`SELECT id, privacy_epoch FROM workspaces WHERE id=${workspaceId} AND owner_user_id=${owner} FOR UPDATE`;
      if (!lockedWorkspace) throw new Error("restore workspace owner changed");
      const privacyEpoch = Number(lockedWorkspace.privacy_epoch);
      if (privacyEpoch !== backup.privacyEpoch) {
        throw Object.assign(new Error("backup privacy epoch differs from restore workspace"), { restoreCode: "PREFLIGHT_REJECTED" });
      }
      // Drift can commit while we wait for either lock, so only this read authorizes apply.
      await assertOpeningRestoreTarget(tx, backup, owner, seeded.length > 0);

      for (const [row, imported] of importedVersions) {
        // Archive contents cannot authenticate a reviewer, even if the UUID still
        // exists locally. Keep original audit/pins, but never activate it as a
        // current acceptance. Missing user pointers follow 0097's nullable FK.
        const users = row.material_reviewed_by == null ? [] : await tx`SELECT id FROM users WHERE id=${String(row.material_reviewed_by)} FOR KEY SHARE`;
        imported.material_reviewed_by = users.length ? row.material_reviewed_by : null;
      }

      const cancelled = await tx`
        WITH cancelled AS (
          UPDATE opening_jobs
          SET state = 'cancelled', updated_at = now()
          WHERE workspace_id = ${workspaceId}
            AND state IN ('queued', 'running')
          RETURNING id
        ), retired AS (
          DELETE FROM opening_outbox o USING cancelled
          WHERE o.job_id = cancelled.id AND o.state IN ('pending', 'failed')
          RETURNING o.id
        ) SELECT id FROM cancelled
      `;
      pendingJobsCancelled = cancelled.length;

      for (const table of OPENING_RESTORE_APPLY_ORDER) {
        if (isOpeningRestoreNeverTable(table)) {
          throw new Error(`refusing to restore banned table ${table}`);
        }
        // Retain the exact target journal verified under the workspace lock.
        if (table === "opening_privacy_exclusions") continue;
        const rows = (backup.tables[table] as Record<string, unknown>[] | undefined) ?? [];
        const orderedRows = table === "opening_learning_decisions"
          ? [...rows].sort((a, b) => ["plan", "session", "activity"].indexOf(String(a.layer)) - ["plan", "session", "activity"].indexOf(String(b.layer)))
          : table === "opening_learning_observations" ? restoredObservations
          : table === "opening_exam_sprints" ? restoredSprints
          : table === "v3_bitemporal_misconception_edges" ? misconceptionRevisions : rows;
        for (const row of orderedRows) {
          if (!row || typeof row !== "object") continue;
          // Observation root/head references are cyclic and immediate FKs.
          // Export order is by UUID, not predecessor; reconnect only after every
          // validated observation exists, in this same restore transaction.
          const insertRow = table === "workspace_preferences"
            ? stripLegacyTimetableRevision(row)
            : table === "opening_learning_observations"
            ? { ...row, root_observation_id: null, revises_observation_id: null, effective_head_id: null }
            : table === "opening_source_versions" ? importedVersions.get(row) ?? row : row;
          const payload = filterPayload(tx as unknown as Sql, table, insertRow, workspaceId);
          if (!payload) continue;
          if (table === "cards") {
            const [admitted] = await tx`SELECT ${cardSourcesIncluded(tx, workspaceId, tx`${row.source_ids as string[]}::uuid[]`)} AS included`;
            if (!admitted?.included) throw new Error("card source is deleted, excluded, or unavailable");
          }
          if (table === "opening_course_knowledge") {
            payload.node_definitions = tx.json(await restoreKnowledgeDefinitions(tx, row, workspaceId));
          }
          if (table === "opening_workspace_history_revisions" && row === history) {
            await tx`UPDATE opening_workspace_history_revisions SET revision=${Number(row.revision)}
              WHERE workspace_id=${workspaceId} AND owner_user_id=${owner}`;
          } else {
            await tx`INSERT INTO ${tx(table)} ${tx(payload)}`;
          }
          rowsInserted += 1;
        }
        if (table === "opening_learning_observations") {
          for (const row of restoredObservations) {
            await tx`UPDATE opening_learning_observations
              SET root_observation_id=${row.root_observation_id == null ? null : String(row.root_observation_id)},
                revises_observation_id=${row.revises_observation_id == null ? null : String(row.revises_observation_id)},
                effective_head_id=${row.effective_head_id == null ? null : String(row.effective_head_id)}
              WHERE id=${String(row.id)} AND workspace_id=${workspaceId} AND owner_user_id=${String(row.owner_user_id)}`;
          }
        }
      }
      if (backup.tables.opening_sources?.length) await tx`INSERT INTO opening_privacy_exclusions
        (id,workspace_id,source_id,deleted_at,source_policy_managed)
        SELECT gen_random_uuid(),workspace_id,id,updated_at,true FROM opening_sources
        WHERE workspace_id=${workspaceId} AND processing_policy IN ('read_only','local_only')
        ON CONFLICT(workspace_id,source_id) DO NOTHING`;
      if (backup.tables.opening_sources?.length) await tx`UPDATE opening_sources s
        SET parse_state='failed',error=${tx.json({
          code: "PARSE_POLICY_CHANGED", message: "备份中没有符合当前授权的正文，可重试解析。", retryable: true,
        })}
        WHERE s.workspace_id=${workspaceId} AND s.upload_state='uploaded' AND s.parse_state='ready'
          AND s.processing_policy='read_only'
          AND EXISTS (SELECT 1 FROM opening_source_chunks c WHERE c.source_id=s.id AND c.source_version=s.version)
          AND NOT EXISTS (SELECT 1 FROM opening_source_chunks c
            WHERE c.source_id=s.id AND c.source_version=s.version
              AND ((c.text ~ '[^[:space:]]' AND (c.native_extraction OR s.mime IN ('text/plain','text/markdown','text/html')))
                OR (s.mime LIKE 'image/%' AND c.text='' AND c.image_object_key IS NOT NULL)))`;
      if (restoredSprints.length) await restorePendingSprintAttempts(tx, { workspaceId, ownerUserId: owner });
      if (!history) await tx`DELETE FROM opening_workspace_history_revisions
        WHERE workspace_id=${workspaceId} AND owner_user_id=${owner}`;
      const [clock] = await tx<{ at: string; seq: string }[]>`
        SELECT clock_timestamp()::text AS at, nextval('v3_try_misconception_handoff_seq')::text AS seq`;
      const restoreCutoffSeq = Number(clock?.seq);
      if (!clock || !Number.isSafeInteger(restoreCutoffSeq) || restoreCutoffSeq <= 0) {
        throw new Error("Invalid PostgreSQL misconception handoff restore cutoff");
      }
      await refreshLearnerMisconceptionContextBlock(tx, { workspaceId, ownerUserId: owner }, privacyEpoch, clock.at, restoreCutoffSeq);

      if (backup.objects.length > 0 && !args.objectPut) {
        objectApplyDeferred = true;
      } else if (args.objectPut) {
        for (const object of verifiedObjects) {
          objectPutStarted = true;
          await args.objectPut.put({
            sourceId: object.sourceId,
            archivePath: object.archivePath,
            sha256: object.sha256,
            bytes: object.bytes,
            body: object.body,
          });
          objectsApplied += 1;
        }
      }
    });

    return {
      ok: true,
      code: "APPLY_OK",
      mutated: true,
      errors: objectApplyDeferred
        ? ["row apply succeeded; object apply deferred (no objectPut / staging bodies)"]
        : [],
      guarantees: RESTORE_GUARANTEES,
      preview,
      plan: planned.plan,
      emptyNamespaceVerified: true,
      rowsInserted,
      objectsApplied,
      objectApplyDeferred,
      pendingJobsCancelled,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const restoreCode = (error as { restoreCode?: string }).restoreCode;
    if (restoreCode === "PREFLIGHT_REJECTED" || restoreCode === "JOURNAL_DRIFT") {
      return { ok: false, code: restoreCode, mutated: false, errors: [message], guarantees: RESTORE_GUARANTEES, preview };
    }
    if (message.startsWith("TARGET_NOT_EMPTY:") || (error as { code?: string }).code === "TARGET_NOT_EMPTY") {
      const details = message.startsWith("TARGET_NOT_EMPTY:")
        ? message.slice("TARGET_NOT_EMPTY:".length).split("|").filter(Boolean)
        : [message];
      return {
        ok: false,
        code: "TARGET_NOT_EMPTY",
        mutated: false,
        errors: details.length ? details : [message],
        guarantees: RESTORE_GUARANTEES,
        preview,
        plan: planned.plan,
        emptyNamespaceVerified: false,
      };
    }
    let objectSideEffects: OpeningRestoreObjectSideEffects | undefined;
    if (objectPutStarted) {
      // A generic writer has no rollback guarantee, even when its PUT rejected.
      objectSideEffects = { status: "unknown", createdKeys: [], remainingKeys: [], unknownKeys: [] };
      if (args.objectPut?.rollback) {
        try { objectSideEffects = await args.objectPut.rollback(); } catch { /* keep unknown */ }
      }
    }
    return {
      ok: false,
      code: "APPLY_FAILED",
      mutated: objectSideEffects !== undefined && objectSideEffects.status !== "clean",
      objectSideEffects,
      errors: [message],
      guarantees: RESTORE_GUARANTEES,
      preview,
      plan: planned.plan,
    };
  }
}

/** In-memory object put for unit / fixture tests. */
export function createMemoryOpeningRestoreObjectPut(): OpeningRestoreObjectPut & {
  store: Map<string, Uint8Array>;
} {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    async put(input) {
      store.set(input.archivePath, input.body);
    },
  };
}


/** Minimal storage surface for live MinIO / S3 restore puts. */
export type OpeningRestoreObjectStorage = {
  finalKey(sourceId: string, version: number): string;
  putObject(key: string, body: Uint8Array, input?: { mime?: string; ifNoneMatch?: "*" }): Promise<void>;
  deleteObject(key: string): Promise<void>;
};

/**
 * Parse `objects/<sourceId>/v<N>.bin` → version N.
 * Fail-closed on path traversal or sourceId mismatch.
 */
export function parseOpeningRestoreObjectVersion(archivePath: string, sourceId: string): number {
  const relative = archivePath.replace(/^[/\\]+/, "");
  if (relative.includes("..") || path.isAbsolute(archivePath)) {
    throw new Error(`unsafe archivePath: ${archivePath}`);
  }
  const expected = `objects/${sourceId}/v`;
  if (!relative.startsWith(expected) || !relative.endsWith(".bin")) {
    throw new Error(`archivePath does not match sourceId: ${archivePath}`);
  }
  const match = /^objects\/[^/]+\/v(\d+)\.bin$/.exec(relative);
  if (!match) {
    throw new Error(`cannot parse version from archivePath: ${archivePath}`);
  }
  return Number(match[1]);
}

/**
 * Live OpeningS3 / MinIO object put adapter for restore apply.
 * Writes to `finalKey(sourceId, version)` derived from archivePath.
 * Tracks keys put for dedicated cleanup (never wipe shared bucket).
 */
export function createOpeningS3RestoreObjectPut(
  storage: OpeningRestoreObjectStorage,
): OpeningRestoreObjectPut & { keys: string[] } {
  const keys: string[] = [];
  const unknownKeys: string[] = [];
  return {
    keys,
    async rollback() {
      const remainingKeys: string[] = [];
      for (const key of keys) {
        try { await storage.deleteObject(key); } catch { remainingKeys.push(key); }
      }
      return { status: unknownKeys.length ? "unknown" : remainingKeys.length ? "remaining" : "clean",
        createdKeys: [...keys], remainingKeys, unknownKeys: [...unknownKeys] };
    },
    async put(input) {
      const version = parseOpeningRestoreObjectVersion(input.archivePath, input.sourceId);
      const key = storage.finalKey(input.sourceId, version);
      try {
        await storage.putObject(key, input.body, { mime: "application/octet-stream", ifNoneMatch: "*" });
        keys.push(key);
      } catch (error) {
        // A definitive precondition rejection wrote nothing. Any other response
        // may have lost an acknowledgement: never delete that unowned key.
        if (!(error instanceof OpeningStorageError && error.code === "CONFLICT")) unknownKeys.push(key);
        throw error;
      }
    },
  };
}
