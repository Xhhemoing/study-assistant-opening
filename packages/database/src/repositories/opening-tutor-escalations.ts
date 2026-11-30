import { randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import {
  TUTOR_ESCALATION_RECORD_SOURCE_LIMIT,
  type TutorAnomalyCategory,
  type TutorAnomalyEscalationRecord,
  type TutorEscalationCounts,
  type TutorEscalationEvaluateInput,
  type TutorEscalationMutationResponse,
  type TutorEscalationQueueResponse,
  type TutorEscalationRespondProbeInput,
  type TutorEscalationSignals,
  type TutorEscalationStatus,
  type TutorEscalationTargetKind,
  type TutorEscalationTransitionInput,
  type TutorEscalationTrigger,
  type TutorMicroProbeChoice,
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

type TargetResolutionInput = {
  targetKey: string;
  targetKind?: TutorEscalationTargetKind;
  targetId?: string;
  goalId?: string;
  requirementId?: string;
  activityId?: string;
  clientSourceIds?: readonly string[];
};

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function safeParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeEscalationTargetKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.toLowerCase().startsWith("manual:")) {
    const rawSuffix = trimmed.slice("manual:".length);
    const sanitized = redactEscalationText(rawSuffix, 120)
      .replace(/…$/u, "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/^-+|-+$/g, "");
    return `manual:${sanitized || "current-unit"}`;
  }
  return trimmed;
}

function extractSourceIdsFromRefsJson(raw: unknown): string[] {
  const parsed = typeof raw === "string" ? safeParseJson(raw) : raw;
  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const candidate = record.sourceId ?? record.source_id;
    if (typeof candidate === "string" && UUID_RE.test(candidate.trim())) {
      out.push(candidate.trim().toLowerCase());
    }
  }
  return out;
}

type ExtractedMilestoneRefs = {
  activityIds: string[];
  attemptIds: string[];
  observationIds: string[];
  requirementIds: string[];
  directSourceIds: string[];
};

function extractUuidKeysFromRecord(raw: unknown): string[] {
  const parsed = typeof raw === "string" ? safeParseJson(raw) : raw;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const key of Object.keys(parsed as Record<string, unknown>)) {
    if (UUID_RE.test(key.trim())) {
      out.push(key.trim().toLowerCase());
    }
  }
  return out;
}

function extractMilestoneEvidenceRefs(raw: unknown): ExtractedMilestoneRefs {
  const parsed = typeof raw === "string" ? safeParseJson(raw) : raw;
  const result: ExtractedMilestoneRefs = {
    activityIds: [],
    attemptIds: [],
    observationIds: [],
    requirementIds: [],
    directSourceIds: [],
  };
  if (!Array.isArray(parsed)) return result;

  for (const milestone of parsed) {
    if (!milestone || typeof milestone !== "object") continue;
    const obj = milestone as {
      evidenceRefs?: unknown;
      refs?: unknown;
      items?: unknown;
    };
    const candidates = [obj.evidenceRefs, obj.refs, obj.items];
    for (const list of candidates) {
      if (!Array.isArray(list)) continue;
      for (const ref of list) {
        if (!ref || typeof ref !== "object") continue;
        const refObj = ref as {
          kind?: unknown;
          id?: unknown;
          activityId?: unknown;
          sourceId?: unknown;
          requirementId?: unknown;
        };
        const kind = typeof refObj.kind === "string" ? refObj.kind.trim() : "";
        const rawId =
          typeof refObj.id === "string"
            ? refObj.id
            : typeof refObj.activityId === "string"
              ? refObj.activityId
              : typeof refObj.sourceId === "string"
                ? refObj.sourceId
                : typeof refObj.requirementId === "string"
                  ? refObj.requirementId
                  : "";
        if (!UUID_RE.test(rawId.trim())) continue;
        const id = rawId.trim().toLowerCase();

        if (kind === "teaching_activity" || kind === "activity") {
          result.activityIds.push(id);
        } else if (kind === "attempt") {
          result.attemptIds.push(id);
        } else if (kind === "observation") {
          result.observationIds.push(id);
        } else if (kind === "requirement" || kind === "course_requirement") {
          result.requirementIds.push(id);
        } else if (kind === "source") {
          result.directSourceIds.push(id);
        }
      }
    }
  }
  return result;
}

function mergeAndAssertSourceIdsLimit(
  ...collections: Array<readonly string[] | null | undefined>
): string[] {
  const unique = new Set<string>();
  for (const list of collections) {
    if (!list) continue;
    for (const rawId of list) {
      if (typeof rawId === "string" && UUID_RE.test(rawId.trim())) {
        unique.add(rawId.trim().toLowerCase());
      }
    }
  }
  const merged = [...unique];
  if (merged.length > TUTOR_ESCALATION_RECORD_SOURCE_LIMIT) {
    throw new OpeningTutorEscalationError(
      "VALIDATION",
      `单条升级记录关联资料数量超出上限（最多 ${TUTOR_ESCALATION_RECORD_SOURCE_LIMIT} 份）。`,
      400,
    );
  }
  return merged;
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
        FOR SHARE OF w FOR UPDATE OF c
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

async function resolveAuthorizedClientSourceIds(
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

async function assertDirectTargetSourcesAllowed(
  db: Db,
  scope: OpeningScope,
  rawSourceIds: readonly string[],
): Promise<string[]> {
  const uniqueIds = [
    ...new Set(
      rawSourceIds
        .filter((id) => typeof id === "string" && UUID_RE.test(id.trim()))
        .map((id) => id.trim().toLowerCase()),
    ),
  ];
  if (uniqueIds.length === 0) return [];

  const rows = await db<Array<{ id: string }>>`
    SELECT s.id
    FROM opening_sources s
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
      "当前学习目标引用的资料已失效或已进入隐私排除范围。",
      400,
    );
  }
  return uniqueIds;
}

async function resolveCourseAssociatedSourceIds(
  db: Db,
  scope: OpeningScope,
  courseId: string,
): Promise<string[]> {
  const rows = await db<
    Array<{
      asset_id: string;
      source_exists: boolean;
      is_excluded: boolean;
    }>
  >`
    SELECT
      m.asset_id,
      (s.id IS NOT NULL) AS source_exists,
      EXISTS (
        SELECT 1 FROM opening_privacy_exclusions pe
        WHERE pe.workspace_id = m.workspace_id AND pe.source_id = m.asset_id
      ) AS is_excluded
    FROM course_asset_memberships m
    LEFT JOIN opening_sources s
      ON s.workspace_id = m.workspace_id
      AND s.id = m.asset_id
    WHERE m.workspace_id = ${scope.workspaceId}
      AND m.course_id = ${courseId}
      AND m.asset_type = 'source'
    ORDER BY m.sort_order ASC, m.asset_id ASC
  `;
  if (rows.length === 0) return [];
  const validIds = [
    ...new Set(
      rows
        .filter((row) => Boolean(row.source_exists) && !row.is_excluded)
        .map((row) => String(row.asset_id).toLowerCase()),
    ),
  ];
  if (validIds.length === 0) {
    throw new OpeningTutorEscalationError(
      "VALIDATION",
      "当前课程或目标关联的资料已进入隐私排除范围。",
      400,
    );
  }
  return validIds;
}

async function collectRequirementSourceIds(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  requirementRow: { id: string; source_refs: unknown },
): Promise<string[]> {
  const requirementId = String(requirementRow.id).toLowerCase();
  const directRefs = extractSourceIdsFromRefsJson(requirementRow.source_refs);

  const linkRows = await db<
    Array<{ asset_type: string; asset_id: string; source_refs: unknown }>
  >`
    SELECT l.asset_type, l.asset_id, l.source_refs
    FROM opening_learning_asset_links l
    WHERE l.workspace_id = ${scope.workspaceId}
      AND l.owner_user_id = ${scope.ownerUserId}
      AND l.course_id = ${courseId}
      AND l.requirement_id = ${requirementId}::uuid
      AND l.status = 'active'
  `;

  for (const link of linkRows) {
    if (link.asset_type === "source" && UUID_RE.test(String(link.asset_id))) {
      directRefs.push(String(link.asset_id).toLowerCase());
    }
    directRefs.push(...extractSourceIdsFromRefsJson(link.source_refs));
  }

  return assertDirectTargetSourcesAllowed(db, scope, directRefs);
}

async function collectActivitySourceIds(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  activityIds: readonly string[],
): Promise<string[]> {
  const validActivityIds = [
    ...new Set(activityIds.filter((id) => UUID_RE.test(id)).map((id) => id.toLowerCase())),
  ];
  if (validActivityIds.length === 0) return [];

  const rows = await db<
    Array<{
      id: string;
      source_ids: string[] | null;
      goal_json: unknown;
      spec_source_refs: unknown;
    }>
  >`
    SELECT
      a.id,
      a.source_ids,
      a.goal_json,
      sp.source_refs AS spec_source_refs
    FROM opening_teaching_activities a
    LEFT JOIN opening_teaching_activity_specs sp
      ON sp.workspace_id = a.workspace_id
      AND sp.activity_id = a.id
    WHERE a.workspace_id = ${scope.workspaceId}
      AND a.owner_user_id = ${scope.ownerUserId}
      AND a.course_id = ${courseId}
      AND a.id = ANY(${validActivityIds}::uuid[])
  `;

  const directIds: string[] = [];
  const routeRequirementIds: string[] = [];
  for (const row of rows) {
    if (Array.isArray(row.source_ids)) {
      for (const sid of row.source_ids) {
        if (typeof sid === "string" && UUID_RE.test(sid.trim())) {
          directIds.push(sid.trim().toLowerCase());
        }
      }
    }
    directIds.push(...extractSourceIdsFromRefsJson(row.spec_source_refs));

    const goalJson = typeof row.goal_json === "string" ? safeParseJson(row.goal_json) : row.goal_json;
    if (goalJson && typeof goalJson === "object" && !Array.isArray(goalJson)) {
      const courseRoute = (goalJson as { courseRoute?: unknown }).courseRoute;
      if (courseRoute && typeof courseRoute === "object") {
        const reqId = (courseRoute as { requirementId?: unknown }).requirementId;
        if (typeof reqId === "string" && UUID_RE.test(reqId.trim())) {
          routeRequirementIds.push(reqId.trim().toLowerCase());
        }
      }
    }
  }

  const allowedDirect = await assertDirectTargetSourcesAllowed(db, scope, directIds);
  if (routeRequirementIds.length === 0) {
    return allowedDirect;
  }

  const uniqueReqIds = [...new Set(routeRequirementIds)];
  const reqRows = await db<Array<{ id: string; source_refs: unknown }>>`
    SELECT r.id, r.source_refs
    FROM course_requirements r
    WHERE r.workspace_id = ${scope.workspaceId}
      AND r.owner_user_id = ${scope.ownerUserId}
      AND r.course_id = ${courseId}
      AND r.lifecycle = 'active'
      AND r.id = ANY(${uniqueReqIds}::uuid[])
  `;
  const reqSources: string[] = [];
  for (const reqRow of reqRows) {
    reqSources.push(...(await collectRequirementSourceIds(db, scope, courseId, reqRow)));
  }
  return [...new Set([...allowedDirect, ...reqSources])];
}

async function collectGoalSourceIds(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  goalRow: { id: string; milestones: unknown },
): Promise<string[]> {
  const goalId = String(goalRow.id).toLowerCase();
  const directRefs: string[] = [];

  const reqRows = await db<Array<{ id: string; source_refs: unknown }>>`
    SELECT r.id, r.source_refs
    FROM course_requirements r
    WHERE r.workspace_id = ${scope.workspaceId}
      AND r.course_id = ${courseId}
      AND r.lifecycle = 'active'
      AND (${goalId}::uuid = ANY(r.goal_ids) OR cardinality(r.goal_ids) = 0)
  `;
  const reqIds = reqRows.map((row) => String(row.id).toLowerCase());
  for (const reqRow of reqRows) {
    directRefs.push(...extractSourceIdsFromRefsJson(reqRow.source_refs));
  }

  const linkRows =
    reqIds.length > 0
      ? await db<Array<{ asset_type: string; asset_id: string; source_refs: unknown }>>`
          SELECT l.asset_type, l.asset_id, l.source_refs
          FROM opening_learning_asset_links l
          WHERE l.workspace_id = ${scope.workspaceId}
            AND l.owner_user_id = ${scope.ownerUserId}
            AND l.course_id = ${courseId}
            AND l.status = 'active'
            AND (l.goal_id = ${goalId}::uuid OR l.requirement_id = ANY(${reqIds}::uuid[]))
        `
      : await db<Array<{ asset_type: string; asset_id: string; source_refs: unknown }>>`
          SELECT l.asset_type, l.asset_id, l.source_refs
          FROM opening_learning_asset_links l
          WHERE l.workspace_id = ${scope.workspaceId}
            AND l.owner_user_id = ${scope.ownerUserId}
            AND l.course_id = ${courseId}
            AND l.status = 'active'
            AND l.goal_id = ${goalId}::uuid
        `;

  for (const link of linkRows) {
    if (link.asset_type === "source" && UUID_RE.test(String(link.asset_id))) {
      directRefs.push(String(link.asset_id).toLowerCase());
    }
    directRefs.push(...extractSourceIdsFromRefsJson(link.source_refs));
  }

  const milestoneRefs = extractMilestoneEvidenceRefs(goalRow.milestones);
  directRefs.push(...milestoneRefs.directSourceIds);

  const milestoneSourceIds: string[] = [];
  if (milestoneRefs.activityIds.length > 0) {
    milestoneSourceIds.push(
      ...(await collectActivitySourceIds(db, scope, courseId, milestoneRefs.activityIds)),
    );
  }

  if (milestoneRefs.attemptIds.length > 0) {
    const uniqueAttemptIds = [...new Set(milestoneRefs.attemptIds)];
    const attemptRows = await db<
      Array<{ source_ids: string[] | null; source_versions: unknown }>
    >`
      SELECT a.source_ids, a.source_versions
      FROM opening_learning_attempts a
      WHERE a.workspace_id = ${scope.workspaceId}
        AND a.owner_user_id = ${scope.ownerUserId}
        AND a.course_id = ${courseId}
        AND a.id = ANY(${uniqueAttemptIds}::uuid[])
    `;
    for (const row of attemptRows) {
      if (Array.isArray(row.source_ids)) {
        for (const sid of row.source_ids) {
          if (typeof sid === "string" && UUID_RE.test(sid.trim())) {
            directRefs.push(sid.trim().toLowerCase());
          }
        }
      }
      directRefs.push(...extractUuidKeysFromRecord(row.source_versions));
    }
  }

  if (milestoneRefs.observationIds.length > 0) {
    const uniqueObsIds = [...new Set(milestoneRefs.observationIds)];
    const obsRows = await db<
      Array<{
        source_ids: string[] | null;
        source_versions: unknown;
        reference_source_id: string | null;
        reference_check: unknown;
      }>
    >`
      SELECT o.source_ids, o.source_versions, o.reference_source_id, o.reference_check
      FROM opening_learning_observations o
      WHERE o.workspace_id = ${scope.workspaceId}
        AND o.owner_user_id = ${scope.ownerUserId}
        AND COALESCE(o.root_observation_id, o.id) IN (
          SELECT COALESCE(seed.root_observation_id, seed.id)
          FROM opening_learning_observations seed
          WHERE seed.workspace_id = ${scope.workspaceId}
            AND seed.owner_user_id = ${scope.ownerUserId}
            AND seed.course_id = ${courseId}
            AND seed.id = ANY(${uniqueObsIds}::uuid[])
        )
    `;
    for (const row of obsRows) {
      if (Array.isArray(row.source_ids)) {
        for (const sid of row.source_ids) {
          if (typeof sid === "string" && UUID_RE.test(sid.trim())) {
            directRefs.push(sid.trim().toLowerCase());
          }
        }
      }
      directRefs.push(...extractUuidKeysFromRecord(row.source_versions));
      if (
        typeof row.reference_source_id === "string" &&
        UUID_RE.test(row.reference_source_id.trim())
      ) {
        directRefs.push(row.reference_source_id.trim().toLowerCase());
      }
      const refCheck =
        typeof row.reference_check === "string"
          ? safeParseJson(row.reference_check)
          : row.reference_check;
      if (refCheck && typeof refCheck === "object" && !Array.isArray(refCheck)) {
        const refId = (refCheck as { referenceId?: unknown }).referenceId;
        if (typeof refId === "string" && UUID_RE.test(refId.trim())) {
          directRefs.push(refId.trim().toLowerCase());
        }
      }
    }
  }

  if (milestoneRefs.requirementIds.length > 0) {
    const uniqueMilestoneReqIds = [...new Set(milestoneRefs.requirementIds)];
    const extraReqRows = await db<Array<{ id: string; source_refs: unknown }>>`
      SELECT r.id, r.source_refs
      FROM course_requirements r
      WHERE r.workspace_id = ${scope.workspaceId}
        AND r.owner_user_id = ${scope.ownerUserId}
        AND r.course_id = ${courseId}
        AND r.lifecycle = 'active'
        AND r.id = ANY(${uniqueMilestoneReqIds}::uuid[])
    `;
    for (const reqRow of extraReqRows) {
      milestoneSourceIds.push(...(await collectRequirementSourceIds(db, scope, courseId, reqRow)));
    }
  }

  const allowedDirect = await assertDirectTargetSourcesAllowed(db, scope, [
    ...directRefs,
    ...milestoneSourceIds,
  ]);
  if (allowedDirect.length > 0) {
    return allowedDirect;
  }

  return resolveCourseAssociatedSourceIds(db, scope, courseId);
}

async function findCourseGoalByUuid(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  goalUuid: string,
): Promise<{ id: string; milestones: unknown } | null> {
  const [row] = await db<Array<{ id: string; milestones: unknown }>>`
    SELECT g.id, g.milestones
    FROM course_goals g
    WHERE g.workspace_id = ${scope.workspaceId}
      AND g.id = ${goalUuid}::uuid
      AND (
        g.course_id = ${courseId}
        OR EXISTS (
          SELECT 1 FROM course_goal_links gl
          WHERE gl.workspace_id = g.workspace_id
            AND gl.goal_id = g.id
            AND gl.course_id = ${courseId}
        )
      )
    LIMIT 1
  `;
  return row ?? null;
}

async function resolveServerTargetSourceIds(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  input: Omit<TargetResolutionInput, "clientSourceIds">,
): Promise<string[]> {
  const collected: string[] = [];
  const trimmedKey = input.targetKey.trim();
  const lowerKey = trimmedKey.toLowerCase();

  const explicitGoalUuid =
    input.goalId?.toLowerCase() ??
    (input.targetKind === "goal" && input.targetId ? input.targetId.toLowerCase() : undefined);
  const explicitRequirementUuid =
    input.requirementId?.toLowerCase() ??
    (input.targetKind === "requirement" && input.targetId
      ? input.targetId.toLowerCase()
      : undefined);
  const explicitActivityUuid =
    input.activityId?.toLowerCase() ??
    (input.targetKind === "activity" && input.targetId ? input.targetId.toLowerCase() : undefined);

  if (explicitGoalUuid) {
    const goal = await findCourseGoalByUuid(db, scope, courseId, explicitGoalUuid);
    if (!goal) {
      throw new OpeningTutorEscalationError("VALIDATION", "关联的学习目标不属于当前课程。", 400);
    }
    collected.push(...(await collectGoalSourceIds(db, scope, courseId, goal)));
  }

  if (explicitRequirementUuid) {
    const [reqRow] = await db<Array<{ id: string; source_refs: unknown }>>`
      SELECT r.id, r.source_refs
      FROM course_requirements r
      WHERE r.workspace_id = ${scope.workspaceId}
        AND r.owner_user_id = ${scope.ownerUserId}
        AND r.course_id = ${courseId}
        AND r.lifecycle = 'active'
        AND r.id = ${explicitRequirementUuid}::uuid
      LIMIT 1
    `;
    if (!reqRow) {
      throw new OpeningTutorEscalationError("VALIDATION", "关联的课程要求不属于当前课程。", 400);
    }
    const reqSources = await collectRequirementSourceIds(db, scope, courseId, reqRow);
    collected.push(
      ...(reqSources.length > 0
        ? reqSources
        : await resolveCourseAssociatedSourceIds(db, scope, courseId)),
    );
  }

  if (explicitActivityUuid) {
    const [actExists] = await db<Array<{ id: string }>>`
      SELECT a.id
      FROM opening_teaching_activities a
      WHERE a.workspace_id = ${scope.workspaceId}
        AND a.owner_user_id = ${scope.ownerUserId}
        AND a.course_id = ${courseId}
        AND a.id = ${explicitActivityUuid}::uuid
      LIMIT 1
    `;
    if (!actExists) {
      throw new OpeningTutorEscalationError("VALIDATION", "关联的学习活动不属于当前课程。", 400);
    }
    collected.push(...(await collectActivitySourceIds(db, scope, courseId, [explicitActivityUuid])));
  }

  if (input.targetKind === "course" || lowerKey === "course" || lowerKey.startsWith("course:")) {
    if (lowerKey.startsWith("course:")) {
      const rest = trimmedKey.slice("course:".length).trim().toLowerCase();
      if (rest && rest !== courseId.toLowerCase()) {
        throw new OpeningTutorEscalationError("VALIDATION", "目标课程标识与当前课程不一致。", 400);
      }
    }
    collected.push(...(await resolveCourseAssociatedSourceIds(db, scope, courseId)));
    return collected;
  }

  if (lowerKey.startsWith("goal:") || input.targetKind === "goal") {
    const rawCandidate = lowerKey.startsWith("goal:")
      ? trimmedKey.slice("goal:".length).trim()
      : trimmedKey;
    if (UUID_RE.test(rawCandidate)) {
      const goalUuid = rawCandidate.toLowerCase();
      if (goalUuid !== explicitGoalUuid) {
        const goal = await findCourseGoalByUuid(db, scope, courseId, goalUuid);
        if (!goal) {
          throw new OpeningTutorEscalationError(
            "VALIDATION",
            "关联的学习目标不属于当前课程。",
            400,
          );
        }
        collected.push(...(await collectGoalSourceIds(db, scope, courseId, goal)));
      }
    } else if (rawCandidate) {
      const [goalByKey] = await db<Array<{ id: string; milestones: unknown }>>`
        SELECT g.id, g.milestones
        FROM course_goals g
        WHERE g.workspace_id = ${scope.workspaceId}
          AND (g.client_key = ${rawCandidate} OR lower(btrim(g.title)) = lower(${rawCandidate}))
          AND (
            g.course_id = ${courseId}
            OR EXISTS (
              SELECT 1 FROM course_goal_links gl
              WHERE gl.workspace_id = g.workspace_id
                AND gl.goal_id = g.id
                AND gl.course_id = ${courseId}
            )
          )
        ORDER BY g.created_at DESC, g.id DESC
        LIMIT 1
      `;
      if (goalByKey) {
        collected.push(...(await collectGoalSourceIds(db, scope, courseId, goalByKey)));
      } else if (input.targetKind === "goal" && !explicitGoalUuid) {
        throw new OpeningTutorEscalationError("VALIDATION", "关联的学习目标不属于当前课程。", 400);
      }
    }
    return collected;
  }

  if (
    lowerKey.startsWith("req:") ||
    lowerKey.startsWith("requirement:") ||
    input.targetKind === "requirement"
  ) {
    const rawCandidate = lowerKey.startsWith("requirement:")
      ? trimmedKey.slice("requirement:".length).trim()
      : lowerKey.startsWith("req:")
        ? trimmedKey.slice("req:".length).trim()
        : trimmedKey;
    if (UUID_RE.test(rawCandidate)) {
      const reqUuid = rawCandidate.toLowerCase();
      if (reqUuid !== explicitRequirementUuid) {
        const [reqRow] = await db<Array<{ id: string; source_refs: unknown }>>`
          SELECT r.id, r.source_refs
          FROM course_requirements r
          WHERE r.workspace_id = ${scope.workspaceId}
            AND r.owner_user_id = ${scope.ownerUserId}
            AND r.course_id = ${courseId}
            AND r.lifecycle = 'active'
            AND r.id = ${reqUuid}::uuid
          LIMIT 1
        `;
        if (!reqRow) {
          throw new OpeningTutorEscalationError(
            "VALIDATION",
            "关联的课程要求不属于当前课程。",
            400,
          );
        }
        const reqSources = await collectRequirementSourceIds(db, scope, courseId, reqRow);
        collected.push(
          ...(reqSources.length > 0
            ? reqSources
            : await resolveCourseAssociatedSourceIds(db, scope, courseId)),
        );
      }
    } else if (rawCandidate) {
      const [reqByKey] = await db<Array<{ id: string; source_refs: unknown }>>`
        SELECT r.id, r.source_refs
        FROM course_requirements r
        WHERE r.workspace_id = ${scope.workspaceId}
          AND r.owner_user_id = ${scope.ownerUserId}
          AND r.course_id = ${courseId}
          AND r.lifecycle = 'active'
          AND (r.requirement_key = ${rawCandidate} OR r.requirement_key = ${trimmedKey})
        LIMIT 1
      `;
      if (reqByKey) {
        const reqSources = await collectRequirementSourceIds(db, scope, courseId, reqByKey);
        collected.push(
          ...(reqSources.length > 0
            ? reqSources
            : await resolveCourseAssociatedSourceIds(db, scope, courseId)),
        );
      } else if (input.targetKind === "requirement" && !explicitRequirementUuid) {
        throw new OpeningTutorEscalationError("VALIDATION", "关联的课程要求不属于当前课程。", 400);
      }
    }
    return collected;
  }

  if (lowerKey.startsWith("activity:") || input.targetKind === "activity") {
    const rawCandidate = lowerKey.startsWith("activity:")
      ? trimmedKey.slice("activity:".length).trim()
      : trimmedKey;
    if (UUID_RE.test(rawCandidate)) {
      const actUuid = rawCandidate.toLowerCase();
      if (actUuid !== explicitActivityUuid) {
        const [actExists] = await db<Array<{ id: string }>>`
          SELECT a.id
          FROM opening_teaching_activities a
          WHERE a.workspace_id = ${scope.workspaceId}
            AND a.owner_user_id = ${scope.ownerUserId}
            AND a.course_id = ${courseId}
            AND a.id = ${actUuid}::uuid
          LIMIT 1
        `;
        if (!actExists) {
          throw new OpeningTutorEscalationError(
            "VALIDATION",
            "关联的学习活动不属于当前课程。",
            400,
          );
        }
        collected.push(...(await collectActivitySourceIds(db, scope, courseId, [actUuid])));
      }
    } else if (input.targetKind === "activity" && !explicitActivityUuid) {
      throw new OpeningTutorEscalationError("VALIDATION", "关联的学习活动不属于当前课程。", 400);
    }
    return collected;
  }

  if (lowerKey.startsWith("block:") || input.targetKind === "block") {
    const blockIdCandidate = lowerKey.startsWith("block:")
      ? trimmedKey.slice("block:".length).trim()
      : (input.targetId ?? trimmedKey).trim();
    if (blockIdCandidate) {
      const specRows = await db<Array<{ activity_id: string; block_order: unknown }>>`
        SELECT sp.activity_id, sp.block_order
        FROM opening_teaching_activity_specs sp
        JOIN opening_teaching_activities a
          ON a.workspace_id = sp.workspace_id
          AND a.id = sp.activity_id
        WHERE sp.workspace_id = ${scope.workspaceId}
          AND sp.owner_user_id = ${scope.ownerUserId}
          AND a.course_id = ${courseId}
      `;
      const matchedActivityIds: string[] = [];
      for (const specRow of specRows) {
        const order =
          typeof specRow.block_order === "string"
            ? safeParseJson(specRow.block_order)
            : specRow.block_order;
        if (!Array.isArray(order)) continue;
        const matchesBlock = order.some((entry) => {
          if (typeof entry === "string") return entry === blockIdCandidate;
          if (entry && typeof entry === "object") {
            const obj = entry as { blockId?: unknown; id?: unknown };
            return obj.blockId === blockIdCandidate || obj.id === blockIdCandidate;
          }
          return false;
        });
        if (matchesBlock) {
          matchedActivityIds.push(String(specRow.activity_id).toLowerCase());
        }
      }
      if (matchedActivityIds.length > 0) {
        collected.push(...(await collectActivitySourceIds(db, scope, courseId, matchedActivityIds)));
      }
    }
    return collected;
  }

  if (!lowerKey.startsWith("manual:") && input.targetKind === undefined && UUID_RE.test(trimmedKey)) {
    const bareUuid = trimmedKey.toLowerCase();
    if (bareUuid === courseId.toLowerCase()) {
      collected.push(...(await resolveCourseAssociatedSourceIds(db, scope, courseId)));
      return collected;
    }

    const goal = await findCourseGoalByUuid(db, scope, courseId, bareUuid);
    if (goal) {
      collected.push(...(await collectGoalSourceIds(db, scope, courseId, goal)));
      return collected;
    }

    const [reqRow] = await db<Array<{ id: string; source_refs: unknown }>>`
      SELECT r.id, r.source_refs
      FROM course_requirements r
      WHERE r.workspace_id = ${scope.workspaceId}
        AND r.owner_user_id = ${scope.ownerUserId}
        AND r.course_id = ${courseId}
        AND r.lifecycle = 'active'
        AND r.id = ${bareUuid}::uuid
      LIMIT 1
    `;
    if (reqRow) {
      const reqSources = await collectRequirementSourceIds(db, scope, courseId, reqRow);
      collected.push(
        ...(reqSources.length > 0
          ? reqSources
          : await resolveCourseAssociatedSourceIds(db, scope, courseId)),
      );
      return collected;
    }

    const [actRow] = await db<Array<{ id: string }>>`
      SELECT a.id
      FROM opening_teaching_activities a
      WHERE a.workspace_id = ${scope.workspaceId}
        AND a.owner_user_id = ${scope.ownerUserId}
        AND a.course_id = ${courseId}
        AND a.id = ${bareUuid}::uuid
      LIMIT 1
    `;
    if (actRow) {
      collected.push(...(await collectActivitySourceIds(db, scope, courseId, [bareUuid])));
      return collected;
    }

    const [foreignTarget] = await db<Array<{ found: number }>>`
      SELECT 1 AS found FROM course_goals WHERE id = ${bareUuid}::uuid
      UNION ALL
      SELECT 1 AS found FROM course_requirements WHERE id = ${bareUuid}::uuid
      UNION ALL
      SELECT 1 AS found FROM opening_teaching_activities WHERE id = ${bareUuid}::uuid
      LIMIT 1
    `;
    if (foreignTarget) {
      throw new OpeningTutorEscalationError("VALIDATION", "关联的学习目标不属于当前课程。", 400);
    }
  }

  return collected;
}

async function resolveEscalationSourceIds(
  db: Db,
  scope: OpeningScope,
  courseId: string,
  input: TargetResolutionInput,
): Promise<string[]> {
  const clientIds = await resolveAuthorizedClientSourceIds(
    db,
    scope,
    courseId,
    input.clientSourceIds,
  );
  const targetIds = await resolveServerTargetSourceIds(db, scope, courseId, input);
  return mergeAndAssertSourceIdsLimit(clientIds, targetIds);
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
      const targetKey = filter.targetKey?.trim()
        ? normalizeEscalationTargetKey(filter.targetKey)
        : null;

      const allVisibleRows = await sql<EscalationRow[]>`
        SELECT e.*
        FROM opening_tutor_anomaly_escalations e
        JOIN workspaces w
          ON w.id = e.workspace_id
          AND w.owner_user_id = ${scope.ownerUserId}
        WHERE e.workspace_id = ${scope.workspaceId}
          AND e.learner_user_id = ${scope.ownerUserId}
          AND e.course_id = ${course.courseId}
          AND e.privacy_epoch = w.privacy_epoch
          AND NOT EXISTS (
            SELECT 1 FROM opening_privacy_exclusions pe
            WHERE pe.workspace_id = e.workspace_id
              AND pe.source_id = ANY(e.source_ids)
          )
        ORDER BY
          CASE e.status
            WHEN 'escalated' THEN 0
            WHEN 'pending_probe' THEN 1
            WHEN 'acknowledged' THEN 2
            WHEN 'resolved' THEN 3
            ELSE 4
          END ASC,
          e.updated_at DESC,
          e.id DESC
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
        const dedupeKey = input.dedupeKey.trim();
        const targetKey = normalizeEscalationTargetKey(input.targetKey);
        const sourceIds = await resolveEscalationSourceIds(tx, scope, course.courseId, {
          targetKey,
          targetKind: input.targetKind,
          targetId: input.targetId,
          goalId: input.goalId,
          requirementId: input.requirementId,
          activityId: input.activityId,
          clientSourceIds: input.sourceIds,
        });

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

        // Purge privacy-invalidated active rows on this target (or same-epoch excluded dedupe rows) so fresh episodes are never blocked.
        await tx`
          DELETE FROM opening_tutor_anomaly_escalations esc
          WHERE esc.workspace_id = ${scope.workspaceId}
            AND esc.learner_user_id = ${scope.ownerUserId}
            AND esc.course_id = ${course.courseId}
            AND (
              (
                esc.target_key = ${targetKey}
                AND esc.status IN ('pending_probe', 'escalated', 'acknowledged')
                AND (
                  esc.privacy_epoch <> ${course.privacyEpoch}
                  OR EXISTS (
                    SELECT 1 FROM opening_privacy_exclusions pe
                    WHERE pe.workspace_id = esc.workspace_id
                      AND pe.source_id = ANY(esc.source_ids)
                  )
                )
              )
              OR (
                esc.privacy_epoch = ${course.privacyEpoch}
                AND esc.dedupe_key = ${dedupeKey}
                AND EXISTS (
                  SELECT 1 FROM opening_privacy_exclusions pe
                  WHERE pe.workspace_id = esc.workspace_id
                    AND pe.source_id = ANY(esc.source_ids)
                )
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
          const mergedSources = mergeAndAssertSourceIdsLimit(active.source_ids, sourceIds);
          const [resolvedRow] = await tx<EscalationRow[]>`
            UPDATE opening_tutor_anomaly_escalations
            SET status = 'resolved',
                redacted_summary = ${decision.redactedSummary},
                recommended_action = ${decision.recommendedAction},
                resolution_note = ${decision.resolutionNote},
                signals_json = ${tx.json(decision.signals)},
                source_ids = ${mergedSources}::uuid[],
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
          const mergedSources = mergeAndAssertSourceIdsLimit(active.source_ids, sourceIds);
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

        const targetSources = await resolveEscalationSourceIds(tx, scope, course.courseId, {
          targetKey: existing.target_key,
        });
        const mergedSources = mergeAndAssertSourceIdsLimit(existing.source_ids, targetSources);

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
                source_ids = ${mergedSources}::uuid[],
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
                source_ids = ${mergedSources}::uuid[],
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
