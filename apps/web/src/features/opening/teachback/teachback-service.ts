import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { LearningObservation, ObservationInput, Scope } from "@aistudy/contracts";
import {
  createOpeningLearningRepository,
  lockWorkspaceLearningHistory,
  runWithNestedTutorStreamFences,
  withOpeningTutorStreamFenceCommit,
} from "@aistudy/database";
import type { Sql, TransactionSql } from "postgres";
import {
  assertTeachbackWindowClear,
  binarySearchTeachback,
  launchTeachbackArena,
  recordTeachbackDiagnosis,
  type TeachbackDiagnosisSubmission,
  type TeachbackRetestWindow,
  type TeachbackTarget,
  type TeachbackWindowSnapshot,
} from "./teachback-domain-bridge";
import {
  DEFAULT_TEACHBACK_REQUIREMENT_KEY,
  TEACHBACK_SKILL_LABEL,
  buildTeachbackFeedback,
  extractRequirementKeyFromBody,
  normalizeRequirementKey,
  teachbackSubmitRequestSchema,
  type TeachbackAssistance,
  type TeachbackDiagnosisRecord,
  type TeachbackDiagnosisResponse,
  type TeachbackDiagnosisSubmissionPayload,
  type TeachbackLaunchResponse,
  type TeachbackLatestDiagnosis,
  type TeachbackSubmitRequest,
  type TeachbackVerdict,
} from "./teachback-types";

export const TEACHBACK_KEY_DERIVATION_CONTEXT = "opening:teachback-diagnosis:v1";
const TEACHBACK_AUTH_SECRET_MIN_LENGTH = 32;
const TEACHBACK_AUTH_SECRET_MIN_UNIQUE_CHARS = 8;
const HMAC_SHA256_BYTES = 32;
const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;
const PLACEHOLDER_SECRET_PATTERN =
  /(?:change[-_ ]?me|replace[-_ ]?(?:me|with)|your[-_ ]?secret|example|placeholder|default[-_ ]?secret|dummy[-_ ]?secret|insert[-_ ]?secret)/i;

const BINARY_SEARCH_CHALLENGE_ID = "closed-interval-binary-search-v1";
const BINARY_SEARCH_EXACT_NODE_LABELS = new Set<string>([
  "二分查找",
  "二分搜索",
  "折半查找",
  "二分查找边界更新",
  "二分查找 边界更新",
  "闭区间二分查找",
  "闭区间二分查找边界更新",
  "闭区间二分查找 边界更新",
  "讲给我听 二分查找边界更新",
  "binary search",
  "closed interval binary search",
  "binary search boundary update",
  "closed interval binary search boundary update",
]);

const VALID_VERDICTS = new Set<TeachbackVerdict>([
  "full_rebuttal_verified",
  "symptom_step_trapped",
  "right_step_wrong_repair",
  "missed_flaw",
]);

export class TeachbackServiceError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "VALIDATION" | "CONFLICT" | "CONFIGURATION_ERROR",
    message: string,
    readonly status: 404 | 400 | 409 | 500,
  ) {
    super(message);
    this.name = "TeachbackServiceError";
  }
}

export type OwnedCourseRecord = {
  id: string;
  title: string;
};

export type CourseKnowledgeNodeRef = {
  id: string;
  label: string;
};

export type StoredTeachbackObservation = {
  id: string;
  sessionId: string;
  courseId: string;
  requirementKey: string | null;
  answer: string;
  assistance: string;
  clientKey: string;
  occurredAt: string;
  revisionKind?: string | null;
  revisesObservationId?: string | null;
  effectiveHeadId?: string | null;
};

export type TeachbackWriteDeps = {
  listActiveRetestWindows(scope: Scope, courseId: string): Promise<readonly TeachbackRetestWindow[]>;
  findTeachbackSession(scope: Scope, courseId: string, skillLabel: string): Promise<string | null>;
  createTeachbackSession(
    scope: Scope,
    input: { courseId: string; skillLabel: string },
  ): Promise<{ id: string }>;
  listTeachbackObservations(
    scope: Scope,
    courseId: string,
    options: {
      skillLabel: string;
      requirementKey?: string;
      effectiveHeadsOnly?: boolean;
      excludeClientKey?: string;
    },
  ): Promise<readonly StoredTeachbackObservation[]>;
  hasPriorTeachbackDiagnosis?(
    scope: Scope,
    courseId: string,
    options: {
      skillLabel: string;
      challengeId: string;
      excludeClientKey: string;
    },
  ): Promise<boolean>;
  findObservationByClientKey(
    scope: Scope,
    clientKey: string,
  ): Promise<StoredTeachbackObservation | null>;
  hasDeliveredCourseHelpExposure(scope: Scope, courseId: string): Promise<boolean>;
  findCourseKnowledgeNode(
    scope: Scope,
    courseId: string,
    nodeId: string,
  ): Promise<CourseKnowledgeNodeRef | null>;
  insertObservation(
    scope: Scope,
    input: ObservationInput,
    options: { requirementKey: string },
  ): Promise<Pick<LearningObservation, "id" | "assistance">>;
};

export type TeachbackServiceDeps = TeachbackWriteDeps & {
  readOwnedCourse(scope: Scope, courseId: string): Promise<OwnedCourseRecord | null>;
  runExclusive?: <T>(
    scope: Scope,
    fn: (scopedDeps: TeachbackWriteDeps) => Promise<T>,
  ) => Promise<T>;
  authSecret?: string;
  now?: () => Date;
  generateId?: () => string;
};

type UnsignedTeachbackAnswer = {
  kind: "teachback_diagnosis";
  version: string;
  challengeId: string;
  requirementKey: string;
  clientKey: string;
  sessionId: string;
  assistance: TeachbackAssistance;
  submission: TeachbackDiagnosisSubmissionPayload;
  verdict: TeachbackVerdict;
  evaluatedAt: string;
  nodeId?: string;
};

type SerializedTeachbackAnswer = UnsignedTeachbackAnswer & {
  sig: string;
};

type SqlQueryable = Sql | TransactionSql;

export function deriveTeachbackSigningKey(authSecret?: string): Buffer {
  const secret = authSecret ?? process.env.AUTH_SECRET;
  if (typeof secret !== "string") {
    throw new TeachbackServiceError(
      "CONFIGURATION_ERROR",
      "服务签名密钥未正确配置，请检查 AUTH_SECRET。",
      500,
    );
  }
  const trimmed = secret.trim();
  if (
    secret.length < TEACHBACK_AUTH_SECRET_MIN_LENGTH ||
    trimmed.length < TEACHBACK_AUTH_SECRET_MIN_LENGTH
  ) {
    throw new TeachbackServiceError(
      "CONFIGURATION_ERROR",
      "服务签名密钥长度不足，请检查 AUTH_SECRET。",
      500,
    );
  }
  if (new Set([...trimmed]).size < TEACHBACK_AUTH_SECRET_MIN_UNIQUE_CHARS) {
    throw new TeachbackServiceError(
      "CONFIGURATION_ERROR",
      "服务签名密钥熵值不足，请检查 AUTH_SECRET。",
      500,
    );
  }
  if (PLACEHOLDER_SECRET_PATTERN.test(trimmed)) {
    throw new TeachbackServiceError(
      "CONFIGURATION_ERROR",
      "服务签名密钥不能使用示例占位值，请检查 AUTH_SECRET。",
      500,
    );
  }
  return createHmac("sha256", secret)
    .update(TEACHBACK_KEY_DERIVATION_CONTEXT)
    .digest();
}

function decodeCanonicalBase64Url(segment: string): Buffer | null {
  if (!segment || !BASE64URL_SEGMENT.test(segment)) {
    return null;
  }
  const decoded = Buffer.from(segment, "base64url");
  if (decoded.byteLength === 0 || decoded.toString("base64url") !== segment) {
    return null;
  }
  return decoded;
}

function canonicalTeachbackSignatureInput(
  scope: Scope,
  courseId: string,
  payload: UnsignedTeachbackAnswer,
): string {
  return JSON.stringify({
    workspaceId: scope.workspaceId,
    ownerUserId: scope.ownerUserId,
    courseId,
    kind: payload.kind,
    version: payload.version,
    challengeId: payload.challengeId,
    requirementKey: payload.requirementKey,
    clientKey: payload.clientKey,
    sessionId: payload.sessionId,
    assistance: payload.assistance,
    submission: {
      challengeId: payload.submission.challengeId,
      ...(payload.submission.stepId !== undefined ? { stepId: payload.submission.stepId } : {}),
      ...(payload.submission.stepIndex !== undefined ? { stepIndex: payload.submission.stepIndex } : {}),
      selectedRepairId: payload.submission.selectedRepairId,
      invariantRuleId: payload.submission.invariantRuleId,
    },
    verdict: payload.verdict,
    evaluatedAt: payload.evaluatedAt,
    ...(payload.nodeId !== undefined ? { nodeId: payload.nodeId } : {}),
  });
}

function computeTeachbackAnswerSig(
  scope: Scope,
  courseId: string,
  payload: UnsignedTeachbackAnswer,
  signingKey: Buffer,
): string {
  return createHmac("sha256", signingKey)
    .update(canonicalTeachbackSignatureInput(scope, courseId, payload))
    .digest("base64url");
}

export function serializeTeachbackAnswer(
  payload: UnsignedTeachbackAnswer,
  context: { scope: Scope; courseId: string; signingKey: Buffer },
): string {
  const sig = computeTeachbackAnswerSig(
    context.scope,
    context.courseId,
    payload,
    context.signingKey,
  );
  return JSON.stringify({
    kind: payload.kind,
    version: payload.version,
    challengeId: payload.challengeId,
    requirementKey: payload.requirementKey,
    clientKey: payload.clientKey,
    sessionId: payload.sessionId,
    assistance: payload.assistance,
    submission: payload.submission,
    verdict: payload.verdict,
    evaluatedAt: payload.evaluatedAt,
    ...(payload.nodeId !== undefined ? { nodeId: payload.nodeId } : {}),
    sig,
  });
}

export function doesKnowledgeNodeMatchTeachbackChallenge(
  label: string,
  challengeId: string,
): boolean {
  if (challengeId !== BINARY_SEARCH_CHALLENGE_ID) {
    return false;
  }
  const normalized = label
    .trim()
    .toLowerCase()
    .replace(/[\s_·•\-—–:/：]+/g, " ")
    .trim();
  if (!normalized) return false;
  return BINARY_SEARCH_EXACT_NODE_LABELS.has(normalized);
}

export function buildTeachbackTarget(courseId: string, requirementKey?: string | null): TeachbackTarget {
  const normalized = normalizeRequirementKey(requirementKey);
  return {
    courseId,
    conceptId: DEFAULT_TEACHBACK_REQUIREMENT_KEY,
    requirementKey: normalized,
  };
}

function normalizeTeachbackAssistance(value: string): TeachbackAssistance {
  return value === "independent" ? "independent" : "hinted";
}

function toIsoTimestamp(value: unknown): string | null {
  if (value == null) return null;
  const parsed = new Date(value as string | Date);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toISOString();
}

function mapStoredObservationRow(row: Record<string, unknown>): StoredTeachbackObservation {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    courseId: String(row.course_id),
    requirementKey: row.requirement_key == null ? null : String(row.requirement_key),
    answer: String(row.answer),
    assistance: String(row.assistance),
    clientKey: String(row.client_key),
    occurredAt: toIsoTimestamp(row.occurred_at) ?? "",
    revisionKind: row.revision_kind == null ? "original" : String(row.revision_kind),
    revisesObservationId:
      row.revises_observation_id == null ? null : String(row.revises_observation_id),
    effectiveHeadId: row.effective_head_id == null ? null : String(row.effective_head_id),
  };
}

function isAuthoritativeOriginalRow(row: StoredTeachbackObservation): boolean {
  const revisionKind = row.revisionKind ?? "original";
  if (revisionKind !== "original") return false;
  if (row.revisesObservationId != null) return false;
  return true;
}

function isAuthoritativeOriginalHead(row: StoredTeachbackObservation): boolean {
  if (!isAuthoritativeOriginalRow(row)) return false;
  if (row.effectiveHeadId != null && row.effectiveHeadId !== row.id) return false;
  return true;
}

function parseTeachbackSubmission(
  raw: unknown,
  expectedChallengeId: string,
): TeachbackDiagnosisSubmissionPayload | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.challengeId !== expectedChallengeId) return null;
  if (typeof obj.selectedRepairId !== "string" || obj.selectedRepairId.length === 0) return null;
  if (typeof obj.invariantRuleId !== "string" || obj.invariantRuleId.length === 0) return null;

  const hasStepId = typeof obj.stepId === "string" && obj.stepId.length > 0;
  const hasStepIndex =
    typeof obj.stepIndex === "number" && Number.isInteger(obj.stepIndex) && obj.stepIndex >= 0;
  if (!hasStepId && !hasStepIndex) return null;
  if (obj.stepId !== undefined && !hasStepId) return null;
  if (obj.stepIndex !== undefined && !hasStepIndex) return null;

  return {
    challengeId: expectedChallengeId,
    ...(hasStepId ? { stepId: obj.stepId as string } : {}),
    ...(hasStepIndex ? { stepIndex: obj.stepIndex as number } : {}),
    selectedRepairId: obj.selectedRepairId,
    invariantRuleId: obj.invariantRuleId,
  };
}

function extractTeachbackChallengeId(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.kind !== "teachback_diagnosis") return null;
  if (typeof obj.challengeId !== "string" || obj.challengeId.length === 0) return null;
  return obj.challengeId;
}

function parseRawTeachbackAnswer(raw: string): (UnsignedTeachbackAnswer & { sig?: string }) | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.kind !== "teachback_diagnosis") return null;
  if (typeof obj.version !== "string" || obj.version.length === 0) return null;
  if (typeof obj.challengeId !== "string" || obj.challengeId.length === 0) return null;
  if (typeof obj.requirementKey !== "string" || obj.requirementKey.length === 0) return null;
  if (typeof obj.clientKey !== "string" || obj.clientKey.length === 0) return null;
  if (typeof obj.sessionId !== "string" || obj.sessionId.length === 0) return null;
  if (obj.assistance !== "independent" && obj.assistance !== "hinted") return null;
  if (typeof obj.evaluatedAt !== "string" || obj.evaluatedAt.length === 0) return null;
  if (typeof obj.verdict !== "string" || !VALID_VERDICTS.has(obj.verdict as TeachbackVerdict)) {
    return null;
  }
  if (obj.nodeId !== undefined && (typeof obj.nodeId !== "string" || obj.nodeId.length === 0)) {
    return null;
  }
  const submission = parseTeachbackSubmission(obj.submission, obj.challengeId);
  if (!submission) return null;

  return {
    kind: "teachback_diagnosis",
    version: obj.version,
    challengeId: obj.challengeId,
    requirementKey: obj.requirementKey,
    clientKey: obj.clientKey,
    sessionId: obj.sessionId,
    assistance: obj.assistance,
    submission,
    verdict: obj.verdict as TeachbackVerdict,
    evaluatedAt: obj.evaluatedAt,
    ...(typeof obj.nodeId === "string" ? { nodeId: obj.nodeId } : {}),
    ...(typeof obj.sig === "string" ? { sig: obj.sig } : {}),
  };
}

function verifyAndParseTeachbackAnswer(
  row: StoredTeachbackObservation,
  context: { scope: Scope; courseId: string; signingKey: Buffer },
): SerializedTeachbackAnswer | null {
  if (row.courseId !== context.courseId) return null;
  const parsed = parseRawTeachbackAnswer(row.answer);
  if (!parsed || typeof parsed.sig !== "string") return null;

  if (
    row.clientKey !== parsed.clientKey ||
    row.sessionId !== parsed.sessionId ||
    row.assistance !== parsed.assistance ||
    normalizeTeachbackAssistance(row.assistance) !== parsed.assistance
  ) {
    return null;
  }

  const providedSig = decodeCanonicalBase64Url(parsed.sig);
  if (!providedSig || providedSig.byteLength !== HMAC_SHA256_BYTES) {
    return null;
  }

  const unsigned: UnsignedTeachbackAnswer = {
    kind: parsed.kind,
    version: parsed.version,
    challengeId: parsed.challengeId,
    requirementKey: parsed.requirementKey,
    clientKey: parsed.clientKey,
    sessionId: parsed.sessionId,
    assistance: parsed.assistance,
    submission: parsed.submission,
    verdict: parsed.verdict,
    evaluatedAt: parsed.evaluatedAt,
    ...(parsed.nodeId !== undefined ? { nodeId: parsed.nodeId } : {}),
  };
  const expectedSig = createHmac("sha256", context.signingKey)
    .update(canonicalTeachbackSignatureInput(context.scope, context.courseId, unsigned))
    .digest();

  if (expectedSig.byteLength !== HMAC_SHA256_BYTES || !timingSafeEqual(expectedSig, providedSig)) {
    return null;
  }

  return { ...unsigned, sig: parsed.sig };
}

function transactionClient(tx: TransactionSql): Sql {
  return new Proxy(tx, {
    get(target, key, receiver) {
      if (key === "begin") {
        return (...args: unknown[]) => {
          const execute = args.at(-1) as (nested: TransactionSql) => Promise<unknown>;
          return target.savepoint((nested) =>
            runWithNestedTutorStreamFences(tx, nested, execute),
          );
        };
      }
      return Reflect.get(target, key, receiver);
    },
  }) as unknown as Sql;
}

function findNodeInKnowledgeSnapshot(snapshot: unknown, nodeId: string): CourseKnowledgeNodeRef | null {
  if (snapshot === null || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return null;
  }
  const nodes = (snapshot as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) {
    return null;
  }
  const targetId = nodeId.toLowerCase();
  for (const node of nodes) {
    if (node === null || typeof node !== "object" || Array.isArray(node)) continue;
    const record = node as Record<string, unknown>;
    if (
      typeof record.id === "string" &&
      record.id.toLowerCase() === targetId &&
      typeof record.label === "string"
    ) {
      return {
        id: record.id.toLowerCase(),
        label: record.label,
      };
    }
  }
  return null;
}

function createSqlTeachbackWriteDeps(db: SqlQueryable, repoSql: Sql): TeachbackWriteDeps {
  const learningRepo = createOpeningLearningRepository(repoSql);

  return {
    async listActiveRetestWindows(scope: Scope, courseId: string): Promise<readonly TeachbackRetestWindow[]> {
      const rows = await db`SELECT course_id, requirement_key, status, deadline_at
        FROM opening_retest_activities
        WHERE workspace_id = ${scope.workspaceId}
          AND owner_user_id = ${scope.ownerUserId}
          AND course_id = ${courseId}
          AND status IN ('accepted', 'in_progress')`;
      return rows.map((row) => ({
        courseId: String(row.course_id),
        requirementKey: row.requirement_key == null ? null : String(row.requirement_key),
        status: row.status as "accepted" | "in_progress",
        times: {
          deadlineAt: toIsoTimestamp(row.deadline_at),
        },
      }));
    },

    async findTeachbackSession(scope: Scope, courseId: string, skillLabel: string): Promise<string | null> {
      const rows = await db`SELECT l.id
        FROM opening_learning_sessions l
        JOIN workspaces w ON w.id = l.workspace_id AND w.owner_user_id = ${scope.ownerUserId}
        WHERE l.workspace_id = ${scope.workspaceId}
          AND l.owner_user_id = ${scope.ownerUserId}
          AND l.course_id = ${courseId}
          AND l.skill_label = ${skillLabel}
          AND l.source_ids = '{}'::uuid[]
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 1`;
      const row = rows[0];
      return row ? String(row.id) : null;
    },

    async createTeachbackSession(
      scope: Scope,
      input: { courseId: string; skillLabel: string },
    ): Promise<{ id: string }> {
      return learningRepo.createSession(scope, {
        courseId: input.courseId,
        skillLabel: input.skillLabel,
        sourceIds: [],
      });
    },

    async listTeachbackObservations(
      scope: Scope,
      courseId: string,
      options: {
        skillLabel: string;
        requirementKey?: string;
        effectiveHeadsOnly?: boolean;
        excludeClientKey?: string;
      },
    ): Promise<readonly StoredTeachbackObservation[]> {
      if (options.effectiveHeadsOnly) {
        const rows = options.requirementKey !== undefined
          ? await db`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at,
              o.revision_kind, o.revises_observation_id, COALESCE(root.effective_head_id, root.id) AS effective_head_id
            FROM opening_learning_observations o
            JOIN opening_learning_observations root
              ON root.id = COALESCE(o.root_observation_id, o.id)
              AND root.workspace_id = o.workspace_id
              AND root.owner_user_id = o.owner_user_id
              AND COALESCE(root.effective_head_id, root.id) = o.id
            WHERE o.workspace_id = ${scope.workspaceId}
              AND o.owner_user_id = ${scope.ownerUserId}
              AND o.course_id = ${courseId}
              AND o.skill_label = ${options.skillLabel}
              AND o.requirement_key = ${options.requirementKey}
              AND COALESCE(o.revision_kind, 'original') = 'original'
              AND o.revises_observation_id IS NULL
            ORDER BY o.occurred_at DESC, o.id DESC
            LIMIT 50`
          : await db`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at,
              o.revision_kind, o.revises_observation_id, COALESCE(root.effective_head_id, root.id) AS effective_head_id
            FROM opening_learning_observations o
            JOIN opening_learning_observations root
              ON root.id = COALESCE(o.root_observation_id, o.id)
              AND root.workspace_id = o.workspace_id
              AND root.owner_user_id = o.owner_user_id
              AND COALESCE(root.effective_head_id, root.id) = o.id
            WHERE o.workspace_id = ${scope.workspaceId}
              AND o.owner_user_id = ${scope.ownerUserId}
              AND o.course_id = ${courseId}
              AND o.skill_label = ${options.skillLabel}
              AND COALESCE(o.revision_kind, 'original') = 'original'
              AND o.revises_observation_id IS NULL
            ORDER BY o.occurred_at DESC, o.id DESC
            LIMIT 50`;
        return rows.map((row) => mapStoredObservationRow(row as Record<string, unknown>));
      }
      if (options.excludeClientKey) {
        const rows = options.requirementKey !== undefined
          ? await db`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at,
              o.revision_kind, o.revises_observation_id
            FROM opening_learning_observations o
            WHERE o.workspace_id = ${scope.workspaceId}
              AND o.owner_user_id = ${scope.ownerUserId}
              AND o.course_id = ${courseId}
              AND o.skill_label = ${options.skillLabel}
              AND o.requirement_key = ${options.requirementKey}
              AND o.client_key <> ${options.excludeClientKey}
            ORDER BY o.occurred_at DESC, o.id DESC`
          : await db`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at,
              o.revision_kind, o.revises_observation_id
            FROM opening_learning_observations o
            WHERE o.workspace_id = ${scope.workspaceId}
              AND o.owner_user_id = ${scope.ownerUserId}
              AND o.course_id = ${courseId}
              AND o.skill_label = ${options.skillLabel}
              AND o.client_key <> ${options.excludeClientKey}
            ORDER BY o.occurred_at DESC, o.id DESC`;
        return rows.map((row) => mapStoredObservationRow(row as Record<string, unknown>));
      }
      const rows = options.requirementKey !== undefined
        ? await db`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at,
            o.revision_kind, o.revises_observation_id
          FROM opening_learning_observations o
          WHERE o.workspace_id = ${scope.workspaceId}
            AND o.owner_user_id = ${scope.ownerUserId}
            AND o.course_id = ${courseId}
            AND o.skill_label = ${options.skillLabel}
            AND o.requirement_key = ${options.requirementKey}
          ORDER BY o.occurred_at DESC, o.id DESC`
        : await db`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at,
            o.revision_kind, o.revises_observation_id
          FROM opening_learning_observations o
          WHERE o.workspace_id = ${scope.workspaceId}
            AND o.owner_user_id = ${scope.ownerUserId}
            AND o.course_id = ${courseId}
            AND o.skill_label = ${options.skillLabel}
          ORDER BY o.occurred_at DESC, o.id DESC`;
      return rows.map((row) => mapStoredObservationRow(row as Record<string, unknown>));
    },

    async hasPriorTeachbackDiagnosis(
      scope: Scope,
      courseId: string,
      options: {
        skillLabel: string;
        challengeId: string;
        excludeClientKey: string;
      },
    ): Promise<boolean> {
      const challengePattern = `"challengeId":"${options.challengeId}"`;
      const rows = await db`SELECT 1 AS hit
        FROM opening_learning_observations o
        WHERE o.workspace_id = ${scope.workspaceId}
          AND o.owner_user_id = ${scope.ownerUserId}
          AND o.course_id = ${courseId}
          AND o.skill_label = ${options.skillLabel}
          AND o.client_key <> ${options.excludeClientKey}
          AND COALESCE(o.revision_kind, 'original') = 'original'
          AND o.revises_observation_id IS NULL
          AND (
            strpos(o.answer, ${challengePattern}) > 0
            OR (
              strpos(o.answer, ${options.challengeId}) > 0
              AND strpos(o.answer, 'teachback_diagnosis') > 0
            )
          )
        LIMIT 1`;
      return rows.length > 0;
    },

    async findObservationByClientKey(
      scope: Scope,
      clientKey: string,
    ): Promise<StoredTeachbackObservation | null> {
      const rows = await db`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at,
          o.revision_kind, o.revises_observation_id
        FROM opening_learning_observations o
        WHERE o.workspace_id = ${scope.workspaceId}
          AND o.owner_user_id = ${scope.ownerUserId}
          AND o.client_key = ${clientKey}
        LIMIT 1`;
      const row = rows[0];
      return row ? mapStoredObservationRow(row as Record<string, unknown>) : null;
    },

    async hasDeliveredCourseHelpExposure(scope: Scope, courseId: string): Promise<boolean> {
      const rows = await db`SELECT 1 AS hit
        FROM opening_help_exposures h
        LEFT JOIN opening_learning_sessions l
          ON l.id = h.session_id
          AND l.workspace_id = h.workspace_id
        WHERE h.workspace_id = ${scope.workspaceId}
          AND COALESCE(h.owner_user_id, l.owner_user_id) = ${scope.ownerUserId}
          AND COALESCE(h.course_id, l.course_id) = ${courseId}
          AND h.delivered = TRUE
          AND h.kind <> 'instruction'
        LIMIT 1`;
      return rows.length > 0;
    },

    async findCourseKnowledgeNode(
      scope: Scope,
      courseId: string,
      nodeId: string,
    ): Promise<CourseKnowledgeNodeRef | null> {
      const rows = await db`SELECT snapshot
        FROM opening_course_knowledge
        WHERE workspace_id = ${scope.workspaceId}
          AND owner_user_id = ${scope.ownerUserId}
          AND course_id = ${courseId}
        LIMIT 1`;
      const row = rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      return findNodeInKnowledgeSnapshot(row.snapshot, nodeId);
    },

    async insertObservation(
      scope: Scope,
      input: ObservationInput,
      options: { requirementKey: string },
    ): Promise<Pick<LearningObservation, "id" | "assistance">> {
      return learningRepo.insertObservation(scope, input, options);
    },
  };
}

export function createSqlTeachbackDeps(sql: Sql): TeachbackServiceDeps {
  const writeDeps = createSqlTeachbackWriteDeps(sql, sql);

  return {
    ...writeDeps,

    async readOwnedCourse(scope: Scope, courseId: string): Promise<OwnedCourseRecord | null> {
      const rows = await sql`SELECT c.id, c.title
        FROM courses c
        JOIN workspaces w ON w.id = c.workspace_id
        WHERE c.id = ${courseId}
          AND c.workspace_id = ${scope.workspaceId}
          AND w.owner_user_id = ${scope.ownerUserId}
          AND c.archived_at IS NULL`;
      const row = rows[0];
      return row ? { id: String(row.id), title: String(row.title) } : null;
    },

    async runExclusive<T>(
      scope: Scope,
      fn: (scopedDeps: TeachbackWriteDeps) => Promise<T>,
    ): Promise<T> {
      return withOpeningTutorStreamFenceCommit(sql, async (tx) => {
        await lockWorkspaceLearningHistory(tx, scope);
        const scopedDeps = createSqlTeachbackWriteDeps(tx, transactionClient(tx));
        return fn(scopedDeps);
      });
    },
  };
}

function buildSubmission(input: TeachbackSubmitRequest): TeachbackDiagnosisSubmission {
  if (input.stepId !== undefined) {
    return {
      challengeId: input.challengeId,
      stepId: input.stepId,
      ...(input.stepIndex !== undefined ? { stepIndex: input.stepIndex } : {}),
      selectedRepairId: input.selectedRepairId,
      invariantRuleId: input.invariantRuleId,
    };
  }
  return {
    challengeId: input.challengeId,
    stepIndex: input.stepIndex!,
    selectedRepairId: input.selectedRepairId,
    invariantRuleId: input.invariantRuleId,
  };
}

export function createTeachbackServiceFromDeps(deps: TeachbackServiceDeps) {
  const now = deps.now ?? (() => new Date());
  const generateId = deps.generateId ?? randomUUID;
  const workspaceQueues = new Map<string, Promise<unknown>>();

  async function runWithWorkspaceQueue<T>(workspaceId: string, task: () => Promise<T>): Promise<T> {
    const prev = workspaceQueues.get(workspaceId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    workspaceQueues.set(workspaceId, tail);
    try {
      return await next;
    } finally {
      if (workspaceQueues.get(workspaceId) === tail) {
        workspaceQueues.delete(workspaceId);
      }
    }
  }

  async function executeExclusive<T>(
    scope: Scope,
    fn: (scopedDeps: TeachbackWriteDeps) => Promise<T>,
  ): Promise<T> {
    if (deps.runExclusive) {
      return deps.runExclusive(scope, fn);
    }
    return runWithWorkspaceQueue(scope.workspaceId, () => fn(deps));
  }

  async function requireOwnedCourse(scope: Scope, courseId: string): Promise<OwnedCourseRecord> {
    const course = await deps.readOwnedCourse(scope, courseId);
    if (!course) {
      throw new TeachbackServiceError("NOT_FOUND", "找不到这门课程。", 404);
    }
    return course;
  }

  async function readFreshSnapshot(scope: Scope, courseId: string): Promise<TeachbackWindowSnapshot> {
    const windows = await deps.listActiveRetestWindows(scope, courseId);
    return { now: now(), windows };
  }

  return {
    async launch(
      scope: Scope,
      courseId: string,
      options: { requirementKey?: string | null } = {},
    ): Promise<TeachbackLaunchResponse> {
      const course = await requireOwnedCourse(scope, courseId);
      const snapshot = await readFreshSnapshot(scope, course.id);
      const challenge = binarySearchTeachback(buildTeachbackTarget(course.id, options.requirementKey));
      const view = launchTeachbackArena(challenge, snapshot);
      const signingKey = deriveTeachbackSigningKey(deps.authSecret);
      const effectiveRequirementKey = DEFAULT_TEACHBACK_REQUIREMENT_KEY;

      const observations = await deps.listTeachbackObservations(scope, course.id, {
        skillLabel: TEACHBACK_SKILL_LABEL,
        requirementKey: effectiveRequirementKey,
        effectiveHeadsOnly: true,
      });

      let latestDiagnosis: TeachbackLatestDiagnosis | null = null;
      for (const row of observations) {
        if (!isAuthoritativeOriginalHead(row)) continue;
        if (row.courseId !== course.id) continue;
        if (row.requirementKey !== effectiveRequirementKey) continue;

        const parsed = verifyAndParseTeachbackAnswer(row, {
          scope,
          courseId: course.id,
          signingKey,
        });
        if (
          parsed &&
          parsed.challengeId === challenge.challengeId &&
          parsed.requirementKey === effectiveRequirementKey
        ) {
          const result: TeachbackDiagnosisRecord = {
            version: parsed.version,
            challengeId: parsed.challengeId,
            submission: parsed.submission,
            evaluatedAt: parsed.evaluatedAt,
            verdict: parsed.verdict,
          };
          latestDiagnosis = {
            observationId: row.id,
            result,
            feedback: buildTeachbackFeedback(parsed.verdict),
            assistance: parsed.assistance,
          };
          break;
        }
      }

      return {
        courseId: course.id,
        courseTitle: course.title,
        challenge: view,
        latestDiagnosis,
      };
    },

    async diagnose(
      scope: Scope,
      courseId: string,
      rawInput: TeachbackSubmitRequest | unknown,
    ): Promise<TeachbackDiagnosisResponse> {
      const course = await requireOwnedCourse(scope, courseId);
      const clientRequirementKey = extractRequirementKeyFromBody(rawInput);
      const challenge = binarySearchTeachback(buildTeachbackTarget(course.id, clientRequirementKey));
      const effectiveRequirementKey = DEFAULT_TEACHBACK_REQUIREMENT_KEY;

      return executeExclusive(scope, async (txDeps) => {
        // Read active retest windows inside the workspace history lock so any retest
        // accepted while waiting for the lock is observed before evaluation or write.
        const windows = await txDeps.listActiveRetestWindows(scope, course.id);
        const snapshot: TeachbackWindowSnapshot = { now: now(), windows };

        // Enforce active retest window 409 before validating submission fields or challengeId.
        assertTeachbackWindowClear(challenge.target, snapshot);

        const input = teachbackSubmitRequestSchema.parse(rawInput);
        if (input.challengeId !== challenge.challengeId) {
          throw new TeachbackServiceError("VALIDATION", "提交的题目编号与当前「讲给我听」练习不匹配。", 400);
        }

        const byIndex = input.stepIndex !== undefined ? challenge.steps[input.stepIndex] : undefined;
        if (input.stepIndex !== undefined && !byIndex) {
          throw new TeachbackServiceError("VALIDATION", "所选步骤下标超出当前推导步骤范围。", 400);
        }
        const byId = input.stepId !== undefined
          ? challenge.steps.find((step) => step.stepId === input.stepId)
          : undefined;
        if (input.stepId !== undefined && !byId) {
          throw new TeachbackServiceError("VALIDATION", "所选步骤编号不在当前推导步骤中。", 400);
        }
        if (byIndex && byId && byIndex.stepId !== byId.stepId) {
          throw new TeachbackServiceError("VALIDATION", "提交的步骤编号与步骤下标不一致。", 400);
        }
        if (!challenge.repairs.some((repair) => repair.id === input.selectedRepairId)) {
          throw new TeachbackServiceError("VALIDATION", "所选修复方法不在当前「讲给我听」选项中。", 400);
        }
        if (!challenge.invariantRules.some((rule) => rule.id === input.invariantRuleId)) {
          throw new TeachbackServiceError("VALIDATION", "所选成立理由不在当前「讲给我听」选项中。", 400);
        }

        const signingKey = deriveTeachbackSigningKey(deps.authSecret);
        const submission = buildSubmission(input);
        const evaluated = recordTeachbackDiagnosis(challenge, submission, snapshot);
        const clientKey = input.clientKey ?? `teachback:${course.id}:${generateId()}`;
        const normalizedNodeId = input.nodeId ? input.nodeId.toLowerCase() : undefined;

        const existingByKey = input.clientKey
          ? await txDeps.findObservationByClientKey(scope, clientKey)
          : null;

        if (existingByKey) {
          const parsedExisting = isAuthoritativeOriginalRow(existingByKey)
            ? verifyAndParseTeachbackAnswer(existingByKey, {
                scope,
                courseId: course.id,
                signingKey,
              })
            : null;
          const isMatchingReplay = Boolean(
            parsedExisting &&
              existingByKey.courseId === course.id &&
              existingByKey.requirementKey === effectiveRequirementKey &&
              parsedExisting.challengeId === challenge.challengeId &&
              parsedExisting.requirementKey === effectiveRequirementKey &&
              parsedExisting.verdict === evaluated.verdict &&
              isDeepStrictEqual(parsedExisting.submission, submission) &&
              (parsedExisting.nodeId ?? null) === (normalizedNodeId ?? null),
          );
          if (!isMatchingReplay || !parsedExisting) {
            throw new TeachbackServiceError(
              "CONFLICT",
              "该次提交标识已用于其他作答内容，请重新发起诊断提交。",
              409,
            );
          }

          return {
            result: {
              version: parsedExisting.version,
              challengeId: parsedExisting.challengeId,
              submission: parsedExisting.submission,
              evaluatedAt: parsedExisting.evaluatedAt,
              verdict: parsedExisting.verdict,
            },
            feedback: buildTeachbackFeedback(parsedExisting.verdict),
            evidence: {
              observationId: existingByKey.id,
              assistance: parsedExisting.assistance,
              requirementKey: effectiveRequirementKey,
              masteryEstablished: false,
            },
          };
        }

        if (normalizedNodeId) {
          const boundNode = await txDeps.findCourseKnowledgeNode(scope, course.id, normalizedNodeId);
          if (!boundNode || !doesKnowledgeNodeMatchTeachbackChallenge(boundNode.label, challenge.challengeId)) {
            throw new TeachbackServiceError(
              "VALIDATION",
              "所选知识节点不属于当前课程的二分查找练习目标。",
              400,
            );
          }
        }

        const [hasPriorDiagnosis, hasHelpExposure] = await Promise.all([
          txDeps.hasPriorTeachbackDiagnosis
            ? txDeps.hasPriorTeachbackDiagnosis(scope, course.id, {
                skillLabel: TEACHBACK_SKILL_LABEL,
                challengeId: challenge.challengeId,
                excludeClientKey: clientKey,
              })
            : txDeps
                .listTeachbackObservations(scope, course.id, {
                  skillLabel: TEACHBACK_SKILL_LABEL,
                  excludeClientKey: clientKey,
                })
                .then((priorRows) =>
                  priorRows.some((row) => {
                    if (!isAuthoritativeOriginalRow(row)) return false;
                    return extractTeachbackChallengeId(row.answer) === challenge.challengeId;
                  }),
                ),
          txDeps.hasDeliveredCourseHelpExposure(scope, course.id),
        ]);
        const assistance: TeachbackAssistance =
          hasPriorDiagnosis || hasHelpExposure ? "hinted" : "independent";

        const existingSessionId = await txDeps.findTeachbackSession(
          scope,
          course.id,
          TEACHBACK_SKILL_LABEL,
        );
        const sessionId =
          existingSessionId ??
          (await txDeps.createTeachbackSession(scope, {
            courseId: course.id,
            skillLabel: TEACHBACK_SKILL_LABEL,
          })).id;

        const answer = serializeTeachbackAnswer(
          {
            kind: "teachback_diagnosis",
            version: evaluated.version,
            challengeId: challenge.challengeId,
            requirementKey: effectiveRequirementKey,
            clientKey,
            sessionId,
            assistance,
            submission,
            verdict: evaluated.verdict,
            evaluatedAt: evaluated.evaluatedAt,
            ...(normalizedNodeId ? { nodeId: normalizedNodeId } : {}),
          },
          { scope, courseId: course.id, signingKey },
        );

        const outcome = evaluated.verdict === "full_rebuttal_verified" ? "correct" : "incorrect";
        const recorded = await txDeps.insertObservation(
          scope,
          {
            sessionId,
            courseId: course.id,
            skillLabel: TEACHBACK_SKILL_LABEL,
            sourceIds: [],
            answer,
            outcome,
            assistance,
            clientKey,
            ...(normalizedNodeId
              ? { nodeId: normalizedNodeId, dimension: "explain" as const }
              : {}),
          },
          { requirementKey: effectiveRequirementKey },
        );

        return {
          result: evaluated,
          feedback: buildTeachbackFeedback(evaluated.verdict),
          evidence: {
            observationId: recorded.id,
            assistance: normalizeTeachbackAssistance(recorded.assistance),
            requirementKey: effectiveRequirementKey,
            masteryEstablished: false,
          },
        };
      });
    },
  };
}

export function createTeachbackService(
  sql: Sql,
  options: { now?: () => Date; authSecret?: string } = {},
) {
  return createTeachbackServiceFromDeps({
    ...createSqlTeachbackDeps(sql),
    now: options.now,
    authSecret: options.authSecret,
  });
}

export type TeachbackService = ReturnType<typeof createTeachbackService>;
