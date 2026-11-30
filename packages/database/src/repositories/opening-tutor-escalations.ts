import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import type {
  TutorAnomalyCategory,
  TutorAnomalyEscalationRecord,
  TutorEscalationCounts,
  TutorEscalationEvaluateInput,
  TutorEscalationMutationResponse,
  TutorEscalationQueueResponse,
  TutorEscalationRespondProbeInput,
  TutorEscalationSignals,
  TutorEscalationStatus,
  TutorEscalationTransitionInput,
  TutorEscalationTrigger,
  TutorMicroProbeChoice,
} from "@aistudy/contracts";
import {
  evaluateTwoStageAnomalyEscalation,
  redactEscalationText,
  type ExistingStage1PendingState,
} from "@aistudy/domain";
import type { OpeningScope } from "./opening-sources";

export type OpeningTutorEscalationErrorCode =
  | "NOT_FOUND"
  | "CONFLICT"
  | "VALIDATION"
  | "COURSE_ARCHIVED";

export class OpeningTutorEscalationError extends Error {
  constructor(
    readonly code: OpeningTutorEscalationErrorCode,
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
    this.name = "OpeningTutorEscalationError";
  }
}

type Db = Sql | TransactionSql;

type EscalationRow = {
  id: string;
  workspace_id: string;
  course_id: string;
  learner_user_id: string;
  target_key: string;
  target_label: string;
  dedupe_key: string;
  status: TutorEscalationStatus;
  category: TutorAnomalyCategory;
  stage: number;
  consecutive_failures: number;
  active_dwell_ms: number;
  hint_escalations: number;
  probe_prompt: string;
  probe_choice: TutorMicroProbeChoice | null;
  escalation_trigger: TutorEscalationTrigger | null;
  redacted_summary: string;
  recommended_action: string;
  signals_json: unknown;
  resolution_note: string | null;
  source_ids: string[] | null;
  privacy_epoch: number;
  created_at: Date | string;
  updated_at: Date | string;
  probe_answered_at: Date | string | null;
  escalated_at: Date | string | null;
  acknowledged_at: Date | string | null;
  resolved_at: Date | string | null;
  dismissed_at: Date | string | null;
};

type OwnedCourseContext = {
  courseId: string;
  courseTitle: string;
  archivedAt: Date | string | null;
  privacyEpoch: number;
};

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function parseSignalsJson(raw: unknown, fallbackRow: EscalationRow): TutorEscalationSignals {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    return {
      repeatedFailure: Boolean(obj.repeatedFailure),
      dwellStall: Boolean(obj.dwellStall),
      hintSaturation: Boolean(obj.hintSaturation),
      lowVelocity: Boolean(obj.lowVelocity),
      trailingNonProductiveErrors:
        typeof obj.trailingNonProductiveErrors === "number" &&
        Number.isFinite(obj.trailingNonProductiveErrors)
          ? Math.max(0, Math.trunc(obj.trailingNonProductiveErrors))
          : Math.max(0, fallbackRow.consecutive_failures),
      activeWindowDwellMs:
        typeof obj.activeWindowDwellMs === "number" && Number.isFinite(obj.activeWindowDwellMs)
          ? Math.max(0, Math.trunc(obj.activeWindowDwellMs))
          : Math.max(0, fallbackRow.active_dwell_ms),
      hintEscalationCount:
        typeof obj.hintEscalationCount === "number" && Number.isFinite(obj.hintEscalationCount)
          ? Math.max(0, Math.trunc(obj.hintEscalationCount))
          : Math.max(0, fallbackRow.hint_escalations),
    };
  }
  return {
    repeatedFailure: fallbackRow.consecutive_failures >= 3,
    dwellStall: fallbackRow.active_dwell_ms >= 720_000,
    hintSaturation: fallbackRow.hint_escalations >= 2,
    lowVelocity: false,
    trailingNonProductiveErrors: Math.max(0, fallbackRow.consecutive_failures),
    activeWindowDwellMs: Math.max(0, fallbackRow.active_dwell_ms),
    hintEscalationCount: Math.max(0, fallbackRow.hint_escalations),
  };
}

function mapEscalationRow(row: EscalationRow): TutorAnomalyEscalationRecord {
  const stage: 1 | 2 = Number(row.stage) === 2 ? 2 : 1;
  return {
    id: String(row.id),
    courseId: String(row.course_id),
    targetKey: String(row.target_key),
    targetLabel: String(row.target_label),
    dedupeKey: String(row.dedupe_key),
    status: row.status,
    category: row.category,
    stage,
    consecutiveFailures: Number(row.consecutive_failures),
    activeDwellMs: Number(row.active_dwell_ms),
    hintEscalations: Number(row.hint_escalations),
    probePrompt: String(row.probe_prompt),
    probeChoice: row.probe_choice ?? null,
    escalationTrigger: row.escalation_trigger ?? null,
    redactedSummary: String(row.redacted_summary),
    recommendedAction: String(row.recommended_action),
    signals: parseSignalsJson(row.signals_json, row),
    resolutionNote: row.resolution_note ?? null,
    sourceIds: Array.isArray(row.source_ids) ? row.source_ids.map(String) : [],
    createdAt: toIso(row.created_at)!,
    updatedAt: toIso(row.updated_at)!,
    probeAnsweredAt: toIso(row.probe_answered_at),
    escalatedAt: toIso(row.escalated_at),
    acknowledgedAt: toIso(row.acknowledged_at),
    resolvedAt: toIso(row.resolved_at),
    dismissedAt: toIso(row.dismissed_at),
  };
}

async function assertOwnedCourse(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  options: { requireUnarchived?: boolean; lockCourse?: boolean } = {},
): Promise<OwnedCourseContext> {
  const rows = options.lockCourse
    ? await db<
        Array<{
          id: string;
          title: string;
          archived_at: Date | string | null;
          privacy_epoch: number;
        }>
      >`
        SELECT c.id, c.title, c.archived_at, w.privacy_epoch
        FROM courses c
        JOIN workspaces w ON w.id = c.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
        WHERE c.workspace_id = ${scope.workspaceId} AND c.id = ${courseId}
        FOR SHARE OF w, UPDATE OF c
      `
    : await db<
        Array<{
          id: string;
          title: string;
          archived_at: Date | string | null;
          privacy_epoch: number;
        }>
      >`
        SELECT c.id, c.title, c.archived_at, w.privacy_epoch
        FROM courses c
        JOIN workspaces w ON w.id = c.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
        WHERE c.workspace_id = ${scope.workspaceId} AND c.id = ${courseId}
      `;

  const row = rows[0];
  if (!row) {
    throw new OpeningTutorEscalationError(
      "NOT_FOUND",
      "找不到该课程或当前账号无权访问。",
      404,
    );
  }
  if (options.requireUnarchived && row.archived_at !== null) {
    throw new OpeningTutorEscalationError(
      "COURSE_ARCHIVED",
      "课程已归档，当前仅支持只读查看历史升级记录。",
      409,
    );
  }
  return {
    courseId: String(row.id),
    courseTitle: String(row.title),
    archivedAt: row.archived_at,
    privacyEpoch: Number(row.privacy_epoch ?? 0),
  };
}

async function resolveAuthorizedSourceIds(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  rawSourceIds: readonly string[] | undefined,
): Promise<string[]> {
  if (!rawSourceIds || rawSourceIds.length === 0) return [];
  const uniqueIds = [...new Set(rawSourceIds.map((id) => id.toLowerCase()))];
  const rows = await db<Array<{ id: string }>>`
    SELECT s.id
    FROM opening_sources s
    JOIN course_asset_memberships m
      ON m.workspace_id = s.workspace_id
      AND m.course_id = ${courseId}
      AND m.asset_type = 'source'
      AND m.asset_id = s.id
    WHERE s.workspace_id = ${scope.workspaceId}
      AND s.id = ANY(${uniqueIds}::uuid[])
      AND NOT EXISTS (
        SELECT 1 FROM opening_privacy_exclusions pe
        WHERE pe.workspace_id = s.workspace_id AND pe.source_id = s.id
      )
  `;
  if (rows.length !== uniqueIds.length) {
    throw new OpeningTutorEscalationError(
      "VALIDATION",
      "关联资料不属于当前课程或已进入隐私排除范围。",
      400,
    );
  }
  return uniqueIds;
}

function summarizeCounts(items: readonly TutorAnomalyEscalationRecord[]): TutorEscalationCounts {
  let pendingProbe = 0;
  let escalated = 0;
  let acknowledged = 0;
  let resolved = 0;
  let dismissed = 0;
  for (const item of items) {
    switch (item.status) {
      case "pending_probe":
        pendingProbe += 1;
        break;
      case "escalated":
        escalated += 1;
        break;
      case "acknowledged":
        acknowledged += 1;
        break;
      case "resolved":
        resolved += 1;
        break;
      case "dismissed":
        dismissed += 1;
        break;
    }
  }
  return {
    pendingProbe,
    escalated,
    acknowledged,
    resolved,
    dismissed,
    activeTotal: pendingProbe + escalated + acknowledged,
  };
}

function toStage1PendingState(row: EscalationRow): ExistingStage1PendingState {
  const createdDate = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  return {
    targetKey: String(row.target_key),
    targetLabel: String(row.target_label),
    tentativeCategory: row.category,
    consecutiveFailures: Number(row.consecutive_failures),
    activeDwellMs: Number(row.active_dwell_ms),
    hintEscalations: Number(row.hint_escalations),
    createdAtMs: createdDate.getTime(),
    signals: parseSignalsJson(row.signals_json, row),
  };
}

async function runInTx<T>(db: Db, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  if ("begin" in db && typeof db.begin === "function") {
    return (await (db as Sql).begin(fn)) as T;
  }
  return fn(db as TransactionSql);
}

export type OpeningTutorEscalationsListFilter = {
  status?: TutorEscalationStatus;
  targetKey?: string;
  limit?: number;
};

export function createOpeningTutorEscalationsRepository(sql: Db) {
  return {
    async listByCourse(
      scope: OpeningScope,
      courseId: string,
      filter: OpeningTutorEscalationsListFilter = {},
    ): Promise<TutorEscalationQueueResponse> {
      const course = await assertOwnedCourse(sql, scope, courseId);
      const cap = Math.min(Math.max(filter.limit ?? 100, 1), 200);
      const targetKey = filter.targetKey?.trim() || null;

      const allVisibleRows = await sql<EscalationRow[]>`
        SELECT esc.*
        FROM opening_tutor_anomaly_escalations esc
        WHERE esc.workspace_id = ${scope.workspaceId}
          AND esc.learner_user_id = ${scope.ownerUserId}
          AND esc.course_id = ${course.courseId}
          AND esc.privacy_epoch = ${course.privacyEpoch}
          AND NOT EXISTS (
            SELECT 1 FROM opening_privacy_exclusions pe
            WHERE pe.workspace_id = esc.workspace_id
              AND pe.source_id = ANY(esc.source_ids)
          )
        ORDER BY
          CASE esc.status
            WHEN 'escalated' THEN 0
            WHEN 'pending_probe' THEN 1
            WHEN 'acknowledged' THEN 2
            WHEN 'resolved' THEN 3
            ELSE 4
          END ASC,
          esc.updated_at DESC,
          esc.id DESC
        LIMIT ${cap}
      `;

      const allItems = allVisibleRows.map(mapEscalationRow);
      const counts = summarizeCounts(allItems);
      const items = allItems.filter((item) => {
        if (filter.status && item.status !== filter.status) return false;
        if (targetKey && item.targetKey !== targetKey) return false;
        return true;
      });

      return {
        courseId: course.courseId,
        courseTitle: course.courseTitle,
        counts,
        items,
      };
    },

    async evaluateAttempt(
      scope: OpeningScope,
      courseId: string,
      input: Omit<TutorEscalationEvaluateInput, "action">,
    ): Promise<TutorEscalationMutationResponse> {
      return runInTx(sql, async (tx) => {
        const course = await assertOwnedCourse(tx, scope, courseId, {
          requireUnarchived: true,
          lockCourse: true,
        });
        const sourceIds = await resolveAuthorizedSourceIds(
          tx,
          scope,
          course.courseId,
          input.sourceIds,
        );
        const dedupeKey = input.dedupeKey.trim();
        const targetKey = input.targetKey.trim();

        const [byDedupe] = await tx<EscalationRow[]>`
          SELECT esc.*
          FROM opening_tutor_anomaly_escalations esc
          WHERE esc.workspace_id = ${scope.workspaceId}
            AND esc.learner_user_id = ${scope.ownerUserId}
            AND esc.course_id = ${course.courseId}
            AND esc.dedupe_key = ${dedupeKey}
            AND esc.privacy_epoch = ${course.privacyEpoch}
            AND NOT EXISTS (
              SELECT 1 FROM opening_privacy_exclusions pe
              WHERE pe.workspace_id = esc.workspace_id
                AND pe.source_id = ANY(esc.source_ids)
            )
          FOR UPDATE
        `;
        if (byDedupe) {
          return {
            outcome: "existing_active",
            record: mapEscalationRow(byDedupe),
          };
        }

        // Purge any privacy-invalidated active rows on this target so a fresh episode in the current epoch is never blocked.
        await tx`
          DELETE FROM opening_tutor_anomaly_escalations esc
          WHERE esc.workspace_id = ${scope.workspaceId}
            AND esc.learner_user_id = ${scope.ownerUserId}
            AND esc.course_id = ${course.courseId}
            AND esc.target_key = ${targetKey}
            AND esc.status IN ('pending_probe', 'escalated', 'acknowledged')
            AND (
              esc.privacy_epoch <> ${course.privacyEpoch}
              OR EXISTS (
                SELECT 1 FROM opening_privacy_exclusions pe
                WHERE pe.workspace_id = esc.workspace_id
                  AND pe.source_id = ANY(esc.source_ids)
              )
            )
        `;

        const [active] = await tx<EscalationRow[]>`
          SELECT esc.*
          FROM opening_tutor_anomaly_escalations esc
          WHERE esc.workspace_id = ${scope.workspaceId}
            AND esc.learner_user_id = ${scope.ownerUserId}
            AND esc.course_id = ${course.courseId}
            AND esc.target_key = ${targetKey}
            AND esc.status IN ('pending_probe', 'escalated', 'acknowledged')
          FOR UPDATE
        `;

        if (active && active.status !== "pending_probe") {
          return {
            outcome: "existing_active",
            record: mapEscalationRow(active),
          };
        }

        const nowMs = input.nowMs ?? Date.now();
        const nowAt = new Date(nowMs);
        const decision = evaluateTwoStageAnomalyEscalation({
          targetKey,
          targetLabel: input.targetLabel,
          nowMs,
          events: input.events,
          learnerContextNote: input.learnerContextNote,
          existingStage1: active ? toStage1PendingState(active) : null,
        });

        if (decision.action === "continue") {
          return active
            ? { outcome: "existing_active", record: mapEscalationRow(active) }
            : { outcome: "no_anomaly", record: null };
        }

        if (decision.action === "resolve_at_probe" && active) {
          const [resolvedRow] = await tx<EscalationRow[]>`
            UPDATE opening_tutor_anomaly_escalations
            SET status = 'resolved',
                redacted_summary = ${decision.redactedSummary},
                recommended_action = ${decision.recommendedAction},
                resolution_note = ${decision.resolutionNote},
                signals_json = ${tx.json(decision.signals)},
                resolved_at = ${nowAt},
                updated_at = ${nowAt}
            WHERE id = ${active.id}
              AND workspace_id = ${scope.workspaceId}
            RETURNING *
          `;
          return {
            outcome: "probe_self_resolved",
            record: mapEscalationRow(resolvedRow!),
          };
        }

        if (decision.action === "escalate_to_desk" && active) {
          const mergedSources = [...new Set([...(active.source_ids ?? []), ...sourceIds])];
          const [escalatedRow] = await tx<EscalationRow[]>`
            UPDATE opening_tutor_anomaly_escalations
            SET status = 'escalated',
                stage = 2,
                category = ${decision.category},
                escalation_trigger = ${decision.escalationTrigger},
                consecutive_failures = ${decision.consecutiveFailures},
                active_dwell_ms = ${decision.activeDwellMs},
                hint_escalations = ${decision.hintEscalations},
                redacted_summary = ${decision.redactedSummary},
                recommended_action = ${decision.recommendedAction},
                signals_json = ${tx.json(decision.signals)},
                source_ids = ${mergedSources}::uuid[],
                escalated_at = ${nowAt},
                updated_at = ${nowAt}
            WHERE id = ${active.id}
              AND workspace_id = ${scope.workspaceId}
            RETURNING *
          `;
          return {
            outcome: "stage2_escalated",
            record: mapEscalationRow(escalatedRow!),
          };
        }

        if (decision.action === "issue_micro_probe") {
          const id = randomUUID();
          const [inserted] = await tx<EscalationRow[]>`
            INSERT INTO opening_tutor_anomaly_escalations (
              id, workspace_id, course_id, learner_user_id,
              target_key, target_label, dedupe_key,
              status, category, stage,
              consecutive_failures, active_dwell_ms, hint_escalations,
              probe_prompt, probe_choice, escalation_trigger,
              redacted_summary, recommended_action, signals_json,
              source_ids, privacy_epoch, created_at, updated_at
            ) VALUES (
              ${id}, ${scope.workspaceId}, ${course.courseId}, ${scope.ownerUserId},
              ${decision.targetKey}, ${decision.targetLabel}, ${dedupeKey},
              'pending_probe', ${decision.category}, 1,
              ${decision.consecutiveFailures}, ${decision.activeDwellMs}, ${decision.hintEscalations},
              ${decision.probe.prompt}, NULL, NULL,
              ${decision.redactedSummary}, ${decision.recommendedAction}, ${tx.json(decision.signals)},
              ${sourceIds}::uuid[], ${course.privacyEpoch}, ${nowAt}, ${nowAt}
            )
            RETURNING *
          `;
          return {
            outcome: "stage1_probe_issued",
            record: mapEscalationRow(inserted!),
          };
        }

        return { outcome: "no_anomaly", record: null };
      });
    },

    async respondToProbe(
      scope: OpeningScope,
      courseId: string,
      input: Omit<TutorEscalationRespondProbeInput, "action">,
    ): Promise<TutorEscalationMutationResponse> {
      return runInTx(sql, async (tx) => {
        const course = await assertOwnedCourse(tx, scope, courseId, {
          requireUnarchived: true,
          lockCourse: true,
        });
        const [existing] = await tx<EscalationRow[]>`
          SELECT esc.*
          FROM opening_tutor_anomaly_escalations esc
          WHERE esc.id = ${input.escalationId}
            AND esc.workspace_id = ${scope.workspaceId}
            AND esc.learner_user_id = ${scope.ownerUserId}
            AND esc.course_id = ${course.courseId}
            AND esc.privacy_epoch = ${course.privacyEpoch}
            AND NOT EXISTS (
              SELECT 1 FROM opening_privacy_exclusions pe
              WHERE pe.workspace_id = esc.workspace_id
                AND pe.source_id = ANY(esc.source_ids)
            )
          FOR UPDATE
        `;
        if (!existing) {
          throw new OpeningTutorEscalationError(
            "NOT_FOUND",
            "找不到对应的微探针记录，或该记录已随隐私清理失效。",
            404,
          );
        }

        // Idempotent replay when the exact same probe choice was already submitted.
        if (existing.status !== "pending_probe") {
          if (existing.probe_choice === input.probeChoice) {
            return {
              outcome:
                existing.status === "resolved" ? "probe_self_resolved" : "stage2_escalated",
              record: mapEscalationRow(existing),
            };
          }
          throw new OpeningTutorEscalationError(
            "CONFLICT",
            "该微探针已处理完成，请刷新查看最新状态。",
            409,
          );
        }

        const nowMs = Date.now();
        const nowAt = new Date(nowMs);
        const decision = evaluateTwoStageAnomalyEscalation({
          targetKey: existing.target_key,
          targetLabel: existing.target_label,
          nowMs,
          existingStage1: toStage1PendingState(existing),
          probeResponse: {
            choice: input.probeChoice,
            learnerNote: input.learnerNote,
          },
        });

        if (decision.action === "resolve_at_probe") {
          const [resolvedRow] = await tx<EscalationRow[]>`
            UPDATE opening_tutor_anomaly_escalations
            SET status = 'resolved',
                probe_choice = ${input.probeChoice},
                probe_answered_at = ${nowAt},
                redacted_summary = ${decision.redactedSummary},
                recommended_action = ${decision.recommendedAction},
                resolution_note = ${decision.resolutionNote},
                resolved_at = ${nowAt},
                updated_at = ${nowAt}
            WHERE id = ${existing.id}
              AND workspace_id = ${scope.workspaceId}
            RETURNING *
          `;
          return {
            outcome: "probe_self_resolved",
            record: mapEscalationRow(resolvedRow!),
          };
        }

        if (decision.action === "escalate_to_desk") {
          const [escalatedRow] = await tx<EscalationRow[]>`
            UPDATE opening_tutor_anomaly_escalations
            SET status = 'escalated',
                stage = 2,
                category = ${decision.category},
                probe_choice = ${input.probeChoice},
                probe_answered_at = ${nowAt},
                escalation_trigger = ${decision.escalationTrigger},
                redacted_summary = ${decision.redactedSummary},
                recommended_action = ${decision.recommendedAction},
                escalated_at = ${nowAt},
                updated_at = ${nowAt}
            WHERE id = ${existing.id}
              AND workspace_id = ${scope.workspaceId}
            RETURNING *
          `;
          return {
            outcome: "stage2_escalated",
            record: mapEscalationRow(escalatedRow!),
          };
        }

        throw new OpeningTutorEscalationError(
          "VALIDATION",
          "无法处理当前微探针反馈。",
          400,
        );
      });
    },

    async transitionStatus(
      scope: OpeningScope,
      courseId: string,
      input: Omit<TutorEscalationTransitionInput, "action">,
    ): Promise<TutorEscalationMutationResponse> {
      return runInTx(sql, async (tx) => {
        const course = await assertOwnedCourse(tx, scope, courseId, {
          requireUnarchived: true,
          lockCourse: true,
        });
        const [existing] = await tx<EscalationRow[]>`
          SELECT esc.*
          FROM opening_tutor_anomaly_escalations esc
          WHERE esc.id = ${input.escalationId}
            AND esc.workspace_id = ${scope.workspaceId}
            AND esc.learner_user_id = ${scope.ownerUserId}
            AND esc.course_id = ${course.courseId}
            AND esc.privacy_epoch = ${course.privacyEpoch}
            AND NOT EXISTS (
              SELECT 1 FROM opening_privacy_exclusions pe
              WHERE pe.workspace_id = esc.workspace_id
                AND pe.source_id = ANY(esc.source_ids)
            )
          FOR UPDATE
        `;
        if (!existing) {
          throw new OpeningTutorEscalationError(
            "NOT_FOUND",
            "找不到该升级记录，或当前账号无权操作。",
            404,
          );
        }

        const sanitizedNote =
          input.resolutionNote !== undefined && input.resolutionNote.trim().length > 0
            ? redactEscalationText(input.resolutionNote, 480)
            : existing.resolution_note;

        if (existing.status === input.nextStatus) {
          return {
            outcome: "status_updated",
            record: mapEscalationRow(existing),
          };
        }

        if (existing.status === "resolved" || existing.status === "dismissed") {
          throw new OpeningTutorEscalationError(
            "CONFLICT",
            "该升级记录已闭环，不能再次切换状态。",
            409,
          );
        }

        const nowAt = new Date();
        if (input.nextStatus === "acknowledged") {
          if (existing.status !== "escalated") {
            throw new OpeningTutorEscalationError(
              "CONFLICT",
              "只有已进入阶段二升级队列的记录才能标记为跟进中。",
              409,
            );
          }
          const [updated] = await tx<EscalationRow[]>`
            UPDATE opening_tutor_anomaly_escalations
            SET status = 'acknowledged',
                resolution_note = ${sanitizedNote ?? null},
                acknowledged_at = ${nowAt},
                updated_at = ${nowAt}
            WHERE id = ${existing.id}
              AND workspace_id = ${scope.workspaceId}
            RETURNING *
          `;
          return { outcome: "status_updated", record: mapEscalationRow(updated!) };
        }

        if (input.nextStatus === "resolved") {
          const [updated] = await tx<EscalationRow[]>`
            UPDATE opening_tutor_anomaly_escalations
            SET status = 'resolved',
                resolution_note = ${sanitizedNote ?? null},
                resolved_at = ${nowAt},
                updated_at = ${nowAt}
            WHERE id = ${existing.id}
              AND workspace_id = ${scope.workspaceId}
            RETURNING *
          `;
          return { outcome: "status_updated", record: mapEscalationRow(updated!) };
        }

        const [updated] = await tx<EscalationRow[]>`
          UPDATE opening_tutor_anomaly_escalations
          SET status = 'dismissed',
              resolution_note = ${sanitizedNote ?? null},
              dismissed_at = ${nowAt},
              updated_at = ${nowAt}
          WHERE id = ${existing.id}
            AND workspace_id = ${scope.workspaceId}
          RETURNING *
        `;
        return { outcome: "status_updated", record: mapEscalationRow(updated!) };
      });
    },
  };
}

export type OpeningTutorEscalationsRepository = ReturnType<
  typeof createOpeningTutorEscalationsRepository
>;
